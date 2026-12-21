// Shared by the modes that edit config values (Symbology, Global settings): finding
// a config object's file and path, reading and writing values by path,
// staging a change in the session, and the field controls.
import { h, request } from "./ui.js";
import { rampControl, isRampId } from "./ramp-picker.js";
import { fontControl } from "./fonts.js";

export const pathText = (path) => path.map((p, i) => (i === 0 ? p : typeof p === "number" ? `[${p}]` : `.${p}`)).join("");

/** "sunAzimuth" -> "Sun azimuth", "pointSize" -> "Point size" */
export function humanize(key) {
  const s = String(key).replace(/[_-]+/g, " ").replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase().trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Every layer a symbology registration lists: its layers, then its basemap's, then its label classes */
export const symbologyLayers = (spec) => [...(spec?.layers ?? []), ...(spec?.basemap ?? []), ...(spec?.labels ?? [])];

/** "CONFIG.groups[0].color" -> ["CONFIG", "groups", 0, "color"] */
export function parsePath(text) {
  return [...String(text).matchAll(/([^.[\]]+)|\[(\d+)\]/g)].map((m) => (m[2] != null ? Number(m[2]) : m[1]));
}

export function createConfigAccess(ui) {
  const sources = ui.options.config;   // [{ file, module }]
  const comments = new Map();          // file -> { pathText: comment }

  // Where an object (or the value at a key of one) lives: { file, path } by identity
  function locate(target) {
    for (const { file, module } of sources) {
      const seen = new Set();
      const queue = Object.keys(module).map((k) => [module[k], [k]]);
      while (queue.length) {
        const [v, path] = queue.shift();
        if (v === target) return { file, path };
        if (!v || typeof v !== "object" || seen.has(v)) continue;
        seen.add(v);
        for (const k of Object.keys(v)) queue.push([v[k], [...path, Array.isArray(v) ? Number(k) : k]]);
      }
    }
    return null;
  }

  // The file whose module exports a path's first name: "CONFIG.zoom" -> { file, path }
  function resolve(text) {
    const path = parsePath(text);
    const src = sources.find((s) => path[0] in s.module);
    return src ? { file: src.file, path } : null;
  }

  function moduleOf(file) {
    return sources.find((s) => s.file === file)?.module;
  }
  function get(file, path) {
    return path.reduce((o, k) => o?.[k], moduleOf(file));
  }
  function set(file, path, value) {
    const parent = path.slice(0, -1).reduce((o, k) => o?.[k], moduleOf(file));
    const key = path.at(-1);
    if (!parent || typeof parent !== "object") return;
    if (value === undefined) delete parent[key];
    else parent[key] = value;
  }

  // Redraw the app: every registration with a refresh()
  function refreshApp() {
    const fns = new Set(["settings", "symbology"].map((k) => ui.registry.get(k)?.refresh).filter(Boolean));
    fns.forEach((fn) => { try { fn(); } catch (err) { console.error("[dev-editor] refresh failed", err); } });
  }

  /** A session change for a value: { file, path, from, to } -> change (shows itself when undone/redone) */
  function change({ file, path, from, to }) {
    return {
      key: `value|${file}|${pathText(path)}`,
      edit: { kind: "value", file, path },
      from, to,
      apply: (v) => { set(file, path, v); refreshApp(); },
    };
  }

  /** Set values live and stage them as one undo step: [{ file, path, to }] */
  function commit(label, edits) {
    const changes = edits.map((e) => change({ ...e, from: e.from !== undefined || "from" in e ? e.from : get(e.file, e.path) }));
    for (const c of changes) set(c.edit.file, c.edit.path, c.to);
    refreshApp();
    ui.session.commit(label, changes);
  }

  // { comments: { path: hint }, sections: { path: heading } } for a file
  async function commentsFor(file) {
    if (!comments.has(file)) {
      comments.set(file, request("config-info", { file }).catch(() => ({ comments: {}, sections: {} })));
    }
    return comments.get(file);
  }

  return { sources, locate, resolve, get, set, refreshApp, change, commit, commentsFor };
}

// ---------------------------------------------------------------- fields

/** The kind of control for a value, from its type and key: colormap, color, opacity, number, boolean, text, or null. */
export function inferType(key, value) {
  if (typeof value === "boolean") return "boolean";
  if (isRampId(value)) return "colormap";
  if (typeof value === "string") return /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value) ? "color" : "text";
  if (typeof value === "number") return /opacity|alpha/i.test(key) ? "opacity" : "number";
  return null;
}

