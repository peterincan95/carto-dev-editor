// Text fields for copy with data in it (src/copy-template.js): each piece of
// data is a locked chip showing its value on the page, and the words around
// it are edited freely.
import { h } from "./ui.js";
import { parseTemplate, sameData } from "./copy-template.js";

const EDGE = "​";   // somewhere for the caret to go beside a chip at either end

const chip = (token, data) => h("span", { class: "ed-data", contenteditable: "false", "data-token": token, title: token }, data?.get(token) ?? token);

/** Turn the data in an editable area's text into chips. data: token -> the text to show */
export function lockData(area, data) {
  const walker = document.createTreeWalker(area, NodeFilter.SHOW_TEXT);
  const nodes = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (!n.parentElement.closest("[data-token]")) nodes.push(n);
  for (const n of nodes) {
    const { tokens, words } = parseTemplate(n.nodeValue);
    if (!tokens.length) continue;
    n.replaceWith(...words.flatMap((w, i) => [w || EDGE, ...(i < tokens.length ? [chip(tokens[i], data)] : [])]));
  }
}

/** An area's content with its chips back as {name} */
export function unlocked(area) {
  const copy = area.cloneNode(true);
  for (const c of copy.querySelectorAll("[data-token]")) c.replaceWith(c.dataset.token);
  const walker = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.nodeValue.includes(EDGE)) n.nodeValue = n.nodeValue.replaceAll(EDGE, "");
  return copy;
}

/** Keep an area's chips: an edit that would change or remove one doesn't happen. Call before other input listeners. */
export function guardData(area) {
  const text = () => unlocked(area).textContent;
  let good = { html: area.innerHTML, text: text() };
  area.addEventListener("beforeinput", (e) => {
    if (e.inputType.startsWith("format")) return;
    for (const t of e.getTargetRanges()) {
      const r = document.createRange();
      r.setStart(t.startContainer, t.startOffset);
      r.setEnd(t.endContainer, t.endOffset);
      for (const c of area.querySelectorAll("[data-token]")) {
        const at = document.createRange();
        at.selectNode(c);
        if (r.compareBoundaryPoints(Range.END_TO_START, at) < 0 && r.compareBoundaryPoints(Range.START_TO_END, at) > 0) return e.preventDefault();
      }
    }
  });
  area.addEventListener("input", () => {
    const now = text();
    if (sameData(now, good.text)) good = { html: area.innerHTML, text: now };
    else area.innerHTML = good.html;
  });
  area.addEventListener("drop", (e) => e.preventDefault());
  return { reset() { good = { html: area.innerHTML, text: text() }; } };
}

/** A plain text field with locked data: an element with a value, like a textarea */
export function dataField(value, data) {
  const area = h("div", { class: "ed-textarea ed-data-field", contenteditable: "true", spellcheck: "true", role: "textbox", "aria-label": "Text" });
  const show = (v) => { area.textContent = v; lockData(area, data); };
  show(value);
  const guard = guardData(area);
  area.addEventListener("beforeinput", (e) => {
    if (e.inputType.startsWith("format") || /^insert(Paragraph|LineBreak)$/.test(e.inputType)) e.preventDefault();
  });
  area.addEventListener("paste", (e) => {
    e.preventDefault();
    document.execCommand("insertText", false, (e.clipboardData?.getData("text/plain") ?? "").replace(/\s+/g, " "));
  });
  Object.defineProperty(area, "value", {
    get: () => unlocked(area).textContent.replace(/ /g, " "),
    set(v) { if (sameData(v, value)) { show(v); guard.reset(); } },
  });
  return area;
}
