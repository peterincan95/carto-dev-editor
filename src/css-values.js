// What Style mode knows about CSS text and values: the declarations in a rule
// body (with their positions, so edits keep everything else, comments
// included), the parts of a value, what kind each part is (a number to
// scrub, a colour, a keyword with a list of choices), and every property the
// browser supports.

// ---- declarations

// Index of `ch` in text[from, to), outside comments, strings and brackets; -1 if none
export function skipTo(text, from, to, stopAt) {
  let depth = 0, quote = null;
  for (let i = from; i < to; i++) {
    const c = text[i];
    if (quote) { if (c === "\\") i++; else if (c === quote) quote = null; continue; }
    if (c === "/" && text[i + 1] === "*") { const e = text.indexOf("*/", i + 2); i = e < 0 ? to : e + 1; continue; }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === "(") depth++;
    else if (c === ")") depth = Math.max(0, depth - 1);
    else if (depth === 0 && stopAt.includes(c)) return i;
  }
  return -1;
}

// The declaration in text[s, e), or null (a comment, a stray word)
function declIn(text, s, e, end) {
  let p = s;
  for (;;) {
    while (p < e && /\s/.test(text[p])) p++;
    if (!text.startsWith("/*", p)) break;
    const c = text.indexOf("*/", p + 2);
    p = c < 0 || c >= e ? e : c + 2;
  }
  if (p >= e) return null;
  const colon = text.indexOf(":", p);
  if (colon < 0 || colon >= e) return null;
  const name = text.slice(p, colon).trim();
  if (!/^(--[\w-]+|-?[a-zA-Z][\w-]*)$/.test(name)) return null;
  let vs = colon + 1;
  while (vs < e && /[ \t]/.test(text[vs])) vs++;
  let ve = e;
  for (;;) {
    while (ve > vs && /\s/.test(text[ve - 1])) ve--;
    if (text.slice(vs, ve).endsWith("*/")) {
      const o = text.lastIndexOf("/*", ve - 2);
      if (o >= vs) { ve = o; continue; }
    }
    break;
  }
  return { name, start: p, valueStart: vs, valueEnd: ve, end };
}

/**
 * The declarations in a rule body, in order: [{ name, start, valueStart,
 * valueEnd, end }] (end: just after its semicolon). Comments and nested
 * rules are skipped, and stay in the text.
 */
export function parseDeclarations(text) {
  const out = [];
  let seg = 0;
  for (;;) {
    const i = skipTo(text, seg, text.length, ";{");
    if (i < 0) {
      const d = declIn(text, seg, text.length, text.length);
      if (d) out.push(d);
      return out;
    }
    if (text[i] === ";") {
      const d = declIn(text, seg, i, i + 1);
      if (d) out.push(d);
      seg = i + 1;
    } else {
      // A nested rule: skip to its closing brace
      let depth = 1, j = i + 1;
      while (j < text.length && depth) {
        const k = skipTo(text, j, text.length, "{}");
        if (k < 0) { j = text.length; break; }
        depth += text[k] === "{" ? 1 : -1;
        j = k + 1;
      }
      seg = j;
    }
  }
}

/** A body with declarations that have no value taken out. */
export function dropEmpty(text) {
  const empty = parseDeclarations(text).filter((d) => d.valueStart >= d.valueEnd).reverse();
  for (const d of empty) {
    const ls = text.lastIndexOf("\n", d.start - 1) + 1;
    const le = text.indexOf("\n", d.end);
    const lineEnd = le < 0 ? text.length : le;
    if (!text.slice(ls, d.start).trim() && !text.slice(d.end, lineEnd).trim()) text = text.slice(0, ls) + text.slice(le < 0 ? text.length : le + 1);
    else text = text.slice(0, d.start) + text.slice(d.end).replace(/^ +/, "");
  }
  return text.replace(/\s+$/, "");
}

/** The body with declaration i's value set */
export function setDeclValue(text, i, value) {
  const d = parseDeclarations(text)[i];
  return d ? text.slice(0, d.valueStart) + value + text.slice(d.valueEnd) : text;
}

/** The body without declaration i (and its line, when it has one to itself) */
export function removeDecl(text, i) {
  const d = parseDeclarations(text)[i];
  if (!d) return text;
  let a = d.start, b = d.end;
  const ls = text.lastIndexOf("\n", a - 1) + 1;
  const le = text.indexOf("\n", b);
  const lineEnd = le < 0 ? text.length : le;
  if (!text.slice(ls, a).trim() && !text.slice(b, lineEnd).trim()) {
    a = ls;
    b = le < 0 ? text.length : le + 1;
    if (le < 0 && a > 0) a--;   // the last line: take the line break before it instead
  } else {
    while (text[b] === " ") b++;
    if (!text.slice(b).trim()) while (a > 0 && text[a - 1] === " ") a--;   // the last on its line: no space left behind
  }
  return text.slice(0, a) + text.slice(b);
}

