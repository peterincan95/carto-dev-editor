import "@arcgis/core/assets/esri/themes/light/main.css";
import "./style.css";
import "@arcgis/map-components/components/arcgis-map";
import "@arcgis/map-components/components/arcgis-zoom";
import FeatureLayer from "@arcgis/core/layers/FeatureLayer.js";
import Graphic from "@arcgis/core/Graphic.js";
import { STRINGS } from "./strings.js";
import { CONFIG } from "./config.js";
import { makePoints, makeZones } from "./data.js";
import { pointClasses, pointRenderer, zoneRenderer, editorLayers } from "./symbology.js";

// ---------------------------------------------------------------- copy

const get = (path) => path.split(".").reduce((o, k) => o?.[k], STRINGS);
document.title = STRINGS.pageTitle;
for (const el of document.querySelectorAll("[data-copy]")) el.textContent = get(el.dataset.copy);
for (const el of document.querySelectorAll("[data-copy-label]")) {
  el.setAttribute("aria-label", get(el.dataset.copyLabel));
  el.title = get(el.dataset.copyLabel);
}

// ---------------------------------------------------------------- legend

function renderLegend() {
  const points = document.getElementById("legend-points");
  const classes = pointClasses();
  points.replaceChildren(...CONFIG.points.groups.map((g) => {
    const li = document.createElement("li");
    li.innerHTML = `<span class="legend-group"></span><ul></ul>`;
    li.querySelector(".legend-group").textContent = STRINGS.legend.groups[g.id];
    li.querySelector("ul").append(...g.classes.map((c) => {
      const item = document.createElement("li");
      item.innerHTML = `<span class="swatch swatch-point"></span><span></span>`;
      item.firstChild.style.background = classes.find((k) => k.cls === c).color;
      item.lastChild.textContent = STRINGS.legend.classes[c.id];
      return item;
    }));
    return li;
  }));
  const zones = document.getElementById("legend-zones");
  zones.replaceChildren(...CONFIG.zoneColors.map((color, i) => {
    const item = document.createElement("li");
    item.innerHTML = `<span class="swatch"></span><span></span>`;
    item.firstChild.style.background = color;
    item.lastChild.textContent = STRINGS.legend.zoneBreaks[i];
    return item;
  }));
}

// ---------------------------------------------------------------- map

const mapEl = document.getElementById("map");
mapEl.basemap = CONFIG.basemap;
mapEl.center = CONFIG.center;
mapEl.zoom = CONFIG.zoom;

const fields = (extra) => [{ name: "oid", type: "oid" }, ...extra];

const zonesLayer = new FeatureLayer({
  title: "Zones",
  source: makeZones(CONFIG.center).map((z) => new Graphic(z)),
  objectIdField: "oid",
  geometryType: "polygon",
  spatialReference: { wkid: 4326 },
  fields: fields([{ name: "value", type: "double" }]),
  renderer: zoneRenderer(),
});

const pointsLayer = new FeatureLayer({
  title: "Points",
  source: makePoints(CONFIG.center, CONFIG.points.groups).map((p) => new Graphic(p)),
  objectIdField: "oid",
  geometryType: "point",
  spatialReference: { wkid: 4326 },
  fields: fields([{ name: "group", type: "string" }, { name: "cls", type: "string" }]),
  renderer: pointRenderer(),
});

await mapEl.viewOnReady();
mapEl.map.addMany([zonesLayer, pointsLayer]);
renderLegend();

document.getElementById("reset").addEventListener("click", () => {
  mapEl.view.goTo({ center: CONFIG.center, zoom: CONFIG.zoom });
});
document.getElementById("zones").addEventListener("change", (e) => {
  zonesLayer.visible = e.target.checked;
});

// Redraw after CONFIG changes
export function refreshSymbology() {
  pointsLayer.renderer = pointRenderer();
  zonesLayer.renderer = zoneRenderer();
  renderLegend();
}

function refreshScene() {
  if (mapEl.map.basemap?.id !== CONFIG.basemap) mapEl.basemap = CONFIG.basemap;
}

// The dev editor (dev server only: none of this reaches a build)
if (import.meta.env.DEV) {
  import("carto-dev-editor").then(({ editor }) => {
    editor.register("config", { refresh: refreshSymbology });
    editor.register("symbology", { refresh: refreshSymbology, view: mapEl.view, layers: editorLayers(pointsLayer) });
    editor.register("scene", {
      refresh: refreshScene,
      fields: [{ path: "CONFIG.basemap", type: "basemap" }],
      camera: {
        label: "Start view",
        get: () => ({
          "CONFIG.center": [+mapEl.view.center.longitude.toFixed(4), +mapEl.view.center.latitude.toFixed(4)],
          "CONFIG.zoom": Math.round(mapEl.view.zoom * 10) / 10,
        }),
      },
    });
  });
}
