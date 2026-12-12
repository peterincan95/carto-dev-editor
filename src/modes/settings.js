// Global settings mode: everything in the config modules that isn't a layer's
// symbology (that's Symbology mode): basemap, lighting, fog, camera, timing,
// any other setting the app keeps in config.
//
// Groups come from the config file itself: each nested object is a group,
// and so is each section a short comment line starts (`// Lighting`). Every
// group folds away and remembers it. Search finds a value by name, key,
// comment or group.
//
// Only what this page uses: values the app hasn't read (src/track.js) go in
// one closed group at the end, "Not read by this page yet".
//
// Each control comes from the value, its key and its comment:
//   hex string            colour picker
//   number                slider, range guessed from key, value and comment (opacity 0–1, azimuth 0–360°...)
//   boolean               checkbox
//   key "basemap"         the common ArcGIS basemaps (any other value stays selectable)
//   ISO date-time string  date, and hour of day (UTC)
//   colour ramp id        the ramp picker ("scm/batlow"); a reverseColormap key beside colormap is its reverse button
//   comment listing words that include the value ("sun or virtual") -> those words as a select
// Labels come from keys ("sunAzimuth" -> "Sun azimuth"), hints from comments.
//
// The app refines or hides fields, and can offer a camera button:
//
//   editor.register("settings", {
//     refresh,                                    apply settings after a change
//     fields: {
//       "CONFIG.sunAzimuth": { min: 0, max: 360, unit: "°", label: "Sun direction" },
//       "CONFIG.blendMode": { type: "select", options: ["normal", "multiply"] },
//       "CONFIG.dataPath": false,                 hide it
//     },
//     camera: {                                   "Use current view" writes these, as one undo step
//       label: "Start view",
//       get: () => ({ "CONFIG.center": [x, y], "CONFIG.zoom": 11 }),
//     },
//   });
//
// Each finished change (slider released, colour picked) is one undo step.
import { h, icon } from "../ui.js";
import { used, readBy } from "../track.js";
import { createConfigAccess, control, humanize, inferType, numberRange, parsePath, pathText } from "../config.js";
import { reverseKeyOf, rampEdits, rampValueOf } from "../ramp-picker.js";

const STORE = "carto-dev-editor:settings-toggled";   // groups toggled from how they start
const IDLE = "(not read)";
const CAMERA = "(camera)";

// ArcGIS basemap ids that need no API key. A custom value in config stays selectable.
export const BASEMAPS = [
  "gray-vector", "dark-gray-vector", "streets-vector", "streets-night-vector", "topo-vector",
  "navigation", "satellite", "hybrid", "oceans", "terrain", "osm",
];

// "sun or virtual", "sunny, cloudy, rainy or foggy" -> the words, if the value is one of them
function optionsInHint(hint, value) {
  if (typeof value !== "string" || !hint) return null;
  const words = hint.split(/\s*,\s*(?:or\s+)?|\s+or\s+/).map((w) => w.trim());
  if (words.length < 2 || words.length > 10 || !words.every((w) => /^[\w-]+$/.test(w))) return null;
  return words.includes(value) ? words : null;
}

/** The field definition for a value: { type, ...range/options } or null if it isn't a setting */
function fieldDef(key, value, hint, override = {}) {
  let type = override.type;
  if (!type) {
    if (key === "basemap" && typeof value === "string") type = "basemap";
    else if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) type = "datetime";
    else if (optionsInHint(hint, value)) return { type: "select", options: optionsInHint(hint, value), ...override };
    else type = inferType(key, value);
  }
  if (!type) return null;   // arrays, functions: not settings here
  if (type === "basemap") return { ...override, type: "select", options: BASEMAPS.includes(value) ? BASEMAPS : [value, ...BASEMAPS] };
  if (type === "number") return { ...numberRange(key, value, hint), ...override, type };
  return { ...override, type };
}

