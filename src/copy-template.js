// Copy with data in it: a string with {name} placeholders the app fills in
// ("Under {max}%"). The words around the data are copy; the data, with the
// %, ° or currency sign right beside it, isn't, and stays locked.
//
// Also finds a template on the page from the filled-in text ("Under 25%"),
// in one text node or spread over an element's (<b>12</b> jobs), and changes
// its words there.

const TOKEN = /[$€£¥]?(?:\{\{\s*[A-Za-z_]\w*\s*\}\}|\{[A-Za-z_]\w*\})[%‰°]?/g;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A string's words and data: { tokens, words }, words[i] coming before tokens[i] and the last after them all */
export function parseTemplate(s) {
  s = String(s);
  const tokens = s.match(TOKEN) ?? [];
  return { tokens, words: tokens.length ? s.split(TOKEN) : [s] };
}

export const hasData = (s) => parseTemplate(s).tokens.length > 0;

/** Do two strings hold the same data, in the same order? */
export const sameData = (a, b) => parseTemplate(a).tokens.join("\n") === parseTemplate(b).tokens.join("\n");

/** How much of a template is words (0: only data, so any text would match it) */
const weight = (t) => t.words.join("").replace(/\s/g, "").length;

const patterns = new Map();
function patternOf(template) {
  if (patterns.has(template)) return patterns.get(template);
  const t = parseTemplate(template.trim());
  let out = null;
  if (t.tokens.length && weight(t)) {
    const words = t.words.map((w) => w.split(/\s+/).map(escapeRe).join("\\s+"));
    const data = t.tokens.map((tok, i) => {
      const first = t.tokens.indexOf(tok);
      if (first < i) return `(\\${first + 1})`;   // the same data again
      const [pre, post] = tok.split(/\{.*\}/);
      return `(${escapeRe(pre)}\\S(?:[^\\n]*?\\S)??${escapeRe(post)})`;
    });
    out = { ...t, weight: weight(t), re: new RegExp(`^\\s*${words.map((w, i) => w + (data[i] ?? "")).join("")}\\s*$`, "d") };
  }
  patterns.set(template, out);
  return out;
}

/** Where a filled-in text holds each piece of a template's data: [[start, end]], or null if it isn't that template */
export function matchTemplate(template, text) {
  const p = patternOf(template);
  const m = p?.re.exec(text);
  return m ? m.indices.slice(1) : null;
}

/** The template (of these) a text was filled in from, the one with the most words first: { template, spans } or null */
export function findTemplate(templates, text) {
  let best = null, most = 0;
  for (const template of templates) {
    const w = patternOf(template)?.weight ?? 0;
    if (w <= most) continue;
    const spans = matchTemplate(template, text);
    if (spans) { best = { template, spans }; most = w; }
  }
  return best;
}

/** The changes that give a filled-in text a template's words: [[start, end, words]], last first */
export function wordChanges(text, spans, template) {
  const { words } = parseTemplate(template.trim());
  if (words.length !== spans.length + 1) return [];
  const from = text.match(/^\s*/)[0].length, to = text.length - text.match(/\s*$/)[0].length;
  return words.map((w, i) => [i ? spans[i - 1][1] : from, i < spans.length ? spans[i][0] : to, w])
    .filter(([a, b, w]) => text.slice(a, b).replace(/\s+/g, " ") !== w)
    .reverse();
}

/** A filled-in text with another template's words, its data kept */
export function refill(text, spans, template) {
  for (const [a, b, w] of wordChanges(text, spans, template)) text = text.slice(0, a) + w + text.slice(b);
  return text;
}

// ---------------------------------------------------------------- on the page

const textsIn = (el) => {
  const out = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) out.push(n);
  return out;
};

/** A spot for text nodes read as one text, if it's one of the templates: { template, nodes, spans, text } */
function spotIn(nodes, templates) {
  const text = nodes.map((n) => n.nodeValue).join("");
  const hit = findTemplate(templates, text);
  if (!hit) return null;
  // A piece of data is in one element: text that runs over several isn't one
  let at = 0;
  const bounds = nodes.map((n) => [at, (at += n.nodeValue.length)]);
  if (!hit.spans.every(([a, b]) => bounds.some(([s, e]) => a >= s && b <= e))) return null;
  return { ...hit, nodes, text };
}

/** The filled-in template a text node is part of, in the node alone or with what's beside it */
export function spotAt(node, templates) {
  if (!templates.length) return null;
  const own = spotIn([node], templates);
  if (own) return own;
  for (let el = node.parentElement, n = 0; el && el !== document.body && n < 3; el = el.parentElement, n++) {
    if (el.textContent.length > 300) return null;
    const nodes = textsIn(el);
    const spot = nodes.length > 1 ? spotIn(nodes, templates) : null;
    if (spot) return spot;
  }
  return null;
}

/** The spot of a template an element shows (rich copy: the template's text) */
export const spotOf = (el, template) => spotIn(textsIn(el), [template]);

/** What a spot shows for each piece of its data: token -> text */
export const dataOf = (spot) => new Map(parseTemplate(spot.template).tokens.map((t, i) => [t, spot.text.slice(...spot.spans[i])]));

/** Page ranges: a spot's data, or all of it */
export function spotRanges(spot, { whole = false } = {}) {
  const pieces = whole ? [[spot.text.match(/^\s*/)[0].length, spot.text.trimEnd().length]] : spot.spans;
  const place = (at, end) => {
    let s = 0;
    for (const n of spot.nodes) {
      const len = n.nodeValue.length;
      if (end ? at > s && at <= s + len : at >= s && at < s + len) return [n, at - s];
      s += len;
    }
    return [spot.nodes.at(-1), spot.nodes.at(-1).nodeValue.length];
  };
  return pieces.map(([a, b]) => {
    const r = document.createRange();
    r.setStart(...place(a, false));
    r.setEnd(...place(b, true));
    return r;
  });
}

/** Show a template's words at a spot (read before any change there); the data stays. */
export function rewriteSpot(spot, template) {
  const values = spot.nodes.map((n, i) => ({ n, v: n.nodeValue, i }));
  for (const [a, b, words] of wordChanges(spot.text, spot.spans, template)) {
    let at = 0;
    const hits = [];
    for (const x of values) {
      const len = x.v.length, lo = Math.max(a, at) - at, hi = Math.min(b, at + len) - at;
      if (a === b ? a >= at && a <= at + len : lo < hi) hits.push({ x, lo, hi });
      at += len;
    }
    if (a === b) {
      // Words where there were none: in an empty piece of text there, if any
      const hit = hits.find(({ x }) => !x.v) ?? hits[0];
      if (hit) hit.x.v = hit.x.v.slice(0, hit.lo) + words + hit.x.v.slice(hit.lo);
    } else hits.forEach(({ x, lo, hi }, i) => { x.v = x.v.slice(0, lo) + (i ? "" : words) + x.v.slice(hi); });
  }
  for (const { n, v } of values) if (n.nodeValue !== v) n.nodeValue = v;
}
