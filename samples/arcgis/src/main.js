import "@arcgis/core/assets/esri/themes/light/main.css";
import "./style.css";
import "@arcgis/map-components/components/arcgis-map";
import "@arcgis/map-components/components/arcgis-zoom";
import FeatureLayer from "@arcgis/core/layers/FeatureLayer.js";
import MediaLayer from "@arcgis/core/layers/MediaLayer.js";
import ImageElement from "@arcgis/core/layers/support/ImageElement.js";
import ExtentAndRotationGeoreference from "@arcgis/core/layers/support/ExtentAndRotationGeoreference.js";
import Graphic from "@arcgis/core/Graphic.js";
import * as reactiveUtils from "@arcgis/core/core/reactiveUtils.js";
import { STRINGS } from "./strings.js";
import { setRich } from "./rich.js";
import { CONFIG } from "./config.js";
import { basemapOf, showsBasemap } from "./basemap.js";
import { makePoints, makeZones, makeParcels, makeElevation, makeDistricts } from "./data.js";
import { symbolSvg, pointClasses, pointRenderer, zoneClasses, zoneRenderer, parcelRenderer, paintElevation, rampLegend, editorLayers, editorLabels, districtClasses, districtRenderer, namePlaces, placeLabels } from "./symbology.js";

// ---------------------------------------------------------------- copy

const get = (path) => path.split(".").reduce((o, k) => o?.[k], STRINGS);
document.title = STRINGS.pageTitle;
// Rich strings (data-rich) are a little HTML: see rich.js
for (const el of document.querySelectorAll("[data-copy]")) {
  const value = get(el.dataset.copy);
  if (Array.isArray(value)) {   // a list: one string per item
    el.replaceChildren(...value.map((s) => Object.assign(document.createElement("li"), { textContent: s })));
  } else if (el.hasAttribute("data-rich")) setRich(el, value);
  else el.textContent = value;
}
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
      const k = classes.find((x) => x.cls === c);
      const svg = symbolSvg(k);
      item.innerHTML = svg ? `<span class="swatch swatch-symbol">${svg}</span><span></span>` : `<span class="swatch swatch-point"></span><span></span>`;
      if (!svg) item.firstChild.style.background = k.color;
      item.lastChild.textContent = STRINGS.legend.classes[c.id];
      return item;
    }));
    return li;
  }));
  const zones = document.getElementById("legend-zones");
  zones.replaceChildren(...zoneClasses().map((k) => {
    const item = document.createElement("li");
    item.innerHTML = `<span class="swatch"></span><span></span>`;
    item.firstChild.style.background = k.color;
    item.lastChild.textContent = k.label;
    return item;
  }));
  document.getElementById("legend-districts").replaceChildren(...districtClasses().map((k) => {
    const item = document.createElement("li");
    const svg = symbolSvg(k, "polygon");
    item.innerHTML = svg ? `<span class="swatch swatch-symbol">${svg}</span><span></span>` : `<span class="swatch swatch-polygon"></span><span></span>`;
    if (!svg) { item.firstChild.style.background = k.color; item.firstChild.style.borderColor = k.outlineColor; }
    item.lastChild.textContent = k.label;
    return item;
  }));
  rampLegendIn("legend-parcels", CONFIG.parcels, money);
  rampLegendIn("legend-elevation", CONFIG.elevation, metres);
}

const money = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", notation: "compact", maximumSignificantDigits: 3 });
const metres = new Intl.NumberFormat(undefined, { style: "unit", unit: "meter", maximumFractionDigits: 0 });

// A continuous ramp: its gradient, and the values at its two ends
function rampLegendIn(id, cfg, format) {
  const { css, min, max } = rampLegend(cfg);
  const el = document.getElementById(id);
  el.innerHTML = `<div class="legend-ramp-bar"></div><div class="legend-ramp-ends"><span></span><span></span></div>`;
  el.firstChild.style.background = css;
  const [a, b] = el.querySelectorAll(".legend-ramp-ends span");
  a.textContent = format.format(min);
  b.textContent = format.format(max);
}

// ---------------------------------------------------------------- map

const mapEl = document.getElementById("map");
mapEl.basemap = basemapOf(CONFIG.basemap);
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

const districtsLayer = new FeatureLayer({
  title: "Districts",
  source: makeDistricts(CONFIG.center, CONFIG.districts.classes.map((c) => c.id)).map((d) => new Graphic(d)),
  objectIdField: "oid",
  geometryType: "polygon",
  spatialReference: { wkid: 4326 },
  fields: fields([{ name: "kind", type: "string" }]),
  renderer: districtRenderer(),
});

