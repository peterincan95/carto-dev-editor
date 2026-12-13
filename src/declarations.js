// Style mode's declaration editor: a rule body as one row per declaration,
// each value in boxes, one box per part (18px 20px is two):
// - a number has arrows: drag them to scrub it (Shift ×10, Alt ×0.1), click
//   ‹ or › to step, or use the up and down keys in the box;
// - a function (calc(), translate(), a gradient) has a box for each part
//   inside it, so its numbers scrub and its colours have swatches too;
// - a colour has its swatch: click it for the colour picker;
// - a keyword has a dropdown of the property's other keywords;
// - a font stack is one box, whose dropdown opens the font picker.
// Every box can be typed in. The + button searches for a property to add.
// Edits go into the body's text in place, so comments and layout are kept.
// Claude's suggestions show as marks (setMarks): a changed or added row is
// highlighted with the old value under it, a removed one stays as a struck
// row, each with buttons to accept or reject it.
import { h, iconButton } from "./ui.js";
import { toHex, formatLike } from "./colors.js";
import { fontStrip } from "./fonts.js";
import {
  parseDeclarations, tokenize, joinTokens, tokenKind, keywordsFor, isFontStack, functionParts, NUMBER,
  numberStep, clampNumber, formatNumber, searchProperties, setDeclValue, removeDecl, addDecl,
} from "./css-values.js";

const fit = (input) => { input.style.width = `${Math.max(2, input.value.length + 1)}ch`; };

// A list of choices under a box, floating over the popup (its scrolling body
// doesn't cut it off); closes on a pick, Escape, a click elsewhere or a scroll
function menu(anchor, choices, current, onPick) {
  const list = h("div", { class: "ed-val-menu", role: "listbox" }, choices.map((c) => h("button", {
    type: "button", class: "ed-val-option", role: "option", "aria-selected": String(c === current),
    onclick: (e) => { e.stopPropagation(); close(); onPick(c); },
  }, c)));
  const root = anchor.getRootNode();
  const away = (e) => { if (!list.contains(e.composedPath()[0])) close(); };
  const key = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
  const scrolled = (e) => { if (!list.contains(e.target)) close(); };
  function close() {
    list.remove();
    root.removeEventListener("pointerdown", away, true);
    root.removeEventListener("scroll", scrolled, true);
    list.removeEventListener("keydown", key);
  }
  anchor.append(list);
  const r = anchor.getBoundingClientRect();
  list.style.left = `${Math.min(r.left, innerWidth - list.offsetWidth - 8)}px`;
  list.style.minWidth = `${r.width}px`;
  const below = innerHeight - r.bottom - 8;
  list.style.top = below >= Math.min(list.offsetHeight, 160) || below > r.top ? `${r.bottom + 2}px` : `${Math.max(8, r.top - 2 - list.offsetHeight)}px`;
  list.style.maxHeight = `${Math.max(120, Math.min(260, below >= r.top ? below : r.top - 10))}px`;
  root.addEventListener("pointerdown", away, true);
  root.addEventListener("scroll", scrolled, true);
  list.addEventListener("keydown", key);
  (list.querySelector('[aria-selected="true"]') ?? list.firstChild)?.focus();
  return { close };
}

/**
 * Boxes for one value. onChange(value) on every edit. Returns { el, below }:
 * below holds the font picker, to go under the row.
 */
