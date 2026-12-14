import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import "./style.css";
import { STRINGS } from "./strings.js";
import { setRich } from "./rich.js";
import { CONFIG } from "./config.js";
import { heightAt, makeTracks, makeSites, makeReadings } from "./data.js";
import { effective } from "./resolve.js";
import { rampBytes, rampSteps, rampCss, rampRgbAt, position, RAMP_SCALES } from "./ramp.js";

// ---------------------------------------------------------------- copy

const get = (path) => path.split(".").reduce((o, k) => o?.[k], STRINGS);
document.title = STRINGS.pageTitle;
// Rich strings (data-rich) are a little HTML: see rich.js
for (const el of document.querySelectorAll("[data-copy]")) {
  const value = get(el.dataset.copy);
  if (el.hasAttribute("data-rich")) setRich(el, value);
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
// The terrain is an elevation raster: each vertex's height sets where it sits
// on the colour ramp (its u), and the ramp is a 1-pixel-high texture
const terrain = new THREE.Mesh(terrainGeo, new THREE.MeshStandardMaterial({ roughness: 0.95 }));
scene.add(terrain);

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
});
const trackData = makeTracks(trackClasses().map(({ c }) => c.id));
const trackObjects = trackClasses().map(({ c }) => {
  const material = new LineMaterial({ transparent: true, depthWrite: false });
  const obj = new LineSegments2(new LineSegmentsGeometry(), material);
  obj.userData.cls = c.id;
  scene.add(obj);
  return obj;
});

function buildTracks() {
  for (const obj of trackObjects) {
    const segs = [];
    for (const t of trackData.filter((d) => d.cls === obj.userData.cls)) {
      for (let i = 1; i < t.points.length; i++) {
        const [x0, z0] = t.points[i - 1], [x1, z1] = t.points[i];
        segs.push(x0, ground(x0, z0), z0, x1, ground(x1, z1), z1);
      }
    }
    obj.geometry.dispose();
    obj.geometry = new LineSegmentsGeometry().setPositions(segs);
    obj.userData.total = segs.length / 6;
  }
}

// Sites: round, outlined points; one object per class
const siteData = makeSites(CONFIG.sites.classes.map((c) => c.id));
const pointShader = {
  vertexShader: `
    uniform float size;
    void main() {
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = size;
    }`,
  fragmentShader: `
    uniform vec3 color;
    uniform vec3 outline;
    uniform float size;
    void main() {
      float r = length(gl_PointCoord - 0.5) * 2.0;
      if (r > 1.0) discard;
      float edge = 1.0 - 3.0 / size;
      gl_FragColor = vec4(r > edge ? outline : color, 1.0);
    }`,
};
const siteObjects = CONFIG.sites.classes.map((c) => {
  const material = new THREE.ShaderMaterial({
    ...pointShader,
    uniforms: { color: { value: new THREE.Color() }, outline: { value: new THREE.Color() }, size: { value: 1 } },
    depthTest: false,
  });
  const obj = new THREE.Points(new THREE.BufferGeometry(), material);
  obj.userData.cls = c.id;
  obj.renderOrder = 2;
  scene.add(obj);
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
  fragmentShader: `
    uniform float opacity;
    varying vec3 vColor;
    void main() {
      if (length(gl_PointCoord - 0.5) > 0.5) discard;
      gl_FragColor = vec4(vColor, opacity);
    }`,
  uniforms: { size: { value: 1 }, opacity: { value: 1 } },
  transparent: true,
  depthWrite: false,
}));
readings.renderOrder = 1;
scene.add(readings);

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
  readings.material.uniforms.size.value = r.size * renderer.getPixelRatio();
  readings.material.uniforms.opacity.value = r.opacity;
}

// Symbology from CONFIG: a class's own value, else its layer's
function applySymbology() {
  applyTerrainRamp();
  applyReadings();
  const pr = renderer.getPixelRatio();
  for (const obj of trackObjects) {
    const { chain } = trackClasses().find(({ c }) => c.id === obj.userData.cls);
    const st = trackStyle(chain);
    obj.material.color.set(st.color);
    obj.material.linewidth = st.width * pr;
    obj.material.opacity = st.opacity;
  }
  for (const obj of siteObjects) {
    const c = CONFIG.sites.classes.find((k) => k.id === obj.userData.cls);
    obj.material.uniforms.color.value.set(c.color);
    obj.material.uniforms.outline.value.set(c.outlineColor ?? CONFIG.sites.outlineColor);
    obj.material.uniforms.size.value = (c.size ?? CONFIG.sites.size) * pr;
  }
  renderLegend();
}

// ---------------------------------------------------------------- legend, readout

