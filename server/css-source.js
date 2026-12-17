// Finding and rewriting style rules in a stylesheet's source text.
//
// A rule is identified by its selector (normalised: comments, spacing and
// quote style don't matter) and which occurrence of that selector it is, in
// source order, counting rules inside @media/@supports too. That's the same
// way the browser's CSSOM lists them, so the page and the file agree.
import { normSelector } from "../src/shared/selector.js";

/** Style rules in source order: [{ selector, selStart, bodyStart, bodyEnd, indent }] */
export function cssRules(src) {
  const rules = [];
  const stack = [];
  let prelude = 0;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      if (end < 0) break;
      i = end + 1;
      continue;
    }
    if (c === '"' || c === "'") { i = skipString(src, i); continue; }
    if (c === "{") {
      const head = src.slice(prelude, i);
      const selStart = prelude + firstCode(head);
      const indent = src.slice(src.lastIndexOf("\n", selStart - 1) + 1, selStart).match(/^[ \t]*/)[0];
      stack.push({ head, isAt: head.replace(/\/\*[\s\S]*?\*\//g, "").trim().startsWith("@"), selStart, start: i + 1, indent });
      prelude = i + 1;
    } else if (c === "}") {
      const open = stack.pop();
      if (open && !open.isAt && !stack.some((s) => !s.isAt)) {
        rules.push({ selector: normSelector(open.head), selStart: open.selStart, bodyStart: open.start, bodyEnd: i, indent: open.indent });
      }
      prelude = i + 1;
    } else if (c === ";" && (!stack.length || stack[stack.length - 1].isAt)) {
      prelude = i + 1;   // e.g. @import ...;
    }
  }
  return rules.sort((a, b) => a.bodyStart - b.bodyStart);
}

// Offset of the first character in `head` that isn't whitespace or a comment
function firstCode(head) {
  let j = 0;
  for (;;) {
    while (j < head.length && /\s/.test(head[j])) j++;
    if (head.startsWith("/*", j)) {
      const e = head.indexOf("*/", j + 2);
      if (e < 0) return head.length;
      j = e + 2;
    } else return j;
  }
}

function skipString(src, i) {
  const q = src[i];
  for (let j = i + 1; j < src.length; j++) {
    if (src[j] === "\\") { j++; continue; }
    if (src[j] === q || src[j] === "\n") return j;
  }
  return src.length;
}

export { normSelector };

export function findRule(rules, selector, occurrence = 0) {
  const want = normSelector(selector);
  return rules.filter((r) => r.selector === want)[occurrence] ?? null;
}

/** A rule body without its common indent and surrounding blank lines. */
export function dedent(body) {
  const lines = body.replace(/^\s*\n/, "").replace(/\s+$/, "").split(/\r?\n/);
  const pad = Math.min(...lines.filter((l) => l.trim()).map((l) => l.match(/^\s*/)[0].length));
  return lines.map((l) => l.slice(Number.isFinite(pad) ? pad : 0)).join("\n");
}

/** Bodies compare equal when they differ only in indentation and blank lines. */
export const sameBody = (a, b) => {
  const n = (s) => String(s).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).join("\n");
  return n(a) === n(b);
};

/** The rule's body in the file, dedented, or null. */
export function readBody(src, selector, occurrence) {
  const rule = findRule(cssRules(src), selector, occurrence);
  return rule ? dedent(src.slice(rule.bodyStart, rule.bodyEnd)) : null;
}

/**
 * Set a rule's body. With add, a rule that isn't in the file is appended at
 * its end; with remove, the rule is deleted. Returns the new source.
 */
export function setRule(src, { selector, occurrence = 0, body, add = false, remove = false }) {
  const rule = findRule(cssRules(src), selector, occurrence);
  if (remove) {
    if (!rule) return src;
    let a = rule.selStart, b = rule.bodyEnd + 1;
    const lineStart = src.lastIndexOf("\n", a - 1) + 1;
    if (!src.slice(lineStart, a).trim()) a = lineStart;
    const after = src.slice(b).match(/^[ \t]*\r?\n/);
    if (after) b += after[0].length;
    // The last rule in the file: end the file right after what was before it
    if (!src.slice(b).trim()) return src.slice(0, a).replace(/\s*$/, "\n");
    // Drop one blank line left behind between rules
    if (/\n\s*\n$/.test(src.slice(0, a)) && /^\s*\n/.test(src.slice(b))) b += src.slice(b).match(/^[ \t]*\r?\n/)[0].length;
    return src.slice(0, a) + src.slice(b);
  }
  const lines = (indent) => String(body).replace(/\s+$/, "").split(/\r?\n/).map((l) => (l.trim() ? indent + l : ""));
  if (!rule) {
    if (!add) throw new Error(`Couldn't find "${selector}" in the file.`);
    const text = `${src.replace(/\s*$/, "")}\n\n${normSelector(selector)} {\n${lines("  ").join("\n")}\n}\n`;
    return text.replace(/^\n+/, "");
  }
  // A rule written on one line stays on one, unless its new body has several
  if (!/\n/.test(src.slice(rule.bodyStart, rule.bodyEnd)) && !/\n/.test(String(body).trim())) {
    return `${src.slice(0, rule.bodyStart)} ${String(body).trim()} ${src.slice(rule.bodyEnd)}`;
  }
  const indent = rule.indent + "  ";
  const newBody = `\n${lines(indent).join("\n")}\n${rule.indent}`;
  return src.slice(0, rule.bodyStart) + newBody + src.slice(rule.bodyEnd);
}
