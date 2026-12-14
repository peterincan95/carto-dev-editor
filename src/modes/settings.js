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
// Main settings: when the app lists the values that matter most for its look
// (`main`), only those show at first. Each group's + lists the rest, to add
// one; − on a row puts it away again. Those choices are kept in the project's
// .dev-editor.json (server/prefs.js). Search finds every value, shown or not.
// A value with a staged edit stays shown. Without `main`, everything shows.
//
// Each control comes from the value, its key and its comment:
//   hex string            colour picker
//   number                slider, range guessed from key, value and comment (opacity 0–1, azimuth 0–360°...)
//   boolean               checkbox
//   key "basemap"         the common ArcGIS basemaps, or a basemap's portal item ID (32 hex characters)
//   ISO date-time string  date, and hour of day (UTC)
//   colour ramp id        the ramp picker ("scm/batlow", or a custom gradient's stops); a reverseColormap key beside colormap is its reverse button
//   comment listing words that include the value ("sun or virtual") -> those words as a select
// Labels come from keys ("sunAzimuth" -> "Sun azimuth"), hints from comments.
//
// The app refines or hides fields, and can offer a camera button:
//
//   editor.register("settings", {
//     refresh,                                    apply settings after a change
//     main: ["CONFIG.sunIntensity", "CONFIG.fog"],   the settings shown at first: values, or objects (all their values)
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
//
// Ask Claude (the sparkle in the header) takes an instruction about these
// settings and suggests new values (src/settings-ai.js).
import { h, icon, iconButton, request } from "../ui.js";
import { createSettingsAsk } from "../settings-ai.js";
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

export const isItemId = (v) => typeof v === "string" && /^[0-9a-f]{32}$/i.test(v);