const parcelsLayer = new FeatureLayer({
  title: "Parcels",
  source: makeParcels(CONFIG.center).map((p) => new Graphic(p)),
  objectIdField: "oid",
  geometryType: "point",
  spatialReference: { wkid: 4326 },
  fields: fields([{ name: "value", type: "double" }]),
  renderer: parcelRenderer(),
});

// Elevation: a raster grid, painted into a canvas and placed on the map
const elevationGrid = makeElevation(CONFIG.center);
const elevationCanvas = paintElevation(elevationGrid);
const elevationImage = new ImageElement({
  image: elevationCanvas,
  georeference: new ExtentAndRotationGeoreference({ extent: { ...elevationGrid.extent, spatialReference: { wkid: 4326 } } }),
});
const elevationLayer = new MediaLayer({ title: "Elevation", source: [elevationImage], opacity: CONFIG.elevation.opacity });

const pointsLayer = new FeatureLayer({
  title: "Points",
  source: namePlaces(makePoints(CONFIG.center, CONFIG.points.groups)).map((p) => new Graphic(p)),
  objectIdField: "oid",
  geometryType: "point",
  spatialReference: { wkid: 4326 },
  fields: fields([{ name: "group", type: "string" }, { name: "cls", type: "string" }, { name: "name", type: "string" }]),
  renderer: pointRenderer(),
  labelingInfo: placeLabels(),
});

// What each layer is drawn with now, taken as they're built: the dev editor may
// change CONFIG while the view loads (bringing back unsaved edits after a reload),
// and its first refresh must then see those as changes
const drawn = new Map(looks().map(([layer, look]) => [layer, JSON.stringify(look)]));

await mapEl.viewOnReady();
mapEl.map.addMany([elevationLayer, zonesLayer, districtsLayer, parcelsLayer, pointsLayer]);
renderLegend();

document.getElementById("reset").addEventListener("click", () => {
  mapEl.view.goTo({ center: CONFIG.center, zoom: CONFIG.zoom });
});
for (const [id, layer] of [["zones", zonesLayer], ["districts", districtsLayer], ["parcels", parcelsLayer], ["elevation", elevationLayer]]) {
  const box = document.getElementById(id);
  layer.visible = box.checked;
  box.addEventListener("change", () => { layer.visible = box.checked; });
  reactiveUtils.watch(() => layer.visible, (v) => { box.checked = v; });   // switched elsewhere (the dev editor)
}

// What each layer is drawn from, so a change to one layer doesn't redraw the rest
function looks() {
  const { opacity: _, ...ramp } = CONFIG.elevation;
  return [
    [pointsLayer, pointRenderer()], [zonesLayer, zoneRenderer()], [districtsLayer, districtRenderer()],
    [parcelsLayer, parcelRenderer()], [elevationLayer, ramp], ["labels", placeLabels()],
  ];
}

// Redraw after CONFIG changes
export function refreshSymbology() {
  for (const [layer, look] of looks()) {
    const now = JSON.stringify(look);
    if (drawn.get(layer) === now) continue;
    drawn.set(layer, now);
    if (layer === "labels") { pointsLayer.labelingInfo = look; continue; }
    if (layer !== elevationLayer) { layer.renderer = look; continue; }
    // Repaint the raster in place: a new element would leave a gap until ArcGIS has loaded it.
    // ArcGIS keeps an element's first picture, but takes it again, in the same frame, when animationOptions is set
    paintElevation(elevationGrid, elevationCanvas);
    elevationImage.animationOptions = { playing: false };
  }
  elevationLayer.opacity = CONFIG.elevation.opacity;
  renderLegend();
}

function refreshScene() {
  if (!showsBasemap(mapEl.map.basemap, CONFIG.basemap)) mapEl.basemap = basemapOf(CONFIG.basemap);
}

// The dev editor (dev server only: none of this reaches a build)
if (import.meta.env.DEV) {
  import("carto-dev-editor").then(({ editor }) => {
    editor.register("symbology", {
      refresh: refreshSymbology, view: mapEl.view,
      layers: editorLayers(pointsLayer, zonesLayer, parcelsLayer, elevationLayer, districtsLayer),
      labels: editorLabels(pointsLayer, refreshSymbology),
    });
    editor.register("performance", {
      stats: () => ({
        "Map updating": mapEl.view.updating ? "yes" : "no",
        "Features": [pointsLayer, parcelsLayer, zonesLayer].map((l) => `${l.title} ${l.source.length}`).join(", "),
        "Elevation raster": `${elevationGrid.cols} × ${elevationGrid.rows} cells`,
        "Layers": `${mapEl.map.layers.length} (+ ${mapEl.map.basemap?.baseLayers.length ?? 0} basemap)`,
      }),
    });
    editor.register("settings", {
      refresh: refreshScene,
      main: ["CONFIG.basemap"],   // the settings that change the look most; the rest are a + away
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
