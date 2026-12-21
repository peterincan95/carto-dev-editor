// The WebGL2 renderer: ocean, land, relief tiles, country fills, lines and points,
// all in Equal Earth units. Looks come from float textures the shaders read,
// so a change in Symbology re-uploads a texture rather than any geometry:
//
// - Polygons: per feature, a plain fill, or a layered symbol's fills and
//   hatches (up to MAX_FILLS), composited in the shader. Hatches are in
//   screen space, like ArcGIS's. Effects: a donut fill is a band inside the
//   outline, read from a distance field (each pixel's distance to the nearest
//   country edge or coastline, drawn first with MAX blending); fills moved by
//   a shadow are drawn in a pass of their own, shifted.
// - Lines: per feature its class and rank; per class a stack of strokes (a
//   plain line, or a layered symbol's strokes, up to MAX_STROKES), each with
//   colour, width and dashes. One pass per stroke, bottom first; a stencil
//   keeps each pass's pixels from being drawn twice where segments overlap,
//   so translucent lines stay even. Segments are quads with round ends.
//   Effects: a stroke can be moved (shadows) and waved (WAVE_GLSL, in screen
//   px along the line, so waves keep their size as the map zooms); a waved
//   segment is cut into pieces short enough for the wave.
// - Points: per feature fill, outline and size, drawn as circles, or a
//   class's layered symbol from a sprite atlas, scaled to the feature's size.
import { program, buffer, rgb, FeatureTexture, FETCH_GLSL } from "./gl.js";
import { EDGE_GLSL } from "./projection.js";
import { rampBytes } from "./ramp.js";
import { WAVE_GLSL } from "./effects.js";

export const MAX_STROKES = 6;
export const MAX_FILLS = 6;
export const STROKE_TEXELS = 1 + 4 * MAX_STROKES;   // per line class
export const FILL_TEXELS = 2 + 3 * MAX_FILLS;       // per polygon feature
const PIECES = 16;   // most pieces a waved segment is cut into
export const POINT_TEXELS = 4;                      // per point feature

const VIEW_GLSL = `
uniform vec2 u_center;   // projected units
uniform float u_px;      // device px per projected unit
uniform vec2 u_size;     // canvas, device px
vec4 clip(vec2 devicePx) { return vec4(devicePx * 2.0 / u_size, 0.0, 1.0); }
vec2 toPx(vec2 p) { return (p - u_center) * u_px; }`;

const FULLSCREEN_VS = `
out vec2 v_world;
${VIEW_GLSL}
void main() {
  vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
  v_world = u_center + c * u_size * 0.5 / u_px;
  gl_Position = vec4(c, 0.0, 1.0);
}`;

// The globe's background: ocean inside, page outside. edge: only what's outside, and the outline
const SEA_FS = `
in vec2 v_world;
out vec4 o;
${VIEW_GLSL}
${EDGE_GLSL}
uniform vec3 u_ocean, u_back, u_line;
uniform float u_lineWidth;  // device px
uniform int u_edge;
void main() {
  float d = insideBy(v_world) * u_px;   // device px inside the edge
  float hw = u_lineWidth * 0.5;
  float ring = clamp(hw + 0.5 - abs(d + hw), 0.0, 1.0);
  float out_ = clamp(0.5 - d, 0.0, 1.0);
  if (u_edge == 1) {
    vec3 c = mix(u_back, u_line, ring);
    float a = max(out_, ring);
    if (a <= 0.0) discard;
    o = vec4(c, a);
  } else {
    o = vec4(mix(u_ocean, u_back, out_), 1.0);
  }
}`;

