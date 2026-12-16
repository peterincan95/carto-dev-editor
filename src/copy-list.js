// Lists of copy: an array of strings in the copy module that the page shows as
// a <ul> or <ol>, one string per <li>. Copy mode edits the whole list as one
// block, so items can be added, removed and reordered.
//
// A list is recognised from the page: the <li>s right inside it read the same
// as the array, in order (other <li>s before or after them are left alone).
//
// The page's own <li>s are never taken out of the list: a framework that made
// them (React) expects to find them when it next renders. Items past the new
// end are hidden, extra ones are clones, and both go once the app has drawn
// the list from the changed array itself.
import { sanitize, plainText, isRich } from "./shared/rich.js";

const RICH = "[data-rich]";
const CLONE = "data-dev-editor-item";     // an <li> added here
const HIDDEN = "data-dev-editor-hidden";  // one of the page's, past the list's new end
const squash = (s) => s.replace(/\s+/g, " ").trim();

/** The text an item shows */
export const itemText = (s) => (isRich(s) ? plainText(s) : squash(s));

const views = new WeakMap();   // list element -> { el, own: the page's <li>s showing the array }

const itemsOf = (el) => [...el.children].filter((c) => c.tagName === "LI");
const shownOf = (el) => itemsOf(el).filter((li) => !li.hasAttribute(HIDDEN));
const reads = (lis, texts) => lis.length === texts.length && lis.every((li, i) => squash(li.textContent) === texts[i]);

/** The list element's view if it shows these strings, else null */
export function listView(el, items) {
  if (!items.length || el.closest("[data-dev-editor]")) return null;
  const texts = items.map(itemText);
  const lis = shownOf(el);
  for (let at = 0; at + texts.length <= lis.length; at++) {
    const run = lis.slice(at, at + texts.length);
    if (!reads(run, texts)) continue;
    const known = views.get(el);
    if (known && known.own.every((li) => li.parentNode === el)) return known;
    const view = { el, own: run, observer: null };
    views.set(el, view);
    return view;
  }
  return null;
}

/** Every list on the page showing these strings */
export const listViews = (items) => [...document.querySelectorAll("ul, ol")].map((el) => listView(el, items)).filter(Boolean);

/** Are the list's items shown as HTML? */
export const isRichList = (view, items) => items.some(isRich)
  || !!view && (!!view.el.closest(RICH) || view.own.some((li) => li.matches(RICH) || li.querySelector(RICH)));

function setItem(li, value) {
  if (squash(li.textContent) === itemText(value) && !isRich(value) && !li.querySelector("strong, em, a, sup, sub")) return;
  const rich = li.matches(RICH) ? li : li.querySelector(RICH) ?? (li.closest(RICH) ? li : null);
  if (rich) { rich.innerHTML = sanitize(value); return; }
  // The one piece of text in the item, so anything beside it (an icon) stays
  const walker = document.createTreeWalker(li, NodeFilter.SHOW_TEXT);
  const texts = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.nodeValue.trim()) texts.push(n);
  if (texts.length === 1 && !isRich(value)) texts[0].nodeValue = value;
  else if (isRich(value)) li.innerHTML = sanitize(value);
  else li.textContent = value;
}

function show(li, on) {
  if (on === !li.hasAttribute(HIDDEN)) return;
  li.toggleAttribute(HIDDEN, !on);
  if (on) li.style.removeProperty("display");
  else li.style.setProperty("display", "none", "important");
  if (!li.getAttribute("style")) li.removeAttribute("style");
}

/** Show these strings as the list's items */
export function setListItems(view, items) {
  const { el, own } = view;
  view.observer?.disconnect();
  const clones = itemsOf(el).filter((li) => li.hasAttribute(CLONE));
  while (clones.length > Math.max(0, items.length - own.length)) clones.pop().remove();
  own.forEach((li, i) => {
    show(li, i < items.length);
    if (i < items.length) setItem(li, items[i]);
  });
  for (let i = own.length; i < items.length; i++) {
    let li = clones[i - own.length];
    if (!li) {
      li = own[0].cloneNode(true);
      for (const n of [li, ...li.querySelectorAll("[id]")]) n.removeAttribute("id");
      li.setAttribute(CLONE, "");
      (clones[i - own.length - 1] ?? own.at(-1)).after(li);
      clones.push(li);
    }
    setItem(li, items[i]);
  }
  if (items.length === own.length) return;
  // Once the app has drawn the changed list itself, the stand-ins go
  const texts = items.map(itemText);
  view.observer = new MutationObserver(() => {
    const real = itemsOf(el).filter((li) => !li.hasAttribute(CLONE));
    if (real.length === own.length && real.every((li, i) => li === own[i])) return;
    view.observer.disconnect();
    views.delete(el);
    if (!texts.length || real.some((_, at) => reads(real.slice(at, at + texts.length), texts))) {
      itemsOf(el).filter((li) => li.hasAttribute(CLONE)).forEach((li) => li.remove());
    }
  });
  view.observer.observe(el, { childList: true });
}

// ---------------------------------------------------------------- the editor's HTML

/** The items as a list's HTML, for the rich editor */
export function listHtml(items, { tag = "ul", rich = false } = {}) {
  const list = document.createElement(tag);
  for (const s of items) {
    const li = document.createElement("li");
    if (rich) li.innerHTML = sanitize(s);
    else li.textContent = s;
    list.append(li);
  }
  return list.outerHTML;
}

/** The items in a list's HTML: one per <li>, nested lists flattened, stray text an item of its own, empty ones dropped */
export function listItems(html, { rich = false } = {}) {
  const tpl = document.createElement("template");
  tpl.innerHTML = sanitize(html);
  const out = [];
  const read = (root) => {
    let buf = document.createElement("div");
    const flush = () => {
      const s = rich ? buf.innerHTML.replace(/&nbsp;/g, " ").replace(/(<br>\s*)+$/, "").trim() : squash(buf.textContent);
      if (squash(buf.textContent)) out.push(s);
      buf = document.createElement("div");
    };
    for (const n of [...root.childNodes]) {
      if (["UL", "OL", "LI", "P"].includes(n.nodeName)) { flush(); read(n); }
      else buf.append(n.nodeName === "BR" && !rich ? " " : n);
    }
    flush();
  };
  read(tpl.content);
  return out;
}
