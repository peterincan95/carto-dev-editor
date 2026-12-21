// The world sample: Natural Earth 10m data on Equal Earth, drawn with WebGL2.
// The data is built by scripts/build-world-data.py into public/data.
import "./style.css";
import { CONFIG } from "./config.js";
import { STRINGS } from "./strings.js";
import { effective } from "./resolve.js";
import { forward, inverse } from "./projection.js";
import { createRenderer, MAX_STROKES, MAX_FILLS, FILL_TEXELS, POINT_TEXELS } from "./renderer.js";
import { createView } from "./view.js";
import { rgb } from "./gl.js";
import { drawMarkers, markerExtent, strokeLayers, fillLayers, toSVG } from "./symbol.js";
import { registerEffects } from "./effects.js";
import { ICONS } from "./icons.js";
import { rampCss } from "./ramp.js";
import { EFFECTS } from "./symbol-effects.js";

registerEffects(EFFECTS);   // the effects made in the dev editor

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

// Each vertex's normal (unit, across the line), for waves; 0 at line breaks
function normals(pos) {
  const n = pos.length / 2, out = new Float32Array(n * 2 + 2);
  const ok = (i) => i >= 0 && i < n && pos[i * 2] < 100;
  for (let i = 0; i < n; i++) {
    if (!ok(i)) continue;
    const a = ok(i - 1) ? i - 1 : i, b = ok(i + 1) ? i + 1 : i;
    const dx = pos[b * 2] - pos[a * 2], dy = pos[b * 2 + 1] - pos[a * 2 + 1];
    const len = Math.hypot(dx, dy);
    if (len > 0) { out[i * 2] = -dy / len; out[i * 2 + 1] = dx / len; }
  }
  return out;
}
// Distance along each line from its start (projected units), for dashes and waves
function distances(pos) {
  const n = pos.length / 2, dist = new Float32Array(n + 1);
  for (let i = 1; i < n; i++) {
    const ax = pos[i * 2 - 2], ay = pos[i * 2 - 1], bx = pos[i * 2], by = pos[i * 2 + 1];
    dist[i] = ax > 100 || bx > 100 ? 0 : dist[i - 1] + Math.hypot(bx - ax, by - ay);
  }
  return dist;
}

// The graticule: meridians and parallels every STEP degrees, as a line layer
const GRATICULE_STEP = 15;    // degrees
const GRATICULE_DETAIL = 0.5; // degrees between vertices
function makeGraticule() {
  const lines = [];   // [class, [[x, y], ...]]
  for (let lon = -180 + GRATICULE_STEP; lon < 180; lon += GRATICULE_STEP) {
    const pts = [];
    for (let lat = -90; lat <= 90 + 1e-9; lat += GRATICULE_DETAIL) pts.push(forward(lon, lat));
    lines.push(["meridians", pts]);
  }
  for (let lat = -90 + GRATICULE_STEP; lat < 90; lat += GRATICULE_STEP) {
    const pts = [];
    for (let lon = -180; lon <= 180 + 1e-9; lon += GRATICULE_DETAIL) pts.push(forward(lon, lat));
    lines.push(["parallels", pts]);
  }
  const count = lines.reduce((a, [, p]) => a + p.length + 1, 0);
  const pos = new Float32Array(count * 2), fid = new Uint16Array(count);
  let v = 0;
  lines.forEach(([, pts], f) => {
    for (const [x, y] of pts) { pos[v * 2] = x; pos[v * 2 + 1] = y; fid[v++] = f; }
    pos[v * 2] = pos[v * 2 + 1] = 1e9; fid[v++] = f;   // a break
  });
  return {
    kind: "line", vertices: count, features: lines.length, pos, fid,
    attrs: { c: lines.map(([c]) => c) }, idx: null,
    dist: distances(pos), nrm: normals(pos), classCount: CONFIG.graticule.classes.length,
  };
}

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
    const layer = { ...info, pos, fid, attrs, idx };
    if (info.kind === "line") {
      // Line breaks are NaN in the file: a far-off number the shader can test for
      for (let i = 0; i < pos.length; i++) if (pos[i] !== pos[i]) pos[i] = 1e9;
      layer.dist = distances(pos);
      layer.nrm = normals(pos);
      layer.classCount = Math.max(1, CLASS_NODES[name]?.()?.classes.length ?? 1);
    }
    layers[name] = layer;
  }));
  layers.graticule = makeGraticule();
  return { ...meta, relief, layers, base: BASE };
}

