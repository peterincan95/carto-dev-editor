// The WebGL2 renderer: ocean, relief tiles, country fills, lines and points,
// all in Equal Earth units. Each layer's per-feature look (colour, opacity,
// width, size) is in a float texture the shaders read by feature index
// (FeatureTexture), so a change in Symbology re-uploads one texture rather
// than any geometry. Lines are drawn one quad per segment with round ends;
// a stencil keeps each layer's pixels from being drawn twice where its
// segments overlap, so translucent lines stay even.
import { program, buffer, rgb, FeatureTexture, FETCH_GLSL } from "./gl.js";
import { EDGE_GLSL } from "./projection.js";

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
uniform vec3 u_shadow, u_high;
uniform float u_bright, u_contrast, u_opacity;
uniform int u_multiply;
void main() {
  if (insideBy(v_world) < 0.0) discard;
  float g = clamp((texture(u_tex, v_uv).r - 0.5) * u_contrast + 0.5 + u_bright, 0.0, 1.0);
  vec3 c = mix(u_shadow, u_high, g);
  o = u_multiply == 1 ? vec4(mix(vec3(1.0), c, u_opacity), 1.0) : vec4(c, u_opacity);
}`;

const FILL_VS = `
in vec2 a_pos;
in uint a_fid;
out vec4 v_color;
${VIEW_GLSL}
${FETCH_GLSL}
void main() {
  v_color = feat(a_fid, 1u, 0u);
  gl_Position = clip(toPx(a_pos));
}`;
const FILL_FS = `
in vec4 v_color;
out vec4 o;
uniform int u_multiply;
void main() {
  if (v_color.a <= 0.0) discard;
  o = u_multiply == 1 ? vec4(mix(vec3(1.0), v_color.rgb, v_color.a), 1.0) : v_color;
}`;

// texels: 0 colour + opacity, 1 width (css px), rank
const LINE_VS = `
in vec2 a_p0;
in vec2 a_p1;
in uint a_fid;
out vec2 v_p, v_a, v_b;
out float v_hw;
out vec4 v_color;
${VIEW_GLSL}
${FETCH_GLSL}
uniform float u_dpr, u_maxRank, u_fade;
void main() {
  vec4 color = feat(a_fid, 2u, 0u);
  vec4 shape = feat(a_fid, 2u, 1u);
  // A line break (a far-off vertex), a hidden feature, or one past the rank shown: nothing
  if (abs(a_p0.x) > 100.0 || abs(a_p1.x) > 100.0 || color.a * u_fade <= 0.0 || shape.y > u_maxRank) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec2 s0 = toPx(a_p0), s1 = toPx(a_p1);
  float hw = shape.x * u_dpr * 0.5;
  float r = hw + 1.0;
  vec2 d = s1 - s0;
  float len = length(d);
  vec2 dir = len > 1e-6 ? d / len : vec2(1.0, 0.0);
  vec2 n = vec2(-dir.y, dir.x);
  int k = gl_VertexID;
  float along = (k == 1 || k == 2 || k == 4) ? 1.0 : 0.0;
  float side = (k == 2 || k == 4 || k == 5) ? 1.0 : -1.0;
  vec2 p = (along > 0.5 ? s1 + dir * r : s0 - dir * r) + n * side * r;
  v_p = p; v_a = s0; v_b = s1; v_hw = hw;
  v_color = vec4(color.rgb, color.a * u_fade);
  gl_Position = clip(p);
}`;
const LINE_FS = `
in vec2 v_p, v_a, v_b;
in float v_hw;
in vec4 v_color;
out vec4 o;
void main() {
  vec2 ab = v_b - v_a;
  float t = clamp(dot(v_p - v_a, ab) / max(dot(ab, ab), 1e-9), 0.0, 1.0);
  float d = length(v_p - v_a - ab * t);
  // Thinner than a pixel: full width, fainter
  float w = max(v_hw, 0.5);
  float a = clamp(w + 0.5 - d, 0.0, 1.0) * min(1.0, v_hw / 0.5);
  if (a <= 0.01) discard;
  o = vec4(v_color.rgb, v_color.a * a);
}`;

// texels: 0 fill + opacity, 1 outline + opacity, 2 size (css px), rank, outline width (css px)
const POINT_VS = `
in vec2 a_pos;
in uint a_fid;
out vec2 v_local;
out float v_r, v_ow;
out vec4 v_fill, v_line;
${VIEW_GLSL}
${FETCH_GLSL}
uniform float u_dpr, u_maxRank, u_fade;
void main() {
  vec4 fill = feat(a_fid, 3u, 0u), line = feat(a_fid, 3u, 1u), shape = feat(a_fid, 3u, 2u);
  if (max(fill.a, line.a) * u_fade <= 0.0 || shape.y > u_maxRank) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float r = shape.x * u_dpr * 0.5;
  int k = gl_VertexID;
  vec2 c = vec2((k == 1 || k == 2 || k == 4) ? 1.0 : -1.0, (k == 2 || k == 4 || k == 5) ? 1.0 : -1.0);
  v_local = c * (r + 1.0);
  v_r = r;
  v_ow = min(shape.z * u_dpr, r);
  v_fill = vec4(fill.rgb, fill.a * u_fade);
  v_line = vec4(line.rgb, line.a * u_fade);
  gl_Position = clip(toPx(a_pos) + v_local);
}`;
const POINT_FS = `
in vec2 v_local;
in float v_r, v_ow;
in vec4 v_fill, v_line;
out vec4 o;
void main() {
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
      gl.enableVertexAttribArray(p.a("a_pos"));
      gl.vertexAttribPointer(p.a("a_pos"), 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, fid);
      gl.enableVertexAttribArray(p.a("a_fid"));
      gl.vertexAttribIPointer(p.a("a_fid"), 1, gl.UNSIGNED_SHORT, 0, 0);
      buffer(gl, d.idx, gl.ELEMENT_ARRAY_BUFFER);
      stats.gpuBytes += d.idx.byteLength;
      L.feat = new FeatureTexture(gl, d.features, 1);
    } else if (d.kind === "line") {
      const p = progs.line;
      gl.bindBuffer(gl.ARRAY_BUFFER, pos);
      for (const [a, off] of [["a_p0", 0], ["a_p1", 8]]) {
        gl.enableVertexAttribArray(p.a(a));
        gl.vertexAttribPointer(p.a(a), 2, gl.FLOAT, false, 8, off);
        gl.vertexAttribDivisor(p.a(a), 1);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, fid);
      gl.enableVertexAttribArray(p.a("a_fid"));
      gl.vertexAttribIPointer(p.a("a_fid"), 1, gl.UNSIGNED_SHORT, 0, 0);
      gl.vertexAttribDivisor(p.a("a_fid"), 1);
      L.feat = new FeatureTexture(gl, d.features, 2);
    } else {
      const p = progs.point;
      gl.bindBuffer(gl.ARRAY_BUFFER, pos);
      gl.enableVertexAttribArray(p.a("a_pos"));
      gl.vertexAttribPointer(p.a("a_pos"), 2, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(p.a("a_pos"), 1);
      gl.bindBuffer(gl.ARRAY_BUFFER, fid);
      gl.enableVertexAttribArray(p.a("a_fid"));
      gl.vertexAttribIPointer(p.a("a_fid"), 1, gl.UNSIGNED_SHORT, 0, 0);
      gl.vertexAttribDivisor(p.a("a_fid"), 1);
      L.feat = new FeatureTexture(gl, d.features, 3);
    }
    gl.bindVertexArray(null);
    layers[name] = L;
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

  function drawRelief(view, px, cfg, dpr) {
    if (!relief) return;
    const p = progs.tile;
    gl.useProgram(p.p);
    setView(p, view, px);
    gl.bindVertexArray(empty);
    gl.uniform3fv(p.u.u_shadow, rgb(cfg.shadowColor));
    gl.uniform3fv(p.u.u_high, rgb(cfg.highlightColor));
    gl.uniform1f(p.u.u_bright, cfg.brightness);
    gl.uniform1f(p.u.u_contrast, cfg.contrast);
    gl.uniform1f(p.u.u_opacity, cfg.opacity);
    const multiply = cfg.blend === "multiply";
    gl.uniform1i(p.u.u_multiply, multiply ? 1 : 0);
    if (multiply) gl.blendFunc(gl.DST_COLOR, gl.ZERO);
    else gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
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

  function drawFill(name, view, px, multiply) {
    const L = layers[name], p = progs.fill;
    gl.useProgram(p.p);
    setView(p, view, px);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, L.feat.tex);
    gl.uniform1i(p.u.u_feat, 1);
    gl.uniform1i(p.u.u_multiply, multiply ? 1 : 0);
    if (multiply) gl.blendFunc(gl.DST_COLOR, gl.ZERO);
    gl.bindVertexArray(L.vao);
    gl.drawElements(gl.TRIANGLES, L.indices, gl.UNSIGNED_INT, 0);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    stats.drawCalls++;
  }

  function drawInstanced(name, prog, count, view, px, dpr, { maxRank = 1e9, fade = 1 } = {}) {
    const L = layers[name], p = progs[prog];
    gl.useProgram(p.p);
    setView(p, view, px);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, L.feat.tex);
    gl.uniform1i(p.u.u_feat, 1);
    gl.uniform1f(p.u.u_dpr, dpr);
    gl.uniform1f(p.u.u_maxRank, maxRank);
    gl.uniform1f(p.u.u_fade, fade);
    gl.bindVertexArray(L.vao);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, count);
    stats.drawCalls++;
  }

  function drawLines(name, view, px, dpr, opts) {
    if (opts.fade <= 0) return;
    // Each pixel once per layer: overlapping segments don't stack their opacity
    gl.enable(gl.STENCIL_TEST);
    gl.clear(gl.STENCIL_BUFFER_BIT);
    gl.stencilFunc(gl.EQUAL, 0, 0xff);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR);
    drawInstanced(name, "line", layers[name].vertices - 1, view, px, dpr, opts);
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
    gl, layers, stats, tiles,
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
      if (shown.relief) drawRelief(view, px, cfg.relief, dpr);
      if (shown.countries) {
        drawFill("countries", view, px, cfg.countries.blend === "multiply");
        drawLines("coastline", view, px, dpr, { fade: 1 });
      }
      for (const id of ["states", "borders", "roads"]) if (shown[id]) drawLines(id, view, px, dpr, gate[id]);
      if (shown.cities && gate.cities.fade > 0) drawInstanced("cities", "point", layers.cities.features, view, px, dpr, gate.cities);
      sea(view, px, cfg, dpr, true);
    },
  };
  return renderer;
}
