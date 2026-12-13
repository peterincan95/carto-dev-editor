// Word-level differences between two texts, for Proofread's tracked changes:
// each change is a hunk (deleted words, inserted words) that can be accepted
// or rejected on its own. With html, tags and entities are single tokens, so
// a change never splits one.

const PLAIN = /\s+|[\p{L}\p{N}_'’-]+|[^\s\p{L}\p{N}]/gu;
const HTML = /<[^>]*>|&[#\w]+;|\s+|[\p{L}\p{N}_'’-]+|[^\s\p{L}\p{N}]/gu;

/** The text as tokens: words, runs of white space, single punctuation (and tags, with html) */
export const tokenizeText = (text, html = false) => text.match(html ? HTML : PLAIN) ?? [];

// Longest common subsequence of two token lists, as ops: ["=", t] | ["-", t] | ["+", t]
function lcsOps(a, b) {
  const n = a.length, m = b.length;
  if (n * m > 4e6) return [...a.map((t) => ["-", t]), ...b.map((t) => ["+", t])];   // too long to compare: one change
  const w = m + 1;
  const len = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      len[i * w + j] = a[i] === b[j] ? len[(i + 1) * w + j + 1] + 1 : Math.max(len[(i + 1) * w + j], len[i * w + j + 1]);
    }
  }
  const ops = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { ops.push(["=", a[i]]); i++; j++; }
    else if (len[(i + 1) * w + j] >= len[i * w + j + 1]) ops.push(["-", a[i++]]);
    else ops.push(["+", b[j++]]);
  }
  while (i < n) ops.push(["-", a[i++]]);
  while (j < m) ops.push(["+", b[j++]]);
  return ops;
}

/**
 * The differences between two texts: a list of parts, each either
 * { text } (unchanged) or { id, del, ins, delTokens, insTokens } (a change).
 * Changes separated only by a space are one change ("a quick" -> "the fast").
 */
export function diffText(before, after, { html = false } = {}) {
  const a = tokenizeText(before, html), b = tokenizeText(after, html);
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const ops = [
    ...a.slice(0, pre).map((t) => ["=", t]),
    ...lcsOps(a.slice(pre, a.length - suf), b.slice(pre, b.length - suf)),
    ...a.slice(a.length - suf).map((t) => ["=", t]),
  ];

  // Runs of ops: equal text, or a change
  const runs = [];
  for (const [op, t] of ops) {
    const last = runs.at(-1);
    if (op === "=") {
      if (last && "text" in last) last.text += t;
      else runs.push({ text: t, tokens: [t] });
      if (last && "text" in last) last.tokens.push(t);
    } else {
      const ch = last && !("text" in last) ? last : (runs.push({ delTokens: [], insTokens: [] }), runs.at(-1));
      (op === "-" ? ch.delTokens : ch.insTokens).push(t);
    }
  }
  // Merge changes that only white space separates
  const merged = [];
  for (let k = 0; k < runs.length; k++) {
    const r = runs[k];
    const prev = merged.at(-1), next = runs[k + 1];
    if ("text" in r && /^\s+$/.test(r.text) && prev && !("text" in prev) && next && !("text" in next)) {
      prev.delTokens.push(r.text, ...next.delTokens);
      prev.insTokens.push(r.text, ...next.insTokens);
      k++;
      continue;
    }
    if (!("text" in r) && prev && !("text" in prev)) {
      prev.delTokens.push(...r.delTokens);
      prev.insTokens.push(...r.insTokens);
      continue;
    }
    merged.push(r);
  }
  let id = 0;
  return merged.map((r) => ("text" in r
    ? { text: r.text }
    : { id: id++, del: r.delTokens.join(""), ins: r.insTokens.join(""), delTokens: r.delTokens, insTokens: r.insTokens }));
}

/** The text with each change taken (keep(id) true: its inserted words) or not (its deleted words) */
export const composeText = (parts, keep) => parts.map((p) => ("text" in p ? p.text : keep(p.id) ? p.ins : p.del)).join("");
