// Copied from carto-dev-editor (src/shared/effects.js). Symbol effects: a stack on a layered symbol (symbol.js), applied in order.
// No dependencies, so apps copy this file beside symbol.js.
//
//   symbol: {
//     layers: [...],
//     effects: [
//       { type: "wave", period: 40, amplitude: 3, seed: 7 },
//       { type: "shadow", color: "#000000", opacity: 0.35, offsetX: 2, offsetY: -2, enabled: false },
//     ],
//   }
//
// An effect type says which geometries it's for, its settings (field
// definitions, as Symbology's props) and the few that matter most (main,
// shown in the Symbology panel as well as the symbol window). Built-in types
// are below; a project's own types come from its effects module (the plugin's
// `effects` option, made by the editor's "Create new effect") and are passed
// in once at startup:
//
//   import { EFFECTS } from "./effects-module.js";
//   registerEffects(EFFECTS);
//
// A type is built from primitives (ops), each taking numbers or "$setting":
//   copy    { place: "below" | "above", of?: "all" | "originals" | "strokes" | "fills", color?, opacity?, count?, fade?, ops? }
//                                            copies of the layers so far (originals: not those earlier copies
//                                            made), with their own ops, then recoloured and faded (opacity
//                                            multiplies); count copies (1–12),
//                                            each further one fainter by fade (0–1: the last at 1 − fade of
//                                            the first), the first nearest the originals
//   move    { dx, dy }                       px, up is +
//   grow    { width }                        px outward: markers get bigger, line strokes wider,
//                                            polygon fills and outlines spread out from the shape
//   outline { width }                        layers become outlines that wide: markers lose their fill
//                                            (drawn as a stroke), fills become strokes along the edge (opaque)
//   wave    { amplitude, period, seed, shape: "random" | "sine" }  strokes; px along and across the line
//   donut   { width, softness, interior }    fills: a band inside the outline (px), its inner edge faded by
//                                            softness (0–1), the inside filled at interior (0–1) of the opacity
//   opacity { factor }                       multiplies every layer's opacity
// Inside a counted copy, a number argument may also step from copy to copy:
// { from, each } (copy k of n: from + each × k) or { from, to } (from + (to −
// from) × (k − 1) / (n − 1): from on the first copy, to on the last), each part
// a number or "$setting".
// A type written as code instead supplies expand(layers, settings, { geometry })
// -> layers (the shapes below); its drawing must be one the app's renderer knows.
//
// applyEffects(symbol) turns a symbol into plain layers, top first: markers
// get shiftX / shiftY and grow (px, unscaled by the class's size), strokes and fills
// get fx: [{ op: "move" | "wave" | "donut" | "grow", ... }] in the order applied
// (grow on a polygon's fills and outlines; a line stroke's grow is in its width).
// symbol.js does this before drawing, so toCIM, toSVG, drawMarkers,
// fillPolygon, strokeLayers and fillLayers all draw effects.

const num = (v, d) => (Number.isFinite(v) ? v : d);
const clone = (v) => JSON.parse(JSON.stringify(v));

/** The primitives, with the arguments each takes and what it applies to */
export const PRIMITIVES = {
  copy: { args: { place: ["below", "above"], of: ["all", "originals", "strokes", "fills"], color: "color", opacity: "number", count: "number", fade: "number" }, nested: true },
  move: { args: { dx: "number", dy: "number" } },
  grow: { args: { width: "number" } },
  outline: { args: { width: "number" } },
  wave: { args: { amplitude: "number", period: "number", seed: "number", shape: ["random", "sine"] }, geometry: ["line", "polygon"] },
  donut: { args: { width: "number", softness: "number", interior: "number" }, geometry: ["polygon"] },
  opacity: { args: { factor: "number" } },
};