const TILE_VS = `
uniform vec4 u_rect;   // x0, yTop, size, -
uniform vec4 u_uv;     // u0, v0, du, dv
out vec2 v_uv;
out vec2 v_world;
${VIEW_GLSL}
void main() {
  vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  v_world = vec2(u_rect.x + c.x * u_rect.z, u_rect.y - c.y * u_rect.z);
  v_uv = u_uv.xy + c * u_uv.zw;
  gl_Position = clip(toPx(v_world));
}`;
const TILE_FS = `
in vec2 v_uv;
in vec2 v_world;
out vec4 o;
${VIEW_GLSL}
${EDGE_GLSL}
uniform sampler2D u_tex;
uniform sampler2D u_ramp;   // 256 x 1, shadows to highlights
uniform float u_bright, u_contrast, u_opacity;
uniform int u_multiply;
void main() {
  if (insideBy(v_world) < 0.0) discard;
  float g = clamp((texture(u_tex, v_uv).r - 0.5) * u_contrast + 0.5 + u_bright, 0.0, 1.0);
  vec3 c = texture(u_ramp, vec2((g * 255.0 + 0.5) / 256.0, 0.5)).rgb;
  o = u_multiply == 1 ? vec4(mix(vec3(1.0), c, u_opacity), 1.0) : vec4(c, u_opacity);
}`;

// texels per feature: 0 plain fill + opacity, 1 (fill layer count, shift x, y in css px, -); then per layer
// (bottom first) colour + opacity, hatch (on, angle, spacing, width), donut (on, width css px, softness, shifted)
const FILL_VS = `
in vec2 a_pos;
in uint a_fid;
flat out uint v_fid;
flat out vec2 v_shift;
${VIEW_GLSL}
${FETCH_GLSL}
uniform int u_pass;   // 0: the fills in place, 1: the shifted ones
uniform float u_dpr;
void main() {
  v_fid = a_fid;
  vec4 head = feat(a_fid, ${FILL_TEXELS}u, 1u);
  v_shift = u_pass == 1 ? head.yz * u_dpr : vec2(0.0);
  if (u_pass == 1 && head.x < 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  gl_Position = clip(toPx(a_pos) + v_shift);
}`;
const FILL_FS = `
flat in uint v_fid;
flat in vec2 v_shift;
out vec4 o;
${FETCH_GLSL}
uniform int u_multiply, u_pass;
uniform float u_dpr, u_dmax;
uniform sampler2D u_edge;   // 1 - distance to the nearest edge / u_dmax (css px)
uniform vec2 u_size;
vec4 over(vec4 s, vec4 d) {
  float a = s.a + d.a * (1.0 - s.a);
  return a > 0.0 ? vec4((s.rgb * s.a + d.rgb * d.a * (1.0 - s.a)) / a, a) : vec4(0.0);
}
void main() {
  const uint PER = ${FILL_TEXELS}u;
  vec4 c = u_pass == 0 ? feat(v_fid, PER, 0u) : vec4(0.0);
  int n = int(feat(v_fid, PER, 1u).x);
  if (n > 0) {
    c = vec4(0.0);
    for (int j = 0; j < ${MAX_FILLS}; j++) {
      if (j >= n) break;
      vec4 col = feat(v_fid, PER, 2u + uint(j) * 3u);
      vec4 h = feat(v_fid, PER, 3u + uint(j) * 3u);
      vec4 dn = feat(v_fid, PER, 4u + uint(j) * 3u);
      if (int(dn.w) != u_pass) continue;
      float cover = 1.0;
      if (dn.x > 0.5) {
        // A band inside the outline: full to width x (1 - softness), then fading to none at width
        float d = (1.0 - texture(u_edge, (gl_FragCoord.xy - v_shift) / u_size).r) * u_dmax;
        float w = dn.y, inner = w * (1.0 - dn.z);
        cover = d <= inner ? 1.0 : 1.0 - smoothstep(inner, max(w, inner + 0.75 / u_dpr), d);
      }
      if (h.x > 0.5) {
        float sp = max(1.0, h.z * u_dpr);
        float v = dot(gl_FragCoord.xy, vec2(-sin(h.y), cos(h.y)));
        float d = abs(mod(v + sp * 0.5, sp) - sp * 0.5);
        cover = clamp(h.w * u_dpr * 0.5 + 0.5 - d, 0.0, 1.0);
      }
      c = over(vec4(col.rgb, col.a * cover), c);
    }
  }
  if (c.a <= 0.001) discard;
  o = u_multiply == 1 ? vec4(mix(vec3(1.0), c.rgb, c.a), 1.0) : c;
}`;

