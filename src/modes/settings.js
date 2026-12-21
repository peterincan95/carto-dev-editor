// Global settings mode: everything in the config modules that isn't a layer's
// symbology (that's Symbology mode): basemap, lighting, fog, camera, timing,
// any other setting the app keeps in config.
//
// Groups come from the config file itself: each of the module's objects is
// a group, an object inside one is a subgroup of it (CONFIG.film.kodak inside
// Film), and so is each section a short comment line starts (`// Lighting`).
// In a group of ten or more values, three or more named after one of them
// (bloom, bloomThreshold, bloomTint) become a subgroup too. Groups start
// closed and stay open once opened, until the next save. Search finds a value
// by name, key, comment or group.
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
import { createConfigAccess, control, humanize, inferType, numberRange, parsePath, pathText, symbologyLayers } from "../config.js";
import { reverseKeyOf, rampEdits, rampValueOf } from "../ramp-picker.js";

const STORE = "carto-dev-editor:settings-open";   // groups opened since the last save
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

// A group's own values, its subgroups, and every value in it and below
export const fieldsOf = (g) => g.items.filter((it) => it.field).map((it) => it.field);
export const allFields = (g) => g.items.flatMap((it) => (it.field ? [it.field] : allFields(it.group)));
export const flatGroups = (gs) => gs.flatMap((g) => [g, ...flatGroups(g.items.filter((it) => it.group).map((it) => it.group))]);

