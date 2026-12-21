import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import "./style.css";
import { STRINGS } from "./strings.js";
import { setRich } from "./rich.js";
import { CONFIG } from "./config.js";
import { heightAt, makeTracks, makeSites, makeReadings, makeZones } from "./data.js";
import { effective } from "./resolve.js";
import { rampBytes, rampSteps, rampCss, rampRgbAt, position } from "./ramp.js";
import { drawMarkers, markerExtent, fillPolygon, strokeLayers, toSVG } from "./symbol.js";
import { registerEffects, displaceLine } from "./effects.js";
import { ICONS } from "./icons.js";
import { labelStyle, inZoomRange, placeLabel, drawLabel, loadLabelFont } from "./labels.js";
import { EFFECTS } from "./symbol-effects.js";

registerEffects(EFFECTS);   // the effects made in the dev editor

// ---------------------------------------------------------------- copy

const get = (path) => path.split(".").reduce((o, k) => o?.[k], STRINGS);
document.title = STRINGS.pageTitle;
// Rich strings (data-rich) are a little HTML: see rich.js
for (const el of document.querySelectorAll("[data-copy]")) {
  const value = get(el.dataset.copy);
  if (Array.isArray(value)) {   // a list: one string per item, rich here
    el.replaceChildren(...value.map((s) => { const li = document.createElement("li"); setRich(li, s); return li; }));
  } else if (el.hasAttribute("data-rich")) setRich(el, value);
  else el.textContent = value;
}
for (const el of document.querySelectorAll("[data-copy-label]")) {
  el.setAttribute("aria-label", get(el.dataset.copyLabel));
  el.title = get(el.dataset.copyLabel);
}

// ---------------------------------------------------------------- scene

const canvas = document.getElementById("scene");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 500);
camera.position.set(...CONFIG.camera.position);
const controls = new OrbitControls(camera, canvas);
controls.target.set(...CONFIG.camera.target);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.47;

const sun = new THREE.DirectionalLight();
const ambient = new THREE.AmbientLight();
scene.add(sun, ambient);

// Terrain
const terrainGeo = new THREE.PlaneGeometry(90, 90, 160, 160).rotateX(-Math.PI / 2);
const baseHeights = Float32Array.from({ length: terrainGeo.attributes.position.count }, (_, i) => {
  const p = terrainGeo.attributes.position;
  return heightAt(p.getX(i), p.getZ(i));
});
// A group per layer, so each can be shown and hidden whole
const layerGroups = Object.fromEntries(["terrain", "zones", "tracks", "readings", "sites"].map((id) => [id, new THREE.Group()]));
scene.add(...Object.values(layerGroups));

// The terrain is an elevation raster: each vertex's height sets where it sits
// on the colour ramp (its u), and the ramp is a 1-pixel-high texture
const terrain = new THREE.Mesh(terrainGeo, new THREE.MeshStandardMaterial({ roughness: 0.95 }));
layerGroups.terrain.add(terrain);

function applyTerrainRamp() {
  const t = CONFIG.terrain;
  const steps = Math.max(0, Math.round(t.steps ?? 0));
  // Bands: one texel per band, not blended; smooth: 256 texels, blended
  const width = steps || 256;
  const data = steps
    ? Uint8Array.from(rampSteps(t.colormap, steps, t.reverseColormap).flatMap((hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).concat(255)))
    : rampBytes(t.colormap, t.reverseColormap, width);
  const tex = new THREE.DataTexture(data, width, 1, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = tex.minFilter = steps ? THREE.NearestFilter : THREE.LinearFilter;
  tex.needsUpdate = true;
  terrain.material.map?.dispose();
  terrain.material.map = tex;
  terrain.material.needsUpdate = true;
  const uv = terrainGeo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    const p = Math.max(0, Math.min(1, position(baseHeights[i], t)));
    uv.setXY(i, steps ? p * 0.99999 : (0.5 + p * (width - 1)) / width, 0.5);
  }
  uv.needsUpdate = true;
}

function applyScene() {
  scene.background = new THREE.Color(CONFIG.backgroundColor);
  scene.fog = new THREE.FogExp2(CONFIG.fogColor, CONFIG.fogDensity);
  sun.color.set(CONFIG.sunColor);
  sun.intensity = CONFIG.sunIntensity;
  const az = THREE.MathUtils.degToRad(CONFIG.sunAzimuth), el = THREE.MathUtils.degToRad(CONFIG.sunElevation);
  sun.position.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).multiplyScalar(100);
  ambient.intensity = CONFIG.ambientIntensity;
  const pos = terrainGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setY(i, baseHeights[i] * CONFIG.verticalExaggeration);
  pos.needsUpdate = true;
  terrainGeo.computeVertexNormals();
}

// ---------------------------------------------------------------- layers