// per feature: class, rank. per class: 0 stroke count, hidden; per stroke colour + opacity,
// (width, wave seed, dash length, sine wave), dash (on, off, on, off), (shift x, y, wave amplitude, period) in css px.
// u_mode 1: the distance field instead (1 - px to the segment / u_dmax), for donuts
const LINE_VS = `
in vec2 a_p0;
in vec2 a_p1;
in vec2 a_n0;
in vec2 a_n1;
in float a_d0;
in float a_d1;
in uint a_fid;
out vec2 v_p, v_a, v_b;
out float v_hw, v_along0, v_seg, v_dashLen;
out vec4 v_color, v_dash;
${VIEW_GLSL}
${FETCH_GLSL}
uniform highp sampler2D u_cls;
uniform int u_stroke, u_mode, u_pieces;
uniform float u_dpr, u_maxRank, u_fade, u_dmax;
${WAVE_GLSL}
vec4 cls(uint c, uint k) {
  uint i = c * ${STROKE_TEXELS}u + k;
  return texelFetch(u_cls, ivec2(int(i % 2048u), int(i / 2048u)), 0);
}
void main() {
  if (abs(a_p0.x) > 100.0 || abs(a_p1.x) > 100.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec2 s0 = toPx(a_p0), s1 = toPx(a_p1);
  float along0 = a_d0 * u_px / u_dpr, along1 = a_d1 * u_px / u_dpr;
  if (u_mode == 1) {
    // The distance field: each segment, as far out as the widest donut
    float hw = u_dmax * u_dpr;
    vec2 d = s1 - s0;
    float len = length(d);
    vec2 dir = len > 1e-6 ? d / len : vec2(1.0, 0.0);
    vec2 n = vec2(-dir.y, dir.x);
    int q = gl_VertexID % 6;
    float along = (q == 1 || q == 2 || q == 4) ? 1.0 : 0.0;
    float side = (q == 2 || q == 4 || q == 5) ? 1.0 : -1.0;
    vec2 p = (along > 0.5 ? s1 + dir * hw : s0 - dir * hw) + n * side * hw;
    v_p = p; v_a = s0; v_b = s1; v_hw = hw;
    v_dashLen = 0.0;
    gl_Position = gl_VertexID < 6 ? clip(p) : vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec4 f = feat(a_fid, 1u, 0u);
  uint c = uint(f.x);
  vec4 head = cls(c, 0u);
  if (float(u_stroke) >= head.x || head.y > 0.5 || f.y > u_maxRank) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  uint k = 1u + uint(u_stroke) * 4u;
  vec4 color = cls(c, k), shape = cls(c, k + 1u);
  v_dash = cls(c, k + 2u);
  vec4 fx = cls(c, k + 3u);
  // A waved segment: this vertex's piece of it, each end moved across the line
  int piece = gl_VertexID / 6;
  float pieces = 1.0;
  if (fx.z != 0.0) pieces = clamp(ceil(length(s1 - s0) / max(1.0, fx.w * u_dpr / 6.0)), 1.0, float(u_pieces));
  if (float(piece) >= pieces) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float t0 = float(piece) / pieces, t1 = float(piece + 1) / pieces;
  vec2 m0 = mix(s0, s1, t0), m1 = mix(s0, s1, t1);
  float b0 = mix(along0, along1, t0), b1 = mix(along0, along1, t1);
  if (fx.z != 0.0) {
    vec2 segN = normalize(vec2(-(s1 - s0).y, (s1 - s0).x) + 1e-9);
    vec2 nn0 = mix(a_n0, a_n1, t0), nn1 = mix(a_n0, a_n1, t1);
    nn0 = dot(nn0, nn0) > 1e-6 ? normalize(nn0) : segN;
    nn1 = dot(nn1, nn1) > 1e-6 ? normalize(nn1) : segN;
    m0 += nn0 * waveAt(b0, fx.z, fx.w, shape.y, shape.w) * u_dpr;
    m1 += nn1 * waveAt(b1, fx.z, fx.w, shape.y, shape.w) * u_dpr;
  }
  m0 += fx.xy * u_dpr;
  m1 += fx.xy * u_dpr;
  s0 = m0; s1 = m1;
  along0 = b0; along1 = b1;
  float hw = shape.x * u_dpr * 0.5;
  float r = max(hw, 0.5) + 1.0;
  vec2 d = s1 - s0;
  float len = length(d);
  vec2 dir = len > 1e-6 ? d / len : vec2(1.0, 0.0);
  vec2 n = vec2(-dir.y, dir.x);
  int q = gl_VertexID % 6;
  float along = (q == 1 || q == 2 || q == 4) ? 1.0 : 0.0;
  float side = (q == 2 || q == 4 || q == 5) ? 1.0 : -1.0;
  vec2 p = (along > 0.5 ? s1 + dir * r : s0 - dir * r) + n * side * r;
  v_p = p; v_a = s0; v_b = s1; v_hw = hw;
  // Distance along the line, in css px (dashes are in symbol px)
  v_along0 = along0;
  v_seg = along1 - along0;
  v_dashLen = shape.z;
  v_color = vec4(color.rgb, color.a * u_fade);
  gl_Position = clip(p);
}`;
const LINE_FS = `
in vec2 v_p, v_a, v_b;
in float v_hw, v_along0, v_seg, v_dashLen;
in vec4 v_color, v_dash;
out vec4 o;
uniform int u_mode;
void main() {
  vec2 ab = v_b - v_a;
  float t = clamp(dot(v_p - v_a, ab) / max(dot(ab, ab), 1e-9), 0.0, 1.0);
  if (u_mode == 1) {
    float v = 1.0 - length(v_p - v_a - ab * t) / v_hw;
    if (v <= 0.0) discard;
    o = vec4(v, v, v, 1.0);
    return;
  }
  if (v_dashLen > 0.0) {
    float m = mod(v_along0 + t * v_seg, v_dashLen);
    bool on = m < v_dash.x || (m >= v_dash.x + v_dash.y && m < v_dash.x + v_dash.y + v_dash.z);
    if (!on) discard;
  }
  float d = length(v_p - v_a - ab * t);
  // Thinner than a pixel: full width, fainter
  float w = max(v_hw, 0.5);
  float a = clamp(w + 0.5 - d, 0.0, 1.0) * min(1.0, v_hw / 0.5);
  if (a <= 0.01) discard;
  o = vec4(v_color.rgb, v_color.a * a);
}`;

