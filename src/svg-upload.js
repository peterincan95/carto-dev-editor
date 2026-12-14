// An uploaded SVG as a one-colour icon: every shape's outline, transforms
// applied, as one path in the SVG's own coordinates (its viewBox).
import { pathToRings } from "./shared/symbol.js";

const SHAPES = "path, rect, circle, ellipse, polygon, polyline";
const n = (el, a) => parseFloat(el.getAttribute(a) ?? "0") || 0;

// A basic shape as path data
function shapeD(el) {
  switch (el.localName) {
    case "path": return el.getAttribute("d") ?? "";
    case "rect": {
      const x = n(el, "x"), y = n(el, "y"), w = n(el, "width"), h = n(el, "height");
      let rx = n(el, "rx"), ry = n(el, "ry");
      if (!rx && ry) rx = ry;
      if (!ry && rx) ry = rx;
      rx = Math.min(rx, w / 2); ry = Math.min(ry, h / 2);
      if (!rx) return `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
      return `M${x + rx} ${y}H${x + w - rx}A${rx} ${ry} 0 0 1 ${x + w} ${y + ry}V${y + h - ry}A${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h}`
        + `H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + h - ry}V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`;
    }
    case "circle":
    case "ellipse": {
      const cx = n(el, "cx"), cy = n(el, "cy");
      const rx = el.localName === "circle" ? n(el, "r") : n(el, "rx"), ry = el.localName === "circle" ? rx : n(el, "ry");
      return `M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`;
    }
    case "polygon":
    case "polyline": {
      const pts = (el.getAttribute("points") ?? "").trim().split(/[\s,]+/).map(Number);
      if (pts.length < 6) return "";
      return `M${pts.slice(0, 2).join(" ")}L${pts.slice(2).join(" ")}Z`;
    }
    default: return "";
  }
}

// The element's transform and its parents', up to the root svg
function matrixOf(el, root) {
  let m = new DOMMatrix();
  for (let e = el; e && e !== root; e = e.parentElement) {
    const t = e.getAttribute?.("transform");
    if (t) m = new DOMMatrix(toCss(t)).multiply(m);
  }
  return m;
}
// SVG transform syntax for DOMMatrix: units on translate, "deg" on rotate
const toCss = (t) => t
  .replace(/translate\(\s*([-\d.e]+)(?:[\s,]+([-\d.e]+))?\s*\)/g, (_, a, b) => `translate(${a}px, ${b ?? 0}px)`)
  .replace(/rotate\(\s*([-\d.e]+)(?:[\s,]+([-\d.e]+)[\s,]+([-\d.e]+))?\s*\)/g, (_, a, cx, cy) => (cx != null
    ? `translate(${cx}px, ${cy}px) rotate(${a}deg) translate(${-cx}px, ${-cy}px)` : `rotate(${a}deg)`))
  .replace(/skewX\(\s*([-\d.e]+)\s*\)/g, "skewX($1deg)")
  .replace(/skewY\(\s*([-\d.e]+)\s*\)/g, "skewY($1deg)")
  .replace(/matrix\(([^)]*)\)/g, (_, v) => `matrix(${v.trim().split(/[\s,]+/).join(", ")})`);

const r2 = (v) => Math.round(v * 100) / 100;

/** { d, box, rule, colours } from the text of an SVG file */
export function svgToIcon(text) {
  const doc = new DOMParser().parseFromString(text, "image/svg+xml");
  const svg = doc.documentElement;
  if (svg.localName !== "svg" || doc.querySelector("parsererror")) throw new Error("That file isn't an SVG.");
  const els = [...svg.querySelectorAll(SHAPES)].filter((el) => !el.closest("defs, clipPath, mask, symbol, pattern, marker"));
  const rings = [];
  const colours = new Set();
  for (const el of els) {
    const m = matrixOf(el, svg);
    for (const ring of pathToRings(shapeD(el))) rings.push(ring.map(([x, y]) => { const p = m.transformPoint({ x, y }); return [p.x, p.y]; }));
    const fill = el.getAttribute("fill") ?? el.style?.fill;
    if (fill && fill !== "none") colours.add(fill.toLowerCase());
  }
  if (!rings.length) throw new Error("No shapes found in that SVG (text and images can't be used).");
  const vb = svg.getAttribute("viewBox")?.trim().split(/[\s,]+/).map(Number);
  let box;
  if (vb?.length === 4 && vb.every(Number.isFinite)) box = [vb[0], vb[1], vb[0] + vb[2], vb[1] + vb[3]];
  else {
    const xs = rings.flat().map((p) => p[0]), ys = rings.flat().map((p) => p[1]);
    box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }
  // Square the box around the shape's centre, so the icon keeps its proportions as a marker
  const w = box[2] - box[0], h = box[3] - box[1], s = Math.max(w, h);
  box = [box[0] - (s - w) / 2, box[1] - (s - h) / 2, box[0] - (s - w) / 2 + s, box[1] - (s - h) / 2 + s].map(r2);
  const d = rings.map((r) => `M${r.map(([x, y]) => `${r2(x)} ${r2(y)}`).join("L")}Z`).join("");
  const evenodd = [svg, ...els].some((el) => (el.getAttribute("fill-rule") ?? el.style?.fillRule) === "evenodd");
  return { d, box, rule: evenodd ? "evenodd" : "nonzero", colours: [...colours] };
}

/** "My Logo (final).svg" -> "my-logo-final" */
export const slugOfFile = (name) => name.replace(/\.svg$/i, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "icon";