/** Built-in effect types */
export const BUILT_IN = {
  shadow: {
    label: "Drop shadow",
    geometry: ["point", "line", "polygon"],
    params: {
      color: { type: "color", default: "#000000" },
      opacity: { type: "opacity", default: 0.35 },
      offsetX: { type: "number", min: -20, max: 20, step: 0.5, unit: "px", default: 1.5 },
      offsetY: { type: "number", min: -20, max: 20, step: 0.5, unit: "px", default: -1.5 },
    },
    main: ["opacity", "offsetX", "offsetY"],
    ops: [{ op: "copy", place: "below", color: "$color", opacity: "$opacity", ops: [{ op: "move", dx: "$offsetX", dy: "$offsetY" }] }],
  },
  wave: {
    label: "Wave",
    geometry: ["line"],
    params: {
      period: { type: "number", min: 4, max: 200, step: 1, unit: "px", default: 40 },
      amplitude: { type: "number", min: 0, max: 20, step: 0.25, unit: "px", default: 3 },
      seed: { type: "number", min: 0, max: 999, step: 1, default: 1 },
      shape: { type: "select", options: ["random", "sine"], default: "random" },
    },
    main: ["period", "amplitude", "seed"],
    ops: [{ op: "wave", amplitude: "$amplitude", period: "$period", seed: "$seed", shape: "$shape" }],
  },
  donut: {
    label: "Donut",
    geometry: ["polygon"],
    params: {
      width: { type: "number", min: 0.5, max: 40, step: 0.5, unit: "px", default: 8 },
      softness: { type: "number", min: 0, max: 1, step: 0.05, default: 0.7 },
      interior: { type: "opacity", default: 0.25 },
    },
    main: ["width", "softness", "interior"],
    ops: [{ op: "donut", width: "$width", softness: "$softness", interior: "$interior" }],
  },
  halo: {
    label: "Halo",
    geometry: ["point", "line", "polygon"],
    params: {
      color: { type: "color", default: "#ffffff" },
      width: { type: "number", min: 0.25, max: 20, step: 0.25, unit: "px", default: 2 },
      opacity: { type: "opacity", default: 0.9 },
    },
    main: ["color", "width", "opacity"],
    ops: [{ op: "copy", place: "below", color: "$color", opacity: "$opacity", ops: [{ op: "grow", width: "$width" }] }],
  },
  glow: {
    label: "Glow",
    geometry: ["point", "line", "polygon"],
    params: {
      color: { type: "color", default: "#ffffff" },
      width: { type: "number", min: 1, max: 40, step: 0.5, unit: "px", default: 8 },
      opacity: { type: "opacity", default: 0.8 },
    },
    main: ["color", "width", "opacity"],
    // Bands, widest at the back, fading outward
    ops: [{ op: "copy", place: "below", color: "$color", opacity: "$opacity", count: 6, fade: 0.85, ops: [
      { op: "opacity", factor: 0.35 },
      { op: "grow", width: { from: 1, to: "$width" } },
    ] }],
  },
  rings: {
    label: "Ripple rings",
    geometry: ["point"],
    params: {
      count: { type: "number", min: 1, max: 8, step: 1, default: 3 },
      spacing: { type: "number", min: 1, max: 20, step: 0.5, unit: "px", default: 4 },
      width: { type: "number", min: 0.25, max: 4, step: 0.25, unit: "px", default: 1 },
      fade: { type: "number", min: 0, max: 1, step: 0.05, default: 0.7 },
    },
    main: ["count", "spacing", "width"],
    ops: [{ op: "copy", place: "below", count: "$count", fade: "$fade", ops: [
      { op: "outline", width: "$width" },
      { op: "grow", width: { from: 0, each: "$spacing" } },
    ] }],
  },
  stack: {
    label: "Stack",
    geometry: ["point"],
    params: {
      count: { type: "number", min: 1, max: 5, step: 1, default: 2 },
      offsetX: { type: "number", min: -10, max: 10, step: 0.5, unit: "px", default: 2 },
      offsetY: { type: "number", min: -10, max: 10, step: 0.5, unit: "px", default: 2 },
      fade: { type: "number", min: 0, max: 1, step: 0.05, default: 0.4 },
    },
    main: ["count", "offsetX", "offsetY"],
    ops: [{ op: "copy", place: "below", count: "$count", fade: "$fade", ops: [
      { op: "move", dx: { from: 0, each: "$offsetX" }, dy: { from: 0, each: "$offsetY" } },
    ] }],
  },
  sketch: {
    label: "Sketch",
    geometry: ["line", "polygon"],
    params: {
      count: { type: "number", min: 1, max: 5, step: 1, default: 2 },
      amplitude: { type: "number", min: 0, max: 6, step: 0.25, unit: "px", default: 1 },
      period: { type: "number", min: 4, max: 100, step: 1, unit: "px", default: 18 },
      seed: { type: "number", min: 0, max: 999, step: 1, default: 1 },
      opacity: { type: "opacity", default: 0.7 },
    },
    main: ["count", "amplitude", "period"],
    // Every stroke wavy, then more strokes over it, each with a wave of its own
    ops: [
      { op: "wave", amplitude: "$amplitude", period: "$period", seed: "$seed", shape: "random" },
      { op: "copy", place: "above", of: "strokes", count: "$count", opacity: "$opacity", ops: [
        { op: "wave", amplitude: "$amplitude", period: "$period", seed: { from: "$seed", each: 37 }, shape: "random" },
      ] },
    ],
  },
  waterlines: {
    label: "Water lines",
    geometry: ["polygon"],
    params: {
      color: { type: "color", default: "#4f7593" },
      count: { type: "number", min: 1, max: 8, step: 1, default: 4 },
      spacing: { type: "number", min: 1, max: 20, step: 0.5, unit: "px", default: 4 },
      width: { type: "number", min: 0.25, max: 4, step: 0.25, unit: "px", default: 0.75 },
      opacity: { type: "opacity", default: 1 },
      fade: { type: "number", min: 0, max: 1, step: 0.05, default: 0.8 },
    },
    main: ["count", "spacing", "fade"],
    ops: [{ op: "copy", place: "below", of: "fills", color: "$color", opacity: "$opacity", count: "$count", fade: "$fade", ops: [
      { op: "outline", width: "$width" },
      { op: "grow", width: { from: 0, each: "$spacing" } },
    ] }],
  },
  cutout: {
    label: "Paper cutout",
    geometry: ["polygon"],
    params: {
      depth: { type: "number", min: 1, max: 6, step: 1, default: 3 },
      offsetX: { type: "number", min: -4, max: 4, step: 0.25, unit: "px", default: 0.5 },
      offsetY: { type: "number", min: -4, max: 4, step: 0.25, unit: "px", default: -1 },
      color: { type: "color", default: "#000000" },
      opacity: { type: "opacity", default: 0.3 },
      highlight: { type: "opacity", default: 0.5 },
    },
    main: ["depth", "opacity", "highlight"],
    ops: [
      // A light edge just inside the outline, then sheets underneath, each a step further down
      { op: "copy", place: "above", of: "fills", color: "#ffffff", opacity: "$highlight", ops: [{ op: "donut", width: 1.5, softness: 0.6, interior: 0 }] },
      { op: "copy", place: "below", of: "originals", color: "$color", opacity: "$opacity", count: "$depth", fade: 0.5, ops: [
        { op: "move", dx: { from: 0, each: "$offsetX" }, dy: { from: 0, each: "$offsetY" } },
      ] },
    ],
  },
};

