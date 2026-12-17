// Copy mode: edit the app's copy, the strings in its copy modules (the
// plugin's `copy` option, e.g. src/strings.js).
//
// Click a piece of text, or an element whose title, aria-label, placeholder
// or alt is copy, to edit it. Text that isn't one of the copy strings comes
// from data or code: it's greyed out while the mode is on, and can't be edited.
// A string with {name} placeholders the app fills in ("Under {max}%") is copy
// around data: only the filled-in values are greyed out and locked, and the
// words around them are edited (src/copy-template.js, src/data-field.js).
// "All copy" lists every string, including ones not on screen right now
// (errors, notices, tooltips, the page title).
//
// Rich copy: an element the app marks data-rich (src/shared/rich.js) shows a
// string as HTML. Clicking it opens the rich editor (bold, italic, links,
// lists, superscript...), and the string is saved with its markup. Other
// strings stay plain text.
//
// Lists: an array of strings the page shows as a <ul> or <ol> is one block
// (src/copy-list.js): clicking any item edits the whole list, so items can be
// added, removed and reordered. A change to any string of an array is kept and
// saved as a change to the array.
//
// Edits change the string in the module's own object, so text the app builds
// later uses the new value, and every place on the page showing the old text.
// Saving writes the string literal in the file by its path (STRINGS.legend.title).
//
// Proofread (bottom left of the popup) asks Claude to proofread the strings
// in the popup: spelling, grammar and sentence structure come back as tracked
// changes to accept or reject (src/proofread.js), and factual problems as
// notes, which change nothing unless you use their suggestion.
import { h, icon, aiRequest } from "../ui.js";
import { trackedReview } from "../proofread.js";
import { sanitize, plainText, isRich } from "../shared/rich.js";
import { richEditor } from "../rich-editor.js";
import { hasData, sameData, findTemplate, refill, spotAt, spotOf, dataOf, spotRanges, rewriteSpot } from "../copy-template.js";
import { dataField } from "../data-field.js";
import { itemText, listView, listViews, isRichList, setListItems, listHtml, listItems } from "../copy-list.js";

const ATTRS = ["title", "aria-label", "placeholder", "alt", "aria-description"];
const DATA_HIGHLIGHT = "dev-editor-data";
const clip = (s, n = 32) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const squash = (s) => s.replace(/\s+/g, " ").trim();
const RICH = "[data-rich]";
const pathText = (path) => path.map((p, i) => (i === 0 ? p : typeof p === "number" ? `[${p}]` : `.${p}`)).join("");

