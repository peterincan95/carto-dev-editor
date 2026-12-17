// The rich text field Copy mode uses for strings the app renders as HTML
// (elements marked data-rich, see src/shared/rich.js): bold, italic,
// superscript, subscript, links, bullet and numbered lists, paragraphs (Enter)
// and line breaks (Shift+Enter), clear formatting, and an HTML source view.
// The value is sanitized to the allowed tags; a single paragraph is unwrapped
// so a one-line string stays inline.
//
// With list ("ul" or "ol") the field holds one list and nothing else: Enter
// adds an item, Backspace in an empty one removes it. With plain too, its
// items are plain text, so there's no toolbar.
//
// Data in the text ({name}) is a locked chip; data says what each one shows.
import { h } from "./ui.js";
import { hasData, sameData } from "./copy-template.js";
import { lockData, unlocked, guardData } from "./data-field.js";
import { sanitize } from "./shared/rich.js";
import { listHtml, listItems } from "./copy-list.js";

// Tidy what contenteditable produces
function tidy(html) {
  let s = sanitize(html)
    .replace(/&nbsp;| /g, " ")
    .replace(/<p>\s*(<br>)?\s*<\/p>/g, "")      // empty paragraphs
    .replace(/(<br>\s*)+(<\/(p|li)>|$)/g, "$2")  // trailing line breaks
    .trim();
  const one = s.match(/^<p>([\s\S]*)<\/p>$/);
  if (one && !/<\/?p>/.test(one[1])) s = one[1].trim();   // one paragraph: inline
  return s;
}

const TOOLS = [
  { cmd: "bold", label: "B", title: "Bold (Ctrl+B)", style: "font-weight:700" },
  { cmd: "italic", label: "I", title: "Italic (Ctrl+I)", style: "font-style:italic" },
  { cmd: "superscript", label: "x²", title: "Superscript" },
  { cmd: "subscript", label: "x₂", title: "Subscript" },
  { sep: true },
  { cmd: "link", label: "Link", title: "Link (Ctrl+K)" },
  { sep: true },
  { cmd: "insertUnorderedList", label: "• List", title: "Bullet list" },
  { cmd: "insertOrderedList", label: "1. List", title: "Numbered list" },
  { cmd: "removeFormat", label: "Clear", title: "Clear formatting (links stay)" },
  { sep: true },
  { cmd: "source", label: "HTML", title: "Edit the HTML" },
];

