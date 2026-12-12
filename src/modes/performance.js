// Performance mode: live readouts of how the page is doing, updated twice a
// second while the mode is on.
//
// - Frames: the time between frames (and fps) over the last 2 seconds, the
//   last 240 frames as a chart, long tasks (50 ms or more blocking the page)
//   and page load times. Frame times come from requestAnimationFrame, from
//   before the app started (src/perf-probe.js). A frame-to-frame time can't
//   go under the display's refresh (16.7 ms at 60 Hz), so a smooth page shows
//   that; the app's own render time, if it reports one, shows the work.
// - Data loaded: every request the page has made, by kind, and the largest.
//   The editor's own files and requests are left out. Sizes are as received
//   (uncompressed); a cross-origin server that doesn't send
//   Timing-Allow-Origin hides its sizes, so those are counted apart. On the
//   dev server code is served unbundled and unminified: a build is smaller.
// - Memory: the JavaScript heap, where the browser reports it (Chromium).
// - The app's own figures, if it registers them:
//
//   editor.register("performance", {
//     stats: () => ({                       label -> value (a number or text), read twice a second
//       "Render time": `${renderMs.toFixed(1)} ms`,
//       "Draw calls": renderer.info.render.calls,
//       "Features": 2400,
//     }),
//   });
import { h, icon } from "../ui.js";
import { recentFrames, probe } from "../perf-probe.js";

// The editor's own files (not new URL(".", import.meta.url): Vite rewrites that)
const SELF = decodeURIComponent(new URL(import.meta.url).pathname);
// Its src folder only: an app inside the package's folder (the samples) has its own files beside it
const EDITOR_SRC = SELF.slice(0, SELF.lastIndexOf("/src/") + 5);
const isEditor = (url) => {
  if (/\/__dev-editor\/|virtual:carto-dev-editor|__x00__virtual:carto-dev-editor/.test(url)) return true;
  try { return decodeURIComponent(new URL(url).pathname).startsWith(EDITOR_SRC); } catch { return false; }
};

