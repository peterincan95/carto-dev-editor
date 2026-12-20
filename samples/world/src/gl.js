// Small WebGL2 helpers.
export function program(gl, vs, fs) {
  const shader = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, `#version 300 es\nprecision highp float;\nprecision highp int;\n${src}`);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`${gl.getShaderInfoLog(s)}\n${src}`);
    return s;
  };
  const p = gl.createProgram();
  gl.attachShader(p, shader(gl.VERTEX_SHADER, vs));
  gl.attachShader(p, shader(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const uniforms = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) {
    const { name } = gl.getActiveUniform(p, i);
    uniforms[name.replace(/\[0\]$/, "")] = gl.getUniformLocation(p, name);
  }
  return { p, u: uniforms, a: (name) => gl.getAttribLocation(p, name) };
}

export function buffer(gl, data, target = gl.ARRAY_BUFFER) {
  const b = gl.createBuffer();
  gl.bindBuffer(target, b);
  gl.bufferData(target, data, gl.STATIC_DRAW);
  return b;
}

/** "#rrggbb" -> [r, g, b], 0–1 */
export const rgb = (hex) => {
  const n = parseInt(String(hex).slice(1), 16);
  return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
};

// Per-feature values for the shaders: `per` RGBA float texels for each feature, in rows of WIDTH
export const WIDTH = 2048;
export class FeatureTexture {
  constructor(gl, count, per) {
    this.gl = gl;
    this.per = per;
    this.rows = Math.max(1, Math.ceil((count * per) / WIDTH));
    this.data = new Float32Array(WIDTH * this.rows * 4);
    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, WIDTH, this.rows);
  }
  set(feature, texel, a, b, c, d) {
    const i = (feature * this.per + texel) * 4;
    this.data[i] = a; this.data[i + 1] = b; this.data[i + 2] = c; this.data[i + 3] = d;
  }
  upload() {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, WIDTH, this.rows, gl.RGBA, gl.FLOAT, this.data);
  }
}

// GLSL: a feature's texel
export const FETCH_GLSL = `
uniform highp sampler2D u_feat;
vec4 feat(uint id, uint per, uint k) {
  uint i = id * per + k;
  return texelFetch(u_feat, ivec2(int(i % ${WIDTH}u), int(i / ${WIDTH}u)), 0);
}`;
