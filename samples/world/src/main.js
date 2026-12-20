// The world sample: Natural Earth 10m data on Equal Earth, drawn with WebGL2.
// The data is built by scripts/build-world-data.py into public/data.
import "./style.css";
import { CONFIG } from "./config.js";
import { STRINGS } from "./strings.js";
import { effective } from "./resolve.js";
import { forward, inverse } from "./projection.js";
import { createRenderer } from "./renderer.js";
import { createView } from "./view.js";
import { rgb } from "./gl.js";

const BASE = `${import.meta.env.BASE_URL}data/`;
const get = (path) => path.split(".").reduce((o, k) => o?.[k], STRINGS);

// ---------------------------------------------------------------- copy

document.title = STRINGS.pageTitle;
for (const el of document.querySelectorAll("[data-copy]")) el.textContent = get(el.dataset.copy);
for (const el of document.querySelectorAll("[data-copy-label]")) {
  el.setAttribute("aria-label", get(el.dataset.copyLabel));
  el.title = get(el.dataset.copyLabel);
}

// ---------------------------------------------------------------- data

async function loadWorld() {
  const json = (url) => fetch(url).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`${url}: ${r.status}`))));
  const bin = (url, Type) => fetch(url).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`${url}: ${r.status}`)))).then((b) => new Type(b));
  const meta = await json(`${BASE}world.json`);
  const relief = await json(`${BASE}relief.json`).catch(() => null);
  const layers = {};
  await Promise.all(Object.entries(meta.layers).map(async ([name, info]) => {
    const [pos, fid, attrs, idx] = await Promise.all([
      bin(`${BASE}${name}.pos.bin`, Float32Array),
      bin(`${BASE}${name}.fid.bin`, Uint16Array),
      json(`${BASE}${name}.json`),
      info.kind === "polygon" ? bin(`${BASE}${name}.idx.bin`, Uint32Array) : null,
    ]);
    // Line breaks are NaN in the file: a far-off number the shader can test for
    if (info.kind === "line") for (let i = 0; i < pos.length; i++) if (pos[i] !== pos[i]) pos[i] = 1e9;
    layers[name] = { ...info, pos, fid, attrs, idx };
  }));
  return { ...meta, relief, layers, base: BASE };
}

// ---------------------------------------------------------------- look

// Layers top to bottom, as in the legend
const ORDER = ["cities", "roads", "borders", "states", "countries", "relief"];
const shown = Object.fromEntries(ORDER.map((id) => [id, true]));
const hidden = new Set();   // class config objects switched off

const classOf = (node, id) => node.classes.find((c) => c.id === id);
// A class's resolved values, worked out once per class
function perClass(node, props) {
  const out = new Map();
  for (const c of node.classes) {
    const chain = [node, c];
    out.set(c.id, { off: hidden.has(c), ...Object.fromEntries(props.map((p) => [p, effective(chain, p)])) });
  }
  return out;
}
// Population to a size factor: 10 thousand and under at the small end, 10 million and over at the large
const popFactor = (pop) => Math.max(0, Math.min(1, (Math.log10(Math.max(pop, 1)) - 4) / 3));

function styleLayers(r, world) {
  const L = r.layers;
  // Countries: fills by class, and the coastline from the layer's outline
  {
    const k = perClass(CONFIG.countries, ["color", "fillOpacity"]);
    const { attrs } = world.layers.countries;
    for (let i = 0; i < attrs.c.length; i++) {
      const s = k.get(attrs.c[i]);
      const [cr, cg, cb] = rgb(s?.color ?? "#cccccc");
      L.countries.feat.set(i, 0, cr, cg, cb, !s || s.off ? 0 : s.fillOpacity);
    }
    L.countries.feat.upload();
    const c = CONFIG.countries;
    const [cr, cg, cb] = rgb(c.outlineColor);
    for (let i = 0; i < world.layers.coastline.features; i++) {
      L.coastline.feat.set(i, 0, cr, cg, cb, c.outlineOpacity);
      L.coastline.feat.set(i, 1, c.outlineWidth, 0, 0, 0);
    }
    L.coastline.feat.upload();
  }
  for (const id of ["states", "borders", "roads"]) {
    const k = perClass(CONFIG[id], ["color", "width", "opacity"]);
    const { attrs } = world.layers[id];
    for (let i = 0; i < attrs.c.length; i++) {
      const s = k.get(attrs.c[i]);
      const [cr, cg, cb] = rgb(s?.color ?? "#888888");
      L[id].feat.set(i, 0, cr, cg, cb, !s || s.off ? 0 : s.opacity);
      L[id].feat.set(i, 1, s?.width ?? 1, attrs.r?.[i] ?? 0, 0, 0);
    }
    L[id].feat.upload();
  }
  {
    const node = CONFIG.cities;
    const k = perClass(node, ["color", "size", "fillOpacity", "outlineColor", "outlineWidth", "outlineOpacity"]);
    const { attrs } = world.layers.cities;
    for (let i = 0; i < attrs.c.length; i++) {
      const s = k.get(attrs.c[i]);
      if (!s) { L.cities.feat.set(i, 0, 0, 0, 0, 0); L.cities.feat.set(i, 1, 0, 0, 0, 0); continue; }
      const [fr, fg, fb] = rgb(s.color);
      const [or, og, ob] = rgb(s.outlineColor);
      const size = s.size * (1 + node.populationScaling * (popFactor(attrs.p[i]) * 1.6 - 0.6));
      L.cities.feat.set(i, 0, fr, fg, fb, s.off ? 0 : s.fillOpacity);
      L.cities.feat.set(i, 1, or, og, ob, s.off ? 0 : s.outlineOpacity);
      L.cities.feat.set(i, 2, size, attrs.r[i], s.outlineWidth, 0);
    }
    L.cities.feat.upload();
  }
}