const ground = (x, z, lift = 0.4) => heightAt(x, z) * CONFIG.verticalExaggeration + lift;

// Tracks: one fat-line object per class, revealed over time. A class's look
// comes from its own values, else its group's, else the layer's (resolve.js).
const DERIVE = { color: "lighten" };
const trackClasses = () => CONFIG.tracks.groups.flatMap((g) => g.classes.map((c) => ({ chain: [CONFIG.tracks, g, c], c })));
const trackStyle = (chain) => ({
  color: effective(chain, "color", DERIVE),
  width: effective(chain, "width", DERIVE),
  opacity: effective(chain, "opacity", DERIVE),
  symbol: effective(chain, "symbol"),
});
// A line style's strokes, bottom first: its layered symbol's, or one line
const trackStrokes = (st) => (st.symbol?.layers?.length
  ? strokeLayers(st.symbol, { color: st.color, opacity: st.opacity })
  : [{ color: st.color, width: st.width, opacity: st.opacity }]);

// Stacked fat lines: one object per stroke, sharing the class's geometry. A
// stroke with effects (a wave, a shadow's move) gets its own, its lines moved
// on the ground at DASH_UNITS per px (the 3D view has no one screen scale).
const lineResolution = new THREE.Vector2(1, 1);
const DASH_UNITS = 0.12;   // world units per px of a dash pattern or effect
function lineStack(cls, order, layerGroup, lift = 0.4) {
  const group = new THREE.Group();   // the class's own, so it can be hidden
  layerGroup.add(group);
  return { cls, order, group, objs: [], geometry: new LineSegmentsGeometry(), total: 0, lines: [], lift };
}
// Polylines ([[x, z], ...]) as segments on the ground
function segmentsOf(lines, lift) {
  const segs = [];
  for (const pts of lines) {
    for (let i = 1; i < pts.length; i++) {
      const [x0, z0] = pts[i - 1], [x1, z1] = pts[i];
      segs.push(x0, ground(x0, z0, lift), z0, x1, ground(x1, z1, lift), z1);
    }
  }
  return segs;
}
// A stroke's own geometry when it has effects, else the stack's
function strokeGeometry(stack, o, fx) {
  const key = JSON.stringify(fx ?? []);
  if (!fx?.length) {
    if (o.userData.own) { o.userData.own.dispose(); o.userData.own = null; o.userData.key = null; }
    return stack.geometry;
  }
  if (o.userData.own && o.userData.key === key && o.userData.from === stack.geometry) return o.userData.own;
  o.userData.own?.dispose();
  // x right, z towards the viewer: up on the map is -z
  const lines = stack.lines.map((pts) => displaceLine(pts.map(([x, z]) => [x, -z]), fx, DASH_UNITS).map(([x, y]) => [x, -y]));
  const segs = segmentsOf(lines, stack.lift);
  o.userData.own = new LineSegmentsGeometry().setPositions(segs);
  o.userData.own.userData.total = segs.length / 6;
  o.userData.key = key;
  o.userData.from = stack.geometry;
  return o.userData.own;
}
// lines: the polylines ([[x, z], ...]) the stack draws
function setStackGeometry(stack, lines) {
  stack.lines = lines;
  const segs = segmentsOf(lines, stack.lift);
  stack.geometry.dispose();
  stack.geometry = new LineSegmentsGeometry().setPositions(segs);
  stack.total = segs.length / 6;
  for (const o of stack.objs) {
    o.geometry = strokeGeometry(stack, o, o.userData.fx);
    if (o.material.dashed) o.computeLineDistances();
  }
}
function setStackStrokes(stack, strokes, pr) {
  while (stack.objs.length < strokes.length) {
    const o = new LineSegments2(stack.geometry, new LineMaterial({ transparent: true, depthWrite: false }));
    o.material.resolution.copy(lineResolution);
    stack.group.add(o);
    stack.objs.push(o);
  }
  while (stack.objs.length > strokes.length) {
    const o = stack.objs.pop();
    stack.group.remove(o);
    o.material.dispose();
    o.userData.own?.dispose();
  }
  strokes.forEach((l, i) => {
    const o = stack.objs[i], m = o.material;
    o.userData.fx = l.fx;
    const g = strokeGeometry(stack, o, l.fx);
    if (o.geometry !== g) { o.geometry = g; if (m.dashed) o.computeLineDistances(); }
    o.renderOrder = stack.order + i * 0.01;
    o.visible = l.width > 0;
    m.color.set(l.color);
    m.linewidth = l.width * pr;
    m.opacity = l.opacity;
    const dashed = !!l.dash?.length;
    if (m.dashed !== dashed) { m.dashed = dashed; m.needsUpdate = true; }
    if (dashed) {
      m.dashSize = l.dash[0] * DASH_UNITS;
      m.gapSize = (l.dash[1] ?? l.dash[0]) * DASH_UNITS;
      o.computeLineDistances();
    }
  });
}

