import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import "./style.css";
import { STRINGS } from "./strings.js";
import { CONFIG } from "./config.js";
import { heightAt, makeTracks, makeSites } from "./data.js";
import { effective } from "./resolve.js";

// ---------------------------------------------------------------- copy

const get = (path) => path.split(".").reduce((o, k) => o?.[k], STRINGS);
document.title = STRINGS.pageTitle;
for (const el of document.querySelectorAll("[data-copy]")) el.textContent = get(el.dataset.copy);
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
const terrain = new THREE.Mesh(terrainGeo, new THREE.MeshStandardMaterial({ roughness: 0.95 }));
scene.add(terrain);

function applyScene() {
  scene.background = new THREE.Color(CONFIG.backgroundColor);
  scene.fog = new THREE.FogExp2(CONFIG.fogColor, CONFIG.fogDensity);
  sun.color.set(CONFIG.sunColor);
  sun.intensity = CONFIG.sunIntensity;
  const az = THREE.MathUtils.degToRad(CONFIG.sunAzimuth), el = THREE.MathUtils.degToRad(CONFIG.sunElevation);
  sun.position.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).multiplyScalar(100);
  ambient.intensity = CONFIG.ambientIntensity;
  terrain.material.color.set(CONFIG.terrainColor);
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

// Symbology from CONFIG: a class's own value, else its layer's
function applySymbology() {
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
}
document.getElementById("count-tracks").textContent = trackData.length;
document.getElementById("count-sites").textContent = siteData.length;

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
  renderer.render(scene, camera);
});

// Rebuild after CONFIG changes (the editor's scene and symbology modes will call this)
export function refreshAll() {
  applyScene();
  buildTracks();
  buildSites();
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
  return best ? { layer: "tracks", node: best.node } : null;
}

if (import.meta.env.DEV) {
  import("carto-dev-editor").then(({ editor }) => {
    editor.register("config", { refresh: refreshAll });
    editor.register("scene", {
      refresh: refreshAll,
      fields: [
        { path: "CONFIG.backgroundColor" },
        { path: "CONFIG.terrainColor" },
        { path: "CONFIG.verticalExaggeration", min: 0, max: 4, step: 0.1, unit: "×" },
        { heading: "Light" },
        { path: "CONFIG.sunColor" },
        { path: "CONFIG.sunIntensity", min: 0, max: 6, step: 0.1 },
        { path: "CONFIG.sunAzimuth" },
        { path: "CONFIG.sunElevation", min: 0, max: 90 },
        { path: "CONFIG.ambientIntensity", min: 0, max: 2, step: 0.05 },
        { heading: "Fog" },
        { path: "CONFIG.fogColor" },
        { path: "CONFIG.fogDensity", min: 0, max: 0.08, step: 0.001 },
      ],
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
      ],
    });
  });
}