/** A rich text field: { el, value(), setValue(html), focus() }. onInput(value) fires as it changes. */
export function richEditor(html, { onInput = () => {}, list = null, plain = false, data = null } = {}) {
  const area = h("div", { class: "ed-rich", contenteditable: "true", spellcheck: "true", role: "textbox", "aria-multiline": "true", "aria-label": "Text" });
  const locks = hasData(html);
  const show = (html) => { area.innerHTML = sanitize(html); if (locks) lockData(area, data); guard?.reset(); };
  const inside = () => (locks ? unlocked(area).innerHTML : area.innerHTML);
  let guard = null;
  show(html);
  if (locks) guard = guardData(area);
  const source = h("textarea", { class: "ed-textarea ed-rich-source", spellcheck: false, hidden: true, "aria-label": "HTML" });
  const linkInput = h("input", { class: "ed-input", type: "url", placeholder: "https://", "aria-label": "Link address" });
  const linkRow = h("div", { class: "ed-rich-link", hidden: true }, linkInput,
    h("button", { type: "button", class: "ed-btn", onclick: () => applyLink() }, "Set"),
    h("button", { type: "button", class: "ed-btn", onclick: () => removeLink() }, "Remove"));
  let saved = null;   // the selection while the link row has focus
  let showingSource = false;

  const root = () => area.getRootNode();
  const selection = () => root().getSelection?.() ?? document.getSelection();
  const fire = () => onInput(value());
  const inArea = (node) => node && area.contains(node);
  function currentRange() {
    const sel = selection();
    return sel?.rangeCount && inArea(sel.getRangeAt(0).commonAncestorContainer) ? sel.getRangeAt(0) : null;
  }
  function restore() {
    if (!saved) return;
    area.focus();
    const sel = selection();
    sel.removeAllRanges();
    sel.addRange(saved);
  }
  const linkAt = (range) => {
    let n = range?.commonAncestorContainer;
    if (n?.nodeType === Node.TEXT_NODE) n = n.parentElement;
    const a = n?.closest?.("a");
    return a && area.contains(a) ? a : null;
  };

  function openLink() {
    saved = currentRange()?.cloneRange() ?? null;
    if (!saved) { area.focus(); return; }
    linkInput.value = linkAt(saved)?.getAttribute("href") ?? "";
    linkRow.hidden = false;
    linkInput.focus();
    linkInput.select();
  }
  function applyLink() {
    const url = linkInput.value.trim();
    linkRow.hidden = true;
    if (!url) return removeLink();
    const a = linkAt(saved);
    if (a && saved.collapsed) a.setAttribute("href", url);
    else if (!saved.collapsed) { restore(); document.execCommand("createLink", false, url); }
    else if (a) a.setAttribute("href", url);
    area.focus();
    fire();
  }
  function removeLink() {
    linkRow.hidden = true;
    const a = linkAt(saved);
    if (a) a.replaceWith(...a.childNodes);
    else { restore(); document.execCommand("unlink"); }
    area.focus();
    fire();
  }

  function toggleSource() {
    showingSource = !showingSource;
    if (showingSource) source.value = tidy(inside());
    else show(source.value);
    source.hidden = !showingSource;
    area.hidden = showingSource;
    buttons.forEach((b) => { if (b.dataset.cmd !== "source") b.disabled = showingSource; });
    (showingSource ? source : area).focus();
    syncState();
  }

  function run(cmd) {
    if (cmd === "source") return toggleSource();
    if (cmd === "link") return openLink();
    area.focus();
    document.execCommand(cmd, false, null);
    syncState();
    fire();
  }

  const buttons = [];
  const bar = h("div", { class: "ed-rich-bar", role: "toolbar", "aria-label": "Formatting", hidden: plain || null }, TOOLS.filter((t) => !list || !/List$/.test(t.cmd ?? "")).map((t) => {
    if (t.sep) return h("span", { class: "ed-rich-sep" });
    const b = h("button", { type: "button", class: "ed-rich-btn", title: t.title, "aria-label": t.title, "data-cmd": t.cmd, style: t.style ?? null }, t.label);
    b.addEventListener("mousedown", (e) => e.preventDefault());   // keep the text selection
    b.addEventListener("click", () => run(t.cmd));
    buttons.push(b);
    return b;
  }));

  // Pressed state of the toolbar for the selection
  function syncState() {
    for (const b of buttons) {
      const cmd = b.dataset.cmd;
      let on = false;
      if (cmd === "source") on = showingSource;
      else if (cmd === "link") on = !!linkAt(currentRange());
      else if (!["removeFormat"].includes(cmd)) { try { on = document.queryCommandState(cmd); } catch { on = false; } }
      b.setAttribute("aria-pressed", String(!!on && (cmd === "source" || !!currentRange())));
    }
  }
  const onSelection = () => { if (area.isConnected) syncState(); else document.removeEventListener("selectionchange", onSelection); };
  document.addEventListener("selectionchange", onSelection);

  area.addEventListener("focus", () => { try { document.execCommand("defaultParagraphSeparator", false, "p"); } catch { /* older browsers */ } });
  // ---- List fields: keep the caret's text inside the list
  const itemAt = () => {
    let n = currentRange()?.startContainer;
    if (n?.nodeType === Node.TEXT_NODE) n = n.parentElement;
    const li = n?.closest?.("li");
    return li && area.contains(li) ? li : null;
  };
  function caretAt(node, end) {
    const r = document.createRange();
    r.selectNodeContents(node);
    r.collapse(!end);
    const sel = selection();
    sel.removeAllRanges();
    sel.addRange(r);
  }
  function listKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const range = currentRange(), li = itemAt();
    if (!li || !range.collapsed) return;
    const empty = !li.textContent.trim();
    if (e.key === "Enter" && e.shiftKey) { if (plain) e.preventDefault(); }
    else if (e.key === "Enter") { if (empty) e.preventDefault(); }   // would leave the list
    else if (e.key === "Backspace") {
      const before = range.cloneRange();
      before.setStart(li, 0);
      if (before.toString() || before.cloneContents().querySelector("br")) return;
      const prev = li.previousElementSibling, next = li.nextElementSibling;
      e.preventDefault();
      if (empty && (prev || next)) { li.remove(); caretAt(prev ?? next, !!prev); fire(); }
      else if (prev) {
        // Join the item above
        const r = document.createRange();
        if (!prev.textContent.trim()) prev.replaceChildren();
        r.selectNodeContents(prev);
        r.collapse(false);
        const node = r.startContainer, at = r.startOffset;
        prev.append(...li.childNodes);
        li.remove();
        r.setStart(node, at);
        r.collapse(true);
        selection().removeAllRanges();
        selection().addRange(r);
        fire();
      }
    }
  }
  // Text typed after everything was deleted goes back into an item
  function keepList() {
    const one = area.children.length === 1 && area.firstElementChild.matches("ul, ol") && area.childNodes.length === 1;
    if (one && area.querySelector("li")) return;
    const items = listItems(area.innerHTML, { rich: !plain });
    area.innerHTML = listHtml(items.length ? items : [""], { tag: list, rich: !plain });
    caretAt(area.querySelector("li:last-child"), true);
  }
  if (list) {
    if (!area.querySelector("li")) area.innerHTML = listHtml([""], { tag: list });
    area.addEventListener("keydown", listKey);
    area.addEventListener("input", keepList);
    if (plain) area.addEventListener("beforeinput", (e) => { if (e.inputType.startsWith("format")) e.preventDefault(); });
  }

  area.addEventListener("input", fire);
  area.addEventListener("keydown", (e) => {
    if (!plain && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); openLink(); }
  });
  // Pasting keeps the allowed formatting only
  area.addEventListener("paste", (e) => {
    const html = e.clipboardData?.getData("text/html");
    const text = e.clipboardData?.getData("text/plain") ?? "";
    e.preventDefault();
    if (html && !plain) document.execCommand("insertHTML", false, sanitize(html));
    else document.execCommand("insertText", false, text);
  });
  let goodSource = null;   // the HTML with all its data still there
  source.addEventListener("focus", () => { goodSource = source.value; });
  source.addEventListener("input", () => {
    if (locks && !sameData(source.value, html)) source.value = goodSource;
    goodSource = source.value;
    fire();
  });
  linkInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); applyLink(); }
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); linkRow.hidden = true; restore(); }
  });

  function value() {
    const html = showingSource ? source.value : inside();
    return list ? listHtml(listItems(html, { rich: !plain }), { tag: list, rich: !plain }) : tidy(html);
  }

  return {
    el: h("div", { class: "ed-rich-wrap" }, bar, linkRow, area, source),
    plain,
    value,
    setValue(v) {
      if (locks && !sameData(v, html)) return;
      show(v);
      if (showingSource) source.value = tidy(inside());
      fire();
    },
    focus: () => area.focus(),
  };
}