const trackData = makeTracks(trackClasses().map(({ c }) => c.id));
const trackStacks = trackClasses().map(({ c }) => lineStack(c.id, 0, layerGroups.tracks));

function buildTracks() {
  for (const stack of trackStacks) setStackGeometry(stack, trackData.filter((d) => d.cls === stack.cls).map((t) => t.points));
}

// Round points with a fill and an outline, each with its own opacity. size is
// the whole diameter, outline included (px, times the pixel ratio).
const pointUniforms = () => ({
  size: { value: 1 }, fillOpacity: { value: 1 }, map: { value: null }, useMap: { value: 0 },
  outline: { value: new THREE.Color() }, outlineWidth: { value: 0 }, outlineOpacity: { value: 1 },
});
const POINT_FRAGMENT = `
  uniform float size;
  uniform float fillOpacity;
  uniform vec3 outline;
  uniform float outlineWidth;
  uniform float outlineOpacity;
  uniform sampler2D map;
  uniform float useMap;
  varying vec3 vColor;
  void main() {
    if (useMap > 0.5) {
      // A layered symbol, drawn into a sprite
      gl_FragColor = texture2D(map, vec2(gl_PointCoord.x, 1.0 - gl_PointCoord.y));
      if (gl_FragColor.a < 0.004) discard;
    } else {
      float d = length(gl_PointCoord - 0.5) * size;   // px from the centre
      if (d > size * 0.5) discard;
      bool edge = outlineWidth > 0.0 && d > size * 0.5 - outlineWidth;
      gl_FragColor = edge ? vec4(outline, outlineOpacity) : vec4(vColor, fillOpacity);
    }
    #include <colorspace_fragment>
  }`;
function setPointStyle(uniforms, st, pr) {
  uniforms.size.value = st.size * pr;
  uniforms.fillOpacity.value = st.fillOpacity;
  uniforms.outline.value.set(st.outlineColor);
  uniforms.outlineWidth.value = st.outlineWidth * pr;
  uniforms.outlineOpacity.value = st.outlineOpacity;
}

// Sites: round, outlined points; one object per class
const siteData = makeSites(CONFIG.sites.classes.map((c) => c.id));
const siteStyle = (c) => {
  const v = (prop) => effective([CONFIG.sites, c], prop);
  return { color: v("color"), size: v("size"), fillOpacity: v("fillOpacity"), outlineColor: v("outlineColor"), outlineWidth: v("outlineWidth"), outlineOpacity: v("outlineOpacity"), symbol: v("symbol") };
};
// A class's layered symbol as a sprite: drawn into a canvas at its size on screen
const sprites = new Map();   // class id -> { canvas, texture }
function spriteFor(id, st, pr) {
  let sp = sprites.get(id);
  if (!sp) sprites.set(id, (sp = { canvas: document.createElement("canvas"), texture: null }));
  const px = Math.ceil(markerExtent(st.symbol, st.size) * 2 * pr) + 2;
  if (!sp.texture || sp.canvas.width !== px) {
    // A new texture when the size changes (the GPU's copy can't be resized)
    sp.texture?.dispose();
    sp.canvas.width = sp.canvas.height = px;
    sp.texture = new THREE.CanvasTexture(sp.canvas);
    sp.texture.colorSpace = THREE.SRGBColorSpace;
    sp.texture.generateMipmaps = false;
    sp.texture.minFilter = THREE.LinearFilter;
  }
  const ctx = sp.canvas.getContext("2d");
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, px, px);
  ctx.setTransform(pr, 0, 0, pr, px / 2, px / 2);
  drawMarkers(ctx, st.symbol, { color: st.color, size: st.size, icons: ICONS });
  sp.texture.needsUpdate = true;
  return { texture: sp.texture, px };
}
const siteObjects = CONFIG.sites.classes.map((c) => {
  const material = new THREE.ShaderMaterial({
    vertexShader: `
      uniform float size;
      uniform vec3 color;
      varying vec3 vColor;
      void main() {
        vColor = color;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = size;
      }`,
    fragmentShader: POINT_FRAGMENT,
    uniforms: { ...pointUniforms(), color: { value: new THREE.Color() } },
    depthTest: false,
    transparent: true,
  });
  const obj = new THREE.Points(new THREE.BufferGeometry(), material);
  obj.userData.cls = c.id;
  obj.renderOrder = 2;
  layerGroups.sites.add(obj);
  return obj;
});

function buildSites() {
  for (const obj of siteObjects) {
    const pts = siteData.filter((s) => s.cls === obj.userData.cls).flatMap(([x, z]) => [x, ground(x, z, 1), z]);
    obj.geometry.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
  }
}

