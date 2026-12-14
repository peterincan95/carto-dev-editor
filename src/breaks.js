// Class breaks: the ranges of a level's classes, edited at the level above
// them as one list of breaks, so neighbouring classes always meet. Class i
// runs from breaks[i] to breaks[i + 1]; moving a break moves the end of one
// class and the start of the next together, and no edit can leave a gap or
// an overlap. Stored as each class's own min and max keys (the names are
// set on the prop), so the app reads its classes as before.
//
//   props: { breaks: { type: "breaks", min: 0, max: 100, step: 1, unit: "%", keys: ["min", "max"] } }
//   own: ["breaks", ...]              on the level whose children are the classes
import { h } from "./ui.js";

export const breakKeys = (def = {}) => def.keys ?? ["min", "max"];

/** The breaks of a set of classes: each class's start, then the last one's end */
export function readBreaks(classes, def) {
  const [lo, hi] = breakKeys(def);
  if (!classes.length) return [];
  return [...classes.map((c) => c[lo]), classes.at(-1)[hi]].map((v) => (typeof v === "number" ? v : null));
}

/** True when the classes' stored ranges leave a gap or overlap (or one is missing) */
export function breaksBroken(classes, def) {
  const [lo, hi] = breakKeys(def);
  return classes.some((c, i) => typeof c[lo] !== "number" || typeof c[hi] !== "number" || c[hi] < c[lo]
    || (i > 0 && c[lo] !== classes[i - 1][hi]));
}

/** Edits ({ path, from, to }) that give each class the range between its two breaks */
export function breaksEdits(classes, paths, breaks, def) {
  const [lo, hi] = breakKeys(def);
  const out = [];
  classes.forEach((c, i) => {
    if (c[lo] !== breaks[i]) out.push({ path: [...paths[i], lo], from: c[lo], to: breaks[i] });
    if (c[hi] !== breaks[i + 1]) out.push({ path: [...paths[i], hi], from: c[hi], to: breaks[i + 1] });
  });
  return out;
}

/** Breaks for a set of classes, checked: one more than the classes, numbers, in order, in range */
export function checkBreaks(v, count, def = {}) {
  if (!Array.isArray(v) || v.length !== count + 1) return `isn't ${count + 1} breaks`;
  if (!v.every((x) => typeof x === "number" && Number.isFinite(x))) return "has a break that isn't a number";
  if (v.some((x, i) => i && x < v[i - 1])) return "isn't in order";
  if ((def.min != null && v[0] < def.min) || (def.max != null && v.at(-1) > def.max)) return `is outside ${def.min ?? "…"}–${def.max ?? "…"}`;
  return null;
}

/** Move one break, kept between its neighbours and inside the prop's range */
export function moveBreak(breaks, i, v, def = {}) {
  const lo = i > 0 ? breaks[i - 1] : def.min ?? -Infinity;
  const hi = i < breaks.length - 1 ? breaks[i + 1] : def.max ?? Infinity;
  const out = breaks.slice();
  out[i] = Math.min(hi, Math.max(lo, v));
  return out;
}

const decimals = (step) => (String(step).split(".")[1] ?? "").length;

/**
 * The control: a bar of the classes' colours with a handle on each break, and
 * the breaks as number boxes, each class's colour between its two.
 * colors: one per class. onInput(breaks) while dragging, onChange(breaks) when done.
 */
export function breaksControl(def, breaks, colors, { onInput, onChange }) {
  const step = def.step ?? 1;
  let cur = breaks.map((b, i) => b ?? (i ? breaks[i - 1] : def.min ?? 0));
  const span = () => {
    const lo = Math.min(def.min ?? cur[0], cur[0]), hi = Math.max(def.max ?? cur.at(-1), cur.at(-1));
    return [lo, hi > lo ? hi : lo + 1];
  };
  const pct = (v) => { const [lo, hi] = span(); return ((v - lo) / (hi - lo)) * 100; };
  const snap = (v) => +(Math.round(v / step) * step).toFixed(decimals(step));

  const segs = colors.map((c) => h("span", { class: "ed-breaks-seg", style: `background:${c}` }));
  const handles = cur.map((_, i) => h("span", { class: "ed-breaks-handle", role: "slider", tabindex: 0, "aria-label": `Break ${i + 1}` }));
  const bar = h("div", { class: "ed-breaks-bar" }, segs, handles);
  const nums = cur.map((_, i) => h("input", { type: "number", class: "ed-number ed-breaks-num", step, "aria-label": `Break ${i + 1}` }));
  const row = h("div", { class: "ed-breaks-row" },
    nums.flatMap((n, i) => [n, i < colors.length ? h("span", { class: "ed-swatch", style: `background:${colors[i]}` }) : null]),
    def.unit ? h("span", { class: "ed-unit" }, def.unit) : null);

  const show = () => {
    cur.forEach((v, i) => {
      handles[i].style.left = `${pct(v)}%`;
      handles[i].setAttribute("aria-valuenow", v);
      if (document.activeElement !== nums[i]) nums[i].value = v;
    });
    segs.forEach((s, i) => { s.style.left = `${pct(cur[i])}%`; s.style.width = `${pct(cur[i + 1]) - pct(cur[i])}%`; });
  };
  show();

  const set = (i, v, done) => {
    cur = moveBreak(cur, i, snap(v), def);
    show();
    (done ? onChange : onInput)(cur.slice());
  };
  handles.forEach((hd, i) => {
    hd.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      hd.setPointerCapture(e.pointerId);
      const rect = bar.getBoundingClientRect();
      const [lo, hi] = span();
      const at = (ev) => lo + ((ev.clientX - rect.left) / rect.width) * (hi - lo);
      const move = (ev) => set(i, at(ev), false);
      const up = (ev) => {
        hd.removeEventListener("pointermove", move);
        hd.removeEventListener("pointerup", up);
        set(i, at(ev), true);
      };
      hd.addEventListener("pointermove", move);
      hd.addEventListener("pointerup", up);
    });
    hd.addEventListener("keydown", (e) => {
      const d = { ArrowLeft: -step, ArrowDown: -step, ArrowRight: step, ArrowUp: step }[e.key];
      if (!d) return;
      e.preventDefault();
      set(i, cur[i] + d * (e.shiftKey ? 10 : 1), true);
    });
  });
  nums.forEach((n, i) => n.addEventListener("change", () => { if (n.value !== "") set(i, Number(n.value), true); else show(); }));

  return {
    el: h("div", { class: "ed-breaks" }, bar, row),
    set(v) { cur = v.slice(); show(); },
  };
}