let registered = [];
/** The project's own effect types (objects of id -> type), kept by reference so later additions show */
export function registerEffects(...sets) {
  registered = sets.filter((s) => s && typeof s === "object");
}
/** Every effect type: id -> type (the project's after the built-in ones) */
export function effectTypes() {
  return Object.assign({}, BUILT_IN, ...registered);
}
export const effectType = (id) => registered.reduceRight((found, s) => found ?? s[id], undefined) ?? BUILT_IN[id] ?? null;

/** The effect types for a geometry, as [id, type] */
export const effectTypesFor = (geometry) => Object.entries(effectTypes()).filter(([, t]) => !t.geometry || t.geometry.includes(geometry));

/** A new effect of a type, with its default settings */
export function newEffect(id) {
  const t = effectType(id);
  const e = { type: id };
  for (const [k, p] of Object.entries(t?.params ?? {})) if (p.default !== undefined) e[k] = clone(p.default);
  return e;
}

/** An effect's settings with the type's defaults filled in */
export function settingsOf(effect) {
  const t = effectType(effect?.type);
  const out = {};
  for (const [k, p] of Object.entries(t?.params ?? {})) out[k] = effect[k] ?? p.default;
  return out;
}

// ---------------------------------------------------------------- applying

const kind = (l) => l.type ?? "marker";
// An argument's value: a literal, "$setting", or (in a counted copy, k of n) a step
const arg = (v, s, st) => {
  if (typeof v === "string" && v.startsWith("$")) return s[v.slice(1)];
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const from = num(+arg(v.from, s), 0);
    const k = st?.k ?? 1, n = st?.n ?? 1;
    if (v.each !== undefined) return from + num(+arg(v.each, s), 0) * k;
    if (v.to !== undefined) return n > 1 ? from + (num(+arg(v.to, s), from) - from) * ((k - 1) / (n - 1)) : from;
    return from;
  }
  return v;
};
const MAX_LAYERS = 300;   // most layers effects may make