// Readings: points coloured by value along a continuous ramp
const readingData = makeReadings();
const readings = new THREE.Points(new THREE.BufferGeometry(), new THREE.ShaderMaterial({
  vertexShader: `
    attribute vec3 color;
    uniform float size;
    varying vec3 vColor;
    void main() {
      vColor = color;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = size;
    }`,
  fragmentShader: POINT_FRAGMENT,
  uniforms: pointUniforms(),
  transparent: true,
  depthWrite: false,
}));
readings.renderOrder = 1;
layerGroups.readings.add(readings);

function buildReadings() {
  readings.geometry.setAttribute("position", new THREE.Float32BufferAttribute(readingData.flatMap((r) => [r.x, ground(r.x, r.z, 0.6), r.z]), 3));
}
function applyReadings() {
  const r = CONFIG.readings;
  const colors = new Float32Array(readingData.length * 3);
  readingData.forEach((d, i) => {
    // sRGB ramp colours into the linear space the shader writes in
    const c = new THREE.Color().setRGB(...rampRgbAt(r.colormap, position(d.value, r), r.reverseColormap).map((v) => v / 255), THREE.SRGBColorSpace);
    colors.set([c.r, c.g, c.b], i * 3);
  });
  readings.geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  setPointStyle(readings.material.uniforms, { ...r, fillOpacity: r.opacity }, renderer.getPixelRatio());
}

// Zones: polygons draped on the terrain. Fills are painted into a texture on a
// copy of the terrain's surface, unlit so they show their true colour; outlines are fat lines along the ground.
const zoneData = makeZones(CONFIG.zones.classes.map((c) => c.id));
const zoneStyle = (c) => {
  const v = (prop) => effective([CONFIG.zones, c], prop);
  return { color: v("color"), fillOpacity: v("fillOpacity"), outlineColor: v("outlineColor"), outlineWidth: v("outlineWidth"), outlineOpacity: v("outlineOpacity"), symbol: v("symbol") };
};
const zoneStrokes = (st) => (st.symbol?.layers?.length
  ? strokeLayers(st.symbol, { color: st.color, geometry: "polygon" })
  : [{ color: st.outlineColor, width: st.outlineWidth, opacity: st.outlineOpacity }]);
const zoneGeo = new THREE.PlaneGeometry(90, 90, 160, 160).rotateX(-Math.PI / 2);
const zoneCanvas = Object.assign(document.createElement("canvas"), { width: 2048, height: 2048 });
const zoneTexture = new THREE.CanvasTexture(zoneCanvas);
zoneTexture.colorSpace = THREE.SRGBColorSpace;
zoneTexture.anisotropy = 4;
const zoneFill = new THREE.Mesh(zoneGeo, new THREE.MeshBasicMaterial({
  map: zoneTexture, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
}));
zoneFill.renderOrder = 0.5;
layerGroups.zones.add(zoneFill);
const zoneStacks = CONFIG.zones.classes.map((c) => lineStack(c.id, 0.6, layerGroups.zones, 0.15));
const HATCH_SCALE = 2;   // texture px per symbol px, for hatches
// Point in polygon (x, z), for picking
const inRing = (ring, x, z) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
};

function buildZones() {
  const pos = zoneGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setY(i, baseHeights[i] * CONFIG.verticalExaggeration + 0.05);
  pos.needsUpdate = true;
  zoneGeo.computeVertexNormals();
  // Outlines: each edge cut into short pieces that follow the ground, closed
  for (const stack of zoneStacks) {
    setStackGeometry(stack, zoneData.filter((d) => d.cls === stack.cls).map((z) => {
      const pts = [];
      z.ring.forEach(([x0, z0], k) => {
        const [x1, z1] = z.ring[(k + 1) % z.ring.length];
        const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 0.5));
        for (let s = 0; s < n; s++) pts.push([x0 + ((x1 - x0) * s) / n, z0 + ((z1 - z0) * s) / n]);
      });
      return [...pts, pts[0]];
    }));
  }
}
function applyZones() {
  const ctx = zoneCanvas.getContext("2d");
  const W = zoneCanvas.width, toPx = (v) => ((v + 45) / 90) * W;
  ctx.clearRect(0, 0, W, W);
  for (const z of zoneData) {
    if (!zoneStacks.find((s) => s.cls === z.cls).group.visible) continue;
    const st = zoneStyle(CONFIG.zones.classes.find((c) => c.id === z.cls));
    const path = new Path2D();
    z.ring.forEach(([x, zz], k) => (k ? path.lineTo(toPx(x), toPx(zz)) : path.moveTo(toPx(x), toPx(zz))));
    path.closePath();
    const xs = z.ring.map(([x]) => toPx(x)), zs = z.ring.map(([, zz]) => toPx(zz));
    const bounds = [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)];   // for gradients
    if (st.symbol?.layers?.length) fillPolygon(ctx, path, st.symbol, { color: st.color, scale: HATCH_SCALE, bounds });
    else {
      ctx.globalAlpha = st.fillOpacity;
      ctx.fillStyle = st.color;
      ctx.fill(path);
    }
  }
  ctx.globalAlpha = 1;
  zoneTexture.needsUpdate = true;
  const pr = renderer.getPixelRatio();
  for (const stack of zoneStacks) setStackStrokes(stack, zoneStrokes(zoneStyle(CONFIG.zones.classes.find((c) => c.id === stack.cls))), pr);
}

