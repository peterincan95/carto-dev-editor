import "@arcgis/core/assets/esri/themes/light/main.css";
import "./style.css";
import "@arcgis/map-components/components/arcgis-scene";
import FeatureLayer from "@arcgis/core/layers/FeatureLayer.js";
import Graphic from "@arcgis/core/Graphic.js";
import { STRINGS } from "./strings.js";
import { CONFIG } from "./config.js";
import { makePoints } from "./data.js";
import { pointClasses, pointRenderer, editorLayers } from "./symbology.js";

// ---------------------------------------------------------------- copy

const get = (path) => path.split(".").reduce((o, k) => o?.[k], STRINGS);
document.title = STRINGS.scene.pageTitle;
for (const el of document.querySelectorAll("[data-copy]")) el.textContent = get(el.dataset.copy);

// ---------------------------------------------------------------- legend

function renderLegend() {
  const classes = pointClasses();
  document.getElementById("legend-points").replaceChildren(...CONFIG.points.groups.map((g) => {
    const li = document.createElement("li");
    li.innerHTML = `<span class="legend-group"></span><ul></ul>`;
    li.querySelector(".legend-group").textContent = STRINGS.legend.groups[g.id];
    li.querySelector("ul").append(...classes.filter((k) => k.group === g).map((k) => {
      const item = document.createElement("li");
      item.innerHTML = `<span class="swatch swatch-point"></span><span></span>`;
      item.firstChild.style.background = k.color;
      item.lastChild.textContent = STRINGS.legend.classes[k.cls.id];
      return item;
    }));
    return li;
  }));
}

// ---------------------------------------------------------------- scene

const sceneEl = document.getElementById("map");
const S = CONFIG.scene;
sceneEl.basemap = S.basemap;
sceneEl.camera = { position: { longitude: S.camera.position[0], latitude: S.camera.position[1], z: S.camera.position[2] }, heading: S.camera.heading, tilt: S.camera.tilt };

const pointsLayer = new FeatureLayer({
  title: "Points",
  source: makePoints(CONFIG.center, CONFIG.points.groups).map((p) => new Graphic(p)),
  objectIdField: "oid",
  geometryType: "point",
  spatialReference: { wkid: 4326 },
  fields: [{ name: "oid", type: "oid" }, { name: "group", type: "string" }, { name: "cls", type: "string" }],
  renderer: pointRenderer(),
  elevationInfo: { mode: "relative-to-ground", offset: S.pointHeight },
});

await sceneEl.viewOnReady();
sceneEl.map.add(pointsLayer);
applyEnvironment();
renderLegend();

// Lighting, atmosphere and weather from CONFIG.scene
function applyEnvironment() {
  const env = sceneEl.view.environment;
  env.lighting = S.lighting === "virtual"
    ? { type: "virtual", directShadowsEnabled: S.shadows }
    : { type: "sun", date: new Date(S.date), directShadowsEnabled: S.shadows };
  env.atmosphereEnabled = S.atmosphere;
  env.weather = S.weather === "foggy" ? { type: "foggy", fogStrength: 0.5 }
    : S.weather === "sunny" ? { type: "sunny", cloudCover: S.cloudCover }
    : { type: S.weather, cloudCover: S.cloudCover };
}

function refreshSymbology() {
  pointsLayer.renderer = pointRenderer();
  renderLegend();
}

function refreshScene() {
  if (sceneEl.map.basemap?.id !== S.basemap) sceneEl.basemap = S.basemap;
  pointsLayer.elevationInfo = { mode: "relative-to-ground", offset: S.pointHeight };
  applyEnvironment();
}

// The dev editor (dev server only: none of this reaches a build)
if (import.meta.env.DEV) {
  import("carto-dev-editor").then(({ editor }) => {
    editor.register("config", { refresh: refreshSymbology });
    editor.register("symbology", { refresh: refreshSymbology, view: sceneEl.view, layers: editorLayers(pointsLayer) });
    editor.register("scene", {
      refresh: refreshScene,
      fields: [
        { path: "CONFIG.scene.basemap", type: "basemap" },
        { heading: "Lighting" },
        { path: "CONFIG.scene.lighting", type: "select", options: ["sun", "virtual"] },
        { path: "CONFIG.scene.date", type: "datetime", label: "Sun date and time" },
        { path: "CONFIG.scene.shadows" },
        { heading: "Atmosphere" },
        { path: "CONFIG.scene.atmosphere" },
        { path: "CONFIG.scene.weather", type: "select", options: ["sunny", "cloudy", "rainy", "snowy", "foggy"] },
        { path: "CONFIG.scene.cloudCover", type: "opacity" },
        { heading: "Data" },
        { path: "CONFIG.scene.pointHeight", min: 0, max: 1000, step: 10, unit: "m" },
      ],
      camera: {
        label: "Start camera",
        get: () => {
          const c = sceneEl.view.camera;
          return {
            "CONFIG.scene.camera.position": [+c.position.longitude.toFixed(4), +c.position.latitude.toFixed(4), Math.round(c.position.z)],
            "CONFIG.scene.camera.heading": Math.round(c.heading),
            "CONFIG.scene.camera.tilt": Math.round(c.tilt),
          };
        },
      },
    });
  });
}
