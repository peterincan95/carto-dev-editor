// Reading and rewriting values in JS source files without a full parser.
//
// Values are found by path: the first part is the name of a top-level
// declaration (`export const STRINGS = {...}`, `const CONFIG = {...}`), the rest
// are object keys and array indexes, e.g. ["STRINGS", "legend", "title"] or
// ["LAYERS", 2, "color"]. Only literals are understood (objects, arrays,
// strings, numbers, booleans, null); anything else is treated as an opaque
// value that can be replaced but not walked into.
//
// Edits keep everything around the value as it was: comments, quote style,
// and the column of a trailing `// comment`.

// ---------------------------------------------------------------- scanning

/** Index of the closing quote of the string starting at i (a template's backtick included). */
export function skipString(src, i) {
  const q = src[i];
  for (let j = i + 1; j < src.length; j++) {
    const c = src[j];
    if (c === "\\") { j++; continue; }
    if (q === "`" && c === "$" && src[j + 1] === "{") {
      j = matchBracket(src, j + 1);
      continue;
    }
    if (c === q) return j;
  }
  return src.length;
}

/** If a comment starts at i, the index of its last character; else -1. */
function commentEnd(src, i) {
  if (src[i] !== "/") return -1;
  if (src[i + 1] === "/") {
    const n = src.indexOf("\n", i);
    return n < 0 ? src.length - 1 : n - 1;
  }
  if (src[i + 1] === "*") {
    const n = src.indexOf("*/", i + 2);
    return n < 0 ? src.length - 1 : n + 1;
  }
  return -1;
}

/** Index of the bracket closing the one at i ( ( [ { ), skipping strings and comments. */
export function matchBracket(src, i) {
  let depth = 0;
  for (let j = i; j < src.length; j++) {
    const c = src[j];
    const ce = commentEnd(src, j);
    if (ce >= 0) { j = ce; continue; }
    if (c === '"' || c === "'" || c === "`") { j = skipString(src, j); continue; }
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") {
      depth--;
      if (depth === 0) return j;
    }
  }
  return src.length;
}

/** Next index at or after i that isn't whitespace or inside a comment. */
function skipSpace(src, i) {
  for (let j = i; j < src.length; j++) {
    if (/\s/.test(src[j])) continue;
    const ce = commentEnd(src, j);
    if (ce >= 0) { j = ce; continue; }
    return j;
  }
  return src.length;
}

/**
 * End (exclusive) of the expression starting at i: a string, a bracketed
 * value, or anything else up to the next , } ] ) or ; at its own depth.
 */
export function valueEnd(src, i) {
  const c = src[i];
  if (c === '"' || c === "'" || c === "`") {
    const end = skipString(src, i) + 1;
    // A plain string literal, unless it's the start of a longer expression ("a" + b)
    const next = skipSpace(src, end);
    if (/[,}\]);]/.test(src[next] ?? ";") || src[next] === undefined) return end;
  }
  if ((c === "[" || c === "{") && isLiteralEnd(src, matchBracket(src, i) + 1)) return matchBracket(src, i) + 1;
  // Generic expression
  let j = i;
  for (; j < src.length; j++) {
    const d = src[j];
    if (d === "/" && src[j + 1] === "/") break;   // a line comment ends the value
    const ce = commentEnd(src, j);
    if (ce >= 0) { j = ce; continue; }
    if (d === '"' || d === "'" || d === "`") { j = skipString(src, j); continue; }
    if (d === "(" || d === "[" || d === "{") { j = matchBracket(src, j); continue; }
    if (/[,}\]);]/.test(d)) break;
    if (d === "\n") {
      // A newline ends the value unless the expression clearly continues
      const next = skipSpace(src, j);
      if (!/^[.?:+\-*/|&]/.test(src.slice(next, next + 1))) break;
    }
  }
  while (j > i && /\s/.test(src[j - 1])) j--;
  return j;
}