// What a layer shows at a zoom: fades in over half a zoom step to its minZoom; more ranks deeper in
function gateOf(node, zoom) {
  const over = zoom - (node.minZoom ?? 0);
  return {
    fade: Math.max(0, Math.min(1, over * 2 + 1)),
    maxRank: node.rankAtMinZoom != null ? node.rankAtMinZoom + Math.max(0, over) * node.ranksPerZoom : 1e9,
  };
}

// ---------------------------------------------------------------- map

const canvas = document.getElementById("map");
let world = null, renderer = null, view = null;
let frame = 0, renderMs = 0;

function requestFrame() {
  if (frame || !renderer) return;
  frame = requestAnimationFrame((now) => {
    frame = 0;
    const moving = view.tick(now);
    const t0 = performance.now();
    const zoom = view.state.zoom;
    const gate = Object.fromEntries(["states", "borders", "roads", "cities"].map((id) => [id, gateOf(CONFIG[id], zoom)]));
    renderer.draw(view.state, view.scale(), CONFIG, shown, gate);
    renderMs = performance.now() - t0;
    if (moving || view.busy()) requestFrame();
  });
}

function startView() {
  const [x, y] = forward(CONFIG.view.longitude, CONFIG.view.latitude);
  return [x, y, CONFIG.view.zoom];
}

// ---------------------------------------------------------------- legend

const legend = document.getElementById("legend");
function swatch(id) {
  const el = document.createElement("span");
  el.className = `swatch swatch-${id}`;
  if (id === "relief") el.style.background = `linear-gradient(90deg, ${CONFIG.relief.shadowColor}, ${CONFIG.relief.highlightColor})`;
  else if (id === "countries") el.style.background = `linear-gradient(90deg, ${CONFIG.countries.classes.map((c, i, a) => `${c.color} ${(i / a.length) * 100}% ${((i + 1) / a.length) * 100}%`).join(", ")})`;
  else if (id === "cities") el.style.background = CONFIG.cities.classes[0].color;
  else el.style.background = effective([CONFIG[id], CONFIG[id].classes[0]], "color");
  return el;
}
function drawLegend() {
  legend.replaceChildren(...ORDER.map((id) => {
    const li = document.createElement("li");
    const label = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = shown[id];
    box.addEventListener("change", () => { shown[id] = box.checked; requestFrame(); });
    label.append(box, swatch(id), document.createTextNode(STRINGS.legend[id]));
    li.append(label);
    return li;
  }));
}

function refresh() {
  if (!renderer) return;
  styleLayers(renderer, world);
  drawLegend();
  requestFrame();
}

// ---------------------------------------------------------------- picking