/** The body with a declaration added on a line of its own after the last one */
export function addDecl(text, name, value) {
  const last = parseDeclarations(text).at(-1);
  if (!last) {
    const body = text.replace(/\s+$/, "");
    return `${body}${body ? "\n" : ""}${name}: ${value};`;
  }
  if (!text.slice(last.valueEnd, last.end).includes(";")) text = `${text.slice(0, last.valueEnd)};${text.slice(last.valueEnd)}`;
  const ls = text.lastIndexOf("\n", last.start - 1) + 1;
  const indent = text.slice(ls, last.start).match(/^[ \t]*/)[0];
  const le = text.indexOf("\n", last.valueEnd);
  const at = le < 0 ? text.length : le;
  return `${text.slice(0, at)}\n${indent}${name}: ${value};${text.slice(at)}`;
}

// ---- suggestions (Claude's edits to a rule, reviewed one declaration at a time)

const squashWs = (v) => v.replace(/\s+/g, " ").trim();
// name -> value, the last declaration of a name winning (as in the cascade)
function declMap(text) {
  const m = new Map();
  for (const d of parseDeclarations(text)) m.set(d.name, squashWs(text.slice(d.valueStart, d.valueEnd)));
  return m;
}

/**
 * What changed between two bodies, by property: [{ name, from, to }], from
 * null for an added declaration, to null for a removed one. Order: the
 * changed and removed in the first body's order, then the added.
 */
export function declChanges(before, after) {
  const a = declMap(before), b = declMap(after);
  const out = [];
  for (const [name, from] of a) {
    if (!b.has(name)) out.push({ name, from, to: null });
    else if (b.get(name) !== from) out.push({ name, from, to: b.get(name) });
  }
  for (const [name, to] of b) if (!a.has(name)) out.push({ name, from: null, to });
  return out;
}

/** The body with some of those changes made, everything else (comments, order) kept */
export function applyDeclChanges(text, changes) {
  for (const c of changes) {
    const decls = parseDeclarations(text);
    const idx = decls.map((d, i) => (d.name === c.name ? i : -1)).filter((i) => i >= 0);
    if (c.to == null) {
      for (const i of idx.reverse()) text = removeDecl(text, i);
    } else if (idx.length) {
      text = setDeclValue(text, idx.at(-1), c.to);
    } else {
      text = addDecl(text, c.name, c.to);
    }
  }
  return text;
}

// ---- values

/** A value's parts, split at spaces and commas outside brackets: [{ text, sep }] */
export function tokenize(value) {
  const out = [];
  let i = 0, start = 0, depth = 0, quote = null;
  const n = value.length;
  while (i < n) {
    const c = value[i];
    if (quote) { if (c === "\\") i++; else if (c === quote) quote = null; i++; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === "(") depth++;
    else if (c === ")") depth = Math.max(0, depth - 1);
    else if (depth === 0 && /[\s,]/.test(c)) {
      let j = i;
      while (j < n && /[\s,]/.test(value[j])) j++;
      if (i > start) out.push({ text: value.slice(start, i), sep: value.slice(i, j) });
      else if (out.length) out.at(-1).sep += value.slice(i, j);
      i = start = j;
      continue;
    }
    i++;
  }
  if (n > start) out.push({ text: value.slice(start), sep: "" });
  return out;
}
export const joinTokens = (tokens) => tokens.map((t) => t.text + t.sep).join("").replace(/\s+$/, "");

export const NUMBER = /^([+-]?(?:\d+\.?\d*|\.\d+))([a-z%]*)$/i;
const COLOR_FN = /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(.*\)$/i;
const GLOBAL = ["inherit", "initial", "unset", "revert"];