export const settingsMode = {
  id: "settings",
  label: "Global settings",
  icon: "sliders",
  hint: "Basemap, lighting, camera and the app's other settings.",
  takesClicks: false,
  available: (ui) => ui.options.config.length > 0,

  create(ui) {
    const cfg = createConfigAccess(ui);
    let popup = null;
    let query = "";
    const toggled = new Set(JSON.parse(localStorage.getItem(STORE) || "[]"));
    const saveToggled = () => localStorage.setItem(STORE, JSON.stringify([...toggled]));

    // Objects the Symbology mode covers
    function symbologyObjects() {
      const out = new Set();
      const walk = (o) => {
        if (!o || typeof o !== "object" || out.has(o)) return;
        out.add(o);
        Object.values(o).forEach(walk);
      };
      ui.registry.get("symbology")?.layers?.forEach((l) => walk(l.node));
      return out;
    }

    // Groups: [{ id, title, fields: [{ key, file, path, value, def, hint }], closedAtFirst? }]
    async function groups() {
      const spec = ui.registry.get("settings") ?? {};
      const overrides = Object.fromEntries(Object.entries(spec.fields ?? {}).map(([k, v]) => [pathText(parsePath(k)), v]));
      const cameraPaths = new Set(Object.keys(spec.camera?.get?.() ?? {}).map((t) => pathText(parsePath(t))));
      const skip = symbologyObjects();
      const out = [];
      for (const { file, module } of cfg.sources) {
        const { comments = {}, sections = {} } = await cfg.commentsFor(file);
        const walk = (obj, path) => {
          if (skip.has(obj)) return;
          const base = path.slice(1).map((p) => humanize(p)).join(" › ");
          let group = { id: `${file}|${pathText(path)}`, title: base || "General", fields: [] };
          out.push(group);
          // Reverse keys that belong to a ramp key beside them
          const reverseKeys = new Set(Object.entries(obj).filter(([k, v]) => inferType(k, v) === "colormap").map(([k]) => reverseKeyOf(k, overrides[pathText([...path, k])] || {})));
          for (const [key, value] of Object.entries(obj)) {
            const p = [...path, key];
            if (reverseKeys.has(key) && typeof value === "boolean") continue;
            const id = pathText(p);
            if (value && typeof value === "object" && !Array.isArray(value)) {
              walk(value, p);
              continue;
            }
            // A section comment above a key starts a new group in this object
            if (sections[id]) {
              group = { id: `${file}|${id}`, title: base ? `${base} › ${sections[id]}` : sections[id], fields: [] };
              out.push(group);
            }
            if (overrides[id] === false || cameraPaths.has(id)) continue;
            const hint = overrides[id]?.hint ?? comments[id] ?? "";
            const def = fieldDef(key, value, hint, overrides[id] || {});
            if (!def) continue;
            group.fields.push({ key, file, path: p, obj, value: def.type === "colormap" ? rampValueOf(obj, key, def) : value, hint, def, idle: !used(file, p) });
          }
        };
        for (const [name, value] of Object.entries(module)) {
          if (value && typeof value === "object" && !Array.isArray(value)) walk(value, [name]);
        }
      }
      // Values the page hasn't read: one group at the end, closed. Most belong
      // to another page or a removed feature; a few to a code path that hasn't
      // run yet (they move up once it has).
      const idle = { id: IDLE, title: "Not read by this page yet", fields: [], closedAtFirst: true, muted: true };
      for (const g of out) {
        idle.fields.push(...g.fields.filter((f) => f.idle).map((f) => ({ ...f, label: `${g.title} › ${f.def.label ?? humanize(f.key)}` })));
        g.fields = g.fields.filter((f) => !f.idle);
      }
      return [...out, idle].filter((g) => g.fields.length);
    }

    function row(f) {
      const label = f.def.label ?? humanize(f.key);
      const start = { value: f.value };
      const ramp = f.def.type === "colormap";
      const objPath = f.path.slice(0, -1);
      // A ramp's keys as they were before this change (the reverse key may not exist)
      const rampStart = new Map();
      const snapshot = () => {
        if (!ramp) return;
        const rk = reverseKeyOf(f.key, f.def);
        rampStart.set(f.key, f.obj[f.key]).set(rk, rk in f.obj ? f.obj[rk] : undefined);
      };
      snapshot();
      const ctl = ramp
        ? control(f.def, f.value, {
          // A ramp is two keys: the ramp, and its reverse
          onInput: (v) => { rampEdits(f.obj, objPath, f.key, f.def, v).forEach((e) => cfg.set(f.file, e.path, e.to)); cfg.refreshApp(); },
          onChange: (v) => {
            const edits = rampEdits(f.obj, objPath, f.key, f.def, v).map((e) => ({ file: f.file, ...e }));
            for (const e of edits) e.from = rampStart.get(e.path.at(-1));
            for (const e of edits) cfg.set(f.file, e.path, e.from);   // back to the start: one step from there
            cfg.commit(label.toLowerCase(), edits);
            snapshot();
          },
        })
        : control(f.def, f.value, {
          onInput: (v) => { cfg.set(f.file, f.path, v); cfg.refreshApp(); },
          onChange: (v) => {
            cfg.set(f.file, f.path, start.value);
            cfg.commit(label.toLowerCase(), [{ file: f.file, path: f.path, from: start.value, to: v }]);
          },
        });
      ctl.el.addEventListener("pointerdown", () => { start.value = cfg.get(f.file, f.path); }, true);
      ctl.el.addEventListener("focusin", () => { start.value = cfg.get(f.file, f.path); });
      const edited = ui.session.valueOf(`value|${f.file}|${pathText(f.path)}`) !== undefined;
      const by = readBy(f.file, f.path);
      return h("div", { class: "ed-tune", "data-edited": edited || null },
        h("div", { class: "ed-tune-label" },
          h("span", { class: "ed-field-label", title: `${pathText(f.path)} in ${f.file}${by ? ` · read by ${by}` : ""}` }, f.label ?? label),
          f.hint ? h("span", { class: "ed-note" }, f.hint) : null),
        ctl.el);
    }

    // "Use current view": every value camera.get() returns, as one undo step
    function useView() {
      const cam = ui.registry.get("settings").camera;
      const edits = [];
      for (const [text, to] of Object.entries(cam.get())) {
        const where = cfg.resolve(text);
        if (!where) { console.warn(`[dev-editor] camera value ${text} isn't in a config module`); continue; }
        const from = cfg.get(where.file, where.path);
        if (JSON.stringify(from) !== JSON.stringify(to)) edits.push({ ...where, from, to });
      }
      const name = cam.label ?? "Start view";
      if (!edits.length) { ui.toast("The view hasn't changed."); return; }
      cfg.commit(name.toLowerCase(), edits);
      ui.toast(`${name} set. Save to keep it.`);
    }

    function details(id, title, count, closedAtFirst, content, { muted = false, forceOpen = false } = {}) {
      const open = forceOpen || (closedAtFirst ? toggled.has(id) : !toggled.has(id));
      const det = h("details", { class: "ed-group", open, "data-muted": muted || null },
        h("summary", {}, title, count != null ? h("span", { class: "ed-note" }, ` ${count}`) : null),
        content);
      det.addEventListener("toggle", () => {
        if (forceOpen) return;
        if (det.open === !closedAtFirst) toggled.delete(id); else toggled.add(id);
        saveToggled();
      });
      return det;
    }

    function cameraGroup(q) {
      const cam = ui.registry.get("settings")?.camera;
      if (!cam?.get) return null;
      const name = cam.label ?? "Start view";
      const paths = Object.keys(cam.get());
      if (q && ![name, ...paths].join(" ").toLowerCase().includes(q)) return null;
      return details(CAMERA, name, null, false, [
        h("p", { class: "ed-note" }, `Move the map, then write the view into ${paths.join(", ")}.`),
        h("div", { class: "ed-actions-row" },
          h("button", { type: "button", class: "ed-btn", onclick: useView }, icon("camera", 14), " Use current view")),
      ], { forceOpen: !!q });
    }

    async function render() {
      if (!popup || ui.popup.current() !== popup) return;
      const body = popup.el.querySelector(".ed-popup-body");
      const scroll = body.scrollTop;
      const q = query.trim().toLowerCase();
      const all = await groups();
      if (!popup || ui.popup.current() !== popup) return;
      const match = (g, f) => !q || [f.key, f.label ?? f.def.label ?? humanize(f.key), f.hint, g.title, pathText(f.path)].join(" ").toLowerCase().includes(q);
      const search = h("input", { class: "ed-input", type: "search", placeholder: "Search settings", "aria-label": "Search settings", value: query });
      search.addEventListener("input", () => {
        query = search.value;
        render().then(() => {
          const s = popup.el.querySelector("input[type=search]");
          s.focus();
          s.setSelectionRange(s.value.length, s.value.length);
        });
      });
      const sections = all.map((g) => {
        const fields = g.fields.filter((f) => match(g, f));
        if (!fields.length) return null;
        return details(g.id, g.title, fields.length, !!g.closedAtFirst, fields.map(row), { muted: g.muted, forceOpen: !!q });
      }).filter(Boolean);
      const camera = cameraGroup(q);
      const count = all.filter((g) => g.id !== IDLE).reduce((n, g) => n + g.fields.length, 0);
      const refresh = ui.registry.get("settings")?.refresh || ui.registry.get("symbology")?.refresh;
      popup.update({
        title: "Global settings",
        subtitle: `${count} setting${count === 1 ? "" : "s"} · ${cfg.sources.map((s) => s.file).join(", ")}`,
        body: [
          search,
          !q && !count && !camera ? h("p", { class: "ed-note" }, "This page reads no settings outside Symbology.") : null,
          camera,
          ...sections,
          q && !sections.length && !camera ? h("p", { class: "ed-note" }, "No settings match.") : null,
          refresh ? null : h("p", { class: "ed-note" }, "The app hasn't registered a refresh, so changes show after a reload."),
        ],
      });
      body.scrollTop = scroll;
    }

    return {
      start() {
        popup = ui.popup.open({
          title: "Global settings", body: [], wide: true, sizeKey: "settings", at: { x: innerWidth - 540, y: 90 },
          onCancel: () => { popup = null; ui.setMode(null); },
        });
        render();
      },
      stop() {
        if (popup && ui.popup.current() === popup) ui.popup.close();
        popup = null;
      },
      refresh: () => { render(); },
    };
  },
};
