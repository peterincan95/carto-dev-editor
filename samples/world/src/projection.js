// Equal Earth (Šavrič, Patterson & Jenny, 2018), on a unit sphere, y up.
// The same as scripts/build-world-data.py, which projected the data.
export const A1 = 1.340264, A2 = -0.081106, A3 = 0.000893, A4 = 0.003796;
export const M = Math.sqrt(3) / 2;
const THETA_MAX = Math.asin(M);
const rad = Math.PI / 180;

/** [x, y] for a longitude and latitude in degrees */
export function forward(lon, lat) {
  const th = Math.asin(M * Math.sin(lat * rad));
  const t2 = th * th, t6 = t2 ** 3;
  return [
    (lon * rad * Math.cos(th)) / (M * (A1 + 3 * A2 * t2 + t6 * (7 * A3 + 9 * A4 * t2))),
    th * (A1 + A2 * t2 + t6 * (A3 + A4 * t2)),
  ];
}

/** [lon, lat] in degrees for a point, clamped to the globe */
export function inverse(x, y) {
  let th = Math.max(-THETA_MAX, Math.min(THETA_MAX, y / A1));
  for (let i = 0; i < 8; i++) {
    const t2 = th * th, t6 = t2 ** 3;
    const f = th * (A1 + A2 * t2 + t6 * (A3 + A4 * t2)) - y;
    th = Math.max(-THETA_MAX, Math.min(THETA_MAX, th - f / (A1 + 3 * A2 * t2 + t6 * (7 * A3 + 9 * A4 * t2))));
  }
  const t2 = th * th, t6 = t2 ** 3;
  const lam = (M * x * (A1 + 3 * A2 * t2 + t6 * (7 * A3 + 9 * A4 * t2))) / Math.cos(th);
  return [Math.max(-180, Math.min(180, lam / rad)), Math.asin(Math.sin(th) / M) / rad];
}

// The GLSL for the globe's edge: how far inside it a point is, in projected units (negative outside)
export const EDGE_GLSL = `
const float A1 = ${A1}, A2 = ${A2}, A3 = ${A3}, A4 = ${A4}, EE_M = ${M};
uniform float u_yMax;
float insideBy(vec2 p) {
  float th = clamp(p.y / A1, -1.0471976, 1.0471976);
  for (int i = 0; i < 5; i++) {
    float t2 = th * th, t6 = t2 * t2 * t2;
    th = clamp(th - (th * (A1 + A2 * t2 + t6 * (A3 + A4 * t2)) - p.y) / (A1 + 3.0 * A2 * t2 + t6 * (7.0 * A3 + 9.0 * A4 * t2)), -1.0471976, 1.0471976);
  }
  float t2 = th * th, t6 = t2 * t2 * t2;
  float xEdge = 3.14159265 * cos(th) / (EE_M * (A1 + 3.0 * A2 * t2 + t6 * (7.0 * A3 + 9.0 * A4 * t2)));
  return min(xEdge - abs(p.x), u_yMax - abs(p.y));
}`;