export function valueBoxes({ prop, value, onChange, ui, readOnly = false }) {
  const el = h("span", { class: "ed-vals" });
  const below = h("div", { class: "ed-vals-below" });
  let tokens = [];
  const emit = () => { value = joinTokens(tokens); onChange(value); };
  // Each part's t.up() passes its edit on: to the value, or to the function it's in

  // A text box for one part; retype() re-splits the value once typing is done
  function input(t, onInput = () => {}) {
    const inp = h("input", { type: "text", class: "ed-val-input", value: t.text, spellcheck: false, readOnly, "aria-label": `${prop} value` });
    fit(inp);
    inp.addEventListener("input", () => {
      const v = inp.value.replace(/[;{}]/g, "");
      if (v !== inp.value) inp.value = v;
      fit(inp);
      t.text = v;
      onInput();
      t.up();
    });
    // Typing that changed what the part is (a space, a colour typed over a number) draws the boxes again
    inp.addEventListener("change", () => {
      const parts = tokenize(t.text);
      if (parts.length !== 1 || tokenKind(prop, parts[0].text) !== t.kind) render();
    });
    return inp;
  }

  function numberBox(t) {
    const inp = input(t);
    const set = (n) => {
      const m = NUMBER.exec(t.text);
      if (!m) return;
      // Inside a function a number can go below 0 (calc(100% - -4px), translate(-8px))
      t.text = formatNumber(t.inFunction && !/opacity/.test(prop) ? n : clampNumber(prop, n)) + m[2];
      inp.value = t.text;
      fit(inp);
      t.up();
    };
    const parts = () => {
      const m = NUMBER.exec(t.text);
      return m ? { n: parseFloat(m[1]), step: numberStep(prop, m[1], m[2]) } : null;
    };
    const factor = (e) => (e.shiftKey ? 10 : e.altKey ? 0.1 : 1);
    inp.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      const p = parts();
      if (!p) return;
      e.preventDefault();
      set(p.n + (e.key === "ArrowUp" ? 1 : -1) * p.step * factor(e));
    });
    const down = h("span", { class: "ed-scrub-dir", "aria-hidden": "true" }, "◂");
    const up = h("span", { class: "ed-scrub-dir", "aria-hidden": "true" }, "▸");
    const scrub = h("span", { class: "ed-scrub", title: "Drag to change (Shift ×10, Alt ×0.1), or click ◂ ▸ to step" }, down, up);
    if (!readOnly) {
      scrub.addEventListener("pointerdown", (e) => {
        const p = parts();
        if (!p || e.button !== 0) return;
        e.preventDefault();
        scrub.setPointerCapture(e.pointerId);
        const x0 = e.clientX;
        let moved = false;
        const move = (ev) => {
          const dx = ev.clientX - x0;
          if (!moved && Math.abs(dx) < 3) return;
          moved = true;
          scrub.dataset.active = "";
          set(p.n + Math.round(dx / 4) * p.step * factor(ev));
        };
        const end = (ev) => {
          scrub.removeEventListener("pointermove", move);
          scrub.removeEventListener("pointerup", end);
          scrub.removeEventListener("pointercancel", end);
          delete scrub.dataset.active;
          if (moved || ev.type === "pointercancel") return;
          const r = scrub.getBoundingClientRect();
          set(p.n + (ev.clientX < r.left + r.width / 2 ? -1 : 1) * p.step * factor(ev));
        };
        scrub.addEventListener("pointermove", move);
        scrub.addEventListener("pointerup", end);
        scrub.addEventListener("pointercancel", end);
      });
    }
    return h("span", { class: "ed-val", "data-kind": "number" }, inp, scrub);
  }

  function colorBox(t) {
    const picker = h("input", { type: "color", class: "ed-cswatch-input", value: toHex(t.text), tabindex: -1, disabled: readOnly });
    const sw = h("label", { class: "ed-cswatch ed-val-swatch", title: "Pick a colour" }, picker);
    sw.style.setProperty("--c", t.text);
    const inp = input(t, () => {
      if (CSS.supports("color", t.text)) { sw.style.setProperty("--c", t.text); picker.value = toHex(t.text); }
    });
    picker.addEventListener("input", () => {
      t.text = formatLike(t.text, picker.value);
      inp.value = t.text;
      fit(inp);
      sw.style.setProperty("--c", t.text);
      t.up();
    });
    return h("span", { class: "ed-val", "data-kind": "color" }, sw, inp);
  }

  function keywordBox(t) {
    const inp = input(t);
    const box = h("span", { class: "ed-val", "data-kind": "keyword" }, inp);
    const btn = h("button", { type: "button", class: "ed-val-drop", "aria-label": `Choose ${prop}`, title: "Choose a value", disabled: readOnly }, "▾");
    btn.addEventListener("click", () => {
      menu(box, keywordsFor(prop, t.text), t.text, (k) => {
        t.text = k;
        inp.value = k;
        fit(inp);
        t.up();
      });
    });
    box.append(btn);
    return box;
  }

  function fontBox() {
    const t = { text: value, sep: "", kind: "font", up: emit };
    tokens = [t];
    const btn = h("button", { type: "button", class: "ed-val-drop", "aria-label": "Choose fonts", title: "Choose fonts", "aria-expanded": "false", disabled: readOnly }, "▾");
    const fonts = fontStrip({
      ui, whole: true, chips: false, name: prop,
      getText: () => t.text,
      replace: (start, end, text) => {
        t.text = t.text.slice(0, start) + text + t.text.slice(end);
        inp.value = t.text;
        fit(inp);
        t.up();
      },
      onToggle: (open) => btn.setAttribute("aria-expanded", String(open)),
    });
    const inp = input(t, () => fonts.refresh());
    inp.style.fontFamily = t.text;
    inp.addEventListener("input", () => { inp.style.fontFamily = t.text; });
    btn.addEventListener("click", () => fonts.toggle());
    below.replaceChildren(fonts.el);
    return h("span", { class: "ed-val", "data-kind": "font" }, inp, btn);
  }

  function render() {
    below.replaceChildren();
    if (isFontStack(prop, value) && value.trim()) {
      el.replaceChildren(fontBox());
      return;
    }
    tokens = tokenize(value);
    if (!tokens.length) tokens = [{ text: "", sep: "" }];
    el.replaceChildren(...parts(tokens, emit, false));
  }

  // Boxes for a list of parts, each passing its edits to up()
  function parts(list, up, inFunction) {
    return list.map((t) => {
      t.up = up;
      t.inFunction = inFunction;
      t.kind = tokenKind(prop, t.text);
      const box = t.kind === "number" ? numberBox(t)
        : t.kind === "color" ? colorBox(t)
        : t.kind === "function" ? functionBox(t)
        : t.kind === "keyword" && !inFunction ? keywordBox(t)
        : h("span", { class: "ed-val", "data-kind": "text" }, input(t));
      // A comma between parts is shown, as in the CSS
      return t.sep.includes(",") ? [box, h("span", { class: "ed-val-sep" }, ",")] : box;
    }).flat();
  }

  // calc( [100%] [-] [8px] ): the name, a box per part inside, the closing bracket
  function functionBox(t) {
    const { name, inner } = functionParts(t.text);
    const sub = tokenize(inner);
    if (!sub.length) sub.push({ text: "", sep: "" });
    const up = t.up;
    const rejoin = () => { t.text = `${name}(${joinTokens(sub)})`; up(); };
    return h("span", { class: "ed-val ed-val-fn", "data-kind": "function" },
      h("span", { class: "ed-val-fn-name" }, `${name}(`),
      ...parts(sub, rejoin, true),
      h("span", { class: "ed-val-fn-name" }, ")"));
  }
  render();
  return { el, below, focus: () => el.querySelector("input:not([type=color])")?.focus() };
}

