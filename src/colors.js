// Colours for the colour picker: turn any CSS colour
// into #rrggbb for the picker, and write a picked colour back in the
// original's format, keeping its transparency (the picker has none).

// Any CSS colour as #rrggbb (the browser does the parsing)
const ctx = document.createElement("canvas").getContext("2d");
export function toHex(color) {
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
  if (!original.startsWith("#") && !original.includes("(")) return hex;   // a named colour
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