// The class under the pointer, top layer first: { layer, node } or null
function pick(e) {
  if (!world) return null;
  const [px, py] = view.local(e);
  const [wx, wy] = view.toWorld(px, py);
  const s = view.scale();
  const zoom = view.state.zoom;
  const SLOP = 3;   // px
  const L = renderer.layers;
  const found = (id, f) => ({ layer: id, node: classOf(CONFIG[id], world.layers[id].attrs.c[f]) });

  if (shown.cities) {
    const g = gateOf(CONFIG.cities, zoom);
    const { pos } = world.layers.cities;
    const d = L.cities.feat.data;
    let best = -1, bestD = Infinity;
    if (g.fade > 0) {
      for (let f = 0; f < world.layers.cities.features; f++) {
        const t = f * 3 * 4;
        if (Math.max(d[t + 3], d[t + 7]) <= 0 || d[t + 9] > g.maxRank) continue;
        const dist = Math.hypot((pos[f * 2] - wx) * s, (pos[f * 2 + 1] - wy) * s);
        if (dist <= d[t + 8] / 2 + SLOP && dist < bestD) { best = f; bestD = dist; }
      }
    }
    if (best >= 0) return found("cities", best);
  }
  for (const id of ["roads", "borders", "states"]) {
    if (!shown[id]) continue;
    const g = gateOf(CONFIG[id], zoom);
    if (g.fade <= 0) continue;
    const { pos, fid } = world.layers[id];
    const d = L[id].feat.data;
    let best = -1, bestD = Infinity;
    for (let i = 0; i + 1 < pos.length / 2; i++) {
      const ax = pos[i * 2], ay = pos[i * 2 + 1], bx = pos[i * 2 + 2], by = pos[i * 2 + 3];
      if (ax > 100 || bx > 100) continue;
      const f = fid[i];
      const t = f * 2 * 4;
      if (d[t + 3] <= 0 || d[t + 5] > g.maxRank) continue;
      const dx = bx - ax, dy = by - ay;
      const k = Math.max(0, Math.min(1, ((wx - ax) * dx + (wy - ay) * dy) / (dx * dx + dy * dy || 1)));
      const dist = Math.hypot(ax + dx * k - wx, ay + dy * k - wy) * s;
      if (dist <= d[t + 4] / 2 + SLOP && dist < bestD) { best = f; bestD = dist; }
    }
    if (best >= 0) return found(id, best);
  }
  if (shown.countries) {
    const { pos, idx, fid } = world.layers.countries;
    const d = L.countries.feat.data;
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i], b = idx[i + 1], c = idx[i + 2];
      const ax = pos[a * 2], ay = pos[a * 2 + 1], bx = pos[b * 2], by = pos[b * 2 + 1], cx = pos[c * 2], cy = pos[c * 2 + 1];
      const d1 = (wx - bx) * (ay - by) - (ax - bx) * (wy - by);
      const d2 = (wx - cx) * (by - cy) - (bx - cx) * (wy - cy);
      const d3 = (wx - ax) * (cy - ay) - (cx - ax) * (wy - ay);
      const neg = d1 < 0 || d2 < 0 || d3 < 0, pos_ = d1 > 0 || d2 > 0 || d3 > 0;
      if (!(neg && pos_) && d[fid[a] * 4 + 3] > 0) return found("countries", fid[a]);
    }
  }
  return null;
}

// ---------------------------------------------------------------- start

document.getElementById("zoom-in").addEventListener("click", () => view?.zoomTo(view.state.zoom + 1));
document.getElementById("zoom-out").addEventListener("click", () => view?.zoomTo(view.state.zoom - 1));
document.getElementById("home").addEventListener("click", () => view?.flyTo(...startView()));
addEventListener("resize", () => requestFrame());

loadWorld().then((w) => {
  world = w;
  renderer = createRenderer(canvas, world);
  renderer.onTile = requestFrame;
  view = createView(canvas, world, requestFrame);
  view.set(...startView());
  refresh();
  if (import.meta.env.DEV) {
    Object.assign(window, { __world: { world, renderer, view, CONFIG } });
    register();
  }
}).catch((err) => {
  console.error(err);
  document.getElementById("notice").hidden = false;
});

// ---------------------------------------------------------------- dev editor

