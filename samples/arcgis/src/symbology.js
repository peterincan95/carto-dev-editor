// Renderers for the places and zones layers, worked out from CONFIG with the
// symbol hierarchy resolver (points -> group -> class). Shared by the map
// (main.js) and the 3D scene (scene.js).
import { CONFIG } from "./config.js";
import { STRINGS } from "./strings.js";
import { effective } from "./resolve.js";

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

/** The layers as the dev editor's Symbology mode sees them (zonesLayer is optional: the 3D scene has none) */
export function editorLayers(pointsLayer, zonesLayer) {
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
  }, ...(zonesLayer ? [zones] : [])];
}