// Like settings: in a group of many values, a value and those named after it
// ("bloom", "bloomThreshold", "bloomTint") fold into a subgroup of their own
// when there are three or more, where the first of them was.
const CLUSTER_IN = 10;    // values in the group, at least
const CLUSTER_OF = 3;     // values in the subgroup, at least
export function clusters(g) {
  const own = g.items.filter((it) => it.field && typeof it.field.key === "string");
  if (g.id === IDLE || own.length < CLUSTER_IN) return;
  const named = (key, base) => key === base || (key.startsWith(base) && /^[A-Z0-9]/.test(key.slice(base.length)));
  const taken = new Set();
  const into = new Map();   // item -> its subgroup
  for (const base of own.map((it) => it.field.key).sort((a, b) => a.length - b.length)) {
    if (taken.has(base)) continue;
    const members = own.filter((it) => !taken.has(it.field.key) && named(it.field.key, base));
    if (members.length < CLUSTER_OF || members.length === own.length) continue;
    const title = humanize(base);
    const sub = { id: `${g.id}|~${base}`, title, full: g.root ? title : `${g.full} › ${title}`, items: members.map((it) => ({ field: it.field })) };
    for (const it of members) { taken.add(it.field.key); into.set(it, sub); }
  }
  if (!into.size) return;
  const placed = new Set();
  g.items = g.items.flatMap((it) => {
    const sub = into.get(it);
    if (!sub) return [it];
    if (placed.has(sub)) return [];
    placed.add(sub);
    return [{ group: sub }];
  });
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
    // Groups start closed. Those opened are kept until the next save, so after
    // a save the mode opens with every group closed again.
    const kept = new Set((() => { try { return JSON.parse(localStorage.getItem(STORE) || "[]"); } catch { return []; } })());
    const keep = () => localStorage.setItem(STORE, JSON.stringify([...kept]));
    let opened = new Set(kept);   // open in the panel now
    localStorage.removeItem("carto-dev-editor:settings-toggled");   // the old way: groups toggled from open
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
      symbologyLayers(ui.registry.get("symbology")).forEach((l) => walk(l.node));
      return out;
    }

    // Groups, as a tree: [{ id, title, full, items: [{ field } | { group }], muted? }]
    // A nested object is a subgroup of its object's group, and so is a section
    // a comment starts; the module's own objects are the top level. Items keep
    // the file's order. fields(g) and subgroups(g) read them.
    async function groups() {
      const spec = ui.registry.get("settings") ?? {};
      const overrides = Object.fromEntries(Object.entries(spec.fields ?? {}).map(([k, v]) => [pathText(parsePath(k)), v]));
      const cameraPaths = new Set(Object.keys(spec.camera?.get?.() ?? {}).map((t) => pathText(parsePath(t))));
      const skip = symbologyObjects();
      const top = [];
      const node = (id, title, parent) => ({ id, title, full: parent && !parent.root ? `${parent.full} › ${title}` : title, items: [] });
      for (const { file, module } of cfg.sources) {
        const { comments = {}, sections = {} } = await cfg.commentsFor(file);
        // g: the group for obj's own values; a module's object puts its objects and sections at the top
        const walk = (obj, path, g) => {
          const add = (child) => (g.root ? top.push(child) : g.items.push({ group: child }));
          let cur = g;
          // Reverse keys that belong to a ramp key beside them
          const reverseKeys = new Set(Object.entries(obj).filter(([k, v]) => inferType(k, v) === "colormap").map(([k]) => reverseKeyOf(k, overrides[pathText([...path, k])] || {})));
          for (const [key, value] of Object.entries(obj)) {
            const p = [...path, key];
            if (reverseKeys.has(key) && typeof value === "boolean") continue;
            const id = pathText(p);
            if (value && typeof value === "object" && !Array.isArray(value)) {
              if (skip.has(value)) continue;
              const child = node(`${file}|${id}`, humanize(key), g);
              add(child);
              walk(value, p, child);
              continue;
            }
            // A section comment above a key starts a subgroup for the keys after it
            if (sections[id]) {
              cur = node(`${file}|${id}`, sections[id], g);
              add(cur);
            }
            if (overrides[id] === false || cameraPaths.has(id)) continue;
            const hint = overrides[id]?.hint ?? comments[id] ?? "";
            const def = fieldDef(key, value, hint, overrides[id] || {});
            if (!def) continue;
            cur.items.push({ field: { id, edited: ui.session.valueOf(`value|${file}|${id}`) !== undefined, key, file, path: p, obj, value: def.type === "colormap" ? rampValueOf(obj, key, def) : value, hint, def, idle: !used(file, p) } });
          }
        };
        for (const [name, value] of Object.entries(module)) {
          if (!value || typeof value !== "object" || Array.isArray(value) || skip.has(value)) continue;
          const g = { ...node(`${file}|${name}`, "General"), root: true };
          top.push(g);
          walk(value, [name], g);
        }
      }
      // Values the page hasn't read: one group at the end, with the same
      // subgroups. Most belong to another page or a removed feature; a few to
      // a code path that hasn't run yet (they move up once it has).
      const sift = (g) => {
        const items = g.items.flatMap((it) => {
          if (it.field) return it.field.idle ? [it] : [];
          const sub = sift(it.group);
          return sub ? [{ group: sub }] : [];
        });
        g.items = g.items.filter((it) => !it.field?.idle);
        return items.length ? { id: `${IDLE}|${g.id}`, title: g.title, full: g.full, items, muted: true } : null;
      };
      const idle = { id: IDLE, title: "Not read by this page yet", full: "", items: top.map(sift).filter(Boolean).map((group) => ({ group })), muted: true };
      const keep = (g) => {
        g.items = g.items.filter((it) => it.field || keep(it.group));
        clusters(g);
        return g.items.length > 0;
      };
      return [...top, idle].filter(keep);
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
      fields: async () => flatGroups((await groups()).filter((g) => g.id !== IDLE)).flatMap((g) => fieldsOf(g).map((f) => ({ ...f, group: g.full }))),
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

    function details(id, title, count, content, { muted = false, forceOpen = false } = {}) {
      const open = forceOpen || opened.has(id);
      const det = h("details", { class: "ed-group", open, "data-muted": muted || null },
        h("summary", {}, title, count != null ? h("span", { class: "ed-note" }, ` ${count}`) : null),
        content);
      det.addEventListener("toggle", () => {
        if (forceOpen) return;
        if (det.open) { opened.add(id); kept.add(id); } else { opened.delete(id); kept.delete(id); }
        keep();
      });
      return det;
    }

    function cameraGroup(q) {
      const cam = ui.registry.get("settings")?.camera;
      if (!cam?.get) return null;
      const name = cam.label ?? "Start view";
      const paths = Object.keys(cam.get());
      if (q && ![name, ...paths].join(" ").toLowerCase().includes(q)) return null;
      return details(CAMERA, name, null, [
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
      const match = (g, f) => !q || [f.key, f.label ?? f.def.label ?? humanize(f.key), f.hint, g.full, pathText(f.path)].join(" ").toLowerCase().includes(q);
      const search = h("input", { class: "ed-input", type: "search", placeholder: "Search settings", "aria-label": "Search settings", value: query });
      search.addEventListener("input", () => {
        query = search.value;
        render().then(() => {
          const s = popup.el.querySelector("input[type=search]");
          s.focus();
          s.setSelectionRange(s.value.length, s.value.length);
        });
      });
      // A group and its subgroups, in the file's order: { el, n } (n: values matched), or null when searching finds none
      const section = (g, curated) => {
        if (q) {
          let n = 0;
          const content = g.items.map((it) => {
            if (it.group) { const s = section(it.group, curated); n += s?.n ?? 0; return s?.el; }
            if (!match(g, it.field)) return null;
            n++;
            return row({ ...it.field, toggle: !curated ? null : isShown(it.field, main) ? "hide" : "show" });
          }).filter(Boolean);
          return n ? { n, el: details(g.id, g.title, n, content, { muted: g.muted, forceOpen: true }) } : null;
        }
        const total = allFields(g).length;
        if (!curated) return { el: details(g.id, g.title, total, g.items.map((it) => (it.field ? row(it.field) : section(it.group, curated).el)), { muted: g.muted }) };
        const shown = allFields(g).filter((f) => isShown(f, main)).length;
        const content = g.items.map((it) => (it.group ? section(it.group, curated).el : isShown(it.field, main) ? row({ ...it.field, toggle: "hide" }) : null));
        return { el: details(g.id, g.title, shown < total ? `${shown} of ${total}` : shown, [...content, moreList(g, fieldsOf(g).filter((f) => !isShown(f, main)))], { muted: !shown }) };
      };
      // Not read by this page: all of it, as before
      const sections = all.map((g) => section(g, main && g.id !== IDLE)?.el).filter(Boolean);
      const camera = cameraGroup(q);
      const read = all.filter((g) => g.id !== IDLE).flatMap(allFields);
      const count = read.length;
      const shownCount = main ? read.filter((f) => isShown(f, main)).length : count;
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
        opened = new Set(kept);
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
      // After a save: the next time the mode opens, every group starts closed
      saved() { kept.clear(); keep(); },
    };
  },
};