const nice = (x) => {
  const p = 10 ** Math.floor(Math.log10(x));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= x) ?? 10 * p;
};

/** A slider range for a number, from its key, value and hint: { min, max, step, unit } */
export function numberRange(key, value, hint = "") {
  const k = `${key} ${hint}`.toLowerCase();
  if (/opacity|alpha/.test(k)) return { min: 0, max: 1, step: 0.01 };
  if (/azimuth|heading|bearing|rotation/.test(k)) return { min: 0, max: 360, step: 1, unit: "°" };
  if (/elevation|tilt|pitch|altitude angle/.test(k)) return { min: -90, max: 90, step: 1, unit: "°" };
  if (/degrees?/.test(k)) return { min: 0, max: 360, step: 1, unit: "°" };
  const unit = /\bpx\b/.test(k) ? "px" : undefined;
  const v = Math.abs(value);
  if (Number.isInteger(value) && v >= 1) {
    const max = Math.max(10, nice(v * 3));
    return { min: value < 0 ? -max : 0, max, step: 1, unit };
  }
  if (v === 0) return { min: 0, max: 1, step: 0.01, unit };
  const max = v <= 1 ? Math.max(1, nice(v * 3)) : nice(v * 3);
  return { min: value < 0 ? -max : 0, max, step: nice(max / 400), unit };
}

const decimals = (step) => Math.max(0, (String(step).split(".")[1] || "").length);

/**
 * A control for a field definition { type, min, max, step, unit, options }.
 * onInput(value) fires while the value changes, onChange(value) when one
 * change is done (slider released, picker closed, number entered): that's
 * one undo step. Returns { el, set(value), setDisabled(bool) }. ui: the
 * editor's, for controls that show toasts (font); key: names the field, for
 * controls that keep state while it's rebuilt (font).
 */