function recolor(l, color) {
  if (kind(l) === "marker") {
    if (l.fill || l.classColor === "fill" || l.classColor === "both") l.fill = color;
    if (l.stroke || l.classColor === "stroke" || l.classColor === "both") l.stroke = color;
  } else { l.color = color; delete l.gradient; }   // one colour: no gradient
  delete l.classColor;
}
function fade(l, f) {
  if (kind(l) === "marker") {
    l.fillOpacity = (l.fillOpacity ?? 1) * f;
    l.strokeOpacity = (l.strokeOpacity ?? 1) * f;
  } else l.opacity = (l.opacity ?? 1) * f;
}
const addFx = (l, fx) => { l.fx = [...(l.fx ?? []), fx]; };

// The geometry layers are for, when it isn't given
const geometryOf = (layers) => (layers.some((l) => l.type === "fill") ? "polygon" : layers.length && layers.every((l) => l.type === "stroke") ? "line" : "point");
const OF = {
  all: () => true,
  originals: (l) => !l.copy,
  strokes: (l) => l.type === "stroke",
  fills: (l) => l.type === "fill",
};

// One op on a list of layers (top first), with an effect's settings. st: this
// copy's place in a counted copy ({ k, n }); geometry: the symbol's.
function runOp(layers, op, s, depth = 0, st = null, geometry = geometryOf(layers)) {
  const a = (k, d) => num(+arg(op[k], s, st), d);
  switch (op.op) {
    case "copy": {
      if (depth > 3) return layers;
      const from = layers.filter(OF[arg(op.of, s)] ?? OF.all);
      if (!from.length) return layers;
      const n = Math.max(1, Math.min(12, Math.round(a("count", 1))));
      const fadeBy = Math.max(0, Math.min(1, a("fade", 0)));
      const color = arg(op.color, s);
      const made = [];
      for (let k = 1; k <= n && layers.length + made.length < MAX_LAYERS; k++) {
        let copies = clone(from);
        copies.forEach((l) => { l.copy = true; });
        // Their own ops first, so an outline's colour and opacity are the copy's too
        for (const o of op.ops ?? []) copies = runOp(copies, o, s, depth + 1, { k, n }, geometry);
        if (typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color)) copies.forEach((l) => recolor(l, color));
        const f = (op.opacity !== undefined ? Math.max(0, a("opacity", 1)) : 1) * (n > 1 ? 1 - (fadeBy * (k - 1)) / (n - 1) : 1);
        if (f !== 1) copies.forEach((l) => fade(l, f));
        made.push(copies);
      }
      // The first copy nearest the originals
      return arg(op.place, s) === "above" ? [...made.reverse().flat(), ...layers] : [...layers, ...made.flat()];
    }
    case "move": {
      const dx = a("dx", 0), dy = a("dy", 0);
      for (const l of layers) {
        if (kind(l) === "marker") { l.shiftX = (l.shiftX ?? 0) + dx; l.shiftY = (l.shiftY ?? 0) + dy; }
        else addFx(l, { op: "move", dx, dy });
      }
      return layers;
    }
    case "grow": {
      const w = Math.max(0, a("width", 0));
      if (!w) return layers;
      for (const l of layers) {
        if (kind(l) === "marker") l.grow = (l.grow ?? 0) + w;
        else if (l.type === "stroke" && geometry !== "polygon") l.width = (l.width ?? 1) + 2 * w;
        else addFx(l, { op: "grow", width: w });
      }
      return layers;
    }
    case "outline": {
      const w = Math.max(0, a("width", 1));
      return layers.map((l) => {
        if (kind(l) === "marker") {
          const filled = l.fill || l.classColor === "fill" || l.classColor === "both";
          if (filled) {
            l.stroke = l.fill ?? l.stroke;
            l.strokeOpacity = l.fillOpacity ?? 1;
            if (l.classColor) l.classColor = "stroke";
          }
          l.fill = null;
          l.strokeWidth = w;
          return l;
        }
        if (l.type === "fill") {
          // An edge is drawn solid, however see-through the fill
          const { hatch, gradient, ...rest } = l;
          return { ...rest, type: "stroke", width: w, opacity: 1, fx: (l.fx ?? []).filter((f) => f.op !== "donut") };
        }
        l.width = w;
        return l;
      });
    }
    case "wave": {
      const w = { op: "wave", amplitude: a("amplitude", 3), period: Math.max(1, a("period", 40)), seed: a("seed", 1), shape: arg(op.shape, s) === "sine" ? "sine" : "random" };
      for (const l of layers) if (l.type === "stroke") addFx(l, { ...w });
      return layers;
    }
    case "donut": {
      const width = Math.max(0, a("width", 8)), softness = Math.max(0, Math.min(1, a("softness", 0)));
      const interior = Math.max(0, Math.min(1, a("interior", 0)));
      return layers.flatMap((l) => {
        if (l.type !== "fill") return [l];
        const band = clone(l);
        addFx(band, { op: "donut", width, softness });
        if (!interior) return [band];
        const inside = clone(l);
        fade(inside, interior);
        return [band, inside];
      });
    }
    case "opacity":
      for (const l of layers) fade(l, Math.max(0, a("factor", 1)));
      return layers;
    default:
      return layers;
  }
}