// Every string in the copy modules: [{ file, path, value, set(v), list?, index? }].
// An array of strings comes first as an entry of its own, whose value is the
// array's strings; list on each of them points to it.
function collect(sources) {
  const out = [];
  for (const { file, module } of sources) {
    const seen = new Set();
    const walk = (value, path, parent, key, list = null) => {
      if (typeof value === "string") {
        out.push({
          file, path, value,
          // Module exports themselves can't be reassigned from outside; their contents can
          set: parent ? (v) => { parent[key] = v; } : null,
          ...(list ? { list, index: key } : {}),
        });
      } else if (value && typeof value === "object" && !seen.has(value) && !(value instanceof Node)) {
        seen.add(value);
        if (Array.isArray(value)) {
          let entry = null;
          if (value.every((v) => typeof v === "string")) {
            // Changed in place: the app may hold the array itself
            entry = { file, path, value: [...value], isList: true, set: (v) => { value.splice(0, value.length, ...v); } };
            out.push(entry);
          }
          value.forEach((v, i) => walk(v, [...path, i], value, i, entry));
        }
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
// (templates: every string with data in it, so a filled-in text is taken for the one it's closest to)
function patchPage(from, to, templates = []) {
  if (from === to || !from) return;
  if (hasData(from)) return patchData(from.trim(), to, [from.trim(), ...templates]);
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

// The same for a string with data in it: its words change, the data stays
function patchData(from, to, templates) {
  for (const el of document.querySelectorAll(RICH)) {
    const spot = el.closest("[data-dev-editor]") ? null : spotOf(el, plainText(from));
    if (spot) el.innerHTML = filled(to, dataOf(spot));
  }
  const done = new Set();
  for (const n of pageText()) {
    if (done.has(n) || n.parentElement.closest(RICH)) continue;
    const spot = spotAt(n, templates);
    if (spot?.template !== from) continue;
    spot.nodes.forEach((x) => done.add(x));
    rewriteSpot(spot, to);
  }
  const swap = (text) => {
    const hit = text && findTemplate(templates, text);
    return hit?.template === from ? refill(text, hit.spans, to) : null;
  };
  for (const el of document.querySelectorAll(ATTRS.map((a) => `[${a}]`).join(","))) {
    if (el.closest("[data-dev-editor]")) continue;
    for (const a of ATTRS) {
      const v = swap(el.getAttribute(a));
      if (v != null) el.setAttribute(a, v);
    }
  }
  const title = swap(document.title);
  if (title != null) document.title = title;
}

// Rich copy with its data filled in, as HTML
function filled(html, data) {
  const tpl = document.createElement("template");
  tpl.innerHTML = sanitize(html);
  const walker = document.createTreeWalker(tpl.content, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) for (const [token, v] of data) n.nodeValue = n.nodeValue.replaceAll(token, v);
  return tpl.innerHTML;
}

// Show a changed array wherever the page shows it as a list, else each changed string
function patchList(from, to, emptied, templates) {
  const views = from.length ? listViews(from) : [...emptied].filter((v) => v.el.isConnected);
  for (const v of views) {
    setListItems(v, to);
    if (!to.length) emptied.add(v);
  }
  if (!views.length && from.length === to.length) from.forEach((s, i) => patchPage(s, to[i], templates));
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
    let templates = [];        // the strings with data in them
    function reindex() {
      entries = collect(ui.options.copy);
      byText = new Map();
      byShown = new Map();
      const add = (map, k, e) => { if (!k) return; if (!map.has(k)) map.set(k, []); map.get(k).push(e); };
      for (const e of entries) {
        if (e.isList) continue;
        add(byText, e.value.trim(), e);
        add(byShown, plainText(e.value), e);
      }
      templates = [...new Set(entries.filter((e) => !e.isList && hasData(e.value)).map((e) => e.value.trim()))];
    }
    // The string with data in it that a rich element shows: { spot, template }
    function richData(el) {
      for (const template of templates) {
        const spot = spotOf(el, plainText(template));
        if (spot) return { spot, template };
      }
      return null;
    }
    // Is a string shown by a rich element on the page right now?
    const shownRich = (value) => [...document.querySelectorAll(RICH)].some((el) => squash(el.textContent) === plainText(value) || (hasData(value) && !!spotOf(el, plainText(value))));
    const keyOf = (e) => `value|${e.file}|${pathText(e.path)}`;

    // ---- Lists
    const seenLists = new Set();     // keys of arrays the page has shown as a list
    const emptied = new Map();       // key -> the lists on the page left with no items
    const emptiedOf = (key) => { if (!emptied.has(key)) emptied.set(key, new Set()); return emptied.get(key); };
    // The list at an element, if its items are an array of copy: { view, entries }
    function listAt(el) {
      const list = el?.closest?.("ul, ol");
      if (!list || list.closest("[data-dev-editor]")) return null;
      const hits = entries.filter((e) => e.isList && listView(list, e.value));
      if (!hits.length) return null;
      hits.forEach((e) => seenLists.add(keyOf(e)));
      return { view: listView(list, hits[0].value), entries: hits };
    }
    // Is this array edited as a list? (Other arrays, e.g. a table's column names, stay separate strings)
    function editsAsList(e) {
      if (!e.value.length || seenLists.has(keyOf(e))) return true;
      if (!listViews(e.value).length) return false;
      seenLists.add(keyOf(e));
      return true;
    }

    // Grey out text that isn't copy, and keep that up to date as the page changes
    let observer = null, timer = 0;
    function markData() {
      if (!window.CSS?.highlights) return;
      const isCopy = (n) => {
        const rich = n.parentElement.closest(RICH);
        if (rich ? byShown.has(squash(rich.textContent)) : byText.has(n.nodeValue.trim())) return true;
        return !!n.parentElement.closest("li") && !!listAt(n.parentElement);
      };
      const ranges = [];
      const done = new Set();
      for (const n of pageText()) {
        if (done.has(n) || isCopy(n)) continue;
        // Copy with data in it: only the data
        const rich = n.parentElement.closest(RICH);
        const spot = rich ? richData(rich)?.spot : spotAt(n, templates);
        if (spot) {
          spot.nodes.forEach((x) => done.add(x));
          ranges.push(...spotRanges(spot));
          continue;
        }
        const r = new Range();
        r.selectNodeContents(n);
        ranges.push(r);
      }
      CSS.highlights.set(DATA_HIGHLIGHT, new Highlight(...ranges));
    }

    // Copy on an element and its close ancestors: [{ kind: "text" | attr, node?, el?, value, entries }]
    function copyAt(e) {
      const found = [];
      const hit = textAt(e.clientX, e.clientY);
      const rich = (hit?.node.parentElement ?? (e.target instanceof Element ? e.target : null))?.closest(RICH);
      const list = listAt(hit?.node.parentElement ?? (e.target instanceof Element ? e.target : null));
      if (list) {
        found.push({ kind: "list", el: list.view.el, view: list.view, rect: list.view.el.getBoundingClientRect(), value: list.entries[0].value, entries: list.entries });
      } else if (rich && !rich.closest("[data-dev-editor]")) {
        const value = squash(rich.textContent);
        const data = byShown.has(value) ? null : richData(rich);
        found.push({
          kind: "rich", el: rich, rect: rich.getBoundingClientRect(), value, entries: byShown.get(value) ?? (data ? byText.get(data.template) : []),
          data: data ? dataOf(data.spot) : null,
        });
      } else if (hit) {
        const value = hit.node.nodeValue.trim();
        const spot = byText.has(value) ? null : spotAt(hit.node, templates);
        if (spot) found.push({ kind: "text", node: hit.node, spot, data: dataOf(spot), rect: spotRanges(spot, { whole: true })[0].getBoundingClientRect(), value: spot.template, entries: byText.get(spot.template) });
        else found.push({ kind: "text", node: hit.node, rect: hit.rect, value, entries: byText.get(value) ?? [] });
      }
      let el = e.target instanceof Element ? e.target : null;
      for (let depth = 0; el && el !== document.body && depth < 4; depth++, el = el.parentElement) {
        for (const a of ATTRS) {
          const v = el.getAttribute(a)?.trim();
          if (!v) continue;
          if (!byText.has(v)) {
            const fill = findTemplate(templates, v);
            const same = found.find((f) => f.el === el && f.shown === v);
            if (same) same.attrs.push(a);
            else if (fill && !found.some((f) => f.attrs?.includes(a) && f.shown === v)) {
              found.push({ kind: "attr", attrs: [a], el, shown: v, spans: fill.spans, data: dataOf({ ...fill, text: v }), value: fill.template, entries: byText.get(fill.template), rect: el.getBoundingClientRect() });
            }
            continue;
          }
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

    // Edits kept from before a reload (session.restore)
    ui.session.addApplier((edit) => {
      if (edit.kind !== "value" || !ui.options.copy.some((c) => c.file === edit.file)) return null;
      return (v) => {
        const entry = collect(ui.options.copy).find((e) => e.file === edit.file && e.path.join("|") === edit.path.join("|"));
        if (!entry?.set) return;
        if (entry.isList) {
          const shown = entry.value;
          entry.set(v);
          patchList(shown, v, emptiedOf(keyOf(entry)), templates);
          return reindex();
        }
        const shown = entry.value;
        entry.set(v);
        patchPage(shown, v, templates);
        reindex();
      };
    });

    // One commit for a set of string changes: [{ entry, to }]
    function commit(changes) {
      if (!changes.length) return;
      const nameOf = (e) => clip(e.isList ? itemText(e.value[0] ?? "") || pathText(e.path) : e.value);
      const label = changes.length === 1 ? `copy "${nameOf(changes[0].entry)}"` : `${changes.length} copy edits`;
      // A string of an array changes the array
      const whole = new Map();
      for (const { entry, to } of changes) {
        if (!entry.list) { whole.set(entry, to); continue; }
        const items = whole.get(entry.list) ?? [...entry.list.value];
        items[entry.index] = to;
        whole.set(entry.list, items);
      }
      const list = [...whole].map(([entry, to]) => {
        const from = entry.value;
        const apply = (v, prev) => {
          entry.set?.(v);
          entry.value = v;
          if (entry.isList) patchList(prev, v, emptiedOf(keyOf(entry)), templates);
          else patchPage(prev, v, templates);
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
      if (item.kind === "rich" || item.kind === "list") return richField(item);
      const multi = item.value.includes("\n") || item.value.length > 60;
      const box = hasData(item.value) ? dataField(item.value, item.data) : multi || item.kind === "text"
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
        get: () => box.value,
        set(v) { box.value = v; box.dispatchEvent(new Event("input")); },
        // The changes this field would commit
        changes() {
          const to = box.value.replace(/\s+$/, "");
          if (to === item.value.trim() || !sameData(to, item.value)) return [];
          return where.filter((w) => w.check.checked).map(({ entry }) => ({ entry, to }));
        },
      };
    }

    // A rich text field: the string's HTML, or a whole list, in the rich editor
    function richField(item) {
      const isList = item.kind === "list";
      const rich = !isList || isRichList(item.view, item.value);
      const tag = item.view?.el.tagName.toLowerCase() ?? "ul";
      const editor = isList
        ? richEditor(listHtml(item.value, { tag, rich }), { onInput: (v) => item.onInput?.(listItems(v, { rich })), list: tag, plain: !rich })
        : richEditor(item.entries[0].value, { data: item.data, onInput: (v) => item.onInput?.(v) });
      const source = isList ? editor.value() : item.entries[0].value.trim();
      const where = item.entries.map((entry) => ({ entry, check: h("input", { type: "checkbox", checked: true }) }));
      return {
        item, where, editor, box: editor.el,
        el: h("div", { class: "ed-field" },
          h("div", { class: "ed-field-head" },
            h("span", { class: "ed-field-label" }, isList ? "List" : "Rich text"),
            where.length === 1 ? h("span", { class: "ed-path", title: item.entries[0].file }, pathText(item.entries[0].path)) : null,
            where.length > 1 ? h("span", { class: "ed-tag", title: "The same text is used by more than one string" }, `${where.length} strings`) : null),
          editor.el,
          where.length > 1
            ? h("div", { class: "ed-field" },
                h("span", { class: "ed-note" }, "The same text is in more than one string. Change:"),
                where.map(({ entry, check }) => h("label", { class: "ed-check" }, check, pathText(entry.path))))
            : null),
        get: () => editor.value(),
        set: (v) => editor.setValue(v),
        changes() {
          const to = editor.value();
          if (to === source) return [];
          return where.filter((w) => w.check.checked).map(({ entry }) => ({ entry, to: isList ? listItems(to, { rich }) : to }));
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
        if (item.kind === "list") {
          f.revert = () => setListItems(item.view, item.value);
          item.onInput = (v) => setListItems(item.view, v);
        } else if (item.kind === "rich") {
          const before = item.el.innerHTML;
          f.revert = () => { item.el.innerHTML = before; };
          item.onInput = (v) => { item.el.innerHTML = item.data ? filled(v, item.data) : sanitize(v); };
        } else if (item.spot) {
          const before = item.spot.nodes.map((n) => n.nodeValue);
          f.revert = () => item.spot.nodes.forEach((n, i) => { n.nodeValue = before[i]; });
          box.addEventListener("input", () => { f.revert(); rewriteSpot(item.spot, box.value); });
        } else if (item.spans) {
          f.revert = () => item.attrs.forEach((a) => item.el.setAttribute(a, item.shown));
          box.addEventListener("input", () => item.attrs.forEach((a) => item.el.setAttribute(a, refill(item.shown, item.spans, box.value))));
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

      // ---- Proofread: every field, reviewed as tracked changes
      let req = null;
      const reviews = new Map();   // field -> its review, while open
      const proofBtn = h("button", { type: "button", class: "ed-btn ed-btn-ai", title: "Ask Claude to proofread this text" }, icon("sparkle", 14), "Proofread");
      const proofText = proofBtn.lastChild;
      function review(f, original, corrected, notes) {
        const hide = f.editor ? f.editor.el : f.box;
        let r = null, done = false;
        r = trackedReview({
          original, corrected, notes, rich: !!f.editor,
          onChange: (v) => { f.set(v); if (r) popup.setStatus(""); },
          onDone: (v) => {
            done = true;
            f.set(v);
            reviews.delete(f);
            r?.el.remove();
            hide.hidden = false;
          },
        });
        if (done) return;
        hide.hidden = true;
        hide.after(r.el);
        reviews.set(f, r);
      }
      proofBtn.addEventListener("click", async () => {
        if (req) return req.cancel();
        for (const r of [...reviews.values()]) r.finish();
        const items = fields.map((f, i) => ({ id: `s${i}`, text: f.get(), rich: !!f.editor, path: pathText(f.item.entries[0].path) }));
        req = aiRequest("ai-proofread", { items }, "Proofreading");
        proofText.textContent = "Cancel";
        popup.setStatus("");
        proofBtn.after(req.el);
        let res;
        try {
          res = await req.promise;
        } catch (err) {
          if (!req.signal.aborted) popup.setStatus(err.message, "error");
          return;
        } finally {
          req = null;
          proofText.textContent = "Proofread";
        }
        let found = 0, notes = 0, moved = 0;
        res.items.forEach((it, i) => {
          const f = fields[i];
          if (!f || it.id !== items[i].id) return;
          if (f.get() !== items[i].text) { moved++; return; }   // typed in while Claude was reading
          if (it.text === items[i].text && !it.notes.length) return;
          found += it.text !== items[i].text ? 1 : 0;
          notes += it.notes.length;
          review(f, items[i].text, it.text, it.notes);
        });
        popup.setStatus(
          moved ? "Some text changed while Claude was reading it, so it wasn't reviewed." :
          !found && !notes ? "No corrections." :
          notes ? `${notes} note${notes === 1 ? "" : "s"} on facts to check.` : "");
      });

      const popup = ui.popup.open({
        title: "Edit copy",
        subtitle: `<${target.tagName.toLowerCase()}>`,
        body: [...fields.map((f) => f.el), h("p", { class: "ed-note" }, fields.some((f) => f.editor && !f.editor.plain)
          ? "Ctrl+B bold, Ctrl+I italic, Ctrl+K link, Shift+Enter line break. Ctrl+Enter applies."
          : fields.some((f) => f.editor) ? "Ctrl+Enter applies." : "Plain text. Ctrl+Enter applies.")],
        at,
        wide: fields.some((f) => f.editor),
        sizeKey: fields.some((f) => f.editor) ? "copy-rich" : "copy",
        footer: [proofBtn],
        onCancel: () => { req?.cancel(); fields.forEach((f) => f.revert()); },
        isDirty: () => fields.some((f) => f.changes().length > 0),
        onApply: async () => {
          req?.cancel();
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
      // A list is one row; its strings aren't listed apart
      const rows = () => entries.filter((e) => (e.isList ? editsAsList(e) : !e.list || !editsAsList(e.list)));
      const textOf = (e) => (e.isList ? e.value.map(itemText).join(" · ") : e.value);
      const edited = (e) => {
        const now = ui.session.valueOf(keyOf(e.list ?? e));
        if (now === undefined) return null;
        return !e.list || ui.session.list().find((p) => p.key === keyOf(e.list))?.base?.[e.index] !== e.value || null;
      };
      const render = () => {
        const q = search.value.trim().toLowerCase();
        const shown = rows().filter((e) => !q || textOf(e).toLowerCase().includes(q) || pathText(e.path).toLowerCase().includes(q));
        list.replaceChildren(...(shown.length ? shown.map((e) => h("button", {
          type: "button", class: "ed-row", "data-edited": edited(e),
          onclick: () => editOne(e),
        }, h("span", { class: "ed-row-main" }, (e.isList ? textOf(e) : isRich(e.value) ? plainText(e.value) : e.value) || "(empty)"), h("span", { class: "ed-row-meta" }, `${pathText(e.path)} · ${e.file}`)))
          : [h("p", { class: "ed-note", style: "padding:8px" }, "No copy matches.")]));
      };
      search.addEventListener("input", render);
      const show = () => {
        render();
        popup.update({ title: "All copy", subtitle: `${rows().length} strings`, body: [search, list] });
        search.focus();
      };
      function editOne(e) {
        const rich = !e.isList && (isRich(e.value) || shownRich(e.value));
        const f = field({ kind: e.isList ? "list" : rich ? "rich" : "text", view: e.isList ? (e.value.length ? listViews(e.value) : [...emptiedOf(keyOf(e))])[0] ?? null : undefined, value: e.value, entries: [e] });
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
        if (first.entries.length) ui.highlight.show(first.rect, first.kind === "text" ? pathText(first.entries[0].path) : first.kind === "list" ? `list · ${pathText(first.entries[0].path)}` : first.kind === "rich" ? `rich · ${pathText(first.entries[0].path)}` : `[${first.attrs.join(", ")}] ${pathText(first.entries[0].path)}`);
        else ui.highlight.show(first.rect, "data · not copy", "muted");
      },
      pick(e) {
        if (!ui.popup.leave()) return;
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