export function control(def, value, { onInput = () => {}, onChange = () => {}, ui, key } = {}) {
  const { type } = def;
  const fire = (v, done) => { onInput(v); if (done) onChange(v); };

  if (type === "colormap") return rampControl(def, value, { onInput, onChange });   // value { id, reverse }

  if (type === "color") {
    const picker = h("input", { type: "color", class: "ed-color", value: String(value ?? "#000000").slice(0, 7) });
    const text = h("input", { type: "text", class: "ed-input ed-hex", value: value ?? "", spellcheck: false, "aria-label": "Hex colour" });
    picker.addEventListener("input", () => { text.value = picker.value; fire(picker.value, false); });
    picker.addEventListener("change", () => fire(picker.value, true));
    text.addEventListener("change", () => {
      if (/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(text.value)) { picker.value = text.value.slice(0, 7); fire(text.value, true); }
      else text.value = picker.value;
    });
    return {
      el: h("div", { class: "ed-control" }, picker, text),
      set(v) { picker.value = String(v ?? "#000000").slice(0, 7); text.value = v ?? ""; },
      setDisabled(d) { picker.disabled = d; text.disabled = d; },
    };
  }

  if (type === "opacity" || type === "number") {
    const r = { ...(type === "opacity" ? { min: 0, max: 1, step: 0.01 } : {}), ...def };
    const min = r.min ?? 0, max = r.max ?? 10, step = r.step ?? 0.1;
    const range = h("input", { type: "range", class: "ed-range", min, max, step });
    const num = h("input", { type: "number", class: "ed-number", step });
    // Room for the longest value the slider reaches (3000000 needs more than 0.25)
    const digits = String(Math.round(Math.max(Math.abs(min), Math.abs(max)))).length + decimals(step);
    if (digits > 6) num.style.width = `${digits + 3}ch`;
    const show = (v) => {
      // A value past the slider's end widens it
      if (v > Number(range.max)) range.max = v;
      if (v < Number(range.min)) range.min = v;
      range.value = v ?? 0;
      num.value = v == null ? "" : +Number(v).toFixed(Math.max(decimals(step), 2));
    };
    show(value);
    range.addEventListener("input", () => { num.value = range.value; fire(Number(range.value), false); });
    range.addEventListener("change", () => fire(Number(range.value), true));
    num.addEventListener("change", () => { if (num.value !== "") { show(Number(num.value)); fire(Number(num.value), true); } });
    return {
      el: h("div", { class: "ed-control" }, range, num, r.unit ? h("span", { class: "ed-unit" }, r.unit) : null),
      set: show,
      setDisabled(d) { range.disabled = d; num.disabled = d; },
    };
  }

  if (type === "font") return fontControl(value, { onInput, onChange, ui, key });   // a CSS font stack

  if (type === "range") {
    // [low, high]: two thumbs on one track, and a number for each
    const min = def.min ?? 0, max = def.max ?? 10, step = def.step ?? 0.1;
    const lo = h("input", { type: "range", class: "ed-range", min, max, step, "aria-label": "From" });
    const hi = h("input", { type: "range", class: "ed-range", min, max, step, "aria-label": "To" });
    const nlo = h("input", { type: "number", class: "ed-number ed-number-short", step, min, max, "aria-label": "From" });
    const nhi = h("input", { type: "number", class: "ed-number ed-number-short", step, min, max, "aria-label": "To" });
    const track = h("div", { class: "ed-dual" }, lo, hi);
    const fmt = (v) => +Number(v).toFixed(Math.max(decimals(step), 2));
    let cur = [min, max];
    const show = (v) => {
      cur = [Number(v?.[0] ?? min), Number(v?.[1] ?? max)];
      lo.value = cur[0]; hi.value = cur[1];
      nlo.value = fmt(cur[0]); nhi.value = fmt(cur[1]);
      track.style.setProperty("--lo", (cur[0] - min) / (max - min || 1));
      track.style.setProperty("--hi", (Math.min(cur[1], max) - min) / (max - min || 1));
    };
    show(value);
    const read = (which) => {
      let a = Number(lo.value), b = Number(hi.value);
      if (a > b) { if (which === lo) a = b; else b = a; }
      return [a, b];
    };
    for (const r of [lo, hi]) {
      r.addEventListener("input", () => { const v = read(r); show(v); fire(v, false); });
      r.addEventListener("change", () => fire(read(r), true));
    }
    nlo.addEventListener("change", () => { if (nlo.value === "") return show(cur); const v = [Math.min(Number(nlo.value), cur[1]), cur[1]]; show(v); fire(v, true); });
    nhi.addEventListener("change", () => { if (nhi.value === "") return show(cur); const v = [cur[0], Math.max(Number(nhi.value), cur[0])]; show(v); fire(v, true); });
    return {
      el: h("div", { class: "ed-control" }, nlo, track, nhi, def.unit ? h("span", { class: "ed-unit" }, def.unit) : null),
      set: show,
      setDisabled(d) { for (const e of [lo, hi, nlo, nhi]) e.disabled = d; },
    };
  }

  if (type === "boolean") {
    const box = h("input", { type: "checkbox", checked: !!value });
    box.addEventListener("change", () => fire(box.checked, true));
    return {
      el: h("label", { class: "ed-control ed-check" }, box, h("span", {}, value ? "on" : "off")),
      set(v) { box.checked = !!v; box.nextSibling.textContent = v ? "on" : "off"; },
      setDisabled(d) { box.disabled = d; },
    };
  }

  if (type === "select") {
    const opts = (def.options ?? []).map((o) => (typeof o === "object" ? o : { value: o, label: String(o) }));
    const sel = h("select", { class: "ed-input" }, opts.map((o) => h("option", { value: String(o.value) }, o.label)));
    sel.value = String(value);
    sel.addEventListener("change", () => {
      const o = opts.find((x) => String(x.value) === sel.value);
      fire(o ? o.value : sel.value, true);
    });
    return { el: h("div", { class: "ed-control" }, sel), set(v) { sel.value = String(v); }, setDisabled(d) { sel.disabled = d; } };
  }

  if (type === "basemap") {
    // A named basemap, or "Item ID": a basemap's portal item ID, typed in
    const ITEM = "\u0000item";
    const isItem = (v) => typeof v === "string" && /^[0-9a-f]{32}$/i.test(v);
    const sel = h("select", { class: "ed-input", "aria-label": "Basemap" },
      (def.options ?? []).map((o) => h("option", { value: o }, o)), h("option", { value: ITEM }, "Item ID…"));
    const id = h("input", { type: "text", class: "ed-input ed-item-id", spellcheck: false, placeholder: "Portal item ID", "aria-label": "Basemap item ID", maxlength: 32 });
    const set = (v) => {
      const item = isItem(v);
      sel.value = item ? ITEM : String(v);
      id.value = item ? v : "";
      id.hidden = !item;
    };
    set(value);
    sel.addEventListener("change", () => {
      if (sel.value !== ITEM) { id.hidden = true; fire(sel.value, true); return; }
      id.hidden = false;
      id.focus();
    });
    id.addEventListener("change", () => {
      const v = id.value.trim();
      id.setCustomValidity(isItem(v) ? "" : "32 letters and digits (0–9, a–f)");
      if (isItem(v)) fire(v, true); else id.reportValidity();
    });
    id.addEventListener("keydown", (e) => { if (e.key === "Enter") id.dispatchEvent(new Event("change")); });
    return {
      el: h("div", { class: "ed-control ed-control-stack" }, sel, id),
      set,
      setDisabled(d) { sel.disabled = d; id.disabled = d; },
    };
  }

  if (type === "datetime") {
    // An ISO date-time string: a date, and the hour of day (UTC) on a slider
    const parse = (v) => { const d = new Date(v ?? Date.now()); return Number.isNaN(+d) ? new Date() : d; };
    const day = h("input", { type: "date", class: "ed-input" });
    const hour = h("input", { type: "range", class: "ed-range", min: 0, max: 24, step: 0.25 });
    const out = h("span", { class: "ed-unit" });
    const show = (v) => {
      const d = parse(v);
      day.value = d.toISOString().slice(0, 10);
      hour.value = d.getUTCHours() + d.getUTCMinutes() / 60;
      out.textContent = `${d.toISOString().slice(11, 16)} UTC`;
    };
    const read = () => {
      const hrs = Number(hour.value);
      const d = new Date(`${day.value}T00:00:00Z`);
      d.setUTCMinutes(Math.round(hrs * 60));
      return d.toISOString().replace(/\.000Z$/, "Z");
    };
    show(value);
    hour.addEventListener("input", () => { const v = read(); show(v); fire(v, false); });
    hour.addEventListener("change", () => fire(read(), true));
    day.addEventListener("change", () => { if (day.value) { const v = read(); show(v); fire(v, true); } });
    return {
      el: h("div", { class: "ed-control ed-datetime" }, day, hour, out),
      set: show,
      setDisabled(d) { day.disabled = d; hour.disabled = d; },
    };
  }

  // text
  const input = h("input", { type: "text", class: "ed-input", value: value ?? "", spellcheck: false });
  input.addEventListener("input", () => fire(input.value, false));
  input.addEventListener("change", () => fire(input.value, true));
  return { el: h("div", { class: "ed-control" }, input), set(v) { input.value = v ?? ""; }, setDisabled(d) { input.disabled = d; } };
}