/** One effect on a list of layers (top first) */
export function applyEffect(layers, effect, geometry) {
  const t = effectType(effect?.type);
  if (!t || effect.enabled === false) return layers;
  if (geometry && t.geometry && !t.geometry.includes(geometry)) return layers;
  const s = settingsOf(effect);
  if (typeof t.expand === "function") return t.expand(layers, s, { geometry }) ?? layers;
  let out = layers;
  const g = geometry ?? geometryOf(layers);
  for (const op of t.ops ?? []) out = runOp(out, op, s, 0, null, g);
  return out;
}

/**
 * A symbol's layers with its effects applied: plain layers, top first, the
 * disabled ones left out (see the header for what effects add to them).
 */
export function applyEffects(symbol, geometry) {
  let layers = clone((symbol?.layers ?? []).filter((l) => l.enabled !== false));
  const g = geometry ?? geometryOf(layers);
  for (const e of symbol?.effects ?? []) layers = applyEffect(layers, e, g);
  for (const l of layers) delete l.copy;
  return layers;
}

/** Whether a symbol has any effect switched on */
export const hasEffects = (symbol) => (symbol?.effects ?? []).some((e) => e.enabled !== false && effectType(e.type));

// ---------------------------------------------------------------- waves

// A repeatable random number in 0–1 for a knot and seed (the same sum in GLSL)
const hash = (k, seed) => {
  const v = Math.sin(k * 12.9898 + seed * 78.233) * 43758.5453;
  return v - Math.floor(v);
};

