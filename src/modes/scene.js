// Scene mode: the map or scene as a whole — basemap, lighting, time of day,
// atmosphere, weather, fog, camera. These are config values like any other,
// so the app lists which ones belong here, in the order it wants them:
//
//   editor.register("scene", {
//     refresh,                                       apply the values after a change
//     fields: [
//       { heading: "Lighting" },                     optional section heading
//       { path: "CONFIG.basemap", type: "basemap" }, built-in basemap list (any other value is kept)
//       { path: "CONFIG.scene.date", type: "datetime" },
//       { path: "CONFIG.scene.weather", type: "select", options: ["sunny", "cloudy", "rainy"] },
//       { path: "CONFIG.sunIntensity" },             type, range and label guessed as in Tunables
//     ],
//     camera: {                                      optional: "Use current view" writes these
//       get: () => ({ "CONFIG.center": [x, y], "CONFIG.zoom": 11 }),
//       label: "Start view",
//     },
//   });
//
// Field definitions take the same keys as Tunables' (label, min, max, step,
// unit, options, hint). Values listed here are left out of Tunables.
import { h, icon } from "../ui.js";
import { createConfigAccess, control, humanize, inferType, numberRange, pathText } from "../config.js";

// ArcGIS basemap ids that need no API key in the samples' setup. A custom
// value in config stays selectable.
export const BASEMAPS = [
  "gray-vector", "dark-gray-vector", "streets-vector", "streets-night-vector", "topo-vector",
  "navigation", "satellite", "hybrid", "oceans", "terrain", "osm",
];

export const sceneMode = {
  id: "scene",
  label: "Scene",
  icon: "globe",
  hint: "Basemap, lighting, atmosphere and camera.",
  takesClicks: false,
  available: (ui) => !!ui.registry.get("scene") && ui.options.config.length > 0,

  create(ui) {
    const cfg = createConfigAccess(ui);
    let popup = null;

    async function rows() {
      const spec = ui.registry.get("scene");
      const out = [];
      for (const f of spec.fields ?? []) {
        if (f.heading) { out.push(h("h4", { class: "ed-tune-heading" }, f.heading)); continue; }
        const where = cfg.resolve(f.path);
        if (!where) { console.warn(`[dev-editor] scene field ${f.path} isn't in a config module`); continue; }
        const value = cfg.get(where.file, where.path);
        const key = where.path.at(-1);
        const { comments = {} } = await cfg.commentsFor(where.file);
        const hint = f.hint ?? comments[pathText(where.path)] ?? "";
        let type = f.type ?? inferType(String(key), value);
        let def;
        if (type === "basemap") {
          const options = BASEMAPS.includes(value) ? BASEMAPS : [value, ...BASEMAPS];
          def = { ...f, type: "select", options };
        } else if (type === "number") {
          def = { ...numberRange(String(key), value, hint), ...f, type };
        } else if (type) {
          def = { ...f, type };
        } else {
          continue;   // arrays and objects: set by the camera button or not at all
        }
        out.push(row(where, def, value, f.label ?? humanize(key), hint));
      }
      return out;
    }

    function row(where, def, value, label, hint) {
      const start = { value };
      const ctl = control(def, value, {
        onInput: (v) => { cfg.set(where.file, where.path, v); cfg.refreshApp(); },
        onChange: (v) => {
          cfg.set(where.file, where.path, start.value);
          cfg.commit(label.toLowerCase(), [{ file: where.file, path: where.path, from: start.value, to: v }]);
        },
      });
      ctl.el.addEventListener("pointerdown", () => { start.value = cfg.get(where.file, where.path); }, true);
      ctl.el.addEventListener("focusin", () => { start.value = cfg.get(where.file, where.path); });
      const edited = ui.session.valueOf(`value|${where.file}|${pathText(where.path)}`) !== undefined;
      return h("div", { class: "ed-tune", "data-edited": edited || null },
        h("div", { class: "ed-tune-label" },
          h("span", { class: "ed-field-label", title: `${pathText(where.path)} in ${where.file}` }, label),
          hint ? h("span", { class: "ed-note" }, hint) : null),
        ctl.el);
    }

    // "Use current view": every value camera.get() returns, as one undo step
    function useView() {
      const cam = ui.registry.get("scene").camera;
      const edits = [];
      for (const [text, to] of Object.entries(cam.get())) {
        const where = cfg.resolve(text);
        if (!where) { console.warn(`[dev-editor] camera value ${text} isn't in a config module`); continue; }
        const from = cfg.get(where.file, where.path);
        if (JSON.stringify(from) !== JSON.stringify(to)) edits.push({ ...where, from, to });
      }
      if (!edits.length) { ui.toast("The view hasn't changed."); return; }
      cfg.commit((cam.label ?? "start view").toLowerCase(), edits);
      ui.toast(`${cam.label ?? "Start view"} set. Save to keep it.`);
    }

    function cameraSection() {
      const cam = ui.registry.get("scene").camera;
      if (!cam?.get) return null;
      const paths = Object.keys(cam.get());
      return [
        h("h4", { class: "ed-tune-heading" }, cam.label ?? "Start view"),
        h("p", { class: "ed-note" }, `Move the map, then write the view into ${paths.join(", ")}.`),
        h("div", { class: "ed-actions-row" },
          h("button", { type: "button", class: "ed-btn", onclick: useView }, icon("camera", 14), " Use current view")),
      ];
    }

    async function render() {
      if (!popup || ui.popup.current() !== popup) return;
      const body = popup.el.querySelector(".ed-popup-body");
      const scroll = body.scrollTop;
      const list = await rows();
      if (!popup || ui.popup.current() !== popup) return;
      popup.update({
        title: "Scene",
        subtitle: cfg.sources.map((s) => s.file).join(", "),
        body: [h("div", { class: "ed-scene" }, list, cameraSection())],
      });
      body.scrollTop = scroll;
    }

    return {
      start() {
        popup = ui.popup.open({
          title: "Scene", body: [], wide: true, at: { x: innerWidth - 540, y: 90 },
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
