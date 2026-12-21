// Renderers for the places and zones layers, worked out from CONFIG with the
// symbol hierarchy resolver (points -> group -> class). Shared by the map
// (main.js) and the 3D scene (scene.js).
import { CONFIG } from "./config.js";
import { STRINGS } from "./strings.js";
import { effective } from "./resolve.js";
import { rampStops, rampBytes, rampCss, position } from "./ramp.js";
import { toCIM, toSVG } from "./symbol.js";
import { ICONS } from "./icons.js";
import { registerEffects } from "./effects.js";
import { EFFECTS } from "./symbol-effects.js";
import { labelStyle, toLabelClass, arcgisLabelEntry } from "./labels.js";

registerEffects(EFFECTS);   // the effects made in the dev editor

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
    return { group: g, cls: c, color: v("color"), size: v("size"), opacity: v("opacity"), outlineColor: v("outlineColor"), outlineWidth: v("outlineWidth"), symbol: v("symbol") };
  }));
}

/** A class's layered symbol (see symbol.js) as SVG for the legend, or null without one */
export const symbolSvg = (k, geometry = "point", box = 16) => (k.symbol?.layers?.length
  ? toSVG(k.symbol, { color: k.color, opacity: k.opacity, icons: ICONS, geometry, box })
  : null);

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
        symbol: k.symbol?.layers?.length
          ? toCIM(k.symbol, { color: k.color, size: k.size, opacity: k.opacity, icons: ICONS })
          : {
            type: "simple-marker",
            size: k.size,
            color: [...hexRgb(k.color), k.opacity],
            outline: { color: k.outlineColor, width: k.outlineWidth },
          },
      })),
    })),
  };
}

/** Names for the places, "Trailheads 3", numbered within each class */
export function namePlaces(features) {
  const count = {};
  for (const f of features) {
    const n = (count[f.attributes.cls] = (count[f.attributes.cls] ?? 0) + 1);
    f.attributes.name = STRINGS.placeName.replace("{kind}", STRINGS.legend.classes[f.attributes.cls]).replace("{n}", n);
  }
  return features;
}

// Label classes switched off in the dev editor
export const hiddenLabels = new Set();

/** The places' labelingInfo: one ArcGIS label class per label class (a group of places) */
export function placeLabels(scene = false) {
  const L = CONFIG.labels.places;
  return L.classes.filter((c) => !hiddenLabels.has(c)).map((c) => toLabelClass(labelStyle([L, c]), {
    expression: "$feature.name", where: `group = '${c.id}'`, scene,
  }));
}

/** A zone class's label, from its range */
export function zoneLabel(c, i) {
  const n = CONFIG.zones.classes.length;
  const t = STRINGS.legend.zoneRange[i === 0 ? "first" : i === n - 1 ? "last" : "middle"];
  return t.replace("{min}", c.min).replace("{max}", c.max);
}