/**
 * A rule body as declaration rows. onChange(text) after every edit.
 * el: the element the popup was opened for (new properties start at its
 * computed value). Returns { el, text, setText(text), openSearch() }.
 */
export function declarationEditor({ text, onChange, ui, el: picked = null }) {
  let src = text;
  let marks = new Map();   // property -> { kind: "changed" | "added" | "removed", from, accept(), reject() }
  const list = h("div", { class: "ed-decls" });
  const searchBox = h("div", { class: "ed-prop-search", hidden: true });
  const addBtn = iconButton("plus", "Add a property", () => (searchBox.hidden ? openSearch() : closeSearch()), { class: "ed-icon-btn ed-decl-add" });
  const wrap = h("div", { class: "ed-decl-editor" }, list, h("div", { class: "ed-decl-foot" }, addBtn), searchBox);
  const changed = () => onChange(src);

  function setValue(i, v) {
    src = setDeclValue(src, i, v);
    changed();
  }

  function remove(i) {
    src = removeDecl(src, i);
    changed();
    render();
  }

  // Add a declaration on a line of its own after the last one; returns its index
  function add(name, value) {
    src = addDecl(src, name, value);
    changed();
    render();
    return parseDeclarations(src).length - 1;
  }

  // Accept and reject buttons for a suggested change
  const review = (name, m) => h("span", { class: "ed-suggest-btns" },
    iconButton("check", `Accept the change to ${name}`, () => m.accept(), { class: "ed-icon-btn ed-suggest-ok" }),
    iconButton("x", `Reject the change to ${name}`, () => m.reject(), { class: "ed-icon-btn ed-suggest-no" }));

  function row(d, i) {
    const vb = valueBoxes({ prop: d.name, value: src.slice(d.valueStart, d.valueEnd), onChange: (v) => setValue(i, v), ui });
    const m = marks.get(d.name);
    const line = h("div", { class: "ed-decl", "data-mark": m?.kind ?? null },
      h("span", { class: "ed-decl-name", title: d.name }, d.name),
      h("span", { class: "ed-decl-punct" }, ":"),
      vb.el,
      h("span", { class: "ed-decl-punct" }, ";"),
      m ? review(d.name, m) : iconButton("x", `Remove ${d.name}`, () => remove(i), { class: "ed-icon-btn ed-decl-x" }));
    line.focusValue = vb.focus;
    const was = m?.kind === "changed" ? h("div", { class: "ed-decl-was" }, h("span", { class: "ed-note" }, "was"), h("s", {}, m.from)) : null;
    return [line, was, vb.below];
  }

  // A declaration the suggestion takes out: shown struck until accepted or rejected
  const ghost = (name, m) => h("div", { class: "ed-decl", "data-mark": "removed" },
    h("s", { class: "ed-decl-name" }, name), h("span", { class: "ed-decl-punct" }, ":"),
    h("s", { class: "ed-decl-ghost" }, m.from), review(name, m));

  function render() {
    const decls = parseDeclarations(src);
    const removed = [...marks].filter(([, m]) => m.kind === "removed").map(([n, m]) => ghost(n, m));
    list.replaceChildren(...(decls.length || removed.length ? [...decls.flatMap(row).filter(Boolean), ...removed] : [h("p", { class: "ed-note" }, "No properties yet.")]));
  }

  // ---- adding: search the browser's properties
  function openSearch() {
    const input = h("input", { type: "search", class: "ed-input", placeholder: "Search properties", "aria-label": "Search properties", spellcheck: false });
    const results = h("div", { class: "ed-prop-results", role: "listbox" });
    const set = new Set(parseDeclarations(src).map((d) => d.name));
    const pick = (name) => {
      closeSearch();
      const value = picked && !name.startsWith("--") ? getComputedStyle(picked).getPropertyValue(name).trim() : "";
      const i = add(name, value);
      list.querySelectorAll(".ed-decl")[i]?.focusValue();
    };
    const show = () => {
      const q = input.value.trim();
      const names = searchProperties(q);
      const custom = /^--[\w-]+$/.test(q) && !names.includes(q) ? [q] : [];
      results.replaceChildren(...[...custom, ...names].map((n) => h("button", {
        type: "button", class: "ed-prop-option", role: "option", onclick: () => pick(n),
      }, n, set.has(n) ? h("span", { class: "ed-row-meta" }, "set") : null)),
      ...(custom.length || names.length ? [] : [h("p", { class: "ed-note" }, "No property matches. Type --name for a custom property.")]));
    };
    input.addEventListener("input", show);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); results.querySelector("button")?.click(); }
      if (e.key === "Escape") { e.stopPropagation(); closeSearch(); addBtn.focus(); }
      if (e.key === "ArrowDown") { e.preventDefault(); results.querySelector("button")?.focus(); }
    });
    results.addEventListener("keydown", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      if (e.key === "ArrowDown") { e.preventDefault(); (b.nextElementSibling ?? b).focus(); }
      if (e.key === "ArrowUp") { e.preventDefault(); (b.previousElementSibling ?? input).focus(); }
      if (e.key === "Escape") { e.stopPropagation(); closeSearch(); addBtn.focus(); }
    });
    searchBox.replaceChildren(input, results);
    searchBox.hidden = false;
    addBtn.setAttribute("aria-expanded", "true");
    show();
    input.focus();
  }
  function closeSearch() {
    searchBox.hidden = true;
    searchBox.replaceChildren();
    addBtn.setAttribute("aria-expanded", "false");
  }

  render();
  return {
    el: wrap,
    get text() { return src; },
    setText(t) { src = t; render(); },
    /** Show suggestions: Map(property -> { kind, from, accept(), reject() }) */
    setMarks(m) { marks = m ?? new Map(); render(); },
    openSearch,
  };
}