function register() {
  import("carto-dev-editor").then(({ editor }) => {
    const r1 = (v) => Math.round(v * 10) / 10;
    editor.register("settings", {
      refresh,
      main: ["CONFIG.oceanColor", "CONFIG.backgroundColor", "CONFIG.outlineColor"],
      fields: {
        "CONFIG.outlineWidth": { min: 0, max: 4, step: 0.25, unit: "px" },
        "CONFIG.navigation.maxZoom": { min: 2, max: 12, step: 0.5 },
        "CONFIG.navigation.zoomSpeed": { min: 0.2, max: 3, step: 0.1 },
        "CONFIG.navigation.margin": { min: 0, max: 120, step: 1, unit: "px" },
      },
      camera: {
        label: "Start view",
        get: () => {
          const [lon, lat] = inverse(view.state.x, view.state.y);
          return { "CONFIG.view.longitude": r1(lon), "CONFIG.view.latitude": r1(lat), "CONFIG.view.zoom": Math.round(view.state.zoom * 100) / 100 };
        },
      },
    });

    const visible = (id) => ({ get: () => shown[id], set: (on) => { shown[id] = on; drawLegend(); requestFrame(); } });
    const setVisible = (obj, on) => { if (on) hidden.delete(obj); else hidden.add(obj); refresh(); };
    const classes = (own) => ({ key: "classes", label: (c) => STRINGS.legend.classes[c.id] ?? c.id, own, setVisible });
    const zoomProps = {
      minZoom: { type: "number", min: 0, max: 10, step: 0.25, label: "Shown from zoom" },
      rankAtMinZoom: { type: "number", min: 0, max: 10, step: 0.5, label: "Rank at that zoom" },
      ranksPerZoom: { type: "number", min: 0, max: 4, step: 0.1, label: "Ranks added per zoom" },
    };
    const lineProps = {
      color: { type: "color" },
      width: { type: "number", min: 0.25, max: 6, step: 0.05, unit: "px" },
      opacity: { type: "opacity" },
    };
    const lineLayer = (id, extra = []) => ({
      id, label: STRINGS.legend[id], geometry: "line", node: CONFIG[id], visible: visible(id),
      props: { ...lineProps, ...zoomProps },
      own: ["color", "width", "opacity", "minZoom", ...extra],
      children: classes(["color", "width", "opacity"]),
    });

    editor.register("symbology", {
      refresh,
      pick,
      layers: [
        {
          id: "cities", label: STRINGS.legend.cities, geometry: "point", node: CONFIG.cities, visible: visible("cities"),
          props: {
            color: { type: "color" },
            size: { type: "number", min: 1, max: 24, step: 0.5, unit: "px" },
            fillOpacity: { type: "opacity" },
            outlineColor: { type: "color" },
            outlineWidth: { type: "number", min: 0, max: 4, step: 0.25, unit: "px" },
            outlineOpacity: { type: "opacity" },
            populationScaling: { type: "opacity", label: "Size by population" },
            ...zoomProps,
          },
          own: ["size", "fillOpacity", "outlineColor", "outlineWidth", "outlineOpacity", "populationScaling", "minZoom", "rankAtMinZoom", "ranksPerZoom"],
          children: classes(["color", "size", "fillOpacity", "outlineColor", "outlineWidth", "outlineOpacity"]),
        },
        lineLayer("roads", ["rankAtMinZoom", "ranksPerZoom"]),
        lineLayer("borders"),
        lineLayer("states"),
        {
          id: "countries", label: STRINGS.legend.countries, geometry: "polygon", node: CONFIG.countries, visible: visible("countries"),
          props: {
            color: { type: "color", label: "Fill colour" },
            fillOpacity: { type: "opacity" },
            blend: { type: "select", options: ["multiply", "normal"] },
            outlineColor: { type: "color", label: "Coastline colour" },
            outlineWidth: { type: "number", min: 0, max: 4, step: 0.05, unit: "px", label: "Coastline width" },
            outlineOpacity: { type: "opacity", label: "Coastline opacity" },
          },
          own: ["blend", "fillOpacity", "outlineColor", "outlineWidth", "outlineOpacity"],
          children: classes(["color", "fillOpacity"]),
        },
        {
          id: "relief", label: STRINGS.legend.relief, geometry: "polygon", node: CONFIG.relief, visible: visible("relief"),
          props: {
            opacity: { type: "opacity" },
            blend: { type: "select", options: ["multiply", "normal"] },
            brightness: { type: "number", min: -1, max: 1, step: 0.01 },
            contrast: { type: "number", min: 0, max: 3, step: 0.05 },
            shadowColor: { type: "color" },
            highlightColor: { type: "color" },
            sharpness: { type: "number", min: 0.5, max: 2, step: 0.05, unit: "×" },
          },
          own: ["opacity", "blend", "brightness", "contrast", "shadowColor", "highlightColor", "sharpness"],
        },
      ],
    });

    editor.register("performance", {
      stats: () => {
        const s = renderer.stats;
        const loaded = [...renderer.tiles.values()].filter((t) => t.tex).length;
        return {
          "Render time (CPU)": `${renderMs.toFixed(2)} ms`,
          "Draw calls": s.drawCalls,
          "Relief tiles": `${s.tilesDrawn} drawn, ${loaded} loaded (zoom ${s.tileZoom})`,
          "Vertex data": `${(s.gpuBytes / 1e6).toFixed(1)} MB`,
          "Features": Object.entries(world.layers).map(([k, l]) => `${k} ${l.features}`).join(", "),
          "Zoom": view.state.zoom.toFixed(2),
        };
      },
    });
  });
}
