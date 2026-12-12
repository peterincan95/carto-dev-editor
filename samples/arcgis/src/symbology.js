// Renderers for the places and zones layers, worked out from CONFIG with the
// symbol hierarchy resolver (points -> group -> class). Shared by the map
// (main.js) and the 3D scene (scene.js).
import { CONFIG } from "./config.js";
import { STRINGS } from "./strings.js";
import { effective } from "./resolve.js";
import { rampStops, rampBytes, rampCss, position, RAMP_SCALES } from "./ramp.js";

export const DERIVE = { color: "lighten" };

export const hexRgb = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** Every point class with the values it draws with */
export function pointClasses() {
  const p = CONFIG.points;
  return p.groups.flatMap((g) => g.classes.map((c) => {
    const chain = [p, g, c];
    const v = (prop) => effective(chain, prop, DERIVE);
    return { group: g, cls: c, color: v("color"), size: v("size"), opacity: v("opacity"), outlineColor: v("outlineColor"), outlineWidth: v("outlineWidth") };
  }));
}

export function pointRenderer() {
  const classes = pointClasses();
  return {
    type: "unique-value",
    field: "cls",
    uniqueValueGroups: CONFIG.points.groups.map((g) => ({
      heading: STRINGS.legend.groups[g.id],
      classes: classes.filter((k) => k.group === g).map((k) => ({
        label: STRINGS.legend.classes[k.cls.id],
        values: k.cls.id,
        symbol: {
          type: "simple-marker",
          size: k.size,
          color: [...hexRgb(k.color), k.opacity],
          outline: { color: k.outlineColor, width: k.outlineWidth },
        },
      })),
    })),
  };
}

/** Every zone class with the values it draws with */
export function zoneClasses() {
  const z = CONFIG.zones;
  return z.classes.map((c, i) => {
    const v = (prop) => effective([z, c], prop);
    return { cls: c, label: STRINGS.legend.zoneBreaks[i], color: v("color"), opacity: v("opacity"), outlineColor: v("outlineColor"), outlineWidth: v("outlineWidth") };
  });
}

export function zoneRenderer() {
  return {
    type: "class-breaks",
    field: "value",
    classBreakInfos: zoneClasses().map((k) => ({
      minValue: k.cls.min,
      maxValue: k.cls.max,
      label: k.label,
      symbol: {
        type: "simple-fill",
        color: [...hexRgb(k.color), k.opacity],
        outline: { color: k.outlineColor, width: k.outlineWidth },
      },
    })),
  };
}

/** Parcels: one symbol, coloured by value along the ramp (a colour visual variable) */
export function parcelRenderer() {
  const p = CONFIG.parcels;
  // Stops evenly spaced in the ramp's scale, so a log ramp spreads like the data
  const stops = rampStops(p, p.scale === "linear" ? 8 : 12);
  return {
    type: "simple",
    symbol: {
      type: "simple-marker",
      size: p.size,
      color: [128, 128, 128, p.opacity],
      outline: { color: p.outlineColor, width: p.outlineWidth },
    },
    visualVariables: [{
      type: "color",
      field: "value",
      stops: stops.map((s) => ({ value: s.value, color: [...hexRgb(s.color), p.opacity] })),
    }],
  };
}

/** A ramp's legend: its gradient (banded when it has steps) and the values at its ends */
export const rampLegend = (cfg) => ({ css: rampCss(cfg.colormap, cfg.reverseColormap, cfg.steps ?? 0), min: cfg.rampMin, max: cfg.rampMax });

