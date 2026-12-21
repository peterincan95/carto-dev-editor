// Copied from carto-dev-editor (src/shared/symbol.js). Layered symbols: a small format kept in an app's config, drawn by ArcGIS as
// CIM symbols (toCIM) and shown anywhere as SVG (toSVG). No dependencies, so
// apps copy this file (like resolve.js) and builds never need the editor.
//
//   symbol: {
//     layers: [                                     top first (drawn last)
//       { icon: "pinhead/house", size: 9, fill: "#ffffff" },
//       { icon: "shape/circle", size: 18, fill: "#2f6fb0", stroke: "#ffffff", strokeWidth: 1, classColor: "fill" },
//     ],
//   }
//
// A point symbol's layers are markers: an icon (a built-in shape, or one from
// the app's icons module: "pinhead/house", "calcite/park", "custom/my-logo"),
// with size, offsetX, offsetY (px, up is +), rotation (degrees, anticlockwise),
// fill, fillOpacity, stroke, strokeWidth, strokeOpacity and enabled.
// Line and polygon symbols have stroke layers ({ type: "stroke", color, width,
// opacity, dash: [on, off, ...], cap }) and, for polygons, fill layers
// ({ type: "fill", color, opacity, hatch: { angle, spacing, width }, gradient }).
// A fill's gradient: { type: "linear" | "radial", angle (degrees, linear: 0
// runs left to right, anticlockwise), stops: [[at 0–1, colour, opacity?], ...] }
// (2–4 stops), spread over each polygon's bounding box (radial: from its centre
// out to half its longer side). A stop's colour is "#rrggbb", or a number from
// −1 to 1: the layer's own colour (the class's, if it takes it), lighter (+)
// or darker (−) by that much.
//
// classColor says which part of a layer takes the class's colour: "fill",
// "stroke" or "both" on a marker, true on a stroke or fill layer. Any number of
// layers can. The renderer passes each class's colour, size and opacity:
//
//   symbol: toCIM(cfg.symbol, { color: "#c43c52", size: 12, opacity: 0.9, icons: ICONS })
//
// size scales the whole symbol so its largest marker is that size.
//
// WebGL and other canvas drawing: drawMarkers() paints a point symbol into a
// 2D canvas (e.g. a sprite for gl.POINTS), fillPolygon() paints a polygon
// symbol's fills and hatches, and strokeLayers() lists the strokes to draw as
// lines, bottom first (fillLayers() the fills, for drawing them in a shader).
//
// Effects (effects.js: drop shadow, wave, donut and the project's own) are a
// list beside the layers, symbol.effects; every function here applies them.
// strokeLayers() and fillLayers() say what's left for the renderer to do:
// offsetX / offsetY (px, up is +), wave, donut, grow and gradient.

/** Built-in shapes, in a 16 x 16 box */
export const SHAPES = {
  circle: "M8 0.5A7.5 7.5 0 1 1 8 15.5A7.5 7.5 0 1 1 8 0.5Z",
  square: "M1 1H15V15H1Z",
  "rounded-square": "M4 1H12A3 3 0 0 1 15 4V12A3 3 0 0 1 12 15H4A3 3 0 0 1 1 12V4A3 3 0 0 1 4 1Z",
  diamond: "M8 0.5L15.5 8L8 15.5L0.5 8Z",
  triangle: "M8 1L15.5 14.5H0.5Z",
  hexagon: "M4.25 1.5H11.75L15.5 8L11.75 14.5H4.25L0.5 8Z",
  star: "M8 0.5L10.2 5.6L15.6 6L11.5 9.6L12.8 15L8 12.1L3.2 15L4.5 9.6L0.4 6L5.8 5.6Z",
  pin: "M8 0.5C4.4 0.5 2 3.1 2 6.2C2 10.4 8 15.5 8 15.5C8 15.5 14 10.4 14 6.2C14 3.1 11.6 0.5 8 0.5Z",
  cross: "M5.5 0.5H10.5V5.5H15.5V10.5H10.5V15.5H5.5V10.5H0.5V5.5H5.5Z",
};
const SHAPE_BOX = [0, 0, 16, 16];

import { applyEffects, donutSteps, displaceLine } from "./effects.js";
export const MAX_GRADIENT_STOPS = 4;

/** An icon's path and box: a built-in shape ("shape/circle") or one from the icons module */
export function iconOf(id, icons = {}) {
  if (typeof id === "string" && id.startsWith("shape/") && SHAPES[id.slice(6)]) return { d: SHAPES[id.slice(6)], box: SHAPE_BOX };
  const ic = icons[id];
  return ic ? { d: ic.d, box: ic.box ?? [0, 0, 16, 16], rule: ic.rule } : null;
}

// ---------------------------------------------------------------- paths