/**
 * How far a wave moves the line sideways at a distance along it (px). Random
 * waves alternate up and down every half period, each to a random height.
 */
export function waveAt(s, wave) {
  const A = wave.amplitude ?? 0, P = Math.max(1, wave.period ?? 40);
  if (!A) return 0;
  if (wave.shape === "sine") return A * Math.sin((2 * Math.PI * s) / P);
  const t = s / (P / 2), k = Math.floor(t), f = t - k;
  const knot = (i) => (i % 2 ? -1 : 1) * (0.35 + 0.65 * hash(i, wave.seed ?? 1));
  const u = (1 - Math.cos(Math.PI * f)) / 2;
  return A * (knot(k) * (1 - u) + knot(k + 1) * u);
}

/** The GLSL of waveAt: float waveAt(float s, float amplitude, float period, float seed, float sine) */
export const WAVE_GLSL = `
float waveHash(float k, float seed) { return fract(sin(k * 12.9898 + seed * 78.233) * 43758.5453); }
float waveKnot(float k, float seed) { return (mod(k, 2.0) > 0.5 ? -1.0 : 1.0) * (0.35 + 0.65 * waveHash(k, seed)); }
float waveAt(float s, float amplitude, float period, float seed, float sine) {
  if (amplitude == 0.0) return 0.0;
  float P = max(1.0, period);
  if (sine > 0.5) return amplitude * sin(6.283185307 * s / P);
  float t = s / (P * 0.5), k = floor(t), f = t - k;
  float u = (1.0 - cos(3.141592654 * f)) * 0.5;
  return amplitude * mix(waveKnot(k, seed), waveKnot(k + 1.0, seed), u);
}`;

/**
 * A polyline ([[x, y], ...], y up) with a stroke's moves and waves applied,
 * for apps that move geometry themselves. unitsPerPx: the line's units per
 * screen px. Pieces longer than a fifth of a wave's period are cut first.
 */
export function displaceLine(points, fx = [], unitsPerPx = 1) {
  let pts = points.map((p) => [p[0], p[1]]);
  for (const f of fx) {
    if (f.op === "move") pts = pts.map(([x, y]) => [x + f.dx * unitsPerPx, y + f.dy * unitsPerPx]);
    if (f.op === "grow" && f.width) pts = growRing(pts, f.width * unitsPerPx);
    if (f.op !== "wave" || !f.amplitude || pts.length < 2) continue;
    const step = (f.period / 5) * unitsPerPx;
    const dense = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
      const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / step));
      for (let k = 1; k <= n; k++) dense.push([x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n]);
    }
    let along = 0;
    pts = dense.map((p, i) => {
      if (i) along += Math.hypot(p[0] - dense[i - 1][0], p[1] - dense[i - 1][1]);
      const a = dense[Math.max(0, i - 1)], b = dense[Math.min(dense.length - 1, i + 1)];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const d = waveAt(along / unitsPerPx, f) * unitsPerPx;
      return [p[0] - ((b[1] - a[1]) / len) * d, p[1] + ((b[0] - a[0]) / len) * d];
    });
  }
  return pts;
}

/**
 * A closed ring ([[x, y], ...], y up, first point repeated last) moved
 * outward by d, each corner along its mitred normal (mitres capped at 2 × d).
 * An open line is returned as it is.
 */
