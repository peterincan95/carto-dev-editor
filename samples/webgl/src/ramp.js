// Colour ramps from cmocean and Scientific colour maps (colormaps.js), read by
// id: "cmocean/thermal", "scm/batlow". Apps copy this file and colormaps.js
// (no dependencies, so builds never depend on the editor), and keep a ramp in
// config as two values, as the editor's Symbology mode writes them:
//
//   colormap: "scm/lajolla",
//   reverseColormap: false,
//
// A continuous layer adds the values at the ramp's two ends and a scale:
//
//   rampMin: 20000, rampMax: 20000000, scale: "log",   // linear, log or sqrt
//
//   rampAt(cfg.colormap, position(value, cfg), cfg.reverseColormap)  -> "#rrggbb"
//
// Discrete classes take evenly spaced colours: rampSteps(id, n, reverse).
import { COLORMAPS } from "./colormaps.js";

export { COLORMAPS };
export const RAMP_SCALES = ["linear", "log", "sqrt"];

const byId = new Map(COLORMAPS.map((m) => [m.id, m]));
const parsed = new Map();   // id -> [[r, g, b], ...]

/** The map for an id ({ id, name, library, type, stops }), or undefined */
export const colormap = (id) => byId.get(id);

/** A map's stops as [r, g, b] (0–255), low to high; an unknown id gives the first map's */
export function rampRgb(id, reverse = false) {
  const m = byId.get(id) ?? COLORMAPS[0];
  if (!parsed.has(m.id)) {
    const out = [];
    for (let i = 0; i < m.stops.length; i += 6) out.push([0, 2, 4].map((k) => parseInt(m.stops.slice(i + k, i + k + 2), 16)));
    parsed.set(m.id, out);
  }
  const rgb = parsed.get(m.id);
  return reverse ? rgb.slice().reverse() : rgb;
}

const hex = (rgb) => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;

/** The colour at t (0–1, clamped) as [r, g, b] */
export function rampRgbAt(id, t, reverse = false) {
  const rgb = rampRgb(id, reverse);
  const x = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0)) * (rgb.length - 1);
  const i = Math.min(Math.floor(x), rgb.length - 2), f = x - i;
  return [0, 1, 2].map((c) => rgb[i][c] * (1 - f) + rgb[i + 1][c] * f);
}

/** The colour at t (0–1) as "#rrggbb" */
export const rampAt = (id, t, reverse = false) => hex(rampRgbAt(id, t, reverse));

/** n colours for discrete classes, low to high: each class's centre on the ramp */
export const rampSteps = (id, n, reverse = false) => Array.from({ length: n }, (_, i) => rampAt(id, (i + 0.5) / n, reverse));

/** Where a value sits on the ramp (0–1, not clamped): { rampMin, rampMax, scale } */
export function position(value, { rampMin, rampMax, scale = "linear" }) {
  const f = scale === "log" ? (v) => Math.log10(Math.max(v, 1e-12)) : scale === "sqrt" ? (v) => Math.sqrt(Math.max(v, 0)) : (v) => v;
  const a = f(rampMin), b = f(rampMax);
  return b === a ? 0.5 : (f(value) - a) / (b - a);
}

/** The value at a position on the ramp: the inverse of position() */
export function valueAt(t, { rampMin, rampMax, scale = "linear" }) {
  if (scale === "log") return 10 ** (Math.log10(rampMin) + t * (Math.log10(rampMax) - Math.log10(rampMin)));
  if (scale === "sqrt") return (Math.sqrt(rampMin) + t * (Math.sqrt(rampMax) - Math.sqrt(rampMin))) ** 2;
  return rampMin + t * (rampMax - rampMin);
}

/** n stops along a continuous ramp, evenly spaced in its scale: [{ value, color }] (ArcGIS colour visual variables) */
export function rampStops(cfg, n = 8) {
  return Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1);
    return { value: valueAt(t, cfg), color: rampAt(cfg.colormap, t, cfg.reverseColormap) };
  });
}

/** A CSS gradient of a ramp (n hard steps when given) */
export function rampCss(id, reverse = false, steps = 0) {
  if (steps > 0) {
    const c = rampSteps(id, steps, reverse);
    return `linear-gradient(to right, ${c.map((x, i) => `${x} ${(i / steps) * 100}% ${((i + 1) / steps) * 100}%`).join(", ")})`;
  }
  const rgb = rampRgb(id, reverse);
  const pick = Array.from({ length: 16 }, (_, i) => hex(rgb[Math.round((i / 15) * (rgb.length - 1))]));
  return `linear-gradient(to right, ${pick.join(", ")})`;
}

/** A ramp as RGBA bytes, width px by 1 (a lookup texture for WebGL, or a raster's colour table) */
export function rampBytes(id, reverse = false, width = 256) {
  const out = new Uint8Array(width * 4);
  for (let i = 0; i < width; i++) {
    const [r, g, b] = rampRgbAt(id, i / (width - 1), reverse);
    out.set([r, g, b, 255], i * 4);
  }
  return out;
}