/**
 * An SVG path's outlines as closed rings of [x, y] (curves and arcs cut into
 * short straight pieces). Coordinates as in the path (y down).
 */
export function pathToRings(d, steps = 10) {
  const toks = String(d).match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) ?? [];
  const rings = [];
  let ring = null, i = 0, cmd = "", x = 0, y = 0, sx = 0, sy = 0, cx = 0, cy = 0, prev = "";
  const num = () => parseFloat(toks[i++]);
  const isNum = () => i < toks.length && !/^[a-zA-Z]$/.test(toks[i]);
  const close = () => { if (ring && ring.length > 2) rings.push(ring); ring = null; };
  const to = (nx, ny) => { if (!ring) ring = [[x, y]]; ring.push([nx, ny]); x = nx; y = ny; };
  const cubic = (x1, y1, x2, y2, ex, ey) => {
    const x0 = x, y0 = y;
    for (let s = 1; s <= steps; s++) {
      const t = s / steps, u = 1 - t;
      to(u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * ex, u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * ey);
    }
    cx = x2; cy = y2;
  };
  const quad = (x1, y1, ex, ey) => {
    const x0 = x, y0 = y;
    for (let s = 1; s <= steps; s++) {
      const t = s / steps, u = 1 - t;
      to(u * u * x0 + 2 * u * t * x1 + t * t * ex, u * u * y0 + 2 * u * t * y1 + t * t * ey);
    }
    cx = x1; cy = y1;
  };
  // Endpoint arc to centre form (SVG spec, F.6.5), then cut into pieces
  const arc = (rx, ry, phi, large, sweep, ex, ey) => {
    if (!rx || !ry) { to(ex, ey); return; }
    rx = Math.abs(rx); ry = Math.abs(ry);
    const p = (phi * Math.PI) / 180, cos = Math.cos(p), sin = Math.sin(p);
    const dx = (x - ex) / 2, dy = (y - ey) / 2;
    const x1 = cos * dx + sin * dy, y1 = -sin * dx + cos * dy;
    const l = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
    if (l > 1) { rx *= Math.sqrt(l); ry *= Math.sqrt(l); }
    const sq = Math.max(0, (rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1) / (rx * rx * y1 * y1 + ry * ry * x1 * x1));
    const k = (large === sweep ? -1 : 1) * Math.sqrt(sq);
    const ccx = (k * rx * y1) / ry, ccy = (-k * ry * x1) / rx;
    const mx = cos * ccx - sin * ccy + (x + ex) / 2, my = sin * ccx + cos * ccy + (y + ey) / 2;
    const ang = (ux, uy, vx, vy) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    const t1 = ang(1, 0, (x1 - ccx) / rx, (y1 - ccy) / ry);
    let dt = ang((x1 - ccx) / rx, (y1 - ccy) / ry, (-x1 - ccx) / rx, (-y1 - ccy) / ry);
    if (!sweep && dt > 0) dt -= 2 * Math.PI;
    if (sweep && dt < 0) dt += 2 * Math.PI;
    const n = Math.max(2, Math.ceil((Math.abs(dt) / (Math.PI / 2)) * steps));
    for (let s = 1; s <= n; s++) {
      const t = t1 + (dt * s) / n;
      if (s === n) to(ex, ey);
      else to(mx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin, my + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos);
    }
  };
  while (i < toks.length) {
    if (/^[a-zA-Z]$/.test(toks[i])) cmd = toks[i++];
    const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase();
    const ox = rel ? x : 0, oy = rel ? y : 0;
    if (C === "Z") { close(); x = sx; y = sy; prev = C; continue; }
    if (!isNum()) { i++; continue; }   // a stray token
    if (C === "M") {
      close();
      x = num() + ox; y = num() + oy; sx = x; sy = y;
      ring = [[x, y]];
      cmd = rel ? "l" : "L";
    } else if (C === "L") to(num() + ox, num() + oy);
    else if (C === "H") to(num() + ox, y);
    else if (C === "V") to(x, num() + oy);
    else if (C === "C") cubic(num() + ox, num() + oy, num() + ox, num() + oy, num() + ox, num() + oy);
    else if (C === "S") {
      const [rx1, ry1] = prev === "C" || prev === "S" ? [2 * x - cx, 2 * y - cy] : [x, y];
      cubic(rx1, ry1, num() + ox, num() + oy, num() + ox, num() + oy);
    } else if (C === "Q") quad(num() + ox, num() + oy, num() + ox, num() + oy);
    else if (C === "T") {
      const [qx, qy] = prev === "Q" || prev === "T" ? [2 * x - cx, 2 * y - cy] : [x, y];
      quad(qx, qy, num() + ox, num() + oy);
    } else if (C === "A") arc(num(), num(), num(), num(), num(), num() + ox, num() + oy);
    else { i++; continue; }
    prev = C;
  }
  close();
  return rings.map((r) => {
    const out = r.filter((p, k) => k === 0 || p[0] !== r[k - 1][0] || p[1] !== r[k - 1][1]);
    if (out.length && (out[0][0] !== out.at(-1)[0] || out[0][1] !== out.at(-1)[1])) out.push([...out[0]]);
    return out;
  });
}