function isLiteralEnd(src, end) {
  const next = skipSpace(src, end);
  return next >= src.length || /[,}\]);]/.test(src[next]);
}

// ---------------------------------------------------------------- structure

/**
 * Entries of the object literal whose { is at `open`:
 * [{ key, keyStart, start, end }] where start/end span the value.
 * Spreads, computed keys and methods are skipped.
 */
export function objectEntries(src, open) {
  const close = matchBracket(src, open);
  const out = [];
  let j = open + 1;
  while (j < close) {
    j = skipSpace(src, j);
    if (j >= close) break;
    if (src[j] === ",") { j++; continue; }
    const keyStart = j;
    let key = null;
    const m = /^(?:(["'])((?:\\.|(?!\1).)*)\1|([A-Za-z_$][\w$]*)|(\d+))\s*:/.exec(src.slice(j, j + 400));
    if (m) {
      key = m[2] ?? m[3] ?? m[4];
      j += m[0].length;
      const start = skipSpace(src, j);
      const end = valueEnd(src, start);
      out.push({ key, keyStart, start, end });
      j = end;
    } else {
      // Something we don't edit (spread, shorthand, method, computed key): skip to the next comma
      j = valueEnd(src, j);
      if (src[j] === "(") j = matchBracket(src, j) + 1;   // method params
      j = skipSpace(src, j);
      if (src[j] === "{") j = matchBracket(src, j) + 1;   // method body
    }
  }
  return { close, entries: out };
}

/** Items of the array literal whose [ is at `open`: [{ start, end }]. */
export function arrayItems(src, open) {
  const close = matchBracket(src, open);
  const out = [];
  let j = open + 1;
  while (j < close) {
    j = skipSpace(src, j);
    if (j >= close) break;
    if (src[j] === ",") { j++; continue; }
    const end = valueEnd(src, j);
    out.push({ start: j, end });
    j = Math.max(end, j + 1);
  }
  return { close, items: out };
}

/** Where the top-level declaration `name` gets its value: { start, end } or null. */
export function findDeclaration(src, name) {
  if (name === "default") {
    const m = /(?:^|[\s;])export\s+default\s+/.exec(src);
    if (!m) return null;
    const start = skipSpace(src, m.index + m[0].length);
    return { start, end: valueEnd(src, start) };
  }
  const re = new RegExp(`(?:^|[\\s;])(?:export\\s+)?(?:const|let|var)\\s+${name.replace(/\$/g, "\\$")}\\s*(?::[^=]+)?=\\s*`, "g");
  for (let m = re.exec(src); m; m = re.exec(src)) {
    if (inCommentOrString(src, m.index + 1)) continue;
    const start = skipSpace(src, m.index + m[0].length);
    return { start, end: valueEnd(src, start) };
  }
  return null;
}

// Whether index i sits in a comment or string (a rough top-down scan)
function inCommentOrString(src, i) {
  for (let j = 0; j < i; j++) {
    const ce = commentEnd(src, j);
    if (ce >= 0) { if (i <= ce) return true; j = ce; continue; }
    const c = src[j];
    if (c === '"' || c === "'" || c === "`") {
      const e = skipString(src, j);
      if (i <= e) return true;
      j = e;
    }
  }
  return false;
}

/**
 * Locate a value by path. Returns
 *   { start, end }                         the value's span, or
 *   { missing: key, object: open }         the last key isn't in its object yet
 * and throws if any earlier part can't be followed.
 */
export function locate(src, path) {
  const [name, ...rest] = path;
  const decl = findDeclaration(src, String(name));
  if (!decl) throw new Error(`Couldn't find a declaration named ${name}.`);
  // A TS tail (`{...} as const`) is part of the span; walking starts at the literal itself
  let span = { start: decl.start, end: decl.end };
  for (let k = 0; k < rest.length; k++) {
    const part = rest[k];
    const c = src[span.start];
    if (c === "{") {
      const { entries } = objectEntries(src, span.start);
      const hit = entries.filter((e) => e.key === String(part));
      if (!hit.length) {
        if (k === rest.length - 1) return { missing: String(part), object: span.start };
        throw new Error(`No key "${part}" at ${pathText(path.slice(0, k + 2))}.`);
      }
      span = hit[hit.length - 1];   // a repeated key: the last one wins, as in JS
    } else if (c === "[") {
      const { items } = arrayItems(src, span.start);
      const item = items[Number(part)];
      if (!item) throw new Error(`No item ${part} at ${pathText(path.slice(0, k + 2))}.`);
      span = item;
    } else {
      throw new Error(`${pathText(path.slice(0, k + 1))} isn't an object or array literal in the source.`);
    }
  }
  return { start: span.start, end: span.end };
}

export const pathText = (path) => path.map((p, i) => (i === 0 ? p : typeof p === "number" || /^\d+$/.test(p) ? `[${p}]` : `.${p}`)).join("");

// ---------------------------------------------------------------- writing

/**
 * A value as JS source, matching `like` (the literal it replaces) where it can.
 * With indent (the line's), an object or array too long for one line is
 * spread over several, one entry a line.
 */
export function serialize(value, like = "", indent = null) {
  if (typeof value === "string") return quoteLike(value, like);
  if (typeof value === "number") return String(Math.round(value * 1e6) / 1e6);
  if (value === null || value === undefined) return "null";
  if (typeof value === "boolean") return String(value);
  const key = (k) => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k));
  const entries = Object.entries(value).filter(([, v]) => v !== undefined);
  const inline = Array.isArray(value)
    ? `[${value.map((v) => serialize(v)).join(", ")}]`
    : entries.length ? `{ ${entries.map(([k, v]) => `${key(k)}: ${serialize(v)}`).join(", ")} }` : "{}";
  if (indent == null || indent.length + inline.length <= 120 || !entries.length) return inline;
  const inner = `${indent}  `;
  const lines = Array.isArray(value)
    ? value.map((v) => `${inner}${serialize(v, "", inner)},`)
    : entries.map(([k, v]) => `${inner}${key(k)}: ${serialize(v, "", inner)},`);
  return `${Array.isArray(value) ? "[" : "{"}\n${lines.join("\n")}\n${indent}${Array.isArray(value) ? "]" : "}"}`;
}

function quoteLike(text, like) {
  let q = /^['"`]/.test(like) ? like[0] : '"';
  // Rich copy holds attribute quotes (href="..."): use the other quote rather than escape them all
  if (q === '"' && text.includes('"') && !text.includes("'")) q = "'";
  else if (q === "'" && text.includes("'") && !text.includes('"')) q = '"';
  let s = text.replace(/\\/g, "\\\\").replace(new RegExp(q, "g"), `\\${q}`);
  if (q === "`") s = s.replace(/\$\{/g, "\\${");
  else s = s.replace(/\n/g, "\\n");
  return q + s + q;
}

/** The JS value of a simple literal in the source, or undefined if it isn't one. */
export function evalLiteral(text) {
  const t = text.trim();
  if (/^(['"])/.test(t)) {
    try { return t[0] === '"' ? JSON.parse(t) : JSON.parse(`"${t.slice(1, -1).replace(/\\'/g, "'").replace(/"/g, '\\"')}"`); } catch { return undefined; }
  }
  if (t.startsWith("`") && !t.includes("${")) return t.slice(1, -1).replace(/\\`/g, "`").replace(/\\\\/g, "\\");
  if (/^-?(\d|\.\d)/.test(t) && Number.isFinite(Number(t))) return Number(t);
  if (t === "true" || t === "false") return t === "true";
  if (t === "null") return null;
  return undefined;
}

/**
 * Set the value at `path`, or delete its key with remove. A key missing from
 * its object is added (on the object's last line). Returns the new source.
 * An array of strings replacing an array is changed item by item, so the rest
 * of it keeps its layout, quotes and comments; base is what the page had there.
 */
export function setValue(src, path, value, { remove = false, base = null } = {}) {
  const at = locate(src, path);
  if (at.missing !== undefined) {
    if (remove) return src;
    return addKey(src, at.object, at.missing, value);
  }
  if (remove) return removeEntry(src, path, at);
  const old = src.slice(at.start, at.end);
  if (old.startsWith("`") && old.includes("${")) {
    throw new Error(`${pathText(path)} is a template literal with placeholders, so it can't be replaced here.`);
  }
  if (old.startsWith("[") && Array.isArray(value) && value.length && value.every((v) => typeof v === "string")) {
    const out = setStrings(src, path, at, value, base);
    if (out != null) return out;
  }
  const lineStart = src.lastIndexOf("\n", at.start - 1) + 1;
  const text = serialize(value, old, src.slice(lineStart).match(/^[ \t]*/)[0]);
  let rest = src.slice(at.end);
  // Keep a trailing comment in its column: "key: 0.6,        // px"
  const gap = rest.match(/^(,?)( +)(?=\/\/)/);
  if (gap) {
    const pad = Math.max(1, gap[2].length + old.length - text.length);
    rest = gap[1] + " ".repeat(pad) + rest.slice(gap[0].length);
  }
  return src.slice(0, at.start) + text + rest;
}

/** Does the array at path still hold these strings? Items that aren't literals can't be told, so they pass. */
export function sameStrings(src, path, strings) {
  const at = locate(src, path);
  if (at.missing !== undefined || src[at.start] !== "[") return false;
  const { items } = arrayItems(src, at.start);
  return items.length === strings.length && items.every((it, i) => {
    const v = evalLiteral(src.slice(it.start, it.end));
    return v === undefined || v === strings[i];
  });
}

// Change an array's strings item by item. Null when it isn't a plain array of strings (it's then rewritten whole).
function setStrings(src, path, at, value, base) {
  const open = at.start;
  const itemsNow = (s) => arrayItems(s, open).items;
  const olds = itemsNow(src).map((it) => src.slice(it.start, it.end));
  if (!olds.length) return null;
  const was = olds.map((t, i) => evalLiteral(t) ?? (base?.length === olds.length ? base[i] : undefined));
  if (was.some((v) => v !== undefined && typeof v !== "string")) return null;
  // Only the items between the unchanged start and end are touched
  let pre = 0, suf = 0;
  while (pre < was.length && pre < value.length && was[pre] === value[pre]) pre++;
  while (suf < was.length - pre && suf < value.length - pre && was[was.length - 1 - suf] === value[value.length - 1 - suf]) suf++;
  const from = olds.length - suf, to = value.length - suf;
  for (let i = pre; i < from; i++) {
    if (evalLiteral(olds[i]) === undefined && value[i] !== was[i]) {
      throw new Error(`${pathText([...path, i])} isn't a plain string in the source, so it can't be replaced here.`);
    }
  }
  const multi = src.slice(open, at.end).includes("\n");
  const like = olds[Math.min(pre, olds.length - 1)];
  let out = src;
  const n = Math.min(from, to);
  for (let i = from - 1; i >= n; i--) out = removeItem(out, open, i);
  for (let i = n - 1; i >= pre; i--) {
    if (value[i] === was[i]) continue;
    const it = itemsNow(out)[i];
    out = out.slice(0, it.start) + quoteLike(value[i], olds[i]) + out.slice(it.end);
  }
  for (let i = n; i < to; i++) out = insertItem(out, open, i, quoteLike(value[i], like));
  // A one-line array that got too long: one item a line
  const end = matchBracket(out, open);
  const lineStart = out.lastIndexOf("\n", open) + 1;
  if (!multi && value.length !== olds.length && end - lineStart > 120) {
    const indent = out.slice(lineStart).match(/^[ \t]*/)[0];
    const lines = itemsNow(out).map((it) => `${indent}  ${out.slice(it.start, it.end)},`);
    out = `${out.slice(0, open)}[${newline(out)}${lines.join(newline(out))}${newline(out)}${indent}${out.slice(end)}`;
  }
  return out;
}

const newline = (src) => (src.includes("\r\n") ? "\r\n" : "\n");

// An array item's place: whether it has its line to itself, and where its comma and line end
function itemLine(src, it) {
  const lineStart = src.lastIndexOf("\n", it.start - 1) + 1;
  const eol = src.indexOf("\n", it.end);
  const rest = src.slice(it.end, eol < 0 ? src.length : eol);
  return {
    own: eol >= 0 && !src.slice(lineStart, it.start).trim() && /^\s*,?\s*(\/\/[^\n]*)?$/.test(rest),
    comma: /^\s*,/.test(rest), lineStart, eol, indent: src.slice(lineStart, it.start),
  };
}

function insertItem(src, open, i, text) {
  const { items } = arrayItems(src, open);
  if (i === 0) {
    const first = items[0], line = itemLine(src, first);
    return `${src.slice(0, first.start)}${text},${line.own ? `${newline(src)}${line.indent}` : " "}${src.slice(first.start)}`;
  }
  const prev = items[i - 1], line = itemLine(src, prev);
  if (!line.own) return `${src.slice(0, prev.end)}, ${text}${src.slice(prev.end)}`;
  const eol = src[line.eol - 1] === "\r" ? line.eol - 1 : line.eol;
  return `${src.slice(0, prev.end)}${line.comma ? "" : ","}${src.slice(prev.end, eol)}${newline(src)}${line.indent}${text}${line.comma ? "," : ""}${src.slice(eol)}`;
}

function removeItem(src, open, i) {
  const { items } = arrayItems(src, open);
  const it = items[i], line = itemLine(src, it);
  if (line.own) return src.slice(0, line.lineStart) + src.slice(line.eol + 1);
  if (i > 0) return src.slice(0, items[i - 1].end) + src.slice(it.end);
  return src.slice(0, it.start) + src.slice(items[1]?.start ?? it.end);
}

function addKey(src, open, key, value) {
  const close = matchBracket(src, open);
  const name = /^[A-Za-z_$][\w$]*$/.test(key) ? key : JSON.stringify(key);
  const inner = src.slice(open + 1, close);
  const body = inner.replace(/\s+$/, "");
  const end = open + 1 + body.length;
  let text = serialize(value);
  if (!inner.includes("\n")) {
    const sep = body.trim() ? (body.endsWith(",") ? " " : ", ") : " ";
    return src.slice(0, end) + `${sep}${name}: ${text} ` + src.slice(close);
  }
  const indent = (inner.match(/\n([ \t]*)\S/) || [, "  "])[1];
  text = serialize(value, "", indent);
  // The last entry needs a comma after it (before its trailing comment, if any)
  let out = src;
  let at = end;
  const lineStart = src.lastIndexOf("\n", end - 1) + 1;
  const line = src.slice(lineStart, end);
  const code = line.slice(0, lineComment(line)).replace(/\s+$/, "");
  if (code.trim() && !/[,{]$/.test(code)) {
    const pos = lineStart + code.length;
    out = src.slice(0, pos) + "," + src.slice(pos);
    at += 1;
  }
  return out.slice(0, at) + `\n${indent}${name}: ${text},` + out.slice(at);
}

// Where a trailing // comment starts in a line of code (its length if none)
function lineComment(line) {
  for (let j = 0; j < line.length; j++) {
    const c = line[j];
    if (c === '"' || c === "'" || c === "`") { j = skipString(line, j); continue; }
    if (c === "/" && line[j + 1] === "/") return j;
  }
  return line.length;
}

function removeEntry(src, path, at) {
  // Find the entry's key start by locating the parent object
  const parent = locate(src, path.slice(0, -1));
  const { entries } = objectEntries(src, parent.start);
  const entry = entries.find((e) => e.start === at.start);
  if (!entry) throw new Error(`Only object keys can be removed (${pathText(path)}).`);
  let a = entry.keyStart, b = entry.end;
  const after = src.slice(b).match(/^[ \t]*,[ \t]*(\/\/[^\n]*)?/);
  // Alone on its line: take the whole line
  const lineStart = src.lastIndexOf("\n", a - 1) + 1;
  const bAfter = b + (after ? after[0].length : 0);
  const lineEnd = src.indexOf("\n", bAfter);
  if (!src.slice(lineStart, a).trim() && !src.slice(bAfter, lineEnd < 0 ? src.length : lineEnd).trim()) {
    return src.slice(0, lineStart) + src.slice(lineEnd < 0 ? src.length : lineEnd + 1);
  }
  // On a line with others: the last entry takes the comma before it, others the comma after
  const isLast = entries.at(-1) === entry;
  if (!isLast && after) b = bAfter;
  else {
    const before = src.slice(0, a).match(/,[ \t]*$/);
    if (before) a -= before[0].length;
    else if (after) b = bAfter;
  }
  return src.slice(0, a) + src.slice(b);
}

// ---------------------------------------------------------------- comments

/**
 * Comments describing values in the file's top-level object literals, by path
 * text ("CONFIG.tracks.width"): the `// comment` after a value on its line,
 * else the `//` lines right above its key. The editor shows them as hints.
 */
export function valueComments(src) {
  return describeValues(src).comments;
}

/**
 * Comments and section headings for the values in the file's top-level object
 * literals. A single short line comment above a key with nothing else to say
 * ("// Scene", "// Terrain") heads a section rather than describing the key:
 * { comments: { path: text }, sections: { path: heading } }.
 */
export function describeValues(src) {
  const out = {};
  const sections = {};
  const declRe = /(?:^|\n)[ \t]*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=\n]+)?=\s*/g;
  const walk = (open, path) => {
    if (src[open] === "{") {
      for (const e of objectEntries(src, open).entries) {
        const p = [...path, e.key];
        const lead = leadingComment(src, e.keyStart);
        const trail = trailingComment(src, e.end);
        if (lead && isHeading(lead)) sections[pathText(p)] = lead.replace(/:$/, "");
        const c = trail ?? (lead && !isHeading(lead) ? lead : null);
        if (c) out[pathText(p)] = c;
        walk(e.start, p);
      }
    } else if (src[open] === "[") {
      arrayItems(src, open).items.forEach((it, i) => walk(it.start, [...path, i]));
    }
  };
  for (let m = declRe.exec(src); m; m = declRe.exec(src)) {
    walk(skipSpace(src, m.index + m[0].length), [m[1]]);
  }
  return { comments: out, sections };
}

// "Scene", "Airports and runways", "Water:" — not "Sun direction, in degrees"
const isHeading = (text) => text.length <= 40 && !/[.,;]/.test(text) && /^[A-Z0-9]/.test(text) && text.split(/\s+/).length <= 5;

function trailingComment(src, end) {
  const m = /^,?[ \t]*\/\/[ \t]*(.+)/.exec(src.slice(end, src.indexOf("\n", end) < 0 ? src.length : src.indexOf("\n", end)));
  return m ? m[1].trim() : null;
}

function leadingComment(src, keyStart) {
  const lines = [];
  let lineStart = src.lastIndexOf("\n", keyStart - 1);
  if (src.slice(lineStart + 1, keyStart).trim()) return null;   // something else before the key on its line
  while (lineStart > 0) {
    const prevStart = src.lastIndexOf("\n", lineStart - 1);
    const line = src.slice(prevStart + 1, lineStart).trim();
    if (!line.startsWith("//")) break;
    lines.unshift(line.replace(/^\/\/\s?/, ""));
    lineStart = prevStart;
  }
  return lines.length ? lines.join(" ") : null;
}
