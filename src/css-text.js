// A rule body as text: laid out as in a stylesheet, and split into the parts
// an editor colours.
import { skipTo } from "./css-values.js";

// Are the quotes, comments and braces all closed? (Not while something is half typed)
function isWhole(text) {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "/" && text[i + 1] === "*") {
      i = text.indexOf("*/", i + 2) + 1;
      if (i === 0) return false;
    } else if (c === '"' || c === "'") {
      for (i++; i < text.length && text[i] !== c; i++) if (text[i] === "\\") i++;
      if (i >= text.length) return false;
    } else if (c === "{" || c === "(") depth++;
    else if ((c === "}" || c === ")") && --depth < 0) return false;
  }
  return depth === 0;
}

/**
 * The body with one declaration a line, "name: value;", and nested rules
 * indented. Comments, blank lines (one at a time) and line breaks inside
 * values stay. Text that isn't whole comes back as it is.
 */
export function formatCss(text) {
  text = String(text).replace(/\r\n/g, "\n");
  if (!isWhole(text)) return text;
  const lines = [];
  let depth = 0, i = 0, opened = true;   // opened: nothing yet in this block
  const pad = () => "  ".repeat(depth);
  while (i < text.length) {
    const gap = text.slice(i).match(/^\s*/)[0];
    i += gap.length;
    if (i >= text.length) break;
    const breaks = gap.split("\n").length - 1;
    const add = (line) => {
      if (breaks > 1 && !opened) lines.push("");
      lines.push(line);
      opened = false;
    };
    if (text.startsWith("/*", i)) {
      const end = text.indexOf("*/", i + 2) + 2;
      const comment = text.slice(i, end);
      if (!breaks && lines.length) lines[lines.length - 1] += ` ${comment}`;   // after something on its line
      else add(pad() + comment);
      i = end;
    } else if (text[i] === "}") {
      depth--;
      lines.push(`${pad()}}`);
      opened = false;
      i++;
    } else if (text[i] === ";") i++;
    else {
      const at = skipTo(text, i, text.length, ";{}");
      const end = at < 0 ? text.length : at;
      const part = text.slice(i, end).trim();
      if (text[end] === "{") {
        add(`${pad()}${part.replace(/\s+/g, " ")} {`);
        depth++;
        opened = true;
        i = end + 1;
      } else {
        const decl = part.match(/^(--[\w-]+|-?[a-zA-Z][\w-]*)\s*:([\s\S]*)$/);
        const [first, ...more] = (decl ? `${decl[1]}:${/^[ \t]*\n/.test(decl[2]) ? decl[2] : ` ${decl[2].trim()}`}`.trim() : part).split("\n");
        const closed = decl || text[end] === ";" ? ";" : "";
        add([pad() + first.trimEnd(), ...more.map((l) => (l.trim() ? `${pad()}  ${l.trim()}` : ""))].join("\n") + closed);
        i = text[end] === ";" ? end + 1 : end;
      }
    }
  }
  return lines.join("\n");
}

const VALUE = /(\/\*[\s\S]*?(?:\*\/|$))|("(?:\\[\s\S]|[^"\\])*"?|'(?:\\[\s\S]|[^'\\])*'?)|(!\s*important\b)|(--[\w-]+)|(#[\da-fA-F]{3,8}\b)|([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:%|[a-zA-Z]+)?)|(-?[a-zA-Z_][\w-]*)(?=\()|(-?[a-zA-Z_][\w-]*)/g;
const VALUE_KINDS = ["comment", "string", "important", "var", "value", "number", "func", "value"];

/** The text as [kind, text] parts (kind null: punctuation and spaces), which join back into it */
export function cssTokens(text) {
  const out = [];
  const push = (kind, s) => { if (s) out.push([kind, s]); };
  const pieces = (s, re, kinds, rest = null) => {
    let last = 0;
    for (const m of s.matchAll(re)) {
      push(rest, s.slice(last, m.index));
      push(kinds[m.slice(1).findIndex((g) => g !== undefined)], m[0]);
      last = m.index + m[0].length;
    }
    push(rest, s.slice(last));
  };
  let i = 0;
  while (i < text.length) {
    const lead = text.slice(i).match(/^[\s;{}]+/)?.[0];
    if (lead) { push(null, lead); i += lead.length; continue; }
    if (text.startsWith("/*", i)) {
      const e = text.indexOf("*/", i + 2);
      const end = e < 0 ? text.length : e + 2;
      push("comment", text.slice(i, end));
      i = end;
      continue;
    }
    const at = skipTo(text, i, text.length, ";{}");
    const end = at < 0 ? text.length : at;
    const part = text.slice(i, end);
    const name = part.match(/^(--[\w-]+|-?[a-zA-Z][\w-]*)(\s*:)?/);
    if (text[end] === "{") pieces(part, /(\/\*[\s\S]*?\*\/)|(@[\w-]+)/g, ["comment", "at"], "selector");
    else if (name) {
      push(name[1].startsWith("--") ? "var" : "prop", name[1]);
      push(null, name[2]);
      pieces(part.slice(name[0].length), VALUE, VALUE_KINDS);
    } else push(null, part);
    i = end;
  }
  return out;
}