const KINDS = [
  ["code", "Code"],
  ["data", "Data"],
  ["images", "Images and tiles"],
  ["fonts", "Fonts"],
  ["other", "Other"],
];
function kindOf(e) {
  const path = (() => { try { return new URL(e.name).pathname.toLowerCase(); } catch { return e.name.toLowerCase(); } })();
  if (/\.(woff2?|ttf|otf|eot)$/.test(path)) return "fonts";
  if (/\.(png|jpe?g|webp|avif|gif|svg|pbf|mvt|bmp|ktx2?)$/.test(path) || /\/tile\/|\/tiles\//.test(path) || ["img", "image"].includes(e.initiatorType)) return "images";
  if (/\.(m?js|cjs|ts|tsx|jsx|css|wasm|map)$/.test(path) || ["script", "link"].includes(e.initiatorType) || /\/@vite\/|\/node_modules\/|\/@fs\//.test(path)) return "code";
  if (["fetch", "xmlhttprequest", "beacon"].includes(e.initiatorType)) return "data";
  return "other";
}

const bytes = (n) => {
  if (!n) return "0 B";
  const u = ["B", "KB", "MB", "GB"];
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`;
};
const ms = (n) => (n == null || !Number.isFinite(n) ? "–" : `${n < 10 ? n.toFixed(1) : Math.round(n)} ms`);
const pct = (arr, p) => {
  if (!arr.length) return null;
  const s = arr.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
};
const shortName = (url) => {
  try {
    const u = new URL(url);
    const file = u.pathname.split("/").filter(Boolean).pop() ?? u.pathname;
    return { name: decodeURIComponent(file) || u.host, host: u.host === location.host ? "" : u.host };
  } catch { return { name: url, host: "" }; }
};

export const performanceMode = {
  id: "performance",
  label: "Performance",
  icon: "gauge",
  hint: "Frame times and the data the page has loaded.",
  takesClicks: false,
  available: () => true,

  create(ui) {
    let popup = null;
    let timer = 0;
    let frameReq = 0;
    const el = {};

    // ---- reading
    function frameStats() {
      const all = recentFrames(600);
      // The last 2 seconds of frames
      const recent = [];
      for (let i = all.length - 1, sum = 0; i >= 0 && sum < 2000; i--) { recent.push(all[i]); sum += all[i]; }
      const avg = recent.length ? recent.reduce((a, b) => a + b, 0) / recent.length : null;
      const now = performance.now();
      const longTasks = (probe()?.longTasks ?? []).filter((t) => now - t.start < 10000);
      return {
        chart: all.slice(-240),
        avg, fps: avg ? 1000 / avg : null, p95: pct(recent, 0.95), worst: recent.length ? Math.max(...recent) : null,
        longCount: longTasks.length, longMax: longTasks.length ? Math.max(...longTasks.map((t) => t.duration)) : 0,
      };
    }

    function dataStats() {
      const entries = performance.getEntriesByType("resource").filter((e) => !isEditor(e.name));
      const nav = performance.getEntriesByType("navigation")[0];
      const kinds = Object.fromEntries(KINDS.map(([k]) => [k, { count: 0, size: 0, hidden: 0 }]));
      let size = 0, transferred = 0, hidden = 0;
      const sized = [];
      for (const e of [...(nav ? [nav] : []), ...entries]) {
        const k = e === nav ? "code" : kindOf(e);
        const s = e.decodedBodySize || e.encodedBodySize || 0;
        kinds[k].count++;
        kinds[k].size += s;
        if (!s && !e.transferSize) { kinds[k].hidden++; hidden++; }
        size += s;
        transferred += e.transferSize || 0;
        if (s) sized.push({ e, k, s });
      }
      sized.sort((a, b) => b.s - a.s);
      return {
        requests: entries.length + (nav ? 1 : 0), size, transferred, hidden, kinds, largest: sized.slice(0, 5),
        domReady: nav?.domContentLoadedEventEnd || null, load: nav?.loadEventEnd || null,
      };
    }

    function appStats() {
      const spec = ui.registry.get("performance");
      if (!spec?.stats) return null;
      try { return Object.entries(spec.stats() ?? {}); } catch (err) { return [["Error", err.message]]; }
    }

    // ---- drawing
    const tile = (key, label) => {
      el[key] = h("span", { class: "ed-perf-value" }, "–");
      return h("div", { class: "ed-perf-tile" }, h("span", { class: "ed-perf-label" }, label), el[key]);
    };
    const line = (key, label) => {
      el[key] = h("span", {}, "–");
      return h("div", { class: "ed-perf-line" }, h("span", { class: "ed-note" }, label), el[key]);
    };

    function build() {
      el.chart = h("canvas", { class: "ed-perf-chart", height: 64, "aria-label": "Frame times, last 240 frames" });
      el.kinds = h("tbody");
      el.largest = h("ol", { class: "ed-perf-largest" });
      el.app = h("div", { class: "ed-perf-lines" });
      el.appSection = h("section", { class: "ed-perf-section", hidden: true }, h("h3", { class: "ed-section-title" }, "App"), el.app);
      el.memory = h("section", { class: "ed-perf-section", hidden: true },
        h("h3", { class: "ed-section-title" }, "Memory"),
        h("div", { class: "ed-perf-lines" }, line("heap", "JavaScript heap")));
      el.hiddenNote = h("p", { class: "ed-note", hidden: true });
      return [
        h("section", { class: "ed-perf-section" },
          h("h3", { class: "ed-section-title" }, "Frames"),
          h("div", { class: "ed-perf-tiles" }, tile("fps", "fps"), tile("avg", "average"), tile("p95", "95th pct"), tile("worst", "worst")),
          el.chart,
          h("div", { class: "ed-perf-lines" },
            line("long", "Long tasks, last 10 s"),
            line("domReady", "Page ready (DOMContentLoaded)"),
            line("load", "Page loaded"))),
        h("section", { class: "ed-perf-section" },
          h("h3", { class: "ed-section-title" }, "Data loaded"),
          h("div", { class: "ed-perf-tiles" }, tile("size", "size"), tile("transferred", "transferred"), tile("requests", "requests")),
          h("table", { class: "ed-perf-table" },
            h("thead", {}, h("tr", {}, h("th", {}, "Kind"), h("th", {}, "Requests"), h("th", {}, "Size"))),
            el.kinds),
          el.hiddenNote,
          h("h4", { class: "ed-perf-sub" }, "Largest"),
          el.largest,
          h("p", { class: "ed-note" }, "The dev server sends code unbundled and uncompressed, so code is larger here than in a build. The editor's own files aren't counted.")),
        el.appSection,
        el.memory,
      ];
    }

    function drawChart(frames) {
      const c = el.chart;
      const w = c.clientWidth || 340, hgt = 64, dpr = devicePixelRatio || 1;
      if (c.width !== Math.round(w * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(hgt * dpr); }
      const g = c.getContext("2d");
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, hgt);
      const top = 50;   // ms at the top of the chart; taller frames are clipped and marked
      const y = (v) => hgt - (Math.min(v, top) / top) * hgt;
      const bw = w / 240;
      frames.forEach((v, i) => {
        g.fillStyle = v > 50 ? "#ff7a7a" : v > 25 ? "#ffd166" : "#a3a3a3";
        g.fillRect(w - (frames.length - i) * bw, y(v), Math.max(1, bw - 0.5), hgt - y(v));
      });
      // 60 fps and 30 fps
      g.font = "10px ui-monospace, monospace";
      for (const [v, label] of [[1000 / 60, "60 fps"], [1000 / 30, "30 fps"]]) {
        g.strokeStyle = "rgba(237,237,237,0.35)";
        g.setLineDash([3, 3]);
        g.beginPath();
        g.moveTo(0, Math.round(y(v)) + 0.5);
        g.lineTo(w, Math.round(y(v)) + 0.5);
        g.stroke();
        g.setLineDash([]);
        g.fillStyle = "rgba(237,237,237,0.6)";
        g.fillText(label, 2, y(v) - 3);
      }
    }

    function update() {
      if (!popup || ui.popup.current() !== popup) return;
      const f = frameStats();
      el.fps.textContent = f.fps ? Math.round(f.fps) : "–";
      el.avg.textContent = ms(f.avg);
      el.p95.textContent = ms(f.p95);
      el.worst.textContent = ms(f.worst);
      el.worst.dataset.bad = f.worst > 50 || null;
      el.long.textContent = f.longCount ? `${f.longCount}, longest ${ms(f.longMax)}` : "none";
      drawChart(f.chart);

      const d = dataStats();
      el.size.textContent = bytes(d.size);
      el.transferred.textContent = bytes(d.transferred);
      el.requests.textContent = d.requests;
      el.domReady.textContent = ms(d.domReady);
      el.load.textContent = d.load ? ms(d.load) : "still loading";
      el.kinds.replaceChildren(...KINDS.filter(([k]) => d.kinds[k].count).map(([k, label]) => h("tr", {},
        h("td", {}, label), h("td", {}, d.kinds[k].count), h("td", {}, bytes(d.kinds[k].size), d.kinds[k].hidden ? h("span", { class: "ed-note" }, ` + ${d.kinds[k].hidden} unsized`) : null))));
      el.hiddenNote.hidden = !d.hidden;
      el.hiddenNote.textContent = `${d.hidden} cross-origin request${d.hidden === 1 ? "" : "s"} without sizes (the server doesn't send Timing-Allow-Origin), so the totals leave them out.`;
      el.largest.replaceChildren(...d.largest.map(({ e, s }) => {
        const { name, host } = shortName(e.name);
        return h("li", { title: e.name }, h("span", { class: "ed-perf-name" }, name, host ? h("span", { class: "ed-note" }, ` ${host}`) : null), h("span", {}, bytes(s)));
      }));

      const app = appStats();
      el.appSection.hidden = !app;
      if (app) el.app.replaceChildren(...app.map(([k, v]) => h("div", { class: "ed-perf-line" }, h("span", { class: "ed-note" }, k), h("span", {}, typeof v === "number" ? v.toLocaleString() : String(v)))));

      const mem = performance.memory;
      el.memory.hidden = !mem;
      if (mem) el.heap.textContent = `${bytes(mem.usedJSHeapSize)} of ${bytes(mem.jsHeapSizeLimit)}`;
    }

    // The chart moves every frame; the numbers twice a second
    const animate = () => {
      if (!popup) return;
      drawChart(frameStats().chart);
      frameReq = requestAnimationFrame(animate);
    };

    async function copySummary() {
      const f = frameStats(), d = dataStats(), app = appStats() ?? [];
      const text = [
        `Performance of ${location.href}`,
        `Frames (last 2 s): ${f.fps ? Math.round(f.fps) : "–"} fps, average ${ms(f.avg)}, 95th percentile ${ms(f.p95)}, worst ${ms(f.worst)}`,
        `Long tasks (last 10 s): ${f.longCount}${f.longCount ? `, longest ${ms(f.longMax)}` : ""}`,
        `Page ready ${ms(d.domReady)}, loaded ${d.load ? ms(d.load) : "–"}`,
        `Data loaded: ${bytes(d.size)} in ${d.requests} requests (${bytes(d.transferred)} transferred)${d.hidden ? `, plus ${d.hidden} without sizes` : ""}`,
        ...KINDS.filter(([k]) => d.kinds[k].count).map(([k, label]) => `  ${label}: ${d.kinds[k].count} requests, ${bytes(d.kinds[k].size)}`),
        ...app.map(([k, v]) => `${k}: ${v}`),
      ].join("\n");
      await navigator.clipboard.writeText(text);
      ui.toast("Performance summary copied.");
    }

    return {
      start() {
        popup = ui.popup.open({
          title: "Performance",
          subtitle: "Live, from page load",
          sizeKey: "performance",
          body: build(),
          at: { x: innerWidth - 420, y: 90 },
          actions: [h("button", { type: "button", class: "ed-icon-btn", title: "Copy a summary", "aria-label": "Copy a summary", onclick: copySummary }, icon("list", 16))],
          onCancel: () => { popup = null; ui.setMode(null); },
        });
        update();
        timer = setInterval(update, 500);
        frameReq = requestAnimationFrame(animate);
      },
      stop() {
        clearInterval(timer);
        cancelAnimationFrame(frameReq);
        if (popup && ui.popup.current() === popup) ui.popup.close();
        popup = null;
      },
      refresh: update,
    };
  },
};
