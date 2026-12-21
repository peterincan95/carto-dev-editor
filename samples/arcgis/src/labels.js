// Copied from carto-dev-editor (src/shared/labels.js). Map labels: a label class's settings, its effects (halo, drop shadow) and
// drawing it on a 2D canvas. Used by the editor's Symbology mode (the Labels
// section) and copied into apps beside resolve.js, so a production build never
// depends on the editor.
//
// A label class is a config object; classes can nest like a layer's (a
// classes array of children), each level inheriting what it doesn't set:
//
//   labels: {
//     font: '"Roboto Variable", Roboto, sans-serif',   a CSS font stack
//     fontWeight: 500,                                   100–900
//     fontSize: 11,                                      px
//     color: "#3a3a3a",
//     letterSpacing: 0,                                  px
//     placement: "right",                                where the label sits from its point (PLACEMENTS)
//     zoomRange: [3, 22],                                zoom levels it shows between
//     effects: [{ type: "halo", color: "#ffffff", width: 2.5, opacity: 0.85, blur: 0 }],
//     classes: [{ id: "minor", zoomRange: [7, 22] }],
//   }
//
// Drawing:
//
//   const style = labelStyle([CONFIG.labels, cls]);       the resolved values
//   if (inZoomRange(style, zoom)) {
//     const box = placeLabel(ctx, text, style, x, y, { radius, gap });  -> { x, y, box: [x0, y0, x1, y1] }
//     drawLabel(ctx, text, style, box.x, box.y);
//   }
//
// Effects are drawn in list order, under the text. A font that isn't loaded
// yet draws in a fallback: loadLabelFont(style, redraw) loads it and redraws.
//
// ArcGIS: toLabelClass(style, { expression, where }) gives a layer's
// labelingInfo entry (scene: true for a SceneView). ArcGIS draws less:
// regular or bold, one halo without blur, no letter spacing or drop shadow,
// and a 2D map only the fonts on its font server (arcgisFont picks the
// nearest). ARCGIS_LABELS has the registration keys that offer just that.
import { effective } from "./resolve.js";

/** The label effects, with their settings as field definitions (Symbology's props) */
export const LABEL_EFFECTS = {
  halo: {
    label: "Halo",
    params: {
      width: { type: "number", min: 0, max: 10, step: 0.25, unit: "px", default: 2, label: "Thickness" },
      color: { type: "color", default: "#ffffff" },
      opacity: { type: "opacity", default: 0.85 },
      blur: { type: "number", min: 0, max: 10, step: 0.25, unit: "px", default: 0 },
    },
    main: ["width", "color", "opacity", "blur"],
  },
  shadow: {
    label: "Drop shadow",
    params: {
      color: { type: "color", default: "#000000" },
      opacity: { type: "opacity", default: 0.35 },
      offsetX: { type: "number", min: -20, max: 20, step: 0.5, unit: "px", default: 1 },
      offsetY: { type: "number", min: -20, max: 20, step: 0.5, unit: "px", default: -1 },   // up is +
      blur: { type: "number", min: 0, max: 10, step: 0.25, unit: "px", default: 1 },
    },
    main: ["color", "opacity", "offsetX", "offsetY", "blur"],
  },
};

/** A new effect of a type, with its defaults */
export function newLabelEffect(type) {
  const out = { type };
  for (const [k, d] of Object.entries(LABEL_EFFECTS[type]?.params ?? {})) out[k] = d.default;
  return out;
}

/** Where a label sits from its point, by geometry */
export const PLACEMENTS = {
  point: ["right", "left", "above", "below", "above-right", "above-left", "below-right", "below-left", "center"],
  line: ["along", "above", "below"],
  polygon: ["center", "above", "below"],
};

const WEIGHTS = [[100, "100 Thin"], [200, "200 Extra light"], [300, "300 Light"], [400, "400 Regular"], [500, "500 Medium"],
  [600, "600 Semibold"], [700, "700 Bold"], [800, "800 Extra bold"], [900, "900 Black"]];

/** The label settings as Symbology field definitions, for a geometry */
export function labelProps(geometry = "point") {
  return {
    font: { type: "font" },
    fontWeight: { type: "select", options: WEIGHTS.map(([value, label]) => ({ value, label })), label: "Weight" },
    fontSize: { type: "number", min: 6, max: 48, step: 0.5, unit: "px", label: "Size" },
    color: { type: "color" },
    letterSpacing: { type: "number", min: -2, max: 20, step: 0.1, unit: "px" },
    placement: { type: "select", options: (PLACEMENTS[geometry] ?? PLACEMENTS.point).map((value) => ({ value, label: value.charAt(0).toUpperCase() + value.slice(1).replace("-", " ") })) },
    zoomRange: { type: "range", min: 0, max: 22, step: 0.25, label: "Zoom range" },
    effects: { type: "labelEffects" },
  };
}
export const LABEL_KEYS = Object.keys(labelProps());