// ---------------------------------------------------------------- look

// The config node whose classes each line layer's features belong to
const CLASS_NODES = {
  states: () => CONFIG.states, borders: () => CONFIG.borders, roads: () => CONFIG.roads, graticule: () => CONFIG.graticule,
  countryedges: () => CONFIG.countries, coastline: () => null,
};
const SPRITE_SCALE = 2;   // sprite px per css px, times the device pixel ratio
const symbolOf = (s) => (s?.symbol?.layers?.length ? s.symbol : null);

// Layers top to bottom, as in the legend
const ORDER = ["cities", "roads", "borders", "states", "countries", "graticule", "relief", "land"];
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

// A line layer's look: per class a stack of strokes, per feature its class and rank.
// classes: [{ id, off, strokes: [{ color, opacity, width, dash, offsetX, offsetY, wave }] }], bottom stroke first.
// Returns what picking needs: each feature's class, and each class's widest stroke (0: not drawn)
function styleLines(L, attrs, classes) {
  const index = new Map(classes.map((c, i) => [c.id, i]));
  const width = new Float32Array(classes.length);
  let most = 0;
  L.waved = [];
  classes.forEach((c, i) => {
    const st = c.off ? [] : c.strokes.slice(0, MAX_STROKES);
    L.cls.set(i, 0, st.length, c.off ? 1 : 0, 0, 0);
    st.forEach((s, j) => {
      const [r, g, b] = rgb(s.color ?? "#888888");
      // Dashes: on, off, on, off in symbol px (an odd list repeats, as in SVG)
      let d = (s.dash ?? []).filter((v) => v >= 0);
      if (d.length % 2) d = [...d, ...d];
      d = d.slice(0, 4);
      const len = d.reduce((a, v) => a + v, 0);
      const w = s.wave;
      L.cls.set(i, 1 + j * 4, r, g, b, s.opacity ?? 1);
      L.cls.set(i, 2 + j * 4, s.width ?? 1, w?.seed ?? 0, len, w?.shape === "sine" ? 1 : 0);
      L.cls.set(i, 3 + j * 4, d[0] ?? 0, d[1] ?? 0, d[2] ?? 0, d[3] ?? 0);
      L.cls.set(i, 4 + j * 4, s.offsetX ?? 0, s.offsetY ?? 0, w?.amplitude ?? 0, w?.period ?? 1);
      if (w?.amplitude) L.waved[j] = true;
      if ((s.opacity ?? 1) > 0) width[i] = Math.max(width[i], s.width ?? 1);
    });
    most = Math.max(most, st.length);
  });
  L.cls.upload();
  L.strokes = most;
  const cls = new Int16Array(attrs.c.length);
  for (let f = 0; f < attrs.c.length; f++) {
    const ci = index.get(attrs.c[f]) ?? -1;
    cls[f] = ci;
    // An unknown class: past any rank, so never drawn
    L.feat.set(f, 0, Math.max(ci, 0), ci < 0 ? 1e10 : (attrs.r?.[f] ?? 0), 0, 0);
  }
  L.feat.upload();
  return { cls, width };
}

// A line class's strokes: its layered symbol's, or one plain line
const strokesOf = (s) => (symbolOf(s)
  ? strokeLayers(s.symbol, { color: s.color, opacity: s.opacity })
  : [{ color: s.color, opacity: s.opacity, width: s.width, dash: null }]);

const lineInfo = {};   // layer id -> styleLines' result, for picking

