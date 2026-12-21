// Style mode's Find: which rules a search matches. No DOM here (tested in node).

// Selector parts with states (:hover, ::before...) taken out, to find the elements a rule styles
const STATES = /::?(hover|focus-visible|focus-within|focus|active|visited|link|before|after|placeholder|marker|selection|first-line|first-letter|backdrop|file-selector-button)\b(\([^)]*\))?/g;
export const selectorParts = (selector) =>
  selector.split(/,(?![^(]*\))/).map((p) => p.replace(STATES, "").trim()).filter(Boolean);

// How a rule matches the query: by its selector, else by a declaration ("prop: value"); null if not.
// decls: [[property, value], ...]
export function ruleHit(selector, decls, query) {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  if (selector.toLowerCase().includes(q)) return { by: "selector" };
  for (const [prop, value] of decls) {
    const text = `${prop}: ${value}`;
    if (text.toLowerCase().includes(q)) return { by: "declaration", text };
  }
  return null;
}

// [[property, value], ...] from a declaration block's text, shorthands as written
export const declarationsOf = (text) => text.split(/;(?![^(]*\))/).flatMap((d) => {
  const i = d.indexOf(":");
  return i > 0 ? [[d.slice(0, i).trim(), d.slice(i + 1).trim()]] : [];
});
