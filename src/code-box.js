// A text box for CSS with its syntax coloured. A textarea can't colour parts of
// its text, so its own text is clear and a coloured copy sits right under it;
// the copy also gives the box its height.
import { h } from "./ui.js";
import { cssTokens } from "./css-text.js";

/** { el, area, set(text) } */
export function codeBox({ label = "CSS", readOnly = false } = {}) {
  const paint = h("pre", { "aria-hidden": "true" });
  const area = h("textarea", { spellcheck: "false", autocapitalize: "off", autocomplete: "off", rows: 1, readOnly, "aria-label": label });
  const show = () => paint.replaceChildren(
    ...cssTokens(area.value).map(([kind, text]) => (kind ? h("span", { class: `ed-tok-${kind}` }, text) : document.createTextNode(text))),
    "\n");   // a last, empty line shows too
  area.addEventListener("input", show);
  return {
    el: h("div", { class: "ed-code" }, paint, area),
    area,
    set(text) { if (area.value !== text) area.value = text; show(); },
  };
}