// "sun or virtual", "sunny, cloudy, rainy or foggy" -> the words, if the value is one of them.
// Text in brackets is a note, not an option: "linear or log (see ramp.js)".
export function optionsInHint(hint, value) {
  if (typeof value !== "string" || !hint) return null;
  hint = hint.replace(/\([^)]*\)|\[[^\]]*\]/g, " ").trim();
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
  if (type === "basemap") return { ...override, type: "basemap", options: BASEMAPS.includes(value) || isItemId(value) ? BASEMAPS : [value, ...BASEMAPS] };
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
    const expanded = new Set();   // groups whose list of more settings is open

    // Settings shown beyond the app's main ones, and main ones put away (.dev-editor.json)
    const view = { added: new Set(), hidden: new Set() };
    const loaded = request("prefs-get", {}).then((p) => {
      view.added = new Set(p.settings?.added ?? []);
      view.hidden = new Set(p.settings?.hidden ?? []);
    }).catch(() => {});
    const saveView = () => request("prefs-set", { settings: { added: [...view.added], hidden: [...view.hidden] } })
      .catch((err) => ui.toast(`Couldn't save which settings show: ${err.message}`));
    const mainPaths = () => {
      const main = ui.registry.get("settings")?.main;
      return Array.isArray(main) ? main.map((t) => pathText(parsePath(t))) : null;
    };
    const inMain = (id, main) => main.some((m) => id === m || id.startsWith(`${m}.`) || id.startsWith(`${m}[`));
    const isShown = (f, main) => !main || (!view.hidden.has(f.id) && (view.added.has(f.id) || inMain(f.id, main) || f.edited));
    function showField(f) {
      view.hidden.delete(f.id);
      if (!inMain(f.id, mainPaths())) view.added.add(f.id);
      saveView();
      render();
    }
    function hideField(f) {
      view.added.delete(f.id);
      if (inMain(f.id, mainPaths()) || f.edited) view.hidden.add(f.id);
      saveView();
      render();
    }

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
            group.fields.push({ id, edited: ui.session.valueOf(`value|${file}|${id}`) !== undefined, key, file, path: p, obj, value: def.type === "colormap" ? rampValueOf(obj, key, def) : value, hint, def, idle: !used(file, p) });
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

    // f.toggle: "hide" (a shown row in a list with main settings) or "show" (a found row not shown yet)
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
      const toggle = f.toggle === "hide"
        ? h("button", { type: "button", class: "ed-icon-btn ed-tune-toggle", title: "Put away", "aria-label": `Put away ${label}`, onclick: () => hideField(f) }, icon("x", 12))
        : f.toggle === "show"
          ? h("button", { type: "button", class: "ed-icon-btn ed-tune-toggle", "data-show": "", title: "Keep shown", "aria-label": `Keep ${label} shown`, onclick: () => showField(f) }, icon("plus", 12))
          : null;
      return h("div", { class: "ed-tune", "data-edited": edited || null, "data-extra": f.toggle === "show" || null },
        h("div", { class: "ed-tune-label" },
          h("span", { class: "ed-field-label", title: `${pathText(f.path)} in ${f.file}${by ? ` · read by ${by}` : ""}` }, f.label ?? label, toggle),
          f.hint ? h("span", { class: "ed-note" }, f.hint) : null),
        ctl.el);
    }

    // Ask Claude: every setting the page reads, shown or not
    const asker = createSettingsAsk({
      ui, cfg,
      fields: async () => (await groups()).filter((g) => g.id !== IDLE).flatMap((g) => g.fields.map((f) => ({ ...f, group: g.title }))),
      redraw: () => render(),
    });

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

    // The group's settings not shown, to add one
    function moreList(g, extra) {
      if (!extra.length) return null;
      const open = expanded.has(g.id);
      const btn = h("button", { type: "button", class: "ed-btn ed-more-btn", "aria-expanded": String(open),
        onclick: () => { if (expanded.has(g.id)) expanded.delete(g.id); else expanded.add(g.id); render(); } },
      icon("plus", 12), ` ${extra.length} more`);
      return h("div", { class: "ed-more" }, btn,
        open ? h("div", { class: "ed-more-list" }, extra.map((f) => h("button", { type: "button", class: "ed-more-item", title: `${pathText(f.path)} in ${f.file}`, onclick: () => showField(f) },
          h("span", { class: "ed-field-label" }, f.label ?? f.def.label ?? humanize(f.key)),
          f.hint ? h("span", { class: "ed-note" }, f.hint) : null))) : null);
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
      await loaded;
      const all = await groups();
      const main = mainPaths();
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
        // Not read by this page: all of it, as before
        const curated = main && g.id !== IDLE;
        if (q) {
          const fields = g.fields.filter((f) => match(g, f))
            .map((f) => ({ ...f, toggle: !curated ? null : isShown(f, main) ? "hide" : "show" }));
          if (!fields.length) return null;
          return details(g.id, g.title, fields.length, !!g.closedAtFirst, fields.map(row), { muted: g.muted, forceOpen: true });
        }
        if (!curated) return details(g.id, g.title, g.fields.length, !!g.closedAtFirst, g.fields.map(row), { muted: g.muted });
        const shown = g.fields.filter((f) => isShown(f, main));
        const extra = g.fields.filter((f) => !isShown(f, main));
        // A group with nothing shown starts closed: open it to add from it
        return details(g.id, g.title, extra.length ? `${shown.length} of ${g.fields.length}` : shown.length, !shown.length,
          [...shown.map((f) => row({ ...f, toggle: "hide" })), moreList(g, extra)], { muted: !shown.length });
      }).filter(Boolean);
      const camera = cameraGroup(q);
      const count = all.filter((g) => g.id !== IDLE).reduce((n, g) => n + g.fields.length, 0);
      const shownCount = main ? all.filter((g) => g.id !== IDLE).reduce((n, g) => n + g.fields.filter((f) => isShown(f, main)).length, 0) : count;
      const refresh = ui.registry.get("settings")?.refresh || ui.registry.get("symbology")?.refresh;
      popup.update({
        actions: [iconButton("sparkle", "Ask Claude", () => asker.toggle(), { "aria-pressed": String(asker.isOpen()) })],
        title: "Global settings",
        subtitle: `${shownCount < count ? `${shownCount} of ${count}` : count} setting${count === 1 ? "" : "s"} · ${cfg.sources.map((s) => s.file).join(", ")}`,
        body: [
          asker.panel(),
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
          onCancel: () => { asker.close(); popup = null; ui.setMode(null); },
        });
        render();
      },
      stop() {
        asker.close();
        if (popup && ui.popup.current() === popup) ui.popup.close();
        popup = null;
      },
      refresh: () => { render(); },
    };
  },
};