const area = (ring) => {
  let a = 0;
  for (let k = 1; k < ring.length; k++) a += ring[k - 1][0] * ring[k][1] - ring[k][0] * ring[k - 1][1];
  return a / 2;
};
// Signed crossings of rings around a point (the winding number)
const winding = (rings, [px, py]) => {
  let w = 0;
  for (const r of rings) {
    for (let k = 1; k < r.length; k++) {
      const [x0, y0] = r[k - 1], [x1, y1] = r[k];
      if (y0 <= py) { if (y1 > py && (x1 - x0) * (py - y0) - (px - x0) * (y1 - y0) > 0) w++; }
      else if (y1 <= py && (x1 - x0) * (py - y0) - (px - x0) * (y1 - y0) < 0) w--;
    }
  }
  return w;
};

/**
 * Rings for a CIM geometry: y up, in the box, filled outlines clockwise and
 * holes anticlockwise (ArcGIS's rule), worked out from the SVG fill rule.
 */
export function ringsForCIM(d, box, rule = "nonzero") {
  const [, y0, , y1] = box;
  const rings = pathToRings(d).map((r) => r.map(([x, y]) => [x, y0 + y1 - y]));
  return rings.map((r) => {
    const a = area(r);
    if (!a) return r;
    // A point just inside this ring: off the middle of its longest edge, on the inside
    let best = 1, len = 0;
    for (let k = 1; k < r.length; k++) {
      const l = Math.hypot(r[k][0] - r[k - 1][0], r[k][1] - r[k - 1][1]);
      if (l > len) { len = l; best = k; }
    }
    const [ax, ay] = r[best - 1], [bx, by] = r[best];
    const s = (Math.sign(a) * 1e-3 * (Math.abs(box[2] - box[0]) || 1)) / (len || 1);
    const w = winding(rings, [(ax + bx) / 2 - (by - ay) * s, (ay + by) / 2 + (bx - ax) * s]);
    const filled = rule === "evenodd" ? w % 2 !== 0 : w !== 0;
    return filled === a < 0 ? r : [...r].reverse();
  });
}

// ---------------------------------------------------------------- symbols

const rgba = (hex, opacity = 1) => {
  const n = parseInt(String(hex ?? "#000000").replace("#", "").padEnd(6, "0").slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, Math.round(255 * Math.max(0, Math.min(1, opacity)))];
};
const on = (l) => l.enabled !== false;
const kind = (l) => l.type ?? "marker";
const markers = (symbol) => (symbol?.layers ?? []).filter((l) => (l.type ?? "marker") === "marker");

/** The geometry a symbol is for: point (markers), line (strokes only) or polygon (has fills) */
export function symbolGeometry(symbol) {
  const layers = symbol?.layers ?? [];
  if (layers.some((l) => l.type === "fill")) return "polygon";
  if (layers.length && layers.every((l) => l.type === "stroke")) return "line";
  return "point";
}

/** A layer's colours once the class's are applied */
function paint(layer, opts) {
  const cc = layer.classColor, color = opts.color;
  const op = opts.opacity ?? 1;
  if ((layer.type ?? "marker") === "marker") {
    return {
      fill: (cc === "fill" || cc === "both") && color ? color : layer.fill,
      fillOpacity: (layer.fillOpacity ?? 1) * op,
      stroke: (cc === "stroke" || cc === "both") && color ? color : layer.stroke,
      strokeOpacity: (layer.strokeOpacity ?? 1) * op,
    };
  }
  return { color: cc && color ? color : layer.color, opacity: (layer.opacity ?? 1) * op };
}

