// Loaded before the app (with track.js), so Performance mode has the whole
// page's history: every frame's interval, long tasks, and every request.
// Kept tiny: it runs on every page the dev server serves.
//
// - Frames: requestAnimationFrame timestamps, the last 600 intervals (ms).
// - Long tasks: anything that blocked the main thread for 50 ms or more.
// - Requests: the browser keeps only 250 resource timings by default, which
//   a tiled map fills in seconds; this raises the limit.

const KEY = Symbol.for("carto-dev-editor.perf");

export function startProbe() {
  if (globalThis[KEY]) return globalThis[KEY];
  const N = 600;
  const probe = {
    frames: new Float32Array(N),   // intervals, a ring
    frameAt: 0,                    // next slot
    frameCount: 0,
    last: 0,
    longTasks: [],                 // [{ start, duration }], the last 200
    started: performance.now(),
  };
  globalThis[KEY] = probe;

  performance.setResourceTimingBufferSize?.(50000);

  const tick = (t) => {
    if (probe.last && document.visibilityState === "visible") {
      probe.frames[probe.frameAt] = t - probe.last;
      probe.frameAt = (probe.frameAt + 1) % N;
      probe.frameCount++;
    }
    probe.last = t;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  // A hidden tab stops frames: don't count the gap as one long frame
  document.addEventListener("visibilitychange", () => { probe.last = 0; });

  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) probe.longTasks.push({ start: e.startTime, duration: e.duration });
      if (probe.longTasks.length > 200) probe.longTasks.splice(0, probe.longTasks.length - 200);
    }).observe({ type: "longtask", buffered: true });
  } catch { /* no long task timing in this browser */ }
  return probe;
}

/** The probe, if it's running */
export const probe = () => globalThis[KEY] ?? null;

/** The last n frame intervals (ms), oldest first */
export function recentFrames(n = 600) {
  const p = probe();
  if (!p) return [];
  const count = Math.min(n, p.frameCount, p.frames.length);
  const out = new Array(count);
  for (let i = 0; i < count; i++) out[i] = p.frames[(p.frameAt - count + i + p.frames.length) % p.frames.length];
  return out;
}
