// Copy mode: edit the app's copy, the strings in its copy modules (the
// plugin's `copy` option, e.g. src/strings.js).
//
// Click a piece of text, or an element whose title, aria-label, placeholder
// or alt is copy, to edit it. Text that isn't one of the copy strings comes
// from data or code: it's greyed out while the mode is on, and can't be edited.
// "All copy" lists every string, including ones not on screen right now
// (errors, notices, tooltips, the page title).
//
// Rich copy: an element the app marks data-rich (src/shared/rich.js) shows a
// string as HTML. Clicking it opens the rich editor (bold, italic, links,
// lists, superscript...), and the string is saved with its markup. Other
// strings stay plain text.
//
// Edits change the string in the module's own object, so text the app builds
// later uses the new value, and every place on the page showing the old text.
// Saving writes the string literal in the file by its path (STRINGS.legend.title).
import { h, icon } from "../ui.js";
import { sanitize, plainText, isRich } from "../shared/rich.js";
import { richEditor } from "../rich-editor.js";

const ATTRS = ["title", "aria-label", "placeholder", "alt", "aria-description"];
const DATA_HIGHLIGHT = "dev-editor-data";
const clip = (s, n = 32) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const squash = (s) => s.replace(/\s+/g, " ").trim();
const RICH = "[data-rich]";
const pathText = (path) => path.map((p, i) => (i === 0 ? p : typeof p === "number" ? `[${p}]` : `.${p}`)).join("");

// Every string in the copy modules: [{ file, path, value, set(v) }]
function collect(sources) {
  const out = [];
  for (const { file, module } of sources) {
    const seen = new Set();
    const walk = (value, path, parent, key) => {
      if (typeof value === "string") {
        out.push({
          file, path, value,
          // Module exports themselves can't be reassigned from outside; their contents can
          set: parent ? (v) => { parent[key] = v; } : null,
        });
      } else if (value && typeof value === "object" && !seen.has(value) && !(value instanceof Node)) {
        seen.add(value);
        if (Array.isArray(value)) value.forEach((v, i) => walk(v, [...path, i], value, i));
        else for (const k of Object.keys(value)) walk(value[k], [...path, k], value, k);
      }
    };
    for (const name of Object.keys(module)) walk(module[name], [name], null, name);
  }
  return out;
}

// The text node under a point, if the point is really over its text
function textAt(x, y) {
  let node = null;
  if (document.caretPositionFromPoint) node = document.caretPositionFromPoint(x, y)?.offsetNode;
  else node = document.caretRangeFromPoint?.(x, y)?.startContainer;
  if (!node || node.nodeType !== Node.TEXT_NODE || !node.nodeValue.trim()) return null;
  if (node.parentElement?.closest("[data-dev-editor]")) return null;
  const r = document.createRange();
  r.selectNodeContents(node);
  const pad = 2;
  for (const rect of r.getClientRects()) {
    if (x >= rect.left - pad && x <= rect.right + pad && y >= rect.top - pad && y <= rect.bottom + pad) {
      return { node, rect: r.getBoundingClientRect() };
    }
  }
  return null;
}

// Text nodes on the page that could show copy
function pageText() {
  const out = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (!n.nodeValue.trim() || n.parentElement?.closest("script, style, noscript, template, [data-dev-editor]")
      ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let n = walker.nextNode(); n; n = walker.nextNode()) out.push(n);
  return out;
}

// Show `to` wherever the page shows `from`: rich elements, text, copy attributes, the page title
function patchPage(from, to) {
  if (from === to || !from) return;
  const shown = plainText(from);
  for (const el of document.querySelectorAll(RICH)) {
    if (!el.closest("[data-dev-editor]") && squash(el.textContent) === shown) el.innerHTML = sanitize(to);
  }
  for (const n of pageText()) {
    if (n.parentElement.closest(RICH)) continue;
    if (n.nodeValue.trim() === from) n.nodeValue = n.nodeValue.replace(from, to);
  }
  const sel = ATTRS.map((a) => `[${a}]`).join(",");
  for (const el of document.querySelectorAll(sel)) {
    if (el.closest("[data-dev-editor]")) continue;
    for (const a of ATTRS) if (el.getAttribute(a) === from) el.setAttribute(a, to);
  }
  if (document.title === from) document.title = to;
}