/** Every zone class with the values it draws with */
export function zoneClasses() {
  const z = CONFIG.zones;
  return z.classes.map((c, i) => {
    const v = (prop) => effective([z, c], prop);
    return { cls: c, label: zoneLabel(c, i), color: v("color"), opacity: v("opacity"), outlineColor: v("outlineColor"), outlineWidth: v("outlineWidth") };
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

/** Every district class with the values it draws with */
export function districtClasses() {
  const d = CONFIG.districts;
  return d.classes.map((c) => {
    const v = (prop) => effective([d, c], prop);
    return { cls: c, label: STRINGS.legend.districts[c.id], color: v("color"), fillOpacity: v("fillOpacity"), outlineColor: v("outlineColor"), outlineWidth: v("outlineWidth"), outlineOpacity: v("outlineOpacity"), symbol: v("symbol") };
  });
}

export function districtRenderer() {
  return {
    type: "unique-value",
    field: "kind",
    uniqueValueInfos: districtClasses().map((k) => ({
      value: k.cls.id,
      label: k.label,
      symbol: k.symbol?.layers?.length
        ? toCIM(k.symbol, { color: k.color, icons: ICONS, geometry: "polygon" })
        : {
          type: "simple-fill",
          color: [...hexRgb(k.color), k.fillOpacity],
          outline: { color: [...hexRgb(k.outlineColor), k.outlineOpacity], width: k.outlineWidth },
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

/** The elevation grid as an image, cell by cell along the ramp. Pass the canvas to repaint it. */
export function paintElevation(grid, canvas = document.createElement("canvas")) {
  const e = CONFIG.elevation;
  if (canvas.width !== grid.cols) canvas.width = grid.cols;
  if (canvas.height !== grid.rows) canvas.height = grid.rows;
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
  scale: { type: "scale" },   // linear, log, sqrt or custom
  rampMin: { type: "number", min, max, step, unit, label: "Ramp start" },
  rampMax: { type: "number", min, max, step, unit, label: "Ramp end" },
});

/** The label classes as the dev editor's Symbology mode sees them; refresh() redraws */
export function editorLabels(pointsLayer, refresh, scene = false) {
  return [{
    id: "placeLabels",
    label: STRINGS.legend.labelsHeading,
    geometry: "point",
    node: CONFIG.labels.places,
    ...arcgisLabelEntry({ scene }),
    visible: { get: () => pointsLayer.labelsVisible, set: (v) => { pointsLayer.labelsVisible = v; } },
    children: {
      key: "classes",
      label: (c) => STRINGS.legend.groups[c.id],
      setVisible: (c, on) => { if (on) hiddenLabels.delete(c); else hiddenLabels.add(c); refresh(); },
    },
  }];
}

/** The layers as the dev editor's Symbology mode sees them (all but points are optional: the 3D scene has only points) */
export function editorLayers(pointsLayer, zonesLayer, parcelsLayer, elevationLayer, districtsLayer) {
  const districts = {
    id: "districts",
    label: STRINGS.legend.districtsHeading,
    node: CONFIG.districts,
    layer: districtsLayer,
    nodeFor: (a) => CONFIG.districts.classes.find((c) => c.id === a.kind),
    props: {
      symbol: { type: "symbol", replaces: ["fillOpacity", "outlineColor", "outlineWidth", "outlineOpacity"] },
      color: { type: "color", label: "Fill colour" },
      fillOpacity: { type: "opacity" },
      outlineColor: { type: "color" },
      outlineWidth: { type: "number", min: 0, max: 6, step: 0.25, unit: "px" },
      outlineOpacity: { type: "opacity" },
    },
    own: ["symbol", "fillOpacity", "outlineColor", "outlineWidth", "outlineOpacity"],
    children: {
      key: "classes",
      label: (c) => STRINGS.legend.districts[c.id],
      own: ["symbol", "color", "fillOpacity", "outlineColor", "outlineWidth", "outlineOpacity"],
    },
  };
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
      breaks: { type: "breaks", min: 0, max: 100, step: 1, unit: "%", label: "Class breaks" },
    },
    own: ["breaks", "opacity", "outlineColor", "outlineWidth"],
    children: {
      key: "classes",
      label: (c, i) => zoneLabel(c, i),
      own: ["color", "opacity", "outlineColor", "outlineWidth"],
    },
  };
  return [{
    id: "points",
    label: STRINGS.legend.pointsHeading,
    node: CONFIG.points,
    layer: pointsLayer,
    nodeFor: (a) => CONFIG.points.groups.flatMap((g) => g.classes).find((c) => c.id === a.cls),
    props: {
      symbol: { type: "symbol", replaces: ["outlineColor", "outlineWidth"] },
      color: { type: "color" },
      size: { type: "number", min: 2, max: 40, step: 0.5, unit: "px" },
      opacity: { type: "opacity" },
      outlineColor: { type: "color" },
      outlineWidth: { type: "number", min: 0, max: 4, step: 0.25, unit: "px" },
    },
    own: ["symbol", "size", "opacity", "outlineColor", "outlineWidth"],
    derive: DERIVE,
    children: {
      key: "groups",
      label: (g) => STRINGS.legend.groups[g.id],
      own: ["symbol", "color", "size", "opacity", "outlineColor", "outlineWidth"],
      children: {
        key: "classes",
        label: (c) => STRINGS.legend.classes[c.id],
        own: ["symbol", "color", "size", "opacity", "outlineColor", "outlineWidth"],
      },
    },
  }, ...(districtsLayer ? [districts] : []), ...(parcelsLayer ? [parcels] : []), ...(zonesLayer ? [zones] : []), ...(elevationLayer ? [elevation] : [])];
}
