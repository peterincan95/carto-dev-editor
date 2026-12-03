// Selector normalisation shared by the page (CSSOM selectorText) and the dev
// server (source text), so both name a rule the same way. The browser rewrites
// some selectors when it parses them; this undoes the differences that matter.
export function normSelector(s) {
  return String(s)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/'/g, '"')
    // [type=checkbox] -> [type="checkbox"], as the browser writes it
    .replace(/\[\s*([\w-]+)\s*([~|^$*]?=)\s*([^\]"\s]+)\s*(\s[is])?\s*\]/g, (_, a, op, v, flag = "") => `[${a}${op}"${v}"${flag}]`)
    // :before -> ::before
    .replace(/(^|[^:]):(before|after|first-line|first-letter)\b/g, "$1::$2")
    .replace(/\s*([,>+~])\s*/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}