const DEFAULTS = { font: "sans-serif", fontWeight: 400, fontSize: 12, color: "#333333", letterSpacing: 0, placement: "right", zoomRange: [0, 99], effects: [] };

/** A label class's values, resolved down a chain of levels ([CONFIG.labels, cls]) */
export function labelStyle(chain, derive) {
  const out = {};
  for (const k of LABEL_KEYS) out[k] = effective(chain, k, derive) ?? DEFAULTS[k];
  return out;
}

export const inZoomRange = (style, zoom) => zoom >= (style.zoomRange?.[0] ?? 0) && zoom <= (style.zoomRange?.[1] ?? 99);

/** The CSS font shorthand for a style */
export const labelFont = (style) => `${style.fontWeight ?? 400} ${style.fontSize ?? 12}px ${style.font ?? "sans-serif"}`;

const loading = new Set();
/** Load a style's font if the page hasn't yet, then call done() (to redraw) */
export function loadLabelFont(style, done) {
  const font = labelFont(style);
  if (typeof document === "undefined" || !document.fonts || loading.has(font)) return;
  let ready = true;
  try { ready = document.fonts.check(font); } catch { /* an odd font name */ }
  if (ready) return;
  loading.add(font);
  document.fonts.load(font).then(() => done?.(), () => {});
}

function setFont(ctx, style) {
  ctx.font = labelFont(style);
  if ("letterSpacing" in ctx) ctx.letterSpacing = `${style.letterSpacing ?? 0}px`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
}

/**
 * Where a label goes from its point (x, y): radius, the symbol's half size,
 * and gap, px between it and the text. Returns the text's left end and middle,
 * and its box [x0, y0, x1, y1], for collisions.
 */
export function placeLabel(ctx, text, style, x, y, { radius = 0, gap = 3 } = {}) {
  setFont(ctx, style);
  const w = ctx.measureText(text).width, hgt = style.fontSize ?? 12;
  const d = radius + gap, dd = d * Math.SQRT1_2;
  const [dx, dy] = {
    right: [d, 0], left: [-d - w, 0], above: [-w / 2, -d - hgt / 2], below: [-w / 2, d + hgt / 2],
    "above-right": [dd, -dd - hgt / 2], "above-left": [-dd - w, -dd - hgt / 2],
    "below-right": [dd, dd + hgt / 2], "below-left": [-dd - w, dd + hgt / 2],
  }[style.placement] ?? [-w / 2, 0];
  const lx = x + dx, ly = y + dy;
  // Effects reach past the text: the box takes in a halo's width
  const pad = Math.max(0, ...(style.effects ?? []).filter((e) => e.enabled !== false && e.type === "halo").map((e) => e.width ?? 0));
  return { x: lx, y: ly, box: [lx - pad, ly - hgt / 2 - pad, lx + w + pad, ly + hgt / 2 + pad] };
}

/** Draw a label with its effects, its text's left end and middle at (x, y) */
export function drawLabel(ctx, text, style, x, y) {
  ctx.save();
  setFont(ctx, style);
  ctx.lineJoin = "round";
  for (const e of style.effects ?? []) {
    if (e.enabled === false) continue;
    const blur = e.blur > 0 ? `blur(${e.blur}px)` : "none";
    ctx.filter = blur;
    ctx.globalAlpha = e.opacity ?? 1;
    if (e.type === "halo" && e.width > 0) {
      ctx.strokeStyle = e.color ?? "#ffffff";
      ctx.lineWidth = e.width * 2;
      ctx.strokeText(text, x, y);
    } else if (e.type === "shadow") {
      ctx.fillStyle = e.color ?? "#000000";
      ctx.fillText(text, x + (e.offsetX ?? 0), y - (e.offsetY ?? 0));
    }
  }
  ctx.filter = "none";
  ctx.globalAlpha = 1;
  ctx.fillStyle = style.color ?? "#333333";
  ctx.fillText(text, x, y);
  ctx.restore();
}

// ---- ArcGIS