// A polygon layer's fills, by class: plain, or a symbol's fills and hatches.
// donuts: whether the layer has the edge distance field donuts read (only the countries do)
function styleFills(L, attrs, k, donuts) {
  // Each class's fills once (effects applied): bottom first
  const fillsOf = new Map([...k].map(([id, s]) => [id, symbolOf(s) ? fillLayers(s.symbol, { color: s.color }).slice(0, MAX_FILLS) : null]));
  let donutMax = 0, shifted = false;
  for (let f = 0; f < attrs.c.length; f++) {
    const s = k.get(attrs.c[f]);
    for (let t = 0; t < FILL_TEXELS; t++) L.feat.set(f, t, 0, 0, 0, 0);
    if (!s || s.off) continue;
    const fills = fillsOf.get(attrs.c[f]);
    if (!fills) {
      const [cr, cg, cb] = rgb(s.color);
      L.feat.set(f, 0, cr, cg, cb, s.fillOpacity);
      continue;
    }
    // Fills a shadow moved: drawn shifted, in a pass of their own (the first one's shift for all)
    const moved = fills.find((l) => l.offsetX || l.offsetY);
    L.feat.set(f, 1, fills.length, moved?.offsetX ?? 0, moved?.offsetY ?? 0, 0);
    fills.forEach((l, j) => {
      const [cr, cg, cb] = rgb(l.color ?? "#888888");
      const h = l.hatch;
      const donut = donuts ? l.donut : null;
      L.feat.set(f, 2 + j * 3, cr, cg, cb, l.opacity ?? 1);
      L.feat.set(f, 3 + j * 3, h ? 1 : 0, ((h?.angle ?? 45) * Math.PI) / 180, h?.spacing ?? 6, h?.width ?? 1);
      L.feat.set(f, 4 + j * 3, donut ? 1 : 0, donut?.width ?? 0, donut?.softness ?? 0, l.offsetX || l.offsetY ? 1 : 0);
      if (donut) donutMax = Math.max(donutMax, donut.width);
      if (l.offsetX || l.offsetY) shifted = true;
    });
  }
  L.feat.upload();
  L.donutMax = donutMax;
  L.shifted = shifted;
}

