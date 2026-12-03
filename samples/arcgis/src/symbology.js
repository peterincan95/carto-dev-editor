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

export function zoneRenderer() {
  const b = CONFIG.zoneBreaks;
  return {
    type: "class-breaks",
    field: "value",
    classBreakInfos: CONFIG.zoneColors.map((color, i) => ({
      minValue: b[i],
      maxValue: b[i + 1],
      label: STRINGS.legend.zoneBreaks[i],
      symbol: {
        type: "simple-fill",
        color: [...hexRgb(color), CONFIG.zoneOpacity],
        outline: { color: CONFIG.zoneOutlineColor, width: CONFIG.zoneOutlineWidth },
      },
    })),
  };
}

/**
 * The places layer as the dev editor's Symbology mode sees it. The zones layer
 * is left unregistered on purpose: the editor reads it from its renderer.
 */
export function editorLayers(pointsLayer) {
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
  }];
}
