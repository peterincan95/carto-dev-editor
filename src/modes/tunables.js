// Tunables mode: every simple value in the config modules (the plugin's
// `config` option) as a control, grouped the way the config objects nest.
// Groups fold away and remember it; search finds a value by its name, key or
// comment. Objects the Symbology mode shows are left out here.
//
// Labels come from the key ("sunAzimuth" -> "Sun azimuth"), hints from the
// comment beside or above it in the file, and the control from the value
// (a hex string is a colour, a number gets a slider whose range is guessed
// from its key, value and comment). The app can refine any of that:
//
//   editor.register("config", {
//     refresh,                                   redraw after a change
//     fields: {
//       "CONFIG.sunAzimuth": { min: 0, max: 360, unit: "°" },
//       "CONFIG.imageryBlendMode": { type: "select", options: ["normal", "multiply"] },
//       "CONFIG.dataPath": false,                hide it
//     },
//   });
//
// Values the Scene registration lists are left out (they're in Scene mode).
// Each finished change (slider released, colour picked) is one undo step.
import { h, icon } from "../ui.js";
import { createConfigAccess, control, humanize, inferType, numberRange, parsePath, pathText } from "../config.js";

const STORE = "carto-dev-editor:tunables-closed";

export const tunablesMode = {
  id: "tunables",
  label: "Tunables",
  icon: "sliders",
  hint: "Tune the app's settings.",
  takesClicks: false,
  available: (ui) => ui.options.config.length > 0,

  create(ui) {
    const cfg = createConfigAccess(ui);
    let popup = null;
    let query = "";
    let closed = new Set(JSON.parse(localStorage.getItem(STORE) || "[]"));
    const saveClosed = () => localStorage.setItem(STORE, JSON.stringify([...closed]));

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

    // Groups of fields: [{ id, title, file, path, fields: [{ key, path, value, def, hint }], note? }]
    async function groups() {
      const overrides = ui.registry.get("config")?.fields ?? {};
      const skip = symbologyObjects();
      const inScene = new Set((ui.registry.get("scene")?.fields ?? []).filter((f) => f.path).map((f) => pathText(parsePath(f.path))));
      const out = [];
      for (const { file, module } of cfg.sources) {
        const { comments = {}, sections = {} } = await cfg.commentsFor(file);
        const walk = (obj, path) => {
          const group = { id: `${file}|${pathText(path)}`, title: path.map((p) => humanize(p)).join(" › "), file, path, fields: [] };
          out.push(group);
          if (skip.has(obj)) {
            group.note = "Edited in Symbology.";
            return;
          }
          for (const [key, value] of Object.entries(obj)) {
            const p = [...path, key];
            const id = pathText(p);
            if (sections[id]) group.fields.push({ heading: sections[id] });
            if (overrides[id] === false || inScene.has(id)) continue;
            if (value && typeof value === "object" && !Array.isArray(value)) {
              if (sections[id]) group.fields.pop();   // the heading is for the nested group
              walk(value, p);
              continue;
            }
            const type = overrides[id]?.type ?? inferType(key, value);
            if (!type) continue;   // arrays, functions: not tunable here
            const hint = comments[id] ?? "";
            const range = type === "number" ? numberRange(key, value, hint) : {};
            group.fields.push({ key, path: p, value, hint, def: { type, ...range, ...(overrides[id] || {}) } });
          }
        };
        for (const [name, value] of Object.entries(module)) {
          if (value && typeof value === "object" && !Array.isArray(value)) walk(value, [name]);
        }
      }
      return out.filter((g) => g.fields.some((f) => !f.heading) || g.note);
    }

    function row(group, f) {
      const label = f.def.label ?? humanize(f.key);
      const start = { value: f.value };
      const ctl = control(f.def, f.value, {
        onInput: (v) => { cfg.set(group.file, f.path, v); cfg.refreshApp(); },
        onChange: (v) => {
          cfg.set(group.file, f.path, start.value);
          cfg.commit(`${label.toLowerCase()}`, [{ file: group.file, path: f.path, from: start.value, to: v }]);
        },
      });
      ctl.el.addEventListener("pointerdown", () => { start.value = cfg.get(group.file, f.path); }, true);
      ctl.el.addEventListener("focusin", () => { start.value = cfg.get(group.file, f.path); });
      const edited = ui.session.valueOf(`value|${group.file}|${pathText(f.path)}`) !== undefined;
      return h("div", { class: "ed-tune", "data-edited": edited || null },
        h("div", { class: "ed-tune-label" },
          h("span", { class: "ed-field-label", title: pathText(f.path) }, label),
          f.hint ? h("span", { class: "ed-note" }, f.hint) : null),
        ctl.el);
    }

    async function render() {
      if (!popup || ui.popup.current() !== popup) return;
      const body = popup.el.querySelector(".ed-popup-body");
      const scroll = body.scrollTop;
      const q = query.trim().toLowerCase();
      const all = await groups();
      const match = (g, f) => !q || [f.key, f.def.label ?? humanize(f.key), f.hint, g.title, pathText(f.path)].join(" ").toLowerCase().includes(q);
      const search = h("input", { class: "ed-input", type: "search", placeholder: "Search settings", "aria-label": "Search settings", value: query });
      search.addEventListener("input", () => { query = search.value; render().then(() => {
        const s = popup.el.querySelector("input[type=search]");
        s.focus();
        s.setSelectionRange(s.value.length, s.value.length);
      }); });
      const sections = all.map((g) => {
        // A heading stays when something under it does
        const fields = [];
        let heading = null;
        for (const f of g.fields) {
          if (f.heading) { heading = f; continue; }
          if (!match(g, f)) continue;
          if (heading) { fields.push(heading); heading = null; }
          fields.push(f);
        }
        if (q && !fields.length) return null;
        const open = q ? true : !closed.has(g.id);
        const det = h("details", { class: "ed-group", open },
          h("summary", {}, g.title, h("span", { class: "ed-note" }, g.note ? "" : ` ${fields.filter((f) => !f.heading).length}`)),
          g.note ? h("p", { class: "ed-note" }, g.note) : fields.map((f) => (f.heading ? h("h4", { class: "ed-tune-heading" }, f.heading) : row(g, f))));
        det.addEventListener("toggle", () => {
          if (q) return;
          if (det.open) closed.delete(g.id); else closed.add(g.id);
          saveClosed();
        });
        return det;
      }).filter(Boolean);
      const count = all.reduce((n, g) => n + g.fields.filter((f) => !f.heading).length, 0);
      popup.update({
        title: "Tunables", subtitle: `${count} settings · ${cfg.sources.map((s) => s.file).join(", ")}`,
        body: [search, ...(sections.length ? sections : [h("p", { class: "ed-note" }, "No settings match.")]),
          ui.registry.get("config")?.refresh || ui.registry.get("symbology")?.refresh
            ? null
            : h("p", { class: "ed-note" }, "The app hasn't registered a refresh, so changes show after a reload.")],
      });
      body.scrollTop = scroll;
    }

    return {
      start() {
        popup = ui.popup.open({
          title: "Tunables", body: [], wide: true, at: { x: innerWidth - 540, y: 90 },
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