export function growRing(points, d) {
  const n = points.length;
  if (n < 4 || !d) return points;
  const [fx, fy] = points[0], [lx, ly] = points[n - 1];
  if (Math.hypot(fx - lx, fy - ly) > 1e-9 * (1 + Math.abs(fx) + Math.abs(fy))) return points;
  const ring = points.slice(0, -1);
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x0, y0] = ring[i], [x1, y1] = ring[(i + 1) % ring.length];
    a += x0 * y1 - x1 * y0;
  }
  // Outward: right of the way round for an anticlockwise ring (y up), left for a clockwise one
  const side = a >= 0 ? 1 : -1;
  const m = ring.length;
  const normal = (p, q) => {
    const dx = q[0] - p[0], dy = q[1] - p[1], len = Math.hypot(dx, dy) || 1;
    return [(side * dy) / len, (-side * dx) / len];
  };
  const out = ring.map((p, i) => {
    const n0 = normal(ring[(i - 1 + m) % m], p), n1 = normal(p, ring[(i + 1) % m]);
    let nx = n0[0] + n1[0], ny = n0[1] + n1[1];
    const len = Math.hypot(nx, ny);
    if (len < 1e-9) { nx = n1[0]; ny = n1[1]; } else { nx /= len; ny /= len; }
    const cos = nx * n1[0] + ny * n1[1];
    const k = Math.min(2, 1 / Math.max(0.5, cos));
    return [p[0] + nx * d * k, p[1] + ny * d * k];
  });
  return [...out, [...out[0]]];
}

/**
 * A soft donut as solid bands, for drawings that can't fade (ArcGIS CIM):
 * [{ width, alpha }], widest first, each band drawn over the ones before so
 * that together they fade from full at width × (1 − softness) to none at width.
 */
export function donutSteps(width, softness, steps = 5) {
  if (!(softness > 0)) return [{ width, alpha: 1 }];
  const solid = width * (1 - softness);
  // Coverage wanted in each ring: ring 0 is the solid part, then fading
  const want = [1, ...Array.from({ length: steps }, (_, i) => 1 - (i + 0.5) / steps)];
  const widths = [solid, ...Array.from({ length: steps }, (_, i) => solid + (width - solid) * ((i + 1) / steps))];
  // Band i covers rings 0..i; ring k is covered by bands k..steps, so
  // prod over bands >= k of (1 - alpha) = 1 - want[k]
  const alpha = new Array(widths.length);
  for (let k = widths.length - 1; k >= 0; k--) {
    const next = k + 1 < widths.length ? 1 - want[k + 1] : 1;
    alpha[k] = 1 - (1 - want[k]) / next;
  }
  return widths.map((w, i) => ({ width: w, alpha: Math.max(0, Math.min(1, alpha[i])) })).filter((b) => b.width > 0 && b.alpha > 0).reverse();
}

// ---------------------------------------------------------------- checking a new type

const FIELD_TYPES = ["number", "opacity", "color", "select", "boolean"];
const ID = /^[a-z][a-z0-9-]{0,40}$/;

/**
 * Check an effect type made by Claude: { label, geometry, params, main, ops }.
 * Returns { type, problems }: type is null when it can't be used.
 */