/** '"Inter", system-ui, sans-serif' -> ["Inter", "system-ui", "sans-serif"] */
export const fontNames = (stack) => String(stack ?? "").split(",").map((n) => n.trim().replace(/^["']|["']$/g, "")).filter(Boolean);

// The fonts on ArcGIS's font server that 2D maps draw labels with: those with a bold, and those without
const ARCGIS_BOLD = ["Alegreya", "Arial", "Arial Unicode MS", "Avenir Next LT Pro", "Inter", "Josefin Slab", "Merriweather", "Montserrat",
  "Noto Sans", "Noto Serif", "Old Standard TT", "Orbitron", "Oswald", "Playfair Display", "Roboto", "Ubuntu", "Ubuntu Mono"];
const ARCGIS_REGULAR = ["Abril Fatface", "Belleza", "Pacifico", "Special Elite"];
export const ARCGIS_FONTS = [...ARCGIS_BOLD, ...ARCGIS_REGULAR].sort();

/** The ArcGIS font a 2D map draws a stack with: its first font ArcGIS has, else one for its generic family */
export function arcgisFont(stack) {
  const names = fontNames(stack);
  for (const n of names) {
    const hit = ARCGIS_FONTS.find((f) => f.toLowerCase() === n.toLowerCase().replace(/ variable$/, ""));
    if (hit) return hit;
  }
  const generic = names.map((n) => n.toLowerCase());
  return generic.includes("serif") ? "Noto Serif" : generic.includes("monospace") ? "Ubuntu Mono" : "Noto Sans";
}

const scaleAt = (zoom) => 591657527.591555 / 2 ** zoom;   // Web Mercator, at 96 dpi
const rgba = (hex, a = 1) => {
  const n = parseInt(String(hex ?? "#000000").slice(1, 7), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, a];
};
const PLACEMENT_ARCGIS = {
  right: "center-right", left: "center-left", above: "above-center", below: "below-center",
  "above-right": "above-right", "above-left": "above-left", "below-right": "below-right", "below-left": "below-left", center: "center-center",
};

/**
 * A label class as an ArcGIS LabelClass (autocast JSON). expression: its
 * Arcade text ("$feature.name"); where: an SQL filter for its features;
 * geometry: what the layer draws; scene: for a SceneView (its fonts are the
 * browser's, so any stack works there).
 */
export function toLabelClass(style, { expression, where, geometry = "point", scene = false } = {}) {
  const pt = (px) => px * 0.75;   // ArcGIS text sizes are in points
  const halo = (style.effects ?? []).find((e) => e.type === "halo" && e.enabled !== false && e.width > 0);
  const family = scene ? fontNames(style.font)[0] ?? "sans-serif" : arcgisFont(style.font);
  const bold = (style.fontWeight ?? 400) >= 600 && (scene || !ARCGIS_REGULAR.includes(family));
  const font = { family, size: pt(style.fontSize ?? 12), weight: bold ? "bold" : "normal" };
  const [lo, hi] = style.zoomRange ?? [0, 99];
  const placement = geometry === "point" ? PLACEMENT_ARCGIS[style.placement] ?? "center-right"
    : geometry === "line" ? { along: "center-along", above: "above-along", below: "below-along" }[style.placement] ?? "center-along"
      : "always-horizontal";
  const symbol = scene
    ? {
      type: "label-3d",
      symbolLayers: [{
        type: "text", material: { color: rgba(style.color) }, size: font.size, font: { family, weight: font.weight },
        ...(halo ? { halo: { color: rgba(halo.color, halo.opacity ?? 1), size: pt(halo.width) } } : {}),
      }],
    }
    : {
      type: "text", color: rgba(style.color), font,
      ...(halo ? { haloColor: rgba(halo.color, halo.opacity ?? 1), haloSize: pt(halo.width) } : {}),
    };
  return {
    labelExpressionInfo: { expression },
    ...(where ? { where } : {}),
    labelPlacement: placement,
    minScale: lo > 0 ? scaleAt(lo) : 0,
    maxScale: hi < 22 ? scaleAt(hi) : 0,   // 22, the slider's end: no limit
    symbol,
  };
}

/**
 * Registration keys for a label entry drawn by ArcGIS: only the settings it
 * draws, weights it has, and a halo without blur. fontAs: the font a 2D map
 * draws (scene: false), shown beside the font.
 */
export function arcgisLabelEntry({ scene = false } = {}) {
  return {
    own: ["font", "fontWeight", "fontSize", "color", "placement", "zoomRange", "effects"],
    props: { fontWeight: { type: "select", options: [{ value: 400, label: "Regular" }, { value: 700, label: "Bold" }], label: "Weight" } },
    effectTypes: { halo: ["width", "color", "opacity"] },
    ...(scene ? {} : { fontAs: arcgisFont }),
  };
}