export const copyMode = {
  id: "copy",
  label: "Copy",
  icon: "text",
  hint: "Click text to edit it.",
  takesClicks: true,
  available: (ui) => ui.options.copy.length > 0,

  create(ui) {
    let entries = [];
    let byText = new Map();    // exact text -> entries (plain text nodes, attributes)
    let byShown = new Map();   // the text a string shows, markup stripped -> entries (rich elements)
    function reindex() {
      entries = collect(ui.options.copy);
      byText = new Map();
      byShown = new Map();
      const add = (map, k, e) => { if (!k) return; if (!map.has(k)) map.set(k, []); map.get(k).push(e); };
      for (const e of entries) {
        add(byText, e.value.trim(), e);
        add(byShown, plainText(e.value), e);
      }
    }
    // Is a string shown by a rich element on the page right now?
    const shownRich = (value) => [...document.querySelectorAll(RICH)].some((el) => squash(el.textContent) === plainText(value));
    const keyOf = (e) => `value|${e.file}|${pathText(e.path)}`;

    // Grey out text that isn't copy, and keep that up to date as the page changes
    let observer = null, timer = 0;
    function markData() {
      if (!window.CSS?.highlights) return;
      const isCopy = (n) => {
        const rich = n.parentElement.closest(RICH);
        return rich ? byShown.has(squash(rich.textContent)) : byText.has(n.nodeValue.trim());
      };
      const ranges = pageText().filter((n) => !isCopy(n)).map((n) => {
        const r = new Range();
        r.selectNodeContents(n);
        return r;
      });
      CSS.highlights.set(DATA_HIGHLIGHT, new Highlight(...ranges));
    }

    // Copy on an element and its close ancestors: [{ kind: "text" | attr, node?, el?, value, entries }]
    function copyAt(e) {
      const found = [];
      const hit = textAt(e.clientX, e.clientY);
      const rich = (hit?.node.parentElement ?? (e.target instanceof Element ? e.target : null))?.closest(RICH);
      if (rich && !rich.closest("[data-dev-editor]")) {
        const value = squash(rich.textContent);
        found.push({ kind: "rich", el: rich, rect: rich.getBoundingClientRect(), value, entries: byShown.get(value) ?? [] });
      } else if (hit) {
        const value = hit.node.nodeValue.trim();
        found.push({ kind: "text", node: hit.node, rect: hit.rect, value, entries: byText.get(value) ?? [] });
      }
      let el = e.target instanceof Element ? e.target : null;
      for (let depth = 0; el && el !== document.body && depth < 4; depth++, el = el.parentElement) {
        for (const a of ATTRS) {
          const v = el.getAttribute(a)?.trim();
          if (!v || !byText.has(v)) continue;
          // Attributes of one element showing the same string share a field
          const same = found.find((f) => f.el === el && f.value === v);
          if (same) same.attrs.push(a);
          else if (!found.some((f) => f.attrs?.includes(a) && f.value === v)) {
            found.push({ kind: "attr", attrs: [a], el, value: v, entries: byText.get(v), rect: el.getBoundingClientRect() });
          }
        }
        if (el.matches("button, a, input, select, textarea, [role=button], label")) break;
      }
      return found;
    }

    // One commit for a set of string changes: [{ entry, to }]
    function commit(changes) {
      if (!changes.length) return;
      const label = changes.length === 1 ? `copy "${clip(changes[0].entry.value)}"` : `${changes.length} copy edits`;
      const list = changes.map(({ entry, to }) => {
        const from = entry.value;
        const apply = (v, prev) => {
          entry.set?.(v);
          entry.value = v;
          patchPage(prev, v);
        };
        apply(to, from);
        return { key: keyOf(entry), edit: { kind: "value", file: entry.file, path: entry.path }, from, to, apply };
      });
      ui.session.commit(label, list);
      reindex();
      if (observer) markData();
    }

    // A field editing one string, with the places it's used
    function field(item) {
      if (item.kind === "rich") return richField(item);
      const multi = item.value.includes("\n") || item.value.length > 60;
      const box = multi || item.kind === "text"
        ? h("textarea", { class: "ed-textarea", rows: Math.min(8, Math.ceil(item.value.length / 44) + 1), spellcheck: true })
        : h("input", { class: "ed-input", type: "text", spellcheck: true });
      box.value = item.value;
      const where = item.entries.map((entry) => ({
        entry,
        check: h("input", { type: "checkbox", checked: true }),
      }));
      const label = item.kind === "text" ? "Text" : `[${item.attrs.join(", ")}]`;
      return {
        item, box, where,
        el: h("div", { class: "ed-field" },
          h("div", { class: "ed-field-head" },
            h("span", { class: "ed-field-label" }, label),
            where.length === 1 ? h("span", { class: "ed-path", title: `${item.entries[0].file}` }, pathText(item.entries[0].path)) : null,
            where.length > 1 ? h("span", { class: "ed-tag", title: "The same text is used by more than one string" }, `${where.length} strings`) : null),
          box,
          where.length > 1
            ? h("div", { class: "ed-field" },
                h("span", { class: "ed-note" }, "The same text is in more than one string. Change:"),
                where.map(({ entry, check }) => h("label", { class: "ed-check" }, check, pathText(entry.path))))
            : null),
        // The changes this field would commit
        changes() {
          const to = box.value.replace(/\s+$/, "");
          if (to === item.value.trim()) return [];
          return where.filter((w) => w.check.checked).map(({ entry }) => ({ entry, to }));
        },
      };
    }

    // A rich text field: the string's HTML in the rich editor
    function richField(item) {
      const source = item.entries[0].value;
      const editor = richEditor(source, { onInput: (v) => item.onInput?.(v) });
      const where = item.entries.map((entry) => ({ entry, check: h("input", { type: "checkbox", checked: true }) }));
      return {
        item, where, editor, box: editor.el,
        el: h("div", { class: "ed-field" },
          h("div", { class: "ed-field-head" },
            h("span", { class: "ed-field-label" }, "Rich text"),
            where.length === 1 ? h("span", { class: "ed-path", title: item.entries[0].file }, pathText(item.entries[0].path)) : null,
            where.length > 1 ? h("span", { class: "ed-tag", title: "The same text is used by more than one string" }, `${where.length} strings`) : null),
          editor.el,
          where.length > 1
            ? h("div", { class: "ed-field" },
                h("span", { class: "ed-note" }, "The same text is in more than one string. Change:"),
                where.map(({ entry, check }) => h("label", { class: "ed-check" }, check, pathText(entry.path))))
            : null),
        changes() {
          const to = editor.value();
          if (to === source.trim()) return [];
          return where.filter((w) => w.check.checked).map(({ entry }) => ({ entry, to }));
        },
      };
    }

    function editAt(found, at) {
      ui.highlight.hide();
      const editable = found.filter((f) => f.entries.length);
      const fields = editable.map(field);
      // Live preview while typing, on the element that was clicked
      for (const f of fields) {
        const { item, box } = f;
        if (item.kind === "rich") {
          const before = item.el.innerHTML;
          f.revert = () => { item.el.innerHTML = before; };
          item.onInput = (v) => { item.el.innerHTML = sanitize(v); };
        } else if (item.kind === "text") {
          const full = item.node.nodeValue;
          const lead = full.match(/^\s*/)[0], trail = full.match(/\s*$/)[0];
          f.revert = () => { item.node.nodeValue = full; };
          box.addEventListener("input", () => { item.node.nodeValue = lead + box.value + trail; });
        } else {
          f.revert = () => item.attrs.forEach((a) => item.el.setAttribute(a, item.value));
          box.addEventListener("input", () => item.attrs.forEach((a) => item.el.setAttribute(a, box.value)));
        }
        box.addEventListener("keydown", (ev) => {
          if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey)) ui.popup.current()?.apply();
        });
      }
      const target = found[0].kind === "text" ? found[0].node.parentElement : found[0].el;
      setTimeout(() => fields[0]?.editor?.focus());
      ui.popup.open({
        title: "Edit copy",
        subtitle: `<${target.tagName.toLowerCase()}>`,
        body: [...fields.map((f) => f.el), h("p", { class: "ed-note" }, fields.some((f) => f.editor)
          ? "Ctrl+B bold, Ctrl+I italic, Ctrl+K link, Shift+Enter line break. Ctrl+Enter applies."
          : "Plain text. Ctrl+Enter applies.")],
        at,
        wide: fields.some((f) => f.editor),
        sizeKey: fields.some((f) => f.editor) ? "copy-rich" : "copy",
        onCancel: () => fields.forEach((f) => f.revert()),
        onApply: async () => {
          fields.forEach((f) => f.revert());
          commit(fields.flatMap((f) => f.changes()));
        },
      });
    }

    // Every string, searchable, grouped by file and export
    function browse() {
      reindex();
      const search = h("input", { class: "ed-input", type: "search", placeholder: "Search copy or keys", "aria-label": "Search copy" });
      const list = h("div", { class: "ed-rows" });
      const render = () => {
        const q = search.value.trim().toLowerCase();
        const shown = entries.filter((e) => !q || e.value.toLowerCase().includes(q) || pathText(e.path).toLowerCase().includes(q));
        list.replaceChildren(...(shown.length ? shown.map((e) => h("button", {
          type: "button", class: "ed-row", "data-edited": ui.session.valueOf(keyOf(e)) !== undefined || null,
          onclick: () => editOne(e),
        }, h("span", { class: "ed-row-main" }, (isRich(e.value) ? plainText(e.value) : e.value) || "(empty)"), h("span", { class: "ed-row-meta" }, `${pathText(e.path)} · ${e.file}`)))
          : [h("p", { class: "ed-note", style: "padding:8px" }, "No copy matches.")]));
      };
      search.addEventListener("input", render);
      const show = () => {
        render();
        popup.update({ title: "All copy", subtitle: `${entries.length} strings`, body: [search, list] });
        search.focus();
      };
      function editOne(e) {
        const rich = isRich(e.value) || shownRich(e.value);
        const f = field({ kind: rich ? "rich" : "text", value: e.value, entries: [e] });
        f.box.addEventListener("keydown", (ev) => {
          if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey)) applyBtn.click();
        });
        const applyBtn = h("button", { type: "button", class: "ed-btn ed-btn-primary" }, "Apply");
        applyBtn.addEventListener("click", () => {
          commit(f.changes());
          show();
        });
        popup.update({
          title: "Edit copy", subtitle: e.file,
          body: [f.el, h("div", { style: "display:flex;gap:6px;justify-content:flex-end" }, applyBtn)],
          back: show,
        });
        (f.editor ?? f.box).focus();
      }
      const popup = ui.popup.open({ title: "All copy", body: [], wide: true, sizeKey: "copy-all" });
      show();
    }

    return {
      start() {
        reindex();
        markData();
        observer = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(markData, 150); });
        observer.observe(document.body, { subtree: true, childList: true, characterData: true });
      },
      stop() {
        observer?.disconnect();
        observer = null;
        clearTimeout(timer);
        window.CSS?.highlights?.delete(DATA_HIGHLIGHT);
      },
      refresh() {
        // Undo/redo changed values: re-read them
        reindex();
        if (observer) markData();
      },
      hintActions: () => [h("button", { type: "button", class: "ed-hint-action", onclick: browse }, icon("book", 12), " All copy")],
      hover(e) {
        const found = copyAt(e);
        if (!found.length) return ui.highlight.hide();
        const first = found.find((f) => f.entries.length) ?? found[0];
        if (first.entries.length) ui.highlight.show(first.rect, first.kind === "text" ? pathText(first.entries[0].path) : first.kind === "rich" ? `rich · ${pathText(first.entries[0].path)}` : `[${first.attrs.join(", ")}] ${pathText(first.entries[0].path)}`);
        else ui.highlight.show(first.rect, "data · not copy", "muted");
      },
      pick(e) {
        const found = copyAt(e);
        if (!found.length) return ui.toast("No text here.");
        if (!found.some((f) => f.entries.length)) {
          return ui.toast("This text comes from data or code, not the copy file, so it can't be edited here.");
        }
        editAt(found, { x: e.clientX, y: e.clientY });
      },
    };
  },
};