function styleLayers(r, world) {
  const L = r.layers;
  // Land: one fill under everything
  styleFills(L.land, world.layers.land.attrs, perClass(CONFIG.land, ["color", "fillOpacity", "symbol"]), false);
  // Countries: fills by class, each class's symbol strokes on the country
  // outlines, the coastline from the layer
  {
    const node = CONFIG.countries;
    const k = perClass(node, ["color", "fillOpacity", "symbol"]);
    styleFills(L.countries, world.layers.countries.attrs, k, true);
    lineInfo.countryedges = styleLines(L.countryedges, world.layers.countryedges.attrs, node.classes.map((c) => {
      const s = k.get(c.id);
      return { id: c.id, off: s.off, strokes: symbolOf(s) ? strokeLayers(s.symbol, { color: s.color, geometry: "polygon" }) : [] };
    }));
    styleLines(L.coastline, world.layers.coastline.attrs, [{
      id: "coast", off: false,
      strokes: [{ color: node.outlineColor, opacity: node.outlineOpacity, width: node.outlineWidth }],
    }]);
  }
  for (const id of ["graticule", "states", "borders", "roads"]) {
    const node = CONFIG[id];
    const k = perClass(node, ["color", "width", "opacity", "symbol"]);
    lineInfo[id] = styleLines(L[id], world.layers[id].attrs, node.classes.map((c) => {
      const s = k.get(c.id);
      return { id: c.id, off: s.off, strokes: strokesOf(s) };
    }));
  }
  // Cities: circles, or each class's layered symbol drawn once into a sprite atlas
  {
    const node = CONFIG.cities;
    const k = perClass(node, ["color", "size", "fillOpacity", "outlineColor", "outlineWidth", "outlineOpacity", "symbol"]);
    const K = SPRITE_SCALE * (devicePixelRatio || 1);
    const cells = new Map();
    let w = 0, h = 0;
    for (const c of node.classes) {
      const s = k.get(c.id), sym = symbolOf(s);
      if (!sym) continue;
      const maxSize = s.size * (1 + node.populationScaling);   // the largest city's size
      const ext = markerExtent(sym, maxSize);
      const px = Math.ceil(ext * 2 * K) + 2;
      cells.set(c.id, { s, sym, maxSize, ext, px, x: w });
      w += px;
      h = Math.max(h, px);
    }
    const atlas = document.createElement("canvas");
    atlas.width = Math.max(1, w);
    atlas.height = Math.max(1, h);
    const ctx = atlas.getContext("2d");
    for (const cell of cells.values()) {
      ctx.save();
      ctx.translate(cell.x + cell.px / 2, cell.px / 2);
      ctx.scale(K, K);
      drawMarkers(ctx, cell.sym, { color: cell.s.color, size: cell.maxSize, icons: ICONS });
      ctx.restore();
    }
    r.setAtlas("cities", atlas);
    const { attrs } = world.layers.cities;
    for (let i = 0; i < attrs.c.length; i++) {
      const s = k.get(attrs.c[i]);
      for (let t = 0; t < POINT_TEXELS; t++) L.cities.feat.set(i, t, 0, 0, 0, 0);
      if (!s) continue;
      const size = s.size * (1 + node.populationScaling * (popFactor(attrs.p[i]) * 1.6 - 0.6));
      const cell = cells.get(attrs.c[i]);
      if (cell) {
        L.cities.feat.set(i, 0, 1, 1, 1, s.off ? 0 : 1);
        L.cities.feat.set(i, 2, size, attrs.r[i], 0, cell.ext / cell.maxSize);
        L.cities.feat.set(i, 3, (cell.x + cell.px / 2) / atlas.width, cell.px / 2 / atlas.height, (cell.ext * K) / atlas.width, (cell.ext * K) / atlas.height);
        continue;
      }
      const [fr, fg, fb] = rgb(s.color);
      const [or, og, ob] = rgb(s.outlineColor);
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
const GEOMETRY = { cities: "point", roads: "line", borders: "line", states: "line", countries: "polygon", graticule: "line", land: "polygon" };
function swatch(id) {
  const el = document.createElement("span");
  el.className = `swatch swatch-${id}`;
  const first = CONFIG[id].classes?.[0];
  const sym = first && effective([CONFIG[id], first], "symbol");
  if (sym?.layers?.length) {
    el.classList.add("swatch-symbol");
    el.innerHTML = toSVG(sym, { color: effective([CONFIG[id], first], "color"), icons: ICONS, geometry: GEOMETRY[id], box: 16 });
    return el;
  }
  if (id === "relief") el.style.background = rampCss(CONFIG.relief.colormap, CONFIG.relief.reverseColormap);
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
        const t = f * POINT_TEXELS * 4;
        if (Math.max(d[t + 3], d[t + 7]) <= 0 || d[t + 9] > g.maxRank) continue;
        const r = d[t + 11] > 0 ? d[t + 8] * d[t + 11] : d[t + 8] / 2;
        const dist = Math.hypot((pos[f * 2] - wx) * s, (pos[f * 2 + 1] - wy) * s);
        if (dist <= r + SLOP && dist < bestD) { best = f; bestD = dist; }
      }
    }
    if (best >= 0) return found("cities", best);
  }
  for (const id of ["roads", "borders", "states", "graticule"]) {
    if (!shown[id]) continue;
    const g = gateOf(CONFIG[id], zoom);
    if (g.fade <= 0) continue;
    const { pos, fid, attrs } = world.layers[id];
    const { cls, width } = lineInfo[id];
    let best = -1, bestD = Infinity;
    for (let i = 0; i + 1 < pos.length / 2; i++) {
      const ax = pos[i * 2], ay = pos[i * 2 + 1], bx = pos[i * 2 + 2], by = pos[i * 2 + 3];
      if (ax > 100 || bx > 100) continue;
      const f = fid[i];
      const w = cls[f] < 0 ? 0 : width[cls[f]];
      if (w <= 0 || (attrs.r?.[f] ?? 0) > g.maxRank) continue;
      const dx = bx - ax, dy = by - ay;
      const k = Math.max(0, Math.min(1, ((wx - ax) * dx + (wy - ay) * dy) / (dx * dx + dy * dy || 1)));
      const dist = Math.hypot(ax + dx * k - wx, ay + dy * k - wy) * s;
      if (dist <= w / 2 + SLOP && dist < bestD) { best = f; bestD = dist; }
    }
    if (best >= 0) return found(id, best);
  }
  for (const id of ["countries", "land"]) {
    if (!shown[id]) continue;
    const { pos, idx, fid } = world.layers[id];
    const d = L[id].feat.data;
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i], b = idx[i + 1], c = idx[i + 2];
      const ax = pos[a * 2], ay = pos[a * 2 + 1], bx = pos[b * 2], by = pos[b * 2 + 1], cx = pos[c * 2], cy = pos[c * 2 + 1];
      const d1 = (wx - bx) * (ay - by) - (ax - bx) * (wy - by);
      const d2 = (wx - cx) * (by - cy) - (bx - cx) * (wy - cy);
      const d3 = (wx - ax) * (cy - ay) - (cx - ax) * (wy - ay);
      const neg = d1 < 0 || d2 < 0 || d3 < 0, pos_ = d1 > 0 || d2 > 0 || d3 > 0;
      const t = fid[a] * FILL_TEXELS * 4;
      if (!(neg && pos_) && (d[t + 3] > 0 || d[t + 4] > 0)) return found(id, fid[a]);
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
    Object.assign(window, { __world: { world, renderer, view, CONFIG, refresh } });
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
    const POINT_REPLACES = ["fillOpacity", "outlineColor", "outlineWidth", "outlineOpacity"];
    const lineProps = {
      symbol: { type: "symbol", replaces: ["width"] },
      color: { type: "color" },
      width: { type: "number", min: 0.25, max: 6, step: 0.05, unit: "px" },
      opacity: { type: "opacity" },
    };
    const lineLayer = (id, extra = []) => ({
      id, label: STRINGS.legend[id], geometry: "line", node: CONFIG[id], visible: visible(id),
      props: { ...lineProps, ...zoomProps },
      own: ["symbol", "color", "width", "opacity", "minZoom", ...extra],
      children: classes(["symbol", "color", "width", "opacity"]),
    });

    editor.register("symbology", {
      refresh,
      pick,
      layers: [
        {
          id: "cities", label: STRINGS.legend.cities, geometry: "point", node: CONFIG.cities, visible: visible("cities"),
          props: {
            symbol: { type: "symbol", replaces: POINT_REPLACES },
            color: { type: "color" },
            size: { type: "number", min: 1, max: 24, step: 0.5, unit: "px" },
            fillOpacity: { type: "opacity" },
            outlineColor: { type: "color" },
            outlineWidth: { type: "number", min: 0, max: 4, step: 0.25, unit: "px" },
            outlineOpacity: { type: "opacity" },
            populationScaling: { type: "opacity", label: "Size by population" },
            ...zoomProps,
          },
          own: ["symbol", "size", "fillOpacity", "outlineColor", "outlineWidth", "outlineOpacity", "populationScaling", "minZoom", "rankAtMinZoom", "ranksPerZoom"],
          children: classes(["symbol", "color", "size", "fillOpacity", "outlineColor", "outlineWidth", "outlineOpacity"]),
        },
        lineLayer("roads", ["rankAtMinZoom", "ranksPerZoom"]),
        lineLayer("borders"),
        lineLayer("states"),
        {
          id: "graticule", label: STRINGS.legend.graticule, geometry: "line", node: CONFIG.graticule, visible: visible("graticule"),
          props: lineProps,
          own: ["symbol", "color", "width", "opacity"],
          children: classes(["symbol", "color", "width", "opacity"]),
        },
        {
          id: "countries", label: STRINGS.legend.countries, geometry: "polygon", node: CONFIG.countries, visible: visible("countries"),
          props: {
            symbol: { type: "symbol", replaces: ["fillOpacity"] },
            color: { type: "color", label: "Fill colour" },
            fillOpacity: { type: "opacity" },
            blend: { type: "select", options: ["multiply", "normal"] },
            outlineColor: { type: "color", label: "Coastline colour" },
            outlineWidth: { type: "number", min: 0, max: 4, step: 0.05, unit: "px", label: "Coastline width" },
            outlineOpacity: { type: "opacity", label: "Coastline opacity" },
          },
          own: ["symbol", "blend", "fillOpacity", "outlineColor", "outlineWidth", "outlineOpacity"],
          children: classes(["symbol", "color", "fillOpacity"]),
        },
        {
          id: "relief", label: STRINGS.legend.relief, geometry: "polygon", node: CONFIG.relief, visible: visible("relief"),
          props: {
            opacity: { type: "opacity" },
            blend: { type: "select", options: ["multiply", "normal"] },
            brightness: { type: "number", min: -1, max: 1, step: 0.01 },
            contrast: { type: "number", min: 0, max: 3, step: 0.05 },
            colormap: { type: "colormap", label: "Gradient" },
            sharpness: { type: "number", min: 0.5, max: 2, step: 0.05, unit: "×" },
          },
          own: ["opacity", "blend", "brightness", "contrast", "colormap", "sharpness"],
        },
        {
          id: "land", label: STRINGS.legend.land, geometry: "polygon", node: CONFIG.land, visible: visible("land"),
          props: {
            symbol: { type: "symbol", replaces: ["fillOpacity"] },
            color: { type: "color", label: "Fill colour" },
            fillOpacity: { type: "opacity" },
            blend: { type: "select", options: ["multiply", "normal"] },
          },
          own: ["symbol", "color", "fillOpacity", "blend"],
          children: classes(["symbol", "color", "fillOpacity"]),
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