const hex2 = (v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0");
/** A colour lighter (amount > 0, towards white) or darker (< 0, towards black), amount −1 to 1 */
export function shade(hex, amount = 0) {
  const [r, g, b] = rgba(hex);
  const t = Math.max(-1, Math.min(1, amount)), to = t > 0 ? 255 : 0, k = Math.abs(t);
  return `#${hex2(r + (to - r) * k)}${hex2(g + (to - g) * k)}${hex2(b + (to - b) * k)}`;
}
/**
 * A fill layer's gradient with its colours worked out (base: the layer's
 * colour, the class's applied): { type, angle, stops: [[at, "#rrggbb", opacity]] }, or null
 */
export function gradientOf(layer, base) {
  const g = layer?.gradient;
  if (!g || !Array.isArray(g.stops) || g.stops.length < 2) return null;
  const stops = g.stops.slice(0, MAX_GRADIENT_STOPS).map(([at, c, o]) => [Math.max(0, Math.min(1, +at || 0)), typeof c === "number" ? shade(base ?? "#888888", c) : c ?? base ?? "#888888", o ?? 1])
    .sort((a, b) => a[0] - b[0]);
  return { type: g.type === "radial" ? "radial" : "linear", angle: g.angle ?? 0, stops };
}
/**
 * Where a gradient runs in a box [x0, y0, x1, y1] (y down): linear
 * { x0, y0, x1, y1 } (its start and end), radial { cx, cy, r }
 */
export function gradientGeometry(g, [bx0, by0, bx1, by1]) {
  const cx = (bx0 + bx1) / 2, cy = (by0 + by1) / 2, w = bx1 - bx0, h = by1 - by0;
  if (g.type === "radial") return { cx, cy, r: Math.max(w, h) / 2 || 1 };
  const a = ((g.angle ?? 0) * Math.PI) / 180, dx = Math.cos(a), dy = -Math.sin(a);
  const L = (Math.abs(w * dx) + Math.abs(h * dy)) / 2 || 1;
  return { x0: cx - dx * L, y0: cy - dy * L, x1: cx + dx * L, y1: cy + dy * L };
}
// A layer's effects summed up: its move, its first wave, its donut and how far it grows
function fxOf(l) {
  const out = { offsetX: 0, offsetY: 0, wave: null, donut: null, grow: 0 };
  for (const f of l.fx ?? []) {
    if (f.op === "move") { out.offsetX += f.dx; out.offsetY += f.dy; }
    if (f.op === "grow") out.grow += f.width;
    if (f.op === "wave" && !out.wave && f.amplitude) out.wave = { amplitude: f.amplitude, period: f.period, seed: f.seed, shape: f.shape };
    if (f.op === "donut") out.donut = { width: f.width, softness: f.softness };
  }
  return out;
}

/** How much a class's size scales the symbol: its largest marker becomes that size */
export function symbolScale(symbol, size) {
  const max = Math.max(0, ...markers(symbol).filter(on).map((l) => l.size ?? 0));
  return size && max ? size / max : 1;
}

// A layer's effects as CIM geometric effects, in order (donut: one band's width)
const cimFx = (fx = [], donutWidth) => fx.flatMap((f) => {
  if (f.op === "move") return [{ type: "CIMGeometricEffectMove", offsetX: f.dx, offsetY: f.dy }];
  if (f.op === "wave") return [{ type: "CIMGeometricEffectWave", amplitude: f.amplitude, period: f.period, seed: Math.round(f.seed), waveform: f.shape === "sine" ? "Sinus" : "Random" }];
  if (f.op === "donut") return [{ type: "CIMGeometricEffectDonut", width: donutWidth ?? f.width, method: "Mitered", option: "Fast" }];
  if (f.op === "grow") return [{ type: "CIMGeometricEffectBuffer", size: f.width }];
  return [];
});
// A gradient as a CIM gradient fill (alpha: multiplies every stop's opacity).
// CIM's ramp starts where its angle points, and a circular one at the edge:
// so linear angles turn half way round, and a radial ramp runs backwards.
function cimGradient(g, alpha) {
  const col = (c, o) => rgba(c, o * alpha);
  const ramp = (a, b) => ({ type: "CIMLinearContinuousColorRamp", fromColor: col(a[1], a[2]), toColor: col(b[1], b[2]) });
  const radial = g.type === "radial";
  const s = radial ? g.stops.map(([t, c, o]) => [1 - t, c, o]).reverse() : [...g.stops];
  if (s[0][0] > 0) s.unshift([0, s[0][1], s[0][2]]);
  if (s.at(-1)[0] < 1) s.push([1, s.at(-1)[1], s.at(-1)[2]]);
  const parts = [], weights = [];
  for (let i = 1; i < s.length; i++) {
    if (s[i][0] - s[i - 1][0] <= 0) continue;
    parts.push(ramp(s[i - 1], s[i]));
    weights.push(s[i][0] - s[i - 1][0]);
  }
  const colorRamp = parts.length === 1 ? parts[0] : { type: "CIMMultipartColorRamp", colorRamps: parts, weights };
  return {
    type: "CIMGradientFill", enable: true, colorRamp,
    gradientMethod: radial ? "Circular" : "Linear", angle: radial ? 0 : (((g.angle ?? 0) + 180) % 360 + 360) % 360,
    gradientSize: 100, gradientSizeUnits: "Relative", gradientType: "Continuous",
  };
}
const cimStroke = (color, width, { cap = "Round", dash, fx } = {}) => {
  const effects = [...cimFx(fx), ...(dash?.length ? [{ type: "CIMGeometricEffectDashes", dashTemplate: dash, lineDashEnding: "NoConstraint" }] : [])];
  return {
    type: "CIMSolidStroke", enable: true, color, width, capStyle: cap, joinStyle: "Round", miterLimit: 10,
    ...(effects.length ? { effects } : {}),
  };
};
const CAP = { round: "Round", butt: "Butt", square: "Square" };

/** A layered symbol as an ArcGIS CIM symbol (the JSON a renderer or graphic takes) */
export function toCIM(symbol, opts = {}) {
  const icons = opts.icons ?? {};
  const geometry = opts.geometry ?? symbolGeometry(symbol);
  const layers = applyEffects(symbol, geometry);
  let cim;
  if (geometry === "point") {
    const scale = symbolScale(symbol, opts.size);
    cim = {
      type: "CIMPointSymbol",
      symbolLayers: layers.filter((l) => (l.type ?? "marker") === "marker").map((l) => {
        const ic = iconOf(l.icon, icons) ?? iconOf("shape/circle");
        const p = paint(l, opts);
        const [x0, y0, x1, y1] = ic.box;
        const fillLayers = [];
        if (p.stroke && (l.strokeWidth ?? 0) > 0) fillLayers.push(cimStroke(rgba(p.stroke, p.strokeOpacity), l.strokeWidth));
        if (p.fill) fillLayers.push({ type: "CIMSolidFill", enable: true, color: rgba(p.fill, p.fillOpacity) });
        return {
          type: "CIMVectorMarker", enable: true,
          size: (l.size ?? 12) * scale + 2 * (l.grow ?? 0),
          offsetX: (l.offsetX ?? 0) * scale + (l.shiftX ?? 0), offsetY: (l.offsetY ?? 0) * scale + (l.shiftY ?? 0),
          rotation: l.rotation ?? 0,
          anchorPoint: { x: 0, y: 0 }, anchorPointUnits: "Relative",
          frame: { xmin: x0, ymin: y0, xmax: x1, ymax: y1 },
          scaleSymbolsProportionally: true, respectFrame: true,
          markerGraphics: [{
            type: "CIMMarkerGraphic",
            geometry: { rings: ringsForCIM(ic.d, ic.box, ic.rule) },
            symbol: { type: "CIMPolygonSymbol", symbolLayers: fillLayers },
          }],
        };
      }),
    };
  } else {
    cim = {
      type: geometry === "line" ? "CIMLineSymbol" : "CIMPolygonSymbol",
      symbolLayers: layers.filter((l) => l.type === "fill" || l.type === "stroke").flatMap((l) => {
        const p = paint(l, opts);
        if (l.type === "fill") {
          // A soft donut: solid bands that fade it together (CIM can't fade an edge)
          const donut = fxOf(l).donut;
          const bands = donut ? donutSteps(donut.width, donut.softness) : [{ width: undefined, alpha: 1 }];
          return bands.map((b) => {
            const effects = cimFx(l.fx, b.width);
            const g = !l.hatch && gradientOf(l, p.color);
            const fill = l.hatch
              ? {
                type: "CIMHatchFill", enable: true, rotation: l.hatch.angle ?? 45, separation: l.hatch.spacing ?? 6,
                lineSymbol: { type: "CIMLineSymbol", symbolLayers: [cimStroke(rgba(p.color, p.opacity * b.alpha), l.hatch.width ?? 1, { cap: "Butt" })] },
              }
              : g ? cimGradient(g, p.opacity * b.alpha)
                : { type: "CIMSolidFill", enable: true, color: rgba(p.color, p.opacity * b.alpha) };
            return effects.length ? { ...fill, effects } : fill;
          });
        }
        return [cimStroke(rgba(p.color, p.opacity), l.width ?? 1, { cap: CAP[l.cap] ?? "Round", dash: l.dash, fx: l.fx })];
      }),
    };
  }
  return { type: "cim", data: { type: "CIMSymbolReference", symbol: cim } };
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * The symbol as SVG markup, for legends and previews. box: the image's size
 * in px (the symbol is fitted into it, keeping its proportions).
 */
export function toSVG(symbol, opts = {}) {
  const icons = opts.icons ?? {};
  const box = opts.box ?? 24;
  const geometry = opts.geometry ?? symbolGeometry(symbol);
  const layers = applyEffects(symbol, geometry);
  const parts = [];
  if (geometry === "point") {
    const ms = layers.filter((l) => (l.type ?? "marker") === "marker");
    // Fit every marker (with its offset and stroke) into the box
    const ext = Math.max(1, ...ms.map((l) => ((l.size ?? 12) / 2 + (l.grow ?? 0)) * (l.rotation % 90 ? Math.SQRT2 : 1)
      + Math.max(Math.abs((l.offsetX ?? 0) + (l.shiftX ?? 0)), Math.abs((l.offsetY ?? 0) + (l.shiftY ?? 0))) + (l.strokeWidth ?? 0) / 2));
    const k = box / 2 / ext;
    for (const l of [...ms].reverse()) {
      const ic = iconOf(l.icon, icons) ?? iconOf("shape/circle");
      const p = paint(l, opts);
      const [x0, y0, x1, y1] = ic.box;
      const h = y1 - y0, s = (((l.size ?? 12) + 2 * (l.grow ?? 0)) / h) * k;
      const tx = box / 2 + ((l.offsetX ?? 0) + (l.shiftX ?? 0)) * k, ty = box / 2 - ((l.offsetY ?? 0) + (l.shiftY ?? 0)) * k;
      const sw = (l.strokeWidth ?? 0) > 0 && p.stroke ? (l.strokeWidth * k) / s : 0;
      parts.push(`<path d="${esc(ic.d)}" transform="translate(${tx} ${ty}) rotate(${-(l.rotation ?? 0)}) scale(${s}) translate(${-(x0 + x1) / 2} ${-(y0 + y1) / 2})"`
        + ` fill="${p.fill ? esc(p.fill) : "none"}" fill-opacity="${p.fillOpacity}" fill-rule="${ic.rule ?? "nonzero"}"`
        + (sw ? ` stroke="${esc(p.stroke)}" stroke-opacity="${p.strokeOpacity}" stroke-width="${sw}" stroke-linejoin="round"` : "") + "/>");
    }
  } else {
    // Polygons: a square, smaller when effects reach out from it; grown, a rounded one around it
    const reach = Math.max(0, ...layers.map((l) => {
      const f = fxOf(l);
      return f.grow + (l.type === "stroke" ? Math.min(l.width ?? 1, box / 3) / 2 : 0) + Math.max(Math.abs(f.offsetX), Math.abs(f.offsetY));
    }));
    const m = Math.min(box * 0.2, Math.max(box * 0.1, reach + 1));
    const square = (g = 0) => {
      const x0 = m - g, x1 = box - m + g, r = g;
      if (!(r > 0)) return `M${x0} ${x0}H${x1}V${x1}H${x0}Z`;
      return `M${x0 + r} ${x0}H${x1 - r}A${r} ${r} 0 0 1 ${x1} ${x0 + r}V${x1 - r}A${r} ${r} 0 0 1 ${x1 - r} ${x1}H${x0 + r}A${r} ${r} 0 0 1 ${x0} ${x1 - r}V${x0 + r}A${r} ${r} 0 0 1 ${x0 + r} ${x0}Z`;
    };
    const lineShape = `M${box * 0.1} ${box * 0.72} C${box * 0.4} ${box * 0.72} ${box * 0.6} ${box * 0.28} ${box * 0.9} ${box * 0.28}`;
    let defs = "";
    const uid = Math.random().toString(36).slice(2, 7);
    // The preview's line as points (y down), for waves
    const linePts = () => {
      const [x0, y0, x1, y1, x2, y2, x3, y3] = [0.1, 0.72, 0.4, 0.72, 0.6, 0.28, 0.9, 0.28].map((v) => v * box);
      return Array.from({ length: 41 }, (_, i) => {
        const t = i / 40, u = 1 - t;
        return [u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3, u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3];
      });
    };
    for (const [n, l] of [...layers].reverse().entries()) {
      const p = paint(l, opts);
      const f = fxOf(l);
      const move = f.offsetX || f.offsetY ? ` transform="translate(${f.offsetX} ${-f.offsetY})"` : "";
      const shape = geometry === "line" ? lineShape : square(f.grow);
      if (l.type === "fill") {
        let fill = `${esc(p.color)}" fill-opacity="${p.opacity}`;
        const g = !l.hatch && gradientOf(l, p.color);
        if (g) {
          const id = `g${n}${uid}`, lo = m - f.grow, hi = box - m + f.grow, at = gradientGeometry(g, [lo, lo, hi, hi]);
          const stops = g.stops.map(([t, c, o]) => `<stop offset="${t}" stop-color="${esc(c)}" stop-opacity="${o}"/>`).join("");
          defs += g.type === "radial"
            ? `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${at.cx}" cy="${at.cy}" r="${at.r}">${stops}</radialGradient>`
            : `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${at.x0}" y1="${at.y0}" x2="${at.x1}" y2="${at.y1}">${stops}</linearGradient>`;
          fill = `url(#${id})" fill-opacity="${p.opacity}`;
        }
        if (l.hatch) {
          const id = `h${n}${uid}`;
          const sp = Math.max(2, l.hatch.spacing ?? 6) * 0.6;
          defs += `<pattern id="${id}" width="${sp}" height="${sp}" patternUnits="userSpaceOnUse" patternTransform="rotate(${-(l.hatch.angle ?? 45)})"><path d="M0 0H${sp}" stroke="${esc(p.color)}" stroke-opacity="${p.opacity}" stroke-width="${l.hatch.width ?? 1}"/></pattern>`;
          fill = `url(#${id})`;
        }
        if (f.donut) {
          // A band inside the outline: the outline stroked twice as wide, clipped to the shape, blurred inward
          const w = Math.min(f.donut.width, box / 2), soft = f.donut.softness ?? 0;
          defs += `<clipPath id="c${n}${uid}"><path d="${shape}"/></clipPath>`;
          if (soft > 0) defs += `<filter id="b${n}${uid}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${(w * soft) / 3}"/></filter>`;
          const stroke = l.hatch ? `url(#h${n}${uid})` : g ? `url(#g${n}${uid})` : esc(p.color);
          parts.push(`<g${move}><g clip-path="url(#c${n}${uid})"><path d="${shape}" fill="none" stroke="${stroke}" stroke-opacity="${l.hatch ? 1 : p.opacity}" stroke-width="${2 * w * (1 - soft / 2)}"${soft > 0 ? ` filter="url(#b${n}${uid})"` : ""}/></g></g>`);
        } else parts.push(`<path d="${shape}" fill="${fill}"${move}/>`);
      } else {
        const d = f.wave && geometry === "line"
          ? `M${displaceLine(linePts(), [{ op: "wave", ...f.wave }]).map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join("L")}`
          : shape;
        parts.push(`<path d="${d}" fill="none" stroke="${esc(p.color)}" stroke-opacity="${p.opacity}" stroke-width="${Math.min(l.width ?? 1, box / 3)}"`
          + ` stroke-linecap="${l.cap ?? "round"}" stroke-linejoin="round"${l.dash?.length ? ` stroke-dasharray="${l.dash.join(" ")}"` : ""}${move}/>`);
      }
    }
    if (defs) parts.unshift(`<defs>${defs}</defs>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${box} ${box}" width="${box}" height="${box}">${parts.join("")}</svg>`;
}

// ---------------------------------------------------------------- canvas (WebGL apps)

/** Half the width a point symbol covers at a size, in px (offsets, rotation and strokes included) */
export function markerExtent(symbol, size) {
  const sc = symbolScale(symbol, size);
  return Math.max(0.5, ...applyEffects(symbol, "point").filter((l) => kind(l) === "marker").map((l) => ((l.size ?? 12) * sc / 2 + (l.grow ?? 0)) * (l.rotation % 90 ? Math.SQRT2 : 1)
    + Math.max(Math.abs((l.offsetX ?? 0) * sc + (l.shiftX ?? 0)), Math.abs((l.offsetY ?? 0) * sc + (l.shiftY ?? 0))) + (l.strokeWidth ?? 0) / 2));
}

/**
 * Paint a point symbol into a 2D canvas context, centred on its origin, in
 * px (y down). opts: { color, size, opacity, icons }. Needs Path2D (browsers).
 */
export function drawMarkers(ctx, symbol, opts = {}) {
  const sc = symbolScale(symbol, opts.size);
  for (const l of applyEffects(symbol, "point").filter((x) => kind(x) === "marker").reverse()) {
    const ic = iconOf(l.icon, opts.icons ?? {}) ?? iconOf("shape/circle");
    const p = paint(l, opts);
    const [x0, y0, x1, y1] = ic.box;
    const s = ((l.size ?? 12) * sc + 2 * (l.grow ?? 0)) / (y1 - y0);
    const path = new Path2D(ic.d);
    ctx.save();
    ctx.translate((l.offsetX ?? 0) * sc + (l.shiftX ?? 0), -((l.offsetY ?? 0) * sc + (l.shiftY ?? 0)));
    ctx.rotate((-(l.rotation ?? 0) * Math.PI) / 180);
    ctx.scale(s, s);
    ctx.translate(-(x0 + x1) / 2, -(y0 + y1) / 2);
    if (p.fill) {
      ctx.globalAlpha = p.fillOpacity;
      ctx.fillStyle = p.fill;
      ctx.fill(path, ic.rule ?? "nonzero");
    }
    if (p.stroke && (l.strokeWidth ?? 0) > 0) {
      ctx.globalAlpha = p.strokeOpacity;
      ctx.strokeStyle = p.stroke;
      ctx.lineWidth = l.strokeWidth / s;
      ctx.lineJoin = "round";
      ctx.stroke(path);
    }
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

/**
 * Paint a polygon symbol's fills and hatches into a 2D canvas context, inside
 * path (a Path2D). opts: { color, opacity, scale, bounds } (scale: canvas px per
 * symbol px, for hatch spacing, line widths and how far fills grow; bounds:
 * the polygon's box [x0, y0, x1, y1] in canvas px, for gradients, else the
 * canvas). Strokes are left out: draw them as lines (strokeLayers).
 */
export function fillPolygon(ctx, path, symbol, opts = {}) {
  const k = opts.scale ?? 1;
  for (const l of applyEffects(symbol, "polygon").filter((x) => x.type === "fill").reverse()) {
    const p = paint(l, opts);
    const f = fxOf(l);
    const g = !l.hatch && gradientOf(l, p.color);
    let style = p.color;
    if (g) {
      const grow = f.grow * k, [x0, y0, x1, y1] = opts.bounds ?? [0, 0, ctx.canvas.width, ctx.canvas.height];
      const at = gradientGeometry(g, [x0 - grow, y0 - grow, x1 + grow, y1 + grow]);
      style = g.type === "radial" ? ctx.createRadialGradient(at.cx, at.cy, 0, at.cx, at.cy, at.r) : ctx.createLinearGradient(at.x0, at.y0, at.x1, at.y1);
      for (const [t, c, o] of g.stops) style.addColorStop(t, `rgba(${rgba(c, o).slice(0, 3).join(",")},${o})`);
    }
    ctx.save();
    ctx.globalAlpha = p.opacity;
    if (f.offsetX || f.offsetY) ctx.translate(f.offsetX * k, -f.offsetY * k);
    if (f.donut) {
      // A band inside the outline: the outline stroked twice as wide, clipped to the shape, blurred inward
      const soft = f.donut.softness ?? 0;
      ctx.clip(path);
      ctx.strokeStyle = style;
      ctx.lineJoin = "round";
      ctx.lineWidth = 2 * f.donut.width * (1 - soft / 2) * k;
      if (soft > 0) ctx.filter = `blur(${(f.donut.width * soft * k) / 3}px)`;
      ctx.stroke(path);
    } else if (!l.hatch) {
      ctx.fillStyle = style;
      if (f.grow > 0) {
        // Spread out: the outline stroked twice as wide, outside the shape only (so nothing is drawn twice)
        ctx.save();
        const outside = new Path2D();
        outside.rect(-1e5, -1e5, 2e5, 2e5);
        outside.addPath(path);
        ctx.clip(outside, "evenodd");
        ctx.strokeStyle = style;
        ctx.lineJoin = "round";
        ctx.lineWidth = 2 * f.grow * k;
        ctx.stroke(path);
        ctx.restore();
      }
      ctx.fill(path);
    } else {
      // Parallel lines across the canvas, clipped to the polygon
      ctx.clip(path);
      const { width: w, height: h } = ctx.canvas;
      const r = Math.hypot(w, h);
      const gap = Math.max(1, (l.hatch.spacing ?? 6) * k);
      ctx.translate(w / 2, h / 2);
      ctx.rotate((-(l.hatch.angle ?? 45) * Math.PI) / 180);
      ctx.strokeStyle = p.color;
      ctx.lineWidth = (l.hatch.width ?? 1) * k;
      ctx.beginPath();
      for (let y = -r; y <= r; y += gap) { ctx.moveTo(-r, y); ctx.lineTo(r, y); }
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

/**
 * A line or polygon symbol's strokes, bottom first, with the class colour and
 * effects applied: [{ color, opacity, width, dash, cap, offsetX, offsetY, wave, grow, fx }].
 * offsetX / offsetY: px to move it (up is +); grow: px to move a polygon's outline
 * outward (growRing, or displaceLine with fx); wave: { amplitude, period, seed, shape } or null
 * (see effects.js: waveAt, WAVE_GLSL, displaceLine); fx: every effect, in order.
 * opts.geometry: "polygon" for a polygon symbol's outlines (default "line").
 */
export function strokeLayers(symbol, opts = {}) {
  return applyEffects(symbol, opts.geometry ?? "line").filter((l) => l.type === "stroke").reverse().map((l) => {
    const p = paint(l, opts);
    const f = fxOf(l);
    return { color: p.color, opacity: p.opacity, width: l.width ?? 1, dash: l.dash ?? null, cap: l.cap ?? "round", offsetX: f.offsetX, offsetY: f.offsetY, wave: f.wave, grow: f.grow, fx: l.fx ?? [] };
  });
}

/**
 * A polygon symbol's fills, bottom first, with the class colour and effects
 * applied: [{ color, opacity, hatch, gradient, offsetX, offsetY, donut, grow }]. donut: { width, softness } or
 * null: draw only a band that wide inside the outline, faded inward over softness (0–1) of it.
 * gradient: gradientOf()'s, or null (see gradientGeometry). grow: px the fill spreads out
 * beyond the outline (0: none).
 */
export function fillLayers(symbol, opts = {}) {
  return applyEffects(symbol, "polygon").filter((l) => l.type === "fill").reverse().map((l) => {
    const p = paint(l, opts);
    const f = fxOf(l);
    return { color: p.color, opacity: p.opacity, hatch: l.hatch ?? null, gradient: l.hatch ? null : gradientOf(l, p.color), offsetX: f.offsetX, offsetY: f.offsetY, donut: f.donut, grow: f.grow };
  });
}
