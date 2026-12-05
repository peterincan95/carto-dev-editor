// Copied from carto-dev-editor (src/shared/rich.js). Rich copy: strings in the copy module that hold a little HTML (bold,
// italic, links, line breaks, paragraphs, lists, superscript, subscript).
// Apps copy this file into their own src, like resolve.js (no dependencies),
// and render a rich string with setRich:
//
//   <p class="intro" data-copy="intro" data-rich></p>
//   for (const el of document.querySelectorAll("[data-copy]")) {
//     const value = get(el.dataset.copy);
//     if (el.hasAttribute("data-rich")) setRich(el, value); else el.textContent = value;
//   }
//
// setRich keeps only the tags below (others are unwrapped to their text) and
// marks the element data-rich, which tells the dev editor's Copy mode to give
// that string the rich editor. A string with paragraphs or lists belongs in a
// block element that can hold them (a div, not a p).

/** Allowed tags and their allowed attributes. b and i become strong and em. */
export const RICH_TAGS = {
  strong: [], em: [], a: ["href", "title"], br: [], p: [], ul: [], ol: [], li: [], sup: [], sub: [],
};
const RENAME = { b: "strong", i: "em" };
const DROP = new Set(["script", "style", "template", "iframe", "object", "embed", "svg", "math", "noscript"]);
const SAFE_URL = /^(https?:|mailto:|tel:|#|\/|\.{0,2}\/|[^:]*$)/i;

/** The HTML with only the allowed tags and attributes */
export function sanitize(html) {
  const tpl = document.createElement("template");
  tpl.innerHTML = String(html ?? "");
  const clean = (node) => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === Node.TEXT_NODE) continue;
      if (child.nodeType !== Node.ELEMENT_NODE) { child.remove(); continue; }
      let tag = child.tagName.toLowerCase();
      if (DROP.has(tag)) { child.remove(); continue; }   // contents aren't text
      tag = RENAME[tag] ?? tag;
      clean(child);
      if (!(tag in RICH_TAGS)) {
        child.replaceWith(...child.childNodes);   // unwrap: keep the text
        continue;
      }
      let el = child;
      if (child.tagName.toLowerCase() !== tag) {   // b -> strong, i -> em
        el = document.createElement(tag);
        el.append(...child.childNodes);
        child.replaceWith(el);
      }
      for (const attr of [...el.attributes]) {
        const ok = RICH_TAGS[tag].includes(attr.name) && !(attr.name === "href" && !SAFE_URL.test(attr.value.trim()));
        if (!ok) el.removeAttribute(attr.name);
      }
    }
  };
  clean(tpl.content);
  return tpl.innerHTML;
}

/** Show a rich string in an element */
export function setRich(el, html) {
  el.innerHTML = sanitize(html);
  el.setAttribute("data-rich", "");
}

/** The text a rich string shows, whitespace collapsed */
export function plainText(html) {
  const tpl = document.createElement("template");
  tpl.innerHTML = String(html ?? "");
  return (tpl.content.textContent ?? "").replace(/\s+/g, " ").trim();
}

/** Does a string hold any markup? */
export const isRich = (s) => /<\/?[a-z][^>]*>/i.test(String(s ?? ""));