// Symbology from CONFIG: a class's own value, else its layer's
function applySymbology() {
  applyTerrainRamp();
  applyReadings();
  applyZones();
  const pr = renderer.getPixelRatio();
  for (const stack of trackStacks) {
    const { chain } = trackClasses().find(({ c }) => c.id === stack.cls);
    setStackStrokes(stack, trackStrokes(trackStyle(chain)), pr);
  }
  for (const obj of siteObjects) {
    const st = siteStyle(CONFIG.sites.classes.find((k) => k.id === obj.userData.cls));
    const u = obj.material.uniforms;
    u.color.value.set(st.color);
    setPointStyle(u, st, pr);
    if (st.symbol?.layers?.length) {
      const { texture, px } = spriteFor(obj.userData.cls, st, pr);
      u.map.value = texture;
      u.useMap.value = 1;
      u.size.value = px;
    } else u.useMap.value = 0;
  }
  renderLegend();
}

// ---------------------------------------------------------------- legend, readout

// A class's layered symbol as SVG for the legend, or null without one
const legendSvg = (st, geometry) => (st.symbol?.layers?.length
  ? toSVG(st.symbol, { color: st.color, opacity: st.opacity, icons: ICONS, geometry, box: 16 })
  : null);
function legendItems(listId, items, kind) {
  document.getElementById(listId).replaceChildren(...items.map(({ c, color, svg }) => {
    const li = document.createElement("li");
    li.innerHTML = svg ? `<span class="swatch swatch-symbol">${svg}</span><span></span>` : `<span class="swatch swatch-${kind}"></span><span></span>`;
    if (!svg) li.firstChild.style.background = color;
    li.lastChild.textContent = STRINGS.legend.classes[c.id];
    return li;
  }));
}
function renderLegend() {
  const item = (c, st, geometry) => ({ c, color: st.color, svg: legendSvg(st, geometry) });
  legendItems("legend-tracks", trackClasses().map(({ chain, c }) => item(c, trackStyle(chain), "line")), "line");
  legendItems("legend-sites", CONFIG.sites.classes.map((c) => item(c, siteStyle(c), "point")), "point");
  legendItems("legend-zones", CONFIG.zones.classes.map((c) => item(c, zoneStyle(c), "polygon")), "polygon");
  rampLegend("legend-readings", CONFIG.readings);
  rampLegend("legend-terrain", CONFIG.terrain);
}

const number = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 });
// A continuous ramp: its gradient (banded when it has steps), and the values at its two ends
function rampLegend(id, cfg) {
  const el = document.getElementById(id);
  el.innerHTML = `<div class="legend-ramp-bar"></div><div class="legend-ramp-ends"><span></span><span></span></div>`;
  el.firstChild.style.background = rampCss(cfg.colormap, cfg.reverseColormap, cfg.steps ?? 0);
  const [a, b] = el.querySelectorAll(".legend-ramp-ends span");
  a.textContent = number.format(cfg.rampMin);
  b.textContent = number.format(cfg.rampMax);
}
// {count} is drawn in an element of its own
for (const [key, data] of Object.entries({ tracks: trackData, sites: siteData, readings: readingData })) {
  const [before, after] = STRINGS.readout[key].split("{count}");
  const count = Object.assign(document.createElement("strong"), { textContent: data.length });
  document.querySelector(`[data-count="${key}"]`).replaceChildren(before, count, after);
}

// ---------------------------------------------------------------- loop

let playing = true;
let progress = 0;
const playBtn = document.getElementById("play");
const updatePlay = () => { playBtn.textContent = playing ? STRINGS.controls.pause : STRINGS.controls.play; };
playBtn.addEventListener("click", () => { playing = !playing; updatePlay(); });
updatePlay();

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  lineResolution.set(w * renderer.getPixelRatio(), h * renderer.getPixelRatio());
  for (const stack of [...trackStacks, ...zoneStacks]) for (const o of stack.objs) o.material.resolution.copy(lineResolution);
}
addEventListener("resize", resize);