/** A part that's a colour the picker can show */
export function isColor(text) {
  if (/^#[0-9a-f]{3,8}$/i.test(text) || COLOR_FN.test(text)) return CSS.supports("color", text);
  return /^[a-z]+$/i.test(text) && !GLOBAL.includes(text.toLowerCase()) && !/^(currentcolor|transparent)$/i.test(text) && CSS.supports("color", text);
}

/** A font stack value: shown whole, with the font picker */
export const isFontStack = (prop, value) => (prop === "font-family" || (/^--/.test(prop) && /font/i.test(prop))) && !/var\(/.test(value);

// Keyword values for properties that take one from a list
const BORDER_STYLE = ["none", "solid", "dashed", "dotted", "double", "groove", "ridge", "inset", "outset", "hidden"];
const ALIGN = ["normal", "stretch", "center", "start", "end", "flex-start", "flex-end", "baseline", "self-start", "self-end"];
const JUSTIFY = ["normal", "flex-start", "flex-end", "center", "space-between", "space-around", "space-evenly", "start", "end", "stretch"];
const OVERFLOW = ["visible", "hidden", "clip", "scroll", "auto"];
const KEYWORDS = {
  display: ["block", "inline", "inline-block", "flex", "inline-flex", "grid", "inline-grid", "contents", "flow-root", "table", "list-item", "none"],
  position: ["static", "relative", "absolute", "fixed", "sticky"],
  overflow: OVERFLOW, "overflow-x": OVERFLOW, "overflow-y": OVERFLOW,
  visibility: ["visible", "hidden", "collapse"],
  "box-sizing": ["content-box", "border-box"],
  float: ["none", "left", "right", "inline-start", "inline-end"],
  clear: ["none", "left", "right", "both"],
  "flex-direction": ["row", "row-reverse", "column", "column-reverse"],
  "flex-wrap": ["nowrap", "wrap", "wrap-reverse"],
  "justify-content": JUSTIFY, "align-content": JUSTIFY,
  "align-items": ALIGN, "align-self": ["auto", ...ALIGN], "justify-items": ALIGN, "justify-self": ["auto", ...ALIGN],
  "text-align": ["left", "right", "center", "justify", "start", "end"],
  "text-transform": ["none", "uppercase", "lowercase", "capitalize"],
  "text-decoration-line": ["none", "underline", "overline", "line-through"],
  "text-decoration-style": ["solid", "double", "dotted", "dashed", "wavy"],
  "text-overflow": ["clip", "ellipsis"],
  "white-space": ["normal", "nowrap", "pre", "pre-wrap", "pre-line", "break-spaces"],
  "word-break": ["normal", "break-all", "keep-all", "break-word"],
  "overflow-wrap": ["normal", "break-word", "anywhere"],
  "vertical-align": ["baseline", "top", "middle", "bottom", "text-top", "text-bottom", "sub", "super"],
  "font-style": ["normal", "italic", "oblique"],
  "font-weight": ["normal", "bold", "bolder", "lighter", "100", "200", "300", "400", "500", "600", "700", "800", "900"],
  "font-variant-numeric": ["normal", "tabular-nums", "proportional-nums", "lining-nums", "oldstyle-nums", "slashed-zero"],
  cursor: ["auto", "default", "pointer", "move", "text", "crosshair", "grab", "grabbing", "not-allowed", "wait", "help", "ew-resize", "ns-resize", "nwse-resize", "nesw-resize", "zoom-in", "zoom-out", "none"],
  "pointer-events": ["auto", "none"],
  "user-select": ["auto", "none", "text", "all"],
  "object-fit": ["fill", "contain", "cover", "none", "scale-down"],
  "background-repeat": ["repeat", "no-repeat", "repeat-x", "repeat-y", "space", "round"],
  "background-size": ["auto", "cover", "contain"],
  "background-attachment": ["scroll", "fixed", "local"],
  "background-clip": ["border-box", "padding-box", "content-box", "text"],
  "border-style": BORDER_STYLE, "outline-style": ["auto", ...BORDER_STYLE],
  "list-style-type": ["none", "disc", "circle", "square", "decimal"],
  "list-style-position": ["inside", "outside"],
  "mix-blend-mode": ["normal", "multiply", "screen", "overlay", "darken", "lighten", "color-dodge", "color-burn", "difference", "exclusion", "luminosity"],
  isolation: ["auto", "isolate"],
  resize: ["none", "both", "horizontal", "vertical"],
  "table-layout": ["auto", "fixed"],
  "border-collapse": ["separate", "collapse"],
  "scroll-behavior": ["auto", "smooth"],
  "touch-action": ["auto", "none", "pan-x", "pan-y", "manipulation"],
  "image-rendering": ["auto", "smooth", "pixelated", "crisp-edges"],
  "font-kerning": ["auto", "normal", "none"],
  "text-wrap": ["wrap", "nowrap", "balance", "pretty", "stable"],
  "content-visibility": ["visible", "auto", "hidden"],
  "grid-auto-flow": ["row", "column", "dense", "row dense", "column dense"],
  "accent-color": ["auto"],
  appearance: ["none", "auto"],
};

/** The keyword choices for a part of a property's value ([]: none) */
export function keywordsFor(prop, text) {
  if (!/^-?[a-z][\w-]*$/i.test(text)) return [];
  let list = KEYWORDS[prop];
  if (!list && /^(border|outline)/.test(prop) && BORDER_STYLE.includes(text)) list = BORDER_STYLE;
  if (!list) return [];
  const out = [...list, ...GLOBAL].filter((k) => CSS.supports(prop.startsWith("--") ? "display" : prop, k) || list === BORDER_STYLE);
  return out.includes(text) ? out : [text, ...out];
}

// A function whose parts get boxes of their own: calc(100% - 8px), translate(), gradients...
// var(), url() and the like stay whole
const FUNCTION = /^([a-z][\w-]*)\(([\s\S]*)\)$/i;
const WHOLE = /^(var|url|attr|env|image-set|format|local|src|selector)$/i;
/** A function's name and what's inside its brackets, or null */
export function functionParts(text) {
  const m = FUNCTION.exec(text);
  return m && !WHOLE.test(m[1]) ? { name: m[1], inner: m[2] } : null;
}

/** The kind of a part: number, color, function, keyword or text */
export function tokenKind(prop, text) {
  if (NUMBER.test(text)) return "number";
  if (isColor(text)) return "color";
  if (functionParts(text)) return "function";
  if (keywordsFor(prop, text).length) return "keyword";
  return "text";
}

// ---- scrubbing numbers

const UNIT_STEP = { px: 1, "%": 1, deg: 1, turn: 0.05, rad: 0.05, ms: 10, s: 0.1, em: 0.05, rem: 0.05, ex: 0.05, ch: 0.5, lh: 0.05,
  vw: 1, vh: 1, vmin: 1, vmax: 1, dvh: 1, svh: 1, lvh: 1, fr: 1, pt: 1, pc: 1, cm: 0.1, mm: 1, in: 0.1, x: 0.1 };

/** One step for a number, from its unit (or for a unitless one, its property and decimals) */
export function numberStep(prop, num, unit) {
  if (unit) return UNIT_STEP[unit.toLowerCase()] ?? 1;
  if (prop === "font-weight") return 100;
  if (/opacity|line-height|scale|flex-grow|flex-shrink|zoom/.test(prop)) return 0.05;
  const decimals = (String(num).split(".")[1] ?? "").length;
  return decimals ? Math.max(0.01, 10 ** -decimals) : 1;
}

// Properties whose numbers can go below 0
const SIGNED = /^(--|margin|top|right|bottom|left|inset|letter-spacing|word-spacing|text-indent|z-index|order|translate|rotate|transform|offset|background-position|object-position|text-shadow|box-shadow|filter|outline-offset|scroll-margin)/;

/** A number kept in what the property allows */
export function clampNumber(prop, n) {
  if (/opacity/.test(prop)) return Math.min(1, Math.max(0, n));
  if (prop === "font-weight") return Math.min(1000, Math.max(1, n));
  return SIGNED.test(prop) ? n : Math.max(0, n);
}

export const formatNumber = (n) => String(+n.toFixed(4));

// ---- properties

// Shorthands: not listed by getComputedStyle, which lists longhands only
const SHORTHANDS = ["margin", "padding", "border", "border-top", "border-right", "border-bottom", "border-left", "border-width",
  "border-style", "border-color", "border-radius", "border-block", "border-inline", "outline", "background", "font", "flex", "flex-flow",
  "gap", "grid", "grid-template", "grid-area", "grid-row", "grid-column", "inset", "overflow", "place-items", "place-content",
  "place-self", "list-style", "text-decoration", "transition", "animation", "columns", "margin-block", "margin-inline",
  "padding-block", "padding-inline", "inset-block", "inset-inline", "scroll-margin", "scroll-padding", "mask", "container"];

let properties = null;
/** Every property this browser supports, sorted (vendor-prefixed ones last) */
export function cssProperties() {
  if (properties) return properties;
  const set = new Set();
  const cs = getComputedStyle(document.documentElement);
  for (let i = 0; i < cs.length; i++) set.add(cs[i]);
  for (const p of SHORTHANDS) if (CSS.supports(p, "inherit")) set.add(p);
  const all = [...set].filter((p) => !p.startsWith("--"));
  properties = [...all.filter((p) => !p.startsWith("-")).sort(), ...all.filter((p) => p.startsWith("-")).sort()];
  return properties;
}

/** Properties matching a search: names starting with it first, then any containing it */
export function searchProperties(query, limit = 40) {
  const q = query.trim().toLowerCase();
  const all = cssProperties();
  if (!q) return all.filter((p) => !p.startsWith("-")).slice(0, limit);
  const starts = all.filter((p) => p.startsWith(q));
  const parts = all.filter((p) => !p.startsWith(q) && p.split("-").some((w) => w.startsWith(q)));
  const rest = all.filter((p) => !p.startsWith(q) && !parts.includes(p) && p.includes(q));
  return [...starts, ...parts, ...rest].slice(0, limit);
}