// texels: 0 fill + opacity, 1 outline + opacity, 2 size (css px), rank, outline width (css px), sprite extent (0: a circle);
// 3 sprite centre and half size in the atlas (uv)
const POINT_VS = `
in vec2 a_pos;
in uint a_fid;
out vec2 v_local;
out float v_r, v_ow, v_sprite;
out vec4 v_fill, v_line, v_uv;
${VIEW_GLSL}
${FETCH_GLSL}
uniform float u_dpr, u_maxRank, u_fade;
void main() {
  vec4 fill = feat(a_fid, ${POINT_TEXELS}u, 0u), line = feat(a_fid, ${POINT_TEXELS}u, 1u), shape = feat(a_fid, ${POINT_TEXELS}u, 2u);
  if (max(fill.a, line.a) * u_fade <= 0.0 || shape.y > u_maxRank) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  v_sprite = shape.w;
  v_uv = feat(a_fid, ${POINT_TEXELS}u, 3u);
  // A sprite covers its symbol's extent; a circle its radius and a pixel for smoothing
  float r = shape.w > 0.0 ? shape.x * shape.w * u_dpr : shape.x * u_dpr * 0.5;
  float half_ = shape.w > 0.0 ? r : r + 1.0;
  int k = gl_VertexID;
  vec2 c = vec2((k == 1 || k == 2 || k == 4) ? 1.0 : -1.0, (k == 2 || k == 4 || k == 5) ? 1.0 : -1.0);
  v_local = c * half_;
  v_r = r;
  v_ow = min(shape.z * u_dpr, r);
  v_fill = vec4(fill.rgb, fill.a * u_fade);
  v_line = vec4(line.rgb, line.a * u_fade);
  gl_Position = clip(toPx(a_pos) + v_local);
}`;
const POINT_FS = `
in vec2 v_local;
in float v_r, v_ow, v_sprite;
in vec4 v_fill, v_line, v_uv;
out vec4 o;
uniform sampler2D u_atlas;
uniform float u_fade;
void main() {
  if (v_sprite > 0.0) {
    vec2 uv = v_uv.xy + vec2(v_local.x, -v_local.y) / v_r * v_uv.zw;
    vec4 s = texture(u_atlas, uv);
    if (s.a <= 0.01) discard;
    o = vec4(s.rgb, s.a * u_fade);
    return;
  }
  float d = length(v_local);
  float cover = clamp(v_r + 0.5 - d, 0.0, 1.0);
  if (cover <= 0.0) discard;
  float ring = v_ow > 0.0 ? clamp(d - (v_r - v_ow) + 0.5, 0.0, 1.0) : 0.0;
  vec4 c = mix(v_fill, v_line, ring);
  o = vec4(c.rgb, c.a * cover);
}`;