function legendItems(listId, items, kind) {
  document.getElementById(listId).replaceChildren(...items.map(({ c, color }) => {
    const li = document.createElement("li");
    li.innerHTML = `<span class="swatch swatch-${kind}"></span><span></span>`;
    li.firstChild.style.background = color;
    li.lastChild.textContent = STRINGS.legend.classes[c.id];
    return li;
  }));
}
function renderLegend() {
  legendItems("legend-tracks", trackClasses().map(({ chain, c }) => ({ c, color: trackStyle(chain).color })), "line");
  legendItems("legend-sites", CONFIG.sites.classes.map((c) => ({ c, color: c.color })), "point");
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
document.getElementById("count-tracks").textContent = trackData.length;
document.getElementById("count-sites").textContent = siteData.length;
document.getElementById("count-readings").textContent = readingData.length;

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
  for (const obj of trackObjects) obj.material.resolution.set(w * renderer.getPixelRatio(), h * renderer.getPixelRatio());
}
addEventListener("resize", resize);

const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = clock.getDelta();
  if (playing) progress = (progress + (dt * CONFIG.playSpeed) / 10) % 1;
  for (const obj of trackObjects) obj.geometry.instanceCount = Math.ceil(obj.userData.total * (0.15 + 0.85 * progress));
  controls.update();
  // The CPU time render() takes, smoothed (for the dev editor's Performance mode)
  const t0 = performance.now();
  renderer.render(scene, camera);
  renderMs += (performance.now() - t0 - renderMs) * 0.1;
});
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
  // Sites first: they're drawn on top
  for (const c of CONFIG.sites.classes) {
    const size = c.size ?? CONFIG.sites.size;
    for (const s of siteData.filter((d) => d.cls === c.id)) {
      const [sx, sy, sz] = toScreen(s[0], ground(s[0], s[1], 1), s[1]);
      if (sz < 1 && Math.hypot(sx - px, sy - py) <= size / 2 + 3) return { layer: "sites", node: c };
    }
  }
  let best = null;
  for (const obj of trackObjects) {
    const { chain, c } = trackClasses().find(({ c: k }) => k.id === obj.userData.cls);
    const reach = trackStyle(chain).width / 2 + 4;
    const pos = obj.geometry.attributes.instanceStart;
    const shown = Math.min(obj.geometry.instanceCount, pos.count);
    for (let i = 0; i < shown; i++) {
      const a = toScreen(pos.getX(i), pos.getY(i), pos.getZ(i));
      const b = toScreen(obj.geometry.attributes.instanceEnd.getX(i), obj.geometry.attributes.instanceEnd.getY(i), obj.geometry.attributes.instanceEnd.getZ(i));
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(a[0] + t * dx - px, a[1] + t * dy - py);
      if (d <= reach && (!best || d < best.d)) best = { d, node: c };
    }
  }
  if (best) return { layer: "tracks", node: best.node };
  // Readings, then the terrain under the pointer
  const reach = CONFIG.readings.size / 2 + 3;
  for (const r of readingData) {
    const [sx, sy, sz] = toScreen(r.x, ground(r.x, r.z, 0.6), r.z);
    if (sz < 1 && Math.hypot(sx - px, sy - py) <= reach) return { layer: "readings", node: CONFIG.readings };
  }
  const rect = canvas.getBoundingClientRect();
  raycaster.setFromCamera(new THREE.Vector2(((px - rect.left) / rect.width) * 2 - 1, -((py - rect.top) / rect.height) * 2 + 1), camera);
  return raycaster.intersectObject(terrain).length ? { layer: "terrain", node: CONFIG.terrain } : null;
}
const raycaster = new THREE.Raycaster();

// A continuous ramp's fields in the editor
const rampProps = (min, max, step) => ({
  colormap: { type: "colormap", label: "Colour ramp" },
  scale: { type: "select", options: RAMP_SCALES },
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
          label: STRINGS.legend.tracks,
          node: CONFIG.tracks,
          props: {
            width: { type: "number", min: 0.5, max: 8, step: 0.5, unit: "px" },
            opacity: { type: "opacity" },
            color: { type: "color" },
          },
          own: ["width", "opacity"],
          derive: DERIVE,
          children: {
            key: "groups",
            label: (g) => STRINGS.legend.groups[g.id],
            own: ["color", "width", "opacity"],
            children: {
              key: "classes",
              label: (c) => STRINGS.legend.classes[c.id],
              own: ["color", "width", "opacity"],
            },
          },
        },
        {
          id: "sites",
          label: STRINGS.legend.sites,
          node: CONFIG.sites,
          props: {
            size: { type: "number", min: 2, max: 30, step: 1, unit: "px" },
            outlineColor: { type: "color" },
            color: { type: "color" },
          },
          own: ["size", "outlineColor"],
          children: {
            key: "classes",
            label: (c) => STRINGS.legend.classes[c.id],
            own: ["color", "size", "outlineColor"],
          },
        },
        {
          id: "readings",
          label: STRINGS.legend.readings,
          node: CONFIG.readings,
          props: {
            ...rampProps(0, 1000, 1),
            size: { type: "number", min: 1, max: 20, step: 0.5, unit: "px" },
            opacity: { type: "opacity" },
          },
          own: ["colormap", "scale", "rampMin", "rampMax", "size", "opacity"],
        },
        {
          id: "terrain",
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