const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = clock.getDelta();
  if (playing) progress = (progress + (dt * CONFIG.playSpeed) / 10) % 1;
  // Each stroke's geometry by the same share (a waved one has more segments)
  const share = 0.15 + 0.85 * progress;
  for (const stack of trackStacks) {
    stack.geometry.instanceCount = Math.ceil(stack.total * share);
    for (const o of stack.objs) if (o.userData.own) o.userData.own.instanceCount = Math.ceil(o.userData.own.userData.total * share);
  }
  controls.update();
  // The CPU time render() takes, smoothed (for the dev editor's Performance mode)
  const t0 = performance.now();
  renderer.render(scene, camera);
  drawLabels();
  renderMs += (performance.now() - t0 - renderMs) * 0.1;
});

// ---------------------------------------------------------------- labels

// Site names, on a 2D canvas over the scene: busiest class first, a label
// left out where it would overlap one already placed
const labelCanvas = Object.assign(document.createElement("canvas"), { className: "labels" });
canvas.after(labelCanvas);
const labelCtx = labelCanvas.getContext("2d");
const labels = { shown: true, hidden: new Set(), drawn: [] };   // drawn: [{ cls, box }]
const labelZoom = () => Math.log2(100 / camera.position.distanceTo(controls.target));
const siteNames = siteData.map((s) => {
  const n = siteData.filter((d) => d.cls === s.cls).indexOf(s) + 1;
  return STRINGS.siteName.replace("{kind}", STRINGS.legend.classes[s.cls]).replace("{n}", n);
});
function drawLabels() {
  const dpr = devicePixelRatio || 1, w = innerWidth, h = innerHeight;
  if (labelCanvas.width !== Math.round(w * dpr) || labelCanvas.height !== Math.round(h * dpr)) {
    labelCanvas.width = Math.round(w * dpr);
    labelCanvas.height = Math.round(h * dpr);
  }
  labelCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  labelCtx.clearRect(0, 0, w, h);
  labels.drawn = [];
  if (!labels.shown || !layerGroups.sites.visible) return;
  const L = CONFIG.labels.sites, zoom = labelZoom();
  const placed = [];
  for (const cls of L.classes) {
    const site = CONFIG.sites.classes.find((c) => c.id === cls.id);
    if (!site || labels.hidden.has(cls) || !siteObjects.find((o) => o.userData.cls === cls.id)?.visible) continue;
    const style = labelStyle([L, cls]);
    if (!inZoomRange(style, zoom)) continue;
    loadLabelFont(style);   // drawn every frame: it shows once loaded
    const radius = (effective([CONFIG.sites, site], "size") ?? 9) / 2, gap = effective([L, cls], "gap") ?? 3;
    siteData.forEach((s, i) => {
      if (s.cls !== cls.id) return;
      const [sx, sy, sz] = toScreen(s[0], ground(s[0], s[1], 1), s[1]);
      if (sz >= 1) return;
      const at = placeLabel(labelCtx, siteNames[i], style, sx, sy, { radius, gap });
      const b = at.box;
      if (placed.some((p) => b[0] < p[2] && b[2] > p[0] && b[1] < p[3] && b[3] > p[1])) return;
      placed.push(b);
      labels.drawn.push({ cls, box: b });
      drawLabel(labelCtx, siteNames[i], style, at.x, at.y);
    });
  }
}
let renderMs = 0;

// Bytes of vertex data and textures the scene holds on the GPU
function gpuBytes() {
  let buffers = 0, textures = 0;
  const seenTex = new Set();
  scene.traverse((o) => {
    for (const a of Object.values(o.geometry?.attributes ?? {})) buffers += a.array?.byteLength ?? a.data?.array?.byteLength ?? 0;
    const tex = o.material?.map;
    if (tex?.image?.data && !seenTex.has(tex)) { seenTex.add(tex); textures += tex.image.data.byteLength; }
  });
  return { buffers, textures };
}

// Rebuild after CONFIG changes (the editor's scene and symbology modes will call this)
export function refreshAll() {
  applyScene();
  buildTracks();
  buildSites();
  buildReadings();
  buildZones();
  applySymbology();
}

refreshAll();
resize();

// ---------------------------------------------------------------- dev editor

