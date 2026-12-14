// The curve editor for a ramp's custom scale (src/shared/ramp.js): a graph,
// value across (rampMin to rampMax), place on the ramp up.
//
// - Click the graph to add a point there, and drag it.
// - Drag a point to move it; it stays between its neighbours. The end points
//   move only up and down.
// - Double-click a point, or drag it off the graph, to remove it.
// - A focused point moves with the arrow keys (Shift: further); Delete removes it.
import { h } from "./ui.js";
import { curveAt, curvePoints } from "./shared/ramp.js";

const NS = "http://www.w3.org/2000/svg";
const svgEl = (tag, attrs = {}) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
};
const W = 240, H = 150, PAD = 8;            // the graph and its margin
const GAP = 0.005;                           // the least x between two points
const round = (v) => +v.toFixed(4);

/**
 * format(x): the value label at x (0–1).
 * onInput(points) while dragging, onChange(points) when done.
 */
export function curveEditor(points, { format = (x) => x.toFixed(2), onInput, onChange }) {
  let pts = curvePoints(points);
  let focus = -1;

  const left = PAD, top = PAD, right = W - PAD, bottom = H - PAD;
  const sx = (x) => left + x * (right - left), sy = (y) => bottom - y * (bottom - top);
  const ix = (px) => (px - left) / (right - left), iy = (py) => (bottom - py) / (bottom - top);

  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, class: "ed-curve-svg", role: "group", "aria-label": "Curve" });
  const frame = svgEl("rect", { x: left, y: top, width: right - left, height: bottom - top, class: "ed-curve-frame" });
  const grid = svgEl("path", { class: "ed-curve-grid", d: [0.25, 0.5, 0.75].map((f) => `M${sx(f)} ${top}V${bottom}M${left} ${sy(f)}H${right}`).join("") });
  const diag = svgEl("path", { class: "ed-curve-diag", d: `M${sx(0)} ${sy(0)}L${sx(1)} ${sy(1)}` });
  const line = svgEl("path", { class: "ed-curve-line" });
  const dots = svgEl("g");
  svg.append(frame, grid, diag, line, dots);

  const lo = h("span", { class: "ed-unit" }), hi = h("span", { class: "ed-unit" });
  const el = h("div", { class: "ed-curve" }, svg, h("div", { class: "ed-curve-axis" }, lo, hi));

  function draw() {
    const f = curveAt(pts);
    let d = "";
    for (let i = 0; i <= 96; i++) { const x = i / 96; d += `${i ? "L" : "M"}${sx(x).toFixed(1)} ${sy(f(x)).toFixed(1)}`; }
    line.setAttribute("d", d);
    dots.replaceChildren(...pts.map(([x, y], i) => {
      const c = svgEl("circle", { cx: sx(x), cy: sy(y), r: 5, class: "ed-curve-pt", tabindex: 0, role: "slider",
        "aria-label": i === 0 ? "Start" : i === pts.length - 1 ? "End" : `Point ${i}`, "aria-valuenow": round(y) });
      if (i === focus) c.classList.add("is-focus");
      c.addEventListener("pointerdown", (e) => grab(e, i));
      c.addEventListener("keydown", (e) => key(e, i));
      c.addEventListener("focus", () => { focus = i; });
      return c;
    }));
    lo.textContent = format(0);
    hi.textContent = format(1);
  }

  // A point's place, kept inside the graph and between its neighbours
  function place(base, i, x, y) {
    const out = base.map((p) => p.slice());
    const end = i === 0 || i === out.length - 1;
    const nx = end ? out[i][0] : Math.min(out[i + 1][0] - GAP, Math.max(out[i - 1][0] + GAP, x));
    out[i] = [round(nx), round(Math.max(0, Math.min(1, y)))];
    return out;
  }
  const emit = (done) => (done ? onChange : onInput)(pts.map((p) => p.slice()));
  function remove(i) {
    if (i === 0 || i === pts.length - 1) return;
    pts = pts.filter((_, k) => k !== i);
    focus = -1;
    draw();
    emit(true);
  }

  // Where the pointer is, in the graph's 0–1 units
  const at = (e) => {
    const r = svg.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W, py = ((e.clientY - r.top) / r.height) * H;
    return { x: ix(px), y: iy(py), out: px < -20 || px > W + 20 || py < -20 || py > H + 20 };
  };
  // A second press on the same point soon after the first: a double-click, which removes it.
  // (Detected here: the points redraw while dragging, so the browser's own dblclick never fires.)
  let lastPress = { i: -1, t: 0 };
  function grab(e, i) {
    e.preventDefault();
    e.stopPropagation();
    const now = performance.now();
    if (lastPress.i === i && now - lastPress.t < 400) { lastPress = { i: -1, t: 0 }; remove(i); return; }
    lastPress = { i, t: now };
    focus = i;
    const start = pts;
    svg.setPointerCapture(e.pointerId);
    let gone = false, moved = false;
    const move = (ev) => {
      moved = true;
      const p = at(ev);
      const end = i === 0 || i === start.length - 1;
      gone = !end && p.out;
      pts = gone ? start.filter((_, k) => k !== i) : place(start, i, p.x, p.y);
      draw();
      emit(false);
    };
    const up = () => {
      svg.removeEventListener("pointermove", move);
      svg.removeEventListener("pointerup", up);
      svg.removeEventListener("pointercancel", up);
      if (!moved) return;
      lastPress = { i: -1, t: 0 };
      if (gone) focus = -1;
      draw();
      emit(true);
    };
    svg.addEventListener("pointermove", move);
    svg.addEventListener("pointerup", up);
    svg.addEventListener("pointercancel", up);
  }
  // A click on the graph adds a point there, already grabbed
  svg.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const { x, y } = at(e);
    if (x <= 0 || x >= 1 || y < -0.05 || y > 1.05) return;
    let i = pts.findIndex((p) => p[0] > x);
    if (i <= 0) return;
    if (x - pts[i - 1][0] < GAP || pts[i][0] - x < GAP) return;
    pts = [...pts.slice(0, i), [round(x), round(Math.max(0, Math.min(1, y)))], ...pts.slice(i)];
    draw();
    grab(e, i);
  });
  function key(e, i) {
    const step = e.shiftKey ? 0.05 : 0.01;
    const d = { ArrowUp: [0, step], ArrowDown: [0, -step], ArrowLeft: [-step, 0], ArrowRight: [step, 0] }[e.key];
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); remove(i); return; }
    if (!d) return;
    e.preventDefault();
    pts = place(pts, i, pts[i][0] + d[0], pts[i][1] + d[1]);
    draw();
    dots.children[i]?.focus();
    emit(true);
  }

  draw();
  return {
    el,
    set(v) { pts = curvePoints(v); draw(); },
    redraw: draw,
  };
}
