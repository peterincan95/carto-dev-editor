// Colour swatches for CSS text: one per colour value (hex, rgb(), rgba(),
// hsl(), hsla(), gradients included), in the order they appear. Click a
// swatch to pick a new colour; it replaces that value in the text in the same
// format, keeping its transparency (the picker has none).
import { h } from "./ui.js";

const COLOR = /#[0-9a-f]{8}\b|#[0-9a-f]{6}\b|#[0-9a-f]{3,4}\b|\b(?:rgba?|hsla?)\([^()]*\)/gi;

// Colour values in some CSS text, outside comments: [{ start, end, text }]
export function findColors(text) {
  const comments = [...text.matchAll(/\/\*[\s\S]*?\*\//g)].map((m) => [m.index, m.index + m[0].length]);
  const inComment = (i) => comments.some(([a, b]) => i >= a && i < b);
  const out = [];
  for (const m of text.matchAll(COLOR)) {
    if (inComment(m.index) || !CSS.supports("color", m[0])) continue;
    out.push({ start: m.index, end: m.index + m[0].length, text: m[0] });
  }
  return out;
}

// Any CSS colour as #rrggbb (the browser does the parsing)
const ctx = document.createElement("canvas").getContext("2d");
function toHex(color) {
  ctx.fillStyle = "#000";
  ctx.fillStyle = color;
  const v = ctx.fillStyle;   // "#rrggbb", or "rgba(r, g, b, a)" when transparent
  if (v.startsWith("#")) return v;
  const [r, g, b] = v.match(/[\d.]+/g).map(Number);
  return `#${[r, g, b].map((n) => Math.round(n).toString(16).padStart(2, "0")).join("")}`;
}

function rgbOf(hex) {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
}

function hslOf([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  let hue = 0, s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    hue = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    hue *= 60;
  }
  const round = (n) => Math.round(n * 10) / 10;
  return [round(hue), round(s * 100), round(l * 100)];
}

// `hex` (#rrggbb) written like `original`, with the original's transparency
export function formatLike(original, hex) {
  const upper = /[A-F]/.test(original) && !/[a-f]/.test(original);
  if (original.startsWith("#")) {
    const n = original.length - 1;
    let alpha = "";
    if (n === 8) alpha = original.slice(7);
    if (n === 4) alpha = original[4].repeat(2);
    const out = hex + alpha;
    return upper ? out.toUpperCase() : out;
  }
  const fn = original.slice(0, original.indexOf("(")).toLowerCase();
  const args = original.slice(original.indexOf("(") + 1, -1);
  const commas = args.includes(",");
  // The original's alpha, as written
  let alpha = null;
  if (args.includes("/")) alpha = args.split("/")[1].trim();
  else if (commas && args.split(",").length === 4) alpha = args.split(",")[3].trim();
  const rgb = rgbOf(hex);
  const parts = fn.startsWith("hsl")
    ? (([hh, s, l]) => [`${hh}`, `${s}%`, `${l}%`])(hslOf(rgb))
    : rgb.map(String);
  const base = fn.replace(/a$/, "");
  if (commas) {
    return alpha == null ? `${base}(${parts.join(", ")})` : `${base}a(${parts.join(", ")}, ${alpha})`;
  }
  return `${fn}(${parts.join(" ")}${alpha == null ? "" : ` / ${alpha}`})`;
}

// The property a position in a declaration block belongs to
function propertyAt(text, i) {
  const before = text.slice(0, i);
  const start = Math.max(before.lastIndexOf(";"), before.lastIndexOf("{"), before.lastIndexOf("\n")) + 1;
  const m = before.slice(start).match(/^\s*([\w-]+)\s*:/);
  return m ? m[1] : "";
}

// A row of swatches for the colours in getText(). replace(start, end, text)
// edits the text; the row keeps its swatches while a picker is open, and
// refresh() rebuilds it after the text was typed.
export function colorStrip({ getText, replace, label = "colour" }) {
  const row = h("div", { class: "ed-colors" });
  let items = [];

  function swatch(item) {
    const input = h("input", { type: "color", class: "ed-cswatch-input", value: toHex(item.text), tabindex: -1 });
    const sw = h("label", { class: "ed-cswatch" }, input);
    const paint = () => {
      sw.style.setProperty("--c", item.text);
      const prop = propertyAt(getText(), item.start);
      sw.title = `${prop ? `${prop}: ` : ""}${item.text}`;
    };
    paint();
    input.addEventListener("input", () => {
      const text = formatLike(item.text, input.value);
      const delta = text.length - item.text.length;
      replace(item.start, item.end, text);
      item.text = text;
      item.end += delta;
      // Later colours moved along
      for (const other of items) if (other.start > item.start) { other.start += delta; other.end += delta; }
      paint();
    });
    return sw;
  }

  function refresh() {
    items = findColors(getText());
    row.replaceChildren(...(items.length ? [h("span", { class: "ed-vars-label" }, label), ...items.map(swatch)] : []));
  }
  refresh();
  return { el: row, refresh };
}