// What's under the pointer: the config object of the class drawn there
const toScreen = (x, y, z) => {
  const v = new THREE.Vector3(x, y, z).project(camera);
  const r = canvas.getBoundingClientRect();
  return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height, v.z];
};
function pick(event) {
  const px = event.clientX, py = event.clientY;
  // Labels, over everything
  const label = labels.drawn.findLast(({ box: b }) => px >= b[0] && px <= b[2] && py >= b[1] && py <= b[3]);
  if (label) return { layer: "siteLabels", node: label.cls };
  // Sites first: they're drawn on top
  for (const c of layerGroups.sites.visible ? CONFIG.sites.classes : []) {
    if (!siteObjects.find((o) => o.userData.cls === c.id).visible) continue;
    const size = c.size ?? CONFIG.sites.size;
    for (const s of siteData.filter((d) => d.cls === c.id)) {
      const [sx, sy, sz] = toScreen(s[0], ground(s[0], s[1], 1), s[1]);
      if (sz < 1 && Math.hypot(sx - px, sy - py) <= size / 2 + 3) return { layer: "sites", node: c };
    }
  }
  let best = null;
  for (const stack of layerGroups.tracks.visible ? trackStacks : []) {
    if (!stack.group.visible) continue;
    const { chain, c } = trackClasses().find(({ c: k }) => k.id === stack.cls);
    const reach = Math.max(...trackStrokes(trackStyle(chain)).map((l) => l.width)) / 2 + 4;
    const geo = stack.geometry;
    const pos = geo.attributes.instanceStart;
    const shown = Math.min(geo.instanceCount, pos.count);
    for (let i = 0; i < shown; i++) {
      const a = toScreen(pos.getX(i), pos.getY(i), pos.getZ(i));
      const b = toScreen(geo.attributes.instanceEnd.getX(i), geo.attributes.instanceEnd.getY(i), geo.attributes.instanceEnd.getZ(i));
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(a[0] + t * dx - px, a[1] + t * dy - py);
      if (d <= reach && (!best || d < best.d)) best = { d, node: c };
    }
  }
  if (best) return { layer: "tracks", node: best.node };
  // Readings, then the terrain under the pointer
  const reach = CONFIG.readings.size / 2 + 3;
  for (const r of layerGroups.readings.visible ? readingData : []) {
    const [sx, sy, sz] = toScreen(r.x, ground(r.x, r.z, 0.6), r.z);
    if (sz < 1 && Math.hypot(sx - px, sy - py) <= reach) return { layer: "readings", node: CONFIG.readings };
  }
  const rect = canvas.getBoundingClientRect();
  raycaster.setFromCamera(new THREE.Vector2(((px - rect.left) / rect.width) * 2 - 1, -((py - rect.top) / rect.height) * 2 + 1), camera);
  const hit = raycaster.intersectObject(terrain)[0];
  if (!hit) return null;
  const zone = layerGroups.zones.visible && zoneData.find((z) => zoneStacks.find((s) => s.cls === z.cls).group.visible && inRing(z.ring, hit.point.x, hit.point.z));
  if (zone) return { layer: "zones", node: CONFIG.zones.classes.find((c) => c.id === zone.cls) };
  return layerGroups.terrain.visible ? { layer: "terrain", node: CONFIG.terrain } : null;
}
const raycaster = new THREE.Raycaster();

// A point layer's fields in the editor
const pointProps = {
  size: { type: "number", min: 2, max: 30, step: 1, unit: "px", label: "Size (outline included)" },
  fillOpacity: { type: "opacity" },
  outlineColor: { type: "color" },
  outlineWidth: { type: "number", min: 0, max: 6, step: 0.25, unit: "px" },
  outlineOpacity: { type: "opacity" },
};

// How the editor shows and hides a layer
const shownBy = (id) => ({ get: () => layerGroups[id].visible, set: (v) => { layerGroups[id].visible = v; } });
// ... and one class of it
const showTrack = (c, on) => { trackStacks.find((s) => s.cls === c.id).group.visible = on; };
const showSite = (c, on) => { siteObjects.find((o) => o.userData.cls === c.id).visible = on; };
const showZone = (c, on) => { zoneStacks.find((s) => s.cls === c.id).group.visible = on; applyZones(); };

// A continuous ramp's fields in the editor
const rampProps = (min, max, step) => ({
  colormap: { type: "colormap", label: "Colour ramp" },
  scale: { type: "scale" },   // linear, log, sqrt or custom
  rampMin: { type: "number", min, max, step, label: "Ramp start" },
  rampMax: { type: "number", min, max, step, label: "Ramp end" },
});