/** The elevation grid as an image, cell by cell along the ramp (into a new canvas) */
export function paintElevation(grid) {
  const e = CONFIG.elevation;
  const canvas = document.createElement("canvas");
  canvas.width = grid.cols;
  canvas.height = grid.rows;
  const ctx = canvas.getContext("2d");
  const img = ctx.createImageData(grid.cols, grid.rows);
  const lut = rampBytes(e.colormap, e.reverseColormap, 256);
  const steps = Math.max(0, Math.round(e.steps ?? 0));
  for (let k = 0; k < grid.values.length; k++) {
    let t = Math.max(0, Math.min(1, position(grid.values[k], e)));
    if (steps) t = (Math.min(Math.floor(t * steps), steps - 1) + 0.5) / steps;
    const c = Math.round(t * 255) * 4;
    img.data[k * 4] = lut[c];
    img.data[k * 4 + 1] = lut[c + 1];
    img.data[k * 4 + 2] = lut[c + 2];
    img.data[k * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

const rampProps = (min, max, step, unit) => ({
  colormap: { type: "colormap", label: "Colour ramp" },
  scale: { type: "select", options: RAMP_SCALES },
  rampMin: { type: "number", min, max, step, unit, label: "Ramp start" },
  rampMax: { type: "number", min, max, step, unit, label: "Ramp end" },
});

/** The layers as the dev editor's Symbology mode sees them (zonesLayer is optional: the 3D scene has none) */
export function editorLayers(pointsLayer, zonesLayer, parcelsLayer, elevationLayer) {
  const parcels = {
    id: "parcels",
    label: STRINGS.legend.parcelsHeading,
    node: CONFIG.parcels,
    layer: parcelsLayer,
    props: {
      ...rampProps(0, 10000000, 10000, "$"),
      size: { type: "number", min: 1, max: 20, step: 0.5, unit: "px" },
      opacity: { type: "opacity" },
      outlineColor: { type: "color" },
      outlineWidth: { type: "number", min: 0, max: 2, step: 0.05, unit: "px" },
    },
    own: ["colormap", "scale", "rampMin", "rampMax", "size", "opacity", "outlineColor", "outlineWidth"],
  };
  const elevation = {
    id: "elevation",
    label: STRINGS.legend.elevationHeading,
    node: CONFIG.elevation,
    layer: elevationLayer,
    props: {
      ...rampProps(0, 2000, 10, "m"),
      steps: { type: "number", min: 0, max: 20, step: 1, label: "Bands (0 for smooth)" },
      opacity: { type: "opacity" },
    },
    own: ["colormap", "scale", "rampMin", "rampMax", "steps", "opacity"],
  };
  const zones = {
    id: "zones",
    label: STRINGS.legend.zonesHeading,
    node: CONFIG.zones,
    layer: zonesLayer,
    nodeFor: (a) => CONFIG.zones.classes.find((c) => a.value >= c.min && a.value <= c.max),
    props: {
      color: { type: "color" },
      opacity: { type: "opacity" },
      outlineColor: { type: "color" },
      outlineWidth: { type: "number", min: 0, max: 4, step: 0.25, unit: "px" },
      min: { type: "number", min: 0, max: 100, step: 1, unit: "%" },
      max: { type: "number", min: 0, max: 100, step: 1, unit: "%" },
    },
    own: ["opacity", "outlineColor", "outlineWidth"],
    children: {
      key: "classes",
      label: (c, i) => STRINGS.legend.zoneBreaks[i],
      own: ["color", "min", "max", "opacity", "outlineColor", "outlineWidth"],
    },
  };
  return [{
    id: "points",
    label: STRINGS.legend.pointsHeading,
    node: CONFIG.points,
    layer: pointsLayer,
    nodeFor: (a) => CONFIG.points.groups.find((g) => g.id === a.group)?.classes.find((c) => c.id === a.cls),
    props: {
      color: { type: "color" },
      size: { type: "number", min: 2, max: 30, step: 0.5, unit: "px" },
      opacity: { type: "opacity" },
      outlineColor: { type: "color" },
      outlineWidth: { type: "number", min: 0, max: 4, step: 0.25, unit: "px" },
    },
    own: ["size", "opacity", "outlineColor", "outlineWidth"],
    derive: DERIVE,
    children: {
      key: "groups",
      label: (g) => STRINGS.legend.groups[g.id],
      own: ["color", "size", "opacity", "outlineColor", "outlineWidth"],
      children: {
        key: "classes",
        label: (c) => STRINGS.legend.classes[c.id],
        own: ["color", "size", "opacity", "outlineColor", "outlineWidth"],
      },
    },
  }, ...(parcelsLayer ? [parcels] : []), ...(zonesLayer ? [zones] : []), ...(elevationLayer ? [elevation] : [])];
}
