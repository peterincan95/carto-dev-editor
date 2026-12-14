// The custom gradient editor (a ramp whose value is its stops, src/shared/ramp.js):
// the gradient as a bar, its stops as handles under it, and the picked stop's
// colour and place.
//
// - Click the bar to add a stop there (its colour is the gradient's there).
// - Drag a handle to move its stop; it stays between its neighbours. The end
//   stops stay at the ends.
// - Drag a handle well away from the bar, or press Delete, to remove its stop.
// - A focused handle moves with the arrow keys (Shift: further).
import { h, icon } from "./ui.js";
import { gradientStops, rampAt, rampCss } from "./shared/ramp.js";

const GAP = 0.005;                 // the least distance between two stops
const MAX = 16;                    // stops at most
const round = (v) => +v.toFixed(4);
const HEX = /^#[0-9a-f]{6}$/i;
// The picked stop of the gradient last changed: a change redraws the panel, and its editor picks it again
let last = { key: "", sel: 0, focus: false };

/** onInput(stops) while changing, onChange(stops) when done */
export function gradientEditor(stops, { onInput = () => {}, onChange = () => {} } = {}) {
  let s = gradientStops(stops);
  let sel = last.key === JSON.stringify(s) ? Math.min(last.sel, s.length - 1) : 0;
  const refocus = last.key === JSON.stringify(s) && last.focus;

  const bar = h("div", { class: "ed-grad-bar", title: "Add a stop" });
  const track = h("div", { class: "ed-grad-track" });
  const picker = h("input", { type: "color", class: "ed-color", "aria-label": "Stop colour" });
  const hex = h("input", { type: "text", class: "ed-input ed-hex", spellcheck: false, "aria-label": "Stop hex colour" });
  const place = h("input", { type: "number", class: "ed-input ed-grad-place", min: 0, max: 100, step: 1, "aria-label": "Stop place (%)" });
  const del = h("button", { type: "button", class: "ed-icon-btn", title: "Remove stop", "aria-label": "Remove stop" }, icon("x", 14));
  const row = h("div", { class: "ed-control ed-grad-stop" }, picker, hex, place, h("span", { class: "ed-unit" }, "%"), del);
  const el = h("div", { class: "ed-grad" }, bar, track, row);

  const isEnd = (i) => i === 0 || i === s.length - 1;
  const copy = () => s.map(([t, c]) => [t, c]);
  // keys: the change came from a handle (keyboard or drag), so the redrawn one takes the focus
  const emit = (done, keys = false) => {
    if (done) last = { key: JSON.stringify(s), sel, focus: keys || track.contains(el.getRootNode().activeElement) };
    (done ? onChange : onInput)(copy());
  };

  function draw() {
    bar.style.background = rampCss(s);
    track.replaceChildren(...s.map(([t, c], i) => {
      const b = h("button", {
        type: "button", class: "ed-grad-handle", role: "slider", style: `left:${t * 100}%;--c:${c}`,
        "aria-label": i === 0 ? "Start" : i === s.length - 1 ? "End" : `Stop ${i}`,
        "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": Math.round(t * 100), "aria-pressed": String(i === sel),
      });
      b.innerHTML = '<svg viewBox="0 0 14 17" aria-hidden="true"><polygon points="7,1 13,6 13,16 1,16 1,6"/></svg>';
      b.addEventListener("pointerdown", (e) => grab(e, i));
      b.addEventListener("keydown", (e) => key(e, i));
      b.addEventListener("focus", () => { if (sel !== i) { sel = i; showStop(); markSel(); } });
      return b;
    }));
    showStop();
  }
  const markSel = () => [...track.children].forEach((b, i) => b.setAttribute("aria-pressed", String(i === sel)));
  function showStop() {
    const [t, c] = s[sel];
    picker.value = c;
    if (document.activeElement !== hex) hex.value = c;
    if (document.activeElement !== place) place.value = Math.round(t * 1000) / 10;
    place.disabled = isEnd(sel);
    del.disabled = isEnd(sel);
  }

  function move(i, t, base = s) {
    const out = base.map((p) => p.slice());
    if (!isEnd(i)) out[i][0] = round(Math.min(out[i + 1][0] - GAP, Math.max(out[i - 1][0] + GAP, t)));
    return out;
  }
  function remove(i, keys = false) {
    if (isEnd(i)) return;
    s = s.filter((_, k) => k !== i);
    sel = Math.min(i, s.length - 1);
    draw();
    emit(true, keys);
    track.children[sel]?.focus();
  }

  // The bar's 0–1 place of a pointer, and whether it's far off the bar
  const at = (e) => {
    const r = bar.getBoundingClientRect();
    return { t: (e.clientX - r.left) / r.width, off: e.clientY < r.top - 32 || e.clientY > r.bottom + 48 };
  };
  function grab(e, i, added = false) {
    if (e.button !== 0) return;
    e.preventDefault();
    const target = track.children[i];
    sel = i;
    markSel();
    showStop();
    track.children[i]?.focus();
    const start = s;
    try { target.setPointerCapture(e.pointerId); } catch {}
    let moved = false, gone = false;
    const onMove = (ev) => {
      moved = true;
      const p = at(ev);
      gone = !isEnd(i) && p.off;
      s = gone ? start.filter((_, k) => k !== i) : move(i, p.t, start);
      if (gone) sel = Math.min(i, s.length - 1);
      bar.style.background = rampCss(s);
      const handle = track.children[i];
      if (handle) { handle.style.left = `${(gone ? start[i][0] : s[i][0]) * 100}%`; handle.toggleAttribute("data-gone", gone); }
      if (!gone) showStop();
      emit(false);
    };
    const up = () => {
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", up);
      target.removeEventListener("pointercancel", up);
      if (!moved && !added) return;
      draw();
      emit(true, true);
      track.children[sel]?.focus();
    };
    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", up);
    target.addEventListener("pointercancel", up);
  }

  // A click on the bar adds a stop there, already grabbed
  bar.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || s.length >= MAX) return;
    const t = round(Math.max(0, Math.min(1, at(e).t)));
    const i = s.findIndex((p) => p[0] > t);
    if (i <= 0 || t - s[i - 1][0] < GAP || s[i][0] - t < GAP) return;
    s = [...s.slice(0, i), [t, rampAt(s, t)], ...s.slice(i)];
    sel = i;
    draw();
    grab(e, i, true);
  });

  function key(e, i) {
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); remove(i, true); return; }
    const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!d || isEnd(i)) return;
    e.preventDefault();
    s = move(i, s[i][0] + d * (e.shiftKey ? 0.05 : 0.01));
    draw();
    track.children[i]?.focus();
    emit(true, true);
  }

  const setColour = (c, done) => {
    s = s.map((p, k) => (k === sel ? [p[0], c.toLowerCase()] : p));
    bar.style.background = rampCss(s);
    track.children[sel]?.style.setProperty("--c", c);
    if (done) draw();
    emit(done);
  };
  picker.addEventListener("input", () => { hex.value = picker.value; setColour(picker.value, false); });
  picker.addEventListener("change", () => setColour(picker.value, true));
  hex.addEventListener("change", () => {
    const v = /^#[0-9a-f]{3}$/i.test(hex.value) ? `#${[...hex.value.slice(1)].map((x) => x + x).join("")}` : hex.value;
    if (HEX.test(v)) setColour(v, true);
    else hex.value = s[sel][1];
  });
  place.addEventListener("change", () => {
    const v = Number(place.value);
    if (!Number.isFinite(v) || isEnd(sel)) { showStop(); return; }
    s = move(sel, v / 100);
    draw();
    emit(true);
  });
  del.addEventListener("click", () => remove(sel));

  draw();
  if (refocus) setTimeout(() => { if (el.isConnected) track.children[sel]?.focus(); });
  return {
    el,
    set(v) { s = gradientStops(v); sel = Math.min(sel, s.length - 1); draw(); },
  };
}