if (import.meta.env.DEV) {
  import("carto-dev-editor").then(({ editor }) => {
    const kb = (n) => `${(n / 1024).toFixed(0)} KB`;
    editor.register("performance", {
      stats: () => {
        const { render, memory } = renderer.info;
        const gpu = gpuBytes();
        return {
          "Render time (CPU)": `${renderMs.toFixed(2)} ms`,
          "Draw calls": render.calls,
          "Triangles": render.triangles,
          "Points": render.points,
          "Geometries": memory.geometries,
          "Vertex data": kb(gpu.buffers),
          "Textures": `${memory.textures} (${kb(gpu.textures)})`,
          "Tracks, sites, readings": `${trackData.length}, ${siteData.length}, ${readingData.length}`,
        };
      },
    });
    editor.register("settings", {
      refresh: refreshAll,
      // The settings that change the look most; the rest are a + away
      main: ["CONFIG.backgroundColor", "CONFIG.verticalExaggeration", "CONFIG.sunIntensity", "CONFIG.sunAzimuth", "CONFIG.sunElevation", "CONFIG.fogDensity"],
      fields: {
        "CONFIG.verticalExaggeration": { min: 0, max: 4, step: 0.1, unit: "×" },
        "CONFIG.sunIntensity": { min: 0, max: 6, step: 0.1 },
        "CONFIG.sunElevation": { min: 0, max: 90 },
        "CONFIG.ambientIntensity": { min: 0, max: 2, step: 0.05 },
        "CONFIG.fogDensity": { min: 0, max: 0.08, step: 0.001 },
      },
      camera: {
        label: "Start camera",
        get: () => {
          const r = (v) => v.toArray().map((n) => Math.round(n * 10) / 10);
          return { "CONFIG.camera.position": r(camera.position), "CONFIG.camera.target": r(controls.target) };
        },
      },
    });
    editor.register("symbology", {
      refresh: refreshAll,
      pick,
      layers: [
        {
          id: "tracks",
          visible: shownBy("tracks"),
          geometry: "line",
          label: STRINGS.legend.tracks,
          node: CONFIG.tracks,
          props: {
            symbol: { type: "symbol", replaces: ["width"] },
            width: { type: "number", min: 0.5, max: 8, step: 0.5, unit: "px" },
            opacity: { type: "opacity" },
            color: { type: "color" },
          },
          own: ["symbol", "width", "opacity"],
          derive: DERIVE,
          children: {
            key: "groups",
            label: (g) => STRINGS.legend.groups[g.id],
            own: ["symbol", "color", "width", "opacity"],
            children: {
              key: "classes",
              label: (c) => STRINGS.legend.classes[c.id],
              setVisible: showTrack,
              own: ["symbol", "color", "width", "opacity"],
            },
          },
        },
        {
          id: "sites",
          visible: shownBy("sites"),
          geometry: "point",
          label: STRINGS.legend.sites,
          node: CONFIG.sites,
          props: { symbol: { type: "symbol", replaces: ["fillOpacity", "outlineColor", "outlineWidth", "outlineOpacity"] }, ...pointProps, color: { type: "color" } },
          own: ["symbol", "size", "fillOpacity", "outlineColor", "outlineWidth", "outlineOpacity"],
          children: {
            key: "classes",
            label: (c) => STRINGS.legend.classes[c.id],
            setVisible: showSite,
            own: ["symbol", "color", "size", "fillOpacity", "outlineColor", "outlineWidth", "outlineOpacity"],
          },
        },
        {
          id: "zones",
          visible: shownBy("zones"),
          geometry: "polygon",
          label: STRINGS.legend.zones,
          node: CONFIG.zones,
          props: {
            symbol: { type: "symbol", replaces: ["fillOpacity", "outlineColor", "outlineWidth", "outlineOpacity"] },
            color: { type: "color", label: "Fill colour" },
            fillOpacity: { type: "opacity" },
            outlineColor: { type: "color" },
            outlineWidth: { type: "number", min: 0, max: 8, step: 0.25, unit: "px" },
            outlineOpacity: { type: "opacity" },
          },
          own: ["symbol", "fillOpacity", "outlineColor", "outlineWidth", "outlineOpacity"],
          children: {
            key: "classes",
            label: (c) => STRINGS.legend.classes[c.id],
            setVisible: showZone,
            own: ["symbol", "color", "fillOpacity", "outlineColor", "outlineWidth", "outlineOpacity"],
          },
        },
        {
          id: "readings",
          visible: shownBy("readings"),
          geometry: "point",
          label: STRINGS.legend.readings,
          node: CONFIG.readings,
          props: {
            ...rampProps(0, 1000, 1),
            ...pointProps,
            size: { type: "number", min: 1, max: 20, step: 0.5, unit: "px" },
            opacity: { type: "opacity", label: "Fill opacity" },
          },
          own: ["colormap", "scale", "rampMin", "rampMax", "size", "opacity", "outlineColor", "outlineWidth", "outlineOpacity"],
        },
      ],
      labels: [
        {
          id: "siteLabels",
          label: STRINGS.labels.sites,
          geometry: "point",
          node: CONFIG.labels.sites,
          visible: { get: () => labels.shown, set: (v) => { labels.shown = v; } },
          props: { gap: { type: "number", min: 0, max: 12, step: 0.5, unit: "px" } },
          children: {
            key: "classes",
            label: (c) => STRINGS.legend.classes[c.id],
            setVisible: (c, on) => { if (on) labels.hidden.delete(c); else labels.hidden.add(c); },
          },
        },
      ],
      basemap: [
        {
          id: "terrain",
          visible: shownBy("terrain"),
          label: STRINGS.legend.terrain,
          node: CONFIG.terrain,
          props: {
            ...rampProps(-10, 10, 0.1),
            steps: { type: "number", min: 0, max: 20, step: 1, label: "Bands (0 for smooth)" },
          },
          own: ["colormap", "scale", "rampMin", "rampMax", "steps"],
        },
      ],
    });
  });
}
