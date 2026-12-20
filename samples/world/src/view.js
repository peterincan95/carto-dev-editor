// Pan and zoom: drag to pan (a quick release drifts), wheel or pinch to zoom
// at the pointer, double-click to zoom in. The view is a centre in projected
// units and a zoom: 0 fits the world in the canvas, each step doubles.
import { CONFIG } from "./config.js";

const WHEEL_SPEED = 0.0025;      // zoom per pixel of wheel movement
const WHEEL_EASE_MS = 70;        // wheel zoom closes 63% of the gap in this long
const THROW_WINDOW_MS = 80;      // a release's speed comes from its last stretch
const DRIFT_DECAY_MS = 320;      // a drift slows to 37% in this long
const DRIFT_MIN_SPEED = 0.02;    // px per ms: slower than this, a drift stops
const FLY_MS = 650;

export function createView(canvas, extent, onChange) {
  const v = { x: 0, y: 0, zoom: 0 };
  let wheel = null;        // { target, px, py, wx, wy }: an easing wheel zoom about a point
  let drift = null;        // { vx, vy } in px per ms
  let fly = null;          // { from, to, start }
  let drag = null;
  const pointers = new Map();
  let last = performance.now();

  const fit = () => {
    const m = CONFIG.navigation.margin;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    return Math.max(1e-6, Math.min((w - 2 * m) / (2 * extent.xMax), (h - 2 * m) / (2 * extent.yMax)));
  };
  /** css px per projected unit */
  const scale = () => fit() * 2 ** v.zoom;
  const maxZoom = () => CONFIG.navigation.maxZoom;
  const clamp = () => {
    v.zoom = Math.max(0, Math.min(maxZoom(), v.zoom));
    v.x = Math.max(-extent.xMax, Math.min(extent.xMax, v.x));
    v.y = Math.max(-extent.yMax, Math.min(extent.yMax, v.y));
  };
  const local = (e) => {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  /** projected point under a canvas pixel */
  const toWorld = (px, py) => {
    const s = scale();
    return [v.x + (px - canvas.clientWidth / 2) / s, v.y - (py - canvas.clientHeight / 2) / s];
  };
  // Zoom to z keeping the world point (wx, wy) under the pixel (px, py)
  const zoomAbout = (z, px, py, wx, wy) => {
    v.zoom = Math.max(0, Math.min(maxZoom(), z));
    const s = scale();
    v.x = wx - (px - canvas.clientWidth / 2) / s;
    v.y = wy + (py - canvas.clientHeight / 2) / s;
    clamp();
  };
  const changed = () => onChange();

  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    fly = null;
    drift = null;
    const [px, py] = local(e);
    const lines = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? canvas.clientHeight : 1;
    const pinch = e.ctrlKey ? 5 : 1;
    const dz = -e.deltaY * lines * WHEEL_SPEED * pinch * CONFIG.navigation.zoomSpeed;
    const [wx, wy] = wheel && wheel.px === px && wheel.py === py ? [wheel.wx, wheel.wy] : toWorld(px, py);
    wheel = { target: Math.max(0, Math.min(maxZoom(), (wheel?.target ?? v.zoom) + dz)), px, py, wx, wy };
    changed();
  }, { passive: false });

  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, local(e));
    fly = null;
    drift = null;
    wheel = null;
    drag = { samples: [{ t: e.timeStamp, p: local(e) }], pinch: null };
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      drag.pinch = { dist: Math.hypot(a[0] - b[0], a[1] - b[1]), zoom: v.zoom, mid, world: toWorld(...mid) };
    }
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!pointers.has(e.pointerId) || !drag) return;
    const prev = pointers.get(e.pointerId);
    const p = local(e);
    pointers.set(e.pointerId, p);
    if (drag.pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a[0] - b[0], a[1] - b[1]);
      const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      zoomAbout(drag.pinch.zoom + Math.log2(dist / drag.pinch.dist), mid[0], mid[1], ...drag.pinch.world);
    } else {
      const s = scale();
      v.x -= (p[0] - prev[0]) / s;
      v.y += (p[1] - prev[1]) / s;
      clamp();
      drag.samples.push({ t: e.timeStamp, p });
      while (drag.samples.length > 2 && e.timeStamp - drag.samples[0].t > THROW_WINDOW_MS) drag.samples.shift();
    }
    changed();
  });
  const release = (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (drag && !drag.pinch && pointers.size === 0) {
      const s = drag.samples;
      const a = s[0], b = s.at(-1);
      const dt = b.t - a.t;
      if (dt > 0 && e.timeStamp - b.t < 50) {
        const vx = (b.p[0] - a.p[0]) / dt, vy = (b.p[1] - a.p[1]) / dt;
        if (Math.hypot(vx, vy) > 0.1) drift = { vx, vy };
      }
    }
    drag = pointers.size ? { samples: [{ t: e.timeStamp, p: [...pointers.values()][0] }], pinch: null } : null;
    changed();
  };
  canvas.addEventListener("pointerup", release);
  canvas.addEventListener("pointercancel", release);
  canvas.addEventListener("dblclick", (e) => {
    const [px, py] = local(e);
    zoomTo(v.zoom + (e.shiftKey ? -1 : 1), px, py);
  });

  function zoomTo(z, px = canvas.clientWidth / 2, py = canvas.clientHeight / 2) {
    const [wx, wy] = toWorld(px, py);
    drift = null;
    wheel = { target: Math.max(0, Math.min(maxZoom(), z)), px, py, wx, wy };
    changed();
  }

  /** Advance easing, drift and flights: true while still moving */
  function tick(now) {
    const dt = Math.min(64, now - last);
    last = now;
    let moving = false;
    if (fly) {
      const t = Math.min(1, (now - fly.start) / FLY_MS);
      const e = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
      v.x = fly.from.x + (fly.to.x - fly.from.x) * e;
      v.y = fly.from.y + (fly.to.y - fly.from.y) * e;
      v.zoom = fly.from.zoom + (fly.to.zoom - fly.from.zoom) * e;
      clamp();
      if (t >= 1) fly = null;
      moving = true;
    }
    if (wheel) {
      const k = 1 - Math.exp(-dt / WHEEL_EASE_MS);
      const z = v.zoom + (wheel.target - v.zoom) * k;
      zoomAbout(Math.abs(wheel.target - z) < 0.002 ? wheel.target : z, wheel.px, wheel.py, wheel.wx, wheel.wy);
      if (v.zoom === wheel.target) wheel = null;
      moving = true;
    }
    if (drift) {
      const s = scale();
      v.x -= (drift.vx * dt) / s;
      v.y += (drift.vy * dt) / s;
      clamp();
      const k = Math.exp(-dt / DRIFT_DECAY_MS);
      drift.vx *= k;
      drift.vy *= k;
      if (Math.hypot(drift.vx, drift.vy) < DRIFT_MIN_SPEED) drift = null;
      moving = true;
    }
    return moving;
  }

  return {
    state: v, scale, toWorld, local, tick, zoomTo,
    set(x, y, zoom) { Object.assign(v, { x, y, zoom }); fly = wheel = drift = null; clamp(); changed(); },
    flyTo(x, y, zoom) { fly = { from: { ...v }, to: { x, y, zoom }, start: performance.now() }; wheel = drift = null; changed(); },
    busy: () => !!(fly || wheel || drift || drag),
  };
}