export function createRenderer(canvas, world) {
  const gl = canvas.getContext("webgl2", { antialias: false, stencil: true, premultipliedAlpha: false });
  if (!gl) throw new Error("WebGL2 isn't available");
  const progs = {
    sea: program(gl, FULLSCREEN_VS, SEA_FS),
    tile: program(gl, TILE_VS, TILE_FS),
    fill: program(gl, FILL_VS, FILL_FS),
    line: program(gl, LINE_VS, LINE_FS),
    point: program(gl, POINT_VS, POINT_FS),
  };
  const empty = gl.createVertexArray();
  const stats = { drawCalls: 0, tilesDrawn: 0, gpuBytes: 0 };

  // ---- layers
  const layers = {};
  const attrib = (p, name, size, type, stride, offset, divisor, int = false) => {
    const loc = p.a(name);
    if (loc < 0) return;
    gl.enableVertexAttribArray(loc);
    if (int) gl.vertexAttribIPointer(loc, size, type, stride, offset);
    else gl.vertexAttribPointer(loc, size, type, false, stride, offset);
    gl.vertexAttribDivisor(loc, divisor);
  };
  for (const [name, d] of Object.entries(world.layers)) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const pos = buffer(gl, d.pos);
    const fid = buffer(gl, d.fid);
    stats.gpuBytes += d.pos.byteLength + d.fid.byteLength;
    const L = { ...d, vao };
    if (d.kind === "polygon") {
      const p = progs.fill;
      gl.bindBuffer(gl.ARRAY_BUFFER, pos);
      attrib(p, "a_pos", 2, gl.FLOAT, 0, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, fid);
      attrib(p, "a_fid", 1, gl.UNSIGNED_SHORT, 0, 0, 0, true);
      buffer(gl, d.idx, gl.ELEMENT_ARRAY_BUFFER);
      stats.gpuBytes += d.idx.byteLength;
      L.feat = new FeatureTexture(gl, d.features, FILL_TEXELS);
    } else if (d.kind === "line") {
      const p = progs.line;
      gl.bindBuffer(gl.ARRAY_BUFFER, pos);
      attrib(p, "a_p0", 2, gl.FLOAT, 8, 0, 1);
      attrib(p, "a_p1", 2, gl.FLOAT, 8, 8, 1);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer(gl, d.dist));
      attrib(p, "a_d0", 1, gl.FLOAT, 4, 0, 1);
      attrib(p, "a_d1", 1, gl.FLOAT, 4, 4, 1);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer(gl, d.nrm));
      attrib(p, "a_n0", 2, gl.FLOAT, 8, 0, 1);
      attrib(p, "a_n1", 2, gl.FLOAT, 8, 8, 1);
      stats.gpuBytes += d.nrm.byteLength;
      gl.bindBuffer(gl.ARRAY_BUFFER, fid);
      attrib(p, "a_fid", 1, gl.UNSIGNED_SHORT, 0, 0, 1, true);
      stats.gpuBytes += d.dist.byteLength;
      L.feat = new FeatureTexture(gl, d.features, 1);
      L.cls = new FeatureTexture(gl, d.classCount, STROKE_TEXELS);
    } else {
      const p = progs.point;
      gl.bindBuffer(gl.ARRAY_BUFFER, pos);
      attrib(p, "a_pos", 2, gl.FLOAT, 0, 0, 1);
      gl.bindBuffer(gl.ARRAY_BUFFER, fid);
      attrib(p, "a_fid", 1, gl.UNSIGNED_SHORT, 0, 0, 1, true);
      L.feat = new FeatureTexture(gl, d.features, POINT_TEXELS);
      L.atlas = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, L.atlas);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    }
    gl.bindVertexArray(null);
    layers[name] = L;
  }

  // ---- the distance field donuts read: each pixel's distance to the nearest country edge
  const field = { tex: gl.createTexture(), fb: gl.createFramebuffer(), w: 0, h: 0 };
  function drawField(view, px, dpr, dmax) {
    const w = canvas.width, h = canvas.height;
    // Its own unit: the line program reads units 1 and 2, and mustn't see the texture it draws into
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, field.tex);
    if (field.w !== w || field.h !== h) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.bindFramebuffer(gl.FRAMEBUFFER, field.fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, field.tex, 0);
      field.w = w; field.h = h;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, field.fb);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.blendEquation(gl.MAX);
    const p = progs.line;
    gl.useProgram(p.p);
    setView(p, view, px);
    gl.uniform1i(p.u.u_mode, 1);
    gl.uniform1f(p.u.u_dpr, dpr);
    gl.uniform1f(p.u.u_dmax, dmax);
    for (const name of ["countryedges", "coastline"]) {
      gl.bindVertexArray(layers[name].vao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, layers[name].vertices - 1);
      stats.drawCalls++;
    }
    gl.uniform1i(p.u.u_mode, 0);
    gl.blendEquation(gl.FUNC_ADD);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** A point layer's sprite atlas, from a canvas */
  function setAtlas(name, source) {
    const L = layers[name];
    gl.bindTexture(gl.TEXTURE_2D, L.atlas);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  // ---- relief tiles: loaded as needed, least recently used dropped past CACHE
  const CACHE = 600;
  const LOADING = 12;
  const tiles = new Map();   // "z/x/y" -> { tex, used } or { pending }
  let inFlight = 0;
  const queue = [];
  const relief = world.relief;
  const has = (z, x, y) => relief?.tiles[z]?.[y]?.[x] === "1";
  function load(key) {
    if (tiles.has(key)) return;
    tiles.set(key, { pending: true });
    queue.push(key);
    pump();
  }
  function pump() {
    while (inFlight < LOADING && queue.length) {
      const key = queue.pop();   // newest first: what the view wants now
      inFlight++;
      fetch(`${world.base}relief/${key}.webp`)
        .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(r.status))))
        .then((b) => createImageBitmap(b))
        .then((img) => {
          const tex = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          img.close();
          tiles.set(key, { tex, used: performance.now() });
          evict();
          renderer.onTile?.();
        })
        .catch(() => tiles.set(key, { failed: true }))
        .finally(() => { inFlight--; pump(); });
    }
  }
  function evict() {
    const loaded = [...tiles].filter(([, t]) => t.tex);
    if (loaded.length <= CACHE) return;
    loaded.sort((a, b) => a[1].used - b[1].used);
    for (const [key, t] of loaded.slice(0, loaded.length - CACHE)) {
      gl.deleteTexture(t.tex);
      tiles.delete(key);
    }
  }

  function setView(p, view, px) {
    gl.uniform2f(p.u.u_center, view.x, view.y);
    gl.uniform1f(p.u.u_px, px);
    gl.uniform2f(p.u.u_size, canvas.width, canvas.height);
    if (p.u.u_yMax) gl.uniform1f(p.u.u_yMax, world.yMax);
  }

  // The relief's gradient as a lookup texture, remade when it changes
  const ramp = { tex: gl.createTexture(), key: "" };
  function reliefRamp(cfg) {
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, ramp.tex);
    const key = JSON.stringify([cfg.colormap, cfg.reverseColormap]);
    if (key === ramp.key) return;
    ramp.key = key;
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, rampBytes(cfg.colormap, cfg.reverseColormap));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  function drawRelief(view, px, cfg) {
    if (!relief) return;
    const p = progs.tile;
    gl.useProgram(p.p);
    setView(p, view, px);
    gl.bindVertexArray(empty);
    reliefRamp(cfg);
    gl.uniform1i(p.u.u_ramp, 4);
    gl.uniform1f(p.u.u_bright, cfg.brightness);
    gl.uniform1f(p.u.u_contrast, cfg.contrast);
    gl.uniform1f(p.u.u_opacity, cfg.opacity);
    const multiply = cfg.blend === "multiply";
    gl.uniform1i(p.u.u_multiply, multiply ? 1 : 0);
    if (multiply) gl.blendFunc(gl.DST_COLOR, gl.ZERO);
    // The zoom whose tile pixels match the screen's
    const want = Math.log2((2 * world.xMax * px * (cfg.sharpness ?? 1)) / relief.tileSize);
    const z = Math.max(0, Math.min(relief.maxZoom, Math.ceil(want - 0.15)));
    const size = (2 * world.xMax) / 2 ** z;
    const halfW = canvas.width / 2 / px, halfH = canvas.height / 2 / px;
    const x0 = Math.max(0, Math.floor((view.x - halfW + world.xMax) / size));
    const x1 = Math.min(2 ** z - 1, Math.floor((view.x + halfW + world.xMax) / size));
    const y0 = Math.max(0, Math.floor((world.yMax - (view.y + halfH)) / size));
    const y1 = Math.min(relief.tiles[z].length - 1, Math.floor((world.yMax - (view.y - halfH)) / size));
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(p.u.u_tex, 0);
    const now = performance.now();
    stats.tilesDrawn = 0;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (!has(z, x, y)) continue;
        load(`${z}/${x}/${y}`);
        // This tile, or the nearest loaded tile above it
        for (let az = z; az >= 0; az--) {
          const k = 2 ** (z - az);
          const ax = Math.floor(x / k), ay = Math.floor(y / k);
          const t = tiles.get(`${az}/${ax}/${ay}`);
          if (!t?.tex) { if (az < z && has(az, ax, ay)) load(`${az}/${ax}/${ay}`); continue; }
          t.used = now;
          gl.bindTexture(gl.TEXTURE_2D, t.tex);
          gl.uniform4f(p.u.u_rect, -world.xMax + x * size, world.yMax - y * size, size, 0);
          gl.uniform4f(p.u.u_uv, (x - ax * k) / k, (y - ay * k) / k, 1 / k, 1 / k);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          stats.drawCalls++;
          stats.tilesDrawn++;
          break;
        }
      }
    }
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    stats.tileZoom = z;
  }

  // A polygon layer: the shifted fills (shadows) first, then the rest in place
  function drawFill(name, view, px, dpr, multiply) {
    const L = layers[name], p = progs.fill;
    gl.useProgram(p.p);
    setView(p, view, px);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, L.feat.tex);
    gl.uniform1i(p.u.u_feat, 1);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, field.tex);
    gl.uniform1i(p.u.u_edge, 3);
    gl.uniform1f(p.u.u_dmax, Math.max(1, L.donutMax ?? 0));   // css px, as the field was drawn
    gl.uniform1i(p.u.u_multiply, multiply ? 1 : 0);
    gl.uniform1f(p.u.u_dpr, dpr);
    if (multiply) gl.blendFunc(gl.DST_COLOR, gl.ZERO);
    gl.bindVertexArray(L.vao);
    for (const pass of L.shifted ? [1, 0] : [0]) {
      gl.uniform1i(p.u.u_pass, pass);
      gl.drawElements(gl.TRIANGLES, L.indices, gl.UNSIGNED_INT, 0);
      stats.drawCalls++;
    }
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }

  function drawPoints(name, view, px, dpr, { maxRank = 1e9, fade = 1 } = {}) {
    if (fade <= 0) return;
    const L = layers[name], p = progs.point;
    gl.useProgram(p.p);
    setView(p, view, px);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, L.feat.tex);
    gl.uniform1i(p.u.u_feat, 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, L.atlas);
    gl.uniform1i(p.u.u_atlas, 2);
    gl.uniform1f(p.u.u_dpr, dpr);
    gl.uniform1f(p.u.u_maxRank, maxRank);
    gl.uniform1f(p.u.u_fade, fade);
    gl.bindVertexArray(L.vao);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, L.features);
    stats.drawCalls++;
  }

  // Each stroke of the layer's classes, bottom first: one pass each
  function drawLines(name, view, px, dpr, { maxRank = 1e9, fade = 1 } = {}) {
    const L = layers[name];
    if (fade <= 0 || !L.strokes) return;
    const p = progs.line;
    gl.useProgram(p.p);
    setView(p, view, px);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, L.feat.tex);
    gl.uniform1i(p.u.u_feat, 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, L.cls.tex);
    gl.uniform1i(p.u.u_cls, 2);
    gl.uniform1f(p.u.u_dpr, dpr);
    gl.uniform1f(p.u.u_maxRank, maxRank);
    gl.uniform1f(p.u.u_fade, fade);
    gl.bindVertexArray(L.vao);
    // Each pixel once per pass: overlapping segments don't stack their opacity
    gl.enable(gl.STENCIL_TEST);
    gl.stencilFunc(gl.EQUAL, 0, 0xff);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR);
    for (let s = 0; s < L.strokes; s++) {
      gl.clear(gl.STENCIL_BUFFER_BIT);
      gl.uniform1i(p.u.u_stroke, s);
      // A waved stroke: each segment cut into pieces
      const pieces = L.waved?.[s] ? PIECES : 1;
      gl.uniform1i(p.u.u_pieces, pieces);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6 * pieces, L.vertices - 1);
      stats.drawCalls++;
    }
    gl.disable(gl.STENCIL_TEST);
  }

  function sea(view, px, cfg, dpr, edge) {
    const p = progs.sea;
    gl.useProgram(p.p);
    setView(p, view, px);
    gl.uniform3fv(p.u.u_ocean, rgb(cfg.oceanColor));
    gl.uniform3fv(p.u.u_back, rgb(cfg.backgroundColor));
    gl.uniform3fv(p.u.u_line, rgb(cfg.outlineColor));
    gl.uniform1f(p.u.u_lineWidth, cfg.outlineWidth * dpr);
    gl.uniform1i(p.u.u_edge, edge ? 1 : 0);
    gl.bindVertexArray(empty);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    stats.drawCalls++;
  }

  const renderer = {
    gl, layers, stats, tiles, setAtlas,
    /** draw everything: view { x, y, zoom }, scale in css px per unit, shown: layer id -> bool, gate: layer id -> { maxRank, fade } */
    draw(view, scale, cfg, shown, gate) {
      const dpr = devicePixelRatio || 1;
      const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      gl.viewport(0, 0, w, h);
      const px = scale * dpr;
      stats.drawCalls = 0;
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.blendEquation(gl.FUNC_ADD);
      sea(view, px, cfg, dpr, false);
      if (shown.land) drawFill("land", view, px, dpr, cfg.land.blend === "multiply");
      if (shown.relief) drawRelief(view, px, cfg.relief);
      if (shown.graticule) drawLines("graticule", view, px, dpr);
      if (shown.countries) {
        if (layers.countries.donutMax > 0) drawField(view, px, dpr, layers.countries.donutMax);
        drawFill("countries", view, px, dpr, cfg.countries.blend === "multiply");
        drawLines("countryedges", view, px, dpr);
        drawLines("coastline", view, px, dpr);
      }
      for (const id of ["states", "borders", "roads"]) if (shown[id]) drawLines(id, view, px, dpr, gate[id]);
      if (shown.cities) drawPoints("cities", view, px, dpr, gate.cities);
      sea(view, px, cfg, dpr, true);
    },
  };
  return renderer;
}