export function checkEffectType(t) {
  const problems = [];
  if (!t || typeof t !== "object") return { type: null, problems: ["Not an effect type."] };
  const label = String(t.label ?? "").trim().slice(0, 40);
  if (!label) problems.push("No label.");
  const geometry = (Array.isArray(t.geometry) ? t.geometry : []).filter((g) => ["point", "line", "polygon"].includes(g));
  if (!geometry.length) problems.push("No geometry.");
  const params = {};
  for (const [k, p] of Object.entries(t.params ?? {}).slice(0, 8)) {
    if (!/^[a-zA-Z][a-zA-Z0-9]{0,30}$/.test(k) || !FIELD_TYPES.includes(p?.type)) { problems.push(`Setting "${k}" skipped.`); continue; }
    const q = { type: p.type };
    if (p.type === "number") {
      q.min = num(+p.min, 0); q.max = num(+p.max, 100); q.step = num(+p.step, 1);
      if (!(q.max > q.min) || !(q.step > 0)) { problems.push(`Setting "${k}" has no range.`); continue; }
      if (p.unit) q.unit = String(p.unit).slice(0, 6);
      q.default = Math.max(q.min, Math.min(q.max, num(+p.default, q.min)));
    } else if (p.type === "opacity") q.default = Math.max(0, Math.min(1, num(+p.default, 1)));
    else if (p.type === "color") q.default = /^#[0-9a-f]{6}$/i.test(p.default ?? "") ? p.default.toLowerCase() : "#000000";
    else if (p.type === "select") {
      q.options = (Array.isArray(p.options) ? p.options : []).map(String).filter((o) => /^[\w -]{1,30}$/.test(o)).slice(0, 8);
      if (!q.options.length) { problems.push(`Setting "${k}" has no options.`); continue; }
      q.default = q.options.includes(p.default) ? p.default : q.options[0];
    } else q.default = !!p.default;
    params[k] = q;
  }
  const main = (Array.isArray(t.main) ? t.main : []).filter((k) => params[k]).slice(0, 4);
  let count = 0;
  const checkOps = (ops, depth) => (Array.isArray(ops) ? ops : []).flatMap((op) => {
    const prim = PRIMITIVES[op?.op];
    if (!prim || ++count > 12) { problems.push(`Op "${op?.op}" skipped.`); return []; }
    const out = { op: op.op };
    const numberRef = (v) => Number.isFinite(v) || (typeof v === "string" && v.startsWith("$") && ["number", "opacity"].includes(params[v.slice(1)]?.type));
    for (const [k, want] of Object.entries(prim.args)) {
      const v = op[k];
      if (v === undefined) continue;
      if (typeof v === "string" && v.startsWith("$")) {
        const p = params[v.slice(1)];
        const fits = p && (want === "number" ? p.type === "number" || p.type === "opacity" : want === "color" ? p.type === "color" : p.type === "select" && p.options.every((o) => want.includes(o)));
        if (fits) out[k] = v;
        else problems.push(`"${op.op}.${k}" refers to "${v}", which doesn't fit.`);
      } else if (want === "number" && v && typeof v === "object" && !Array.isArray(v)) {
        // A step across a counted copy: { from, each } or { from, to }
        const keys = Object.keys(v);
        const step = keys.includes("each") ? "each" : keys.includes("to") ? "to" : null;
        if (step && keys.every((x) => x === "from" || x === step) && (v.from === undefined || numberRef(v.from)) && numberRef(v[step])) {
          out[k] = v.from === undefined ? { [step]: v[step] } : { from: v.from, [step]: v[step] };
        } else problems.push(`"${op.op}.${k}" skipped.`);
      } else if (want === "number" ? Number.isFinite(v) : want === "color" ? /^#[0-9a-f]{6}$/i.test(v) : want.includes(v)) out[k] = v;
      else problems.push(`"${op.op}.${k}" skipped.`);
    }
    if (prim.nested) {
      if (depth >= 3) { problems.push("Copies nested too deep."); return []; }
      out.ops = checkOps(op.ops, depth + 1);
    }
    return [out];
  });
  const ops = checkOps(t.ops, 0);
  if (!ops.length) problems.push("No ops.");
  const ok = label && geometry.length && ops.length;
  return { type: ok ? { label, geometry, params, main, ops } : null, problems };
}

/** An id for a new type from its label, not one of taken */
export function effectId(label, taken = {}) {
  const base = String(label ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30) || "effect";
  let id = `custom/${ID.test(base) ? base : `e-${base}`}`;
  for (let n = 2; taken[id] || BUILT_IN[id]; n++) id = `custom/${base}-${n}`;
  return id;
}
