// Fonts for Style mode: under a rule, one button per font-family declaration
// opens a picker for that font stack.
//
// - The stack as chips: click one to make it first, × to remove it.
// - Search fonts in the project (installed with the editor, or loaded by
//   the page), common system fonts, and every Google Font, by name and
//   category, each shown in its own face. A name that isn't listed can be
//   used as typed.
// - Picking a font puts it first (or, with +, adds it as a fallback) and
//   shows it at once: a Google Font is previewed from Google while you try it.
// - Install self-hosts a Google Font: the dev server downloads the weights
//   and scripts you tick into the project (server/fonts.js), so the app never
//   loads it from Google.
import { h, icon, iconButton, request } from "./ui.js";

const GENERIC = new Set(["serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "ui-serif", "ui-sans-serif",
  "ui-monospace", "ui-rounded", "math", "emoji", "fangsong", "-apple-system", "blinkmacsystemfont", "inherit", "initial", "unset"]);
const SYSTEM = ["system-ui", "-apple-system", "Segoe UI", "Roboto", "Helvetica Neue", "Arial", "Helvetica", "Verdana", "Tahoma",
  "Trebuchet MS", "Georgia", "Times New Roman", "Palatino", "Garamond", "Courier New", "Consolas", "Menlo", "ui-monospace",
  "sans-serif", "serif", "monospace", "cursive"];
const FALLBACK = { "Sans Serif": "sans-serif", Serif: "serif", Monospace: "monospace", Handwriting: "cursive", Display: "sans-serif" };
const CATEGORIES = ["Sans Serif", "Serif", "Display", "Handwriting", "Monospace"];
const PAGE = 30;

// ---- font stacks

/** "system-ui, 'Segoe UI', sans-serif" -> ["system-ui", "Segoe UI", "sans-serif"] */
export function parseStack(value) {
  const out = [];
  for (const m of String(value).matchAll(/\s*("([^"]*)"|'([^']*)'|[^,]+)\s*(,|$)/g)) {
    const name = (m[2] ?? m[3] ?? m[1]).trim();
    if (name) out.push(name);
    if (!m[4]) break;
  }
  return out;
}

/** ["Segoe UI", "sans-serif"] -> "\"Segoe UI\", sans-serif" (quoted like the original) */
export function formatStack(names, like = "") {
  const q = /'/.test(like) && !/"/.test(like) ? "'" : '"';
  // One identifier (Arial, system-ui) stays bare; names with spaces or digits are quoted
  return names.map((n) => (GENERIC.has(n.toLowerCase()) || /^-?[A-Za-z_][\w-]*$/.test(n) ? n : `${q}${n}${q}`)).join(", ");
}

// font-family declarations in CSS text, outside comments: [{ start, end, value }]
function findStacks(text) {
  const comments = [...text.matchAll(/\/\*[\s\S]*?\*\//g)].map((m) => [m.index, m.index + m[0].length]);
  const inComment = (i) => comments.some(([a, b]) => i >= a && i < b);
  const out = [];
  for (const m of text.matchAll(/(^|[;{\s])(font-family|--[\w-]*font[\w-]*)\s*:\s*([^;}]*)/gi)) {
    const start = m.index + m[0].length - m[3].length;
    if (inComment(m.index + m[1].length)) continue;
    const value = m[3].replace(/\s+$/, "");
    if (!value || /var\(/.test(value)) continue;   // a variable: edit it where it's defined
    out.push({ start, end: start + value.length, value, prop: m[2] });
  }
  return out;
}

// ---- Google Fonts: the list (from the dev server, once) and previews

let listPromise = null;
const googleFonts = () => (listPromise ??= request("fonts-list", {}).catch((err) => { listPromise = null; throw err; }));
let installedPromise = null;
const installedFonts = (fresh) => {
  if (fresh || !installedPromise) installedPromise = request("fonts-installed", {}).then((r) => r.families.map((f) => f.family)).catch(() => []);
  return installedPromise;
};

const previewed = new Set();   // families the picker has loaded from Google: not the page's own
const enc = (family) => encodeURIComponent(family).replace(/%20/g, "+");
function previewLink(id, href) {
  let link = document.getElementById(id);
  if (!link) {
    link = Object.assign(document.createElement("link"), { id, rel: "stylesheet" });
    link.setAttribute("data-dev-editor", "");
    document.head.append(link);
  }
  if (link.href !== href) link.href = href;
}
// Just the letters of each name, for the result list
function previewNames(families) {
  if (!families.length) return;
  families.forEach((f) => previewed.add(f));
  const text = [...new Set(families.join(""))].join("");
  previewLink("dev-editor-font-previews", `https://fonts.googleapis.com/css2?${families.map((f) => `family=${enc(f)}`).join("&")}&text=${encodeURIComponent(text)}&display=swap`);
}
// The whole family, while it's being tried on the page
function previewFamily(font) {
  previewed.add(font.family);
  const vs = font.variants.map((v) => [v.endsWith("i") ? 1 : 0, parseInt(v, 10)]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const spec = vs.some(([i]) => i) ? `ital,wght@${vs.map(([i, w]) => `${i},${w}`).join(";")}` : `wght@${vs.map(([, w]) => w).join(";")}`;
  previewLink(`dev-editor-font-${font.family.replace(/\W+/g, "-")}`, `https://fonts.googleapis.com/css2?family=${enc(font.family)}:${spec}&display=swap`);
}

// Families the page has loaded with @font-face (installed ones included)
function pageFamilies() {
  const out = new Set();
  try { document.fonts.forEach((f) => out.add(f.family.replace(/^["']|["']$/g, ""))); } catch { /* no FontFaceSet */ }
  for (const f of out) if (f.startsWith("Dev Editor ") || previewed.has(f)) out.delete(f);   // the editor's own
  return [...out];
}

// The first font of each stack the page's stylesheets set (font-family and
// --*font* variables), in the order they're found: the fonts already chosen
function stylesheetFonts() {
  const out = new Set();
  const walk = (rules) => {
    for (const r of rules) {
      if (r.cssRules) walk(r.cssRules);
      if (!r.style || r.selectorText == null) continue;   // style rules only (an @font-face names a font too)
      for (const prop of r.style) {
        if (prop !== "font-family" && !(/^--/.test(prop) && /font/i.test(prop))) continue;
        const value = r.style.getPropertyValue(prop).trim();
        if (!value || /var\(/.test(value)) continue;
        const first = parseStack(value).find((n) => !GENERIC.has(n.toLowerCase()));
        if (first) out.add(first);
      }
    }
  };
  for (const sheet of document.styleSheets) {
    if (sheet.ownerNode?.hasAttribute?.("data-dev-editor")) continue;
    try { walk(sheet.cssRules); } catch { /* another origin's sheet */ }
  }
  return [...out];
}

const variantLabel = (v) => `${parseInt(v, 10)}${v.endsWith("i") ? " italic" : ""}`;

/**
 * A row of font buttons for the font stacks in getText(); replace(start, end,
 * text) edits the text. whole: the text is a value on its own (a custom
 * property's), not declarations. refresh() after the text was typed.
 * chips: false hides the row of buttons; toggle() opens and closes the picker
 * for the first stack instead, and onToggle(open) hears about it.
 * memo: an object kept between strips for the same value (one that's rebuilt
 * after each change), so the picker stays open with its search and the font
 * to install; reopen() opens it again when it was open.
 */
export function fontStrip({ getText, replace, ui, whole = false, name = "font", chips = true, onToggle = () => {}, memo = {} }) {
  const row = h("div", { class: "ed-fonts" });
  const panel = h("div", { class: "ed-font-panel", hidden: true });
  panel.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } });
  let items = [];
  let openIndex = -1;

  function stacks() {
    const text = getText();
    if (!whole) return findStacks(text);
    const value = text.trim();
    return value && !/var\(/.test(value) ? [{ start: text.indexOf(value), end: text.indexOf(value) + value.length, value, prop: name }] : [];
  }

  function refresh() {
    items = stacks();
    if (!chips) { if (openIndex >= items.length) close(); return; }
    row.replaceChildren(...(items.length ? [h("span", { class: "ed-vars-label" }, "fonts"), ...items.map((item, i) => {
      const first = parseStack(item.value)[0] ?? item.value;
      return h("button", {
        type: "button", class: "ed-font-chip", "aria-expanded": String(openIndex === i),
        title: `${item.prop}: ${item.value}`, style: `font-family:${item.value}`,
        onclick: () => (openIndex === i ? close() : openPicker(i)),
      }, h("span", { class: "ed-font-aa" }, "Aa"), first);
    })] : []));
    if (openIndex >= items.length) close();
  }

  function close() {
    const was = openIndex >= 0;
    openIndex = -1;
    memo.open = false;
    memo.chosen = null;
    panel.hidden = true;
    panel.replaceChildren();
    refresh();
    if (was) onToggle(false);
  }

  // Write a new stack into the text
  function setStack(names) {
    const item = items[openIndex];
    const text = formatStack(names, item.value);
    replace(item.start, item.end, text);
    const delta = text.length - (item.end - item.start);
    item.end += delta;
    item.value = text;
    for (const other of items) if (other !== item && other.start > item.start) { other.start += delta; other.end += delta; }
    renderStack();
    refresh();
  }

  let query = memo.query ?? "", category = memo.category ?? "", shownFor = null, chosen = null;
  const stackEl = h("div", { class: "ed-font-stack" });
  const results = h("div", { class: "ed-font-results", role: "listbox", "aria-label": "Fonts" });
  const installBox = h("div", { class: "ed-font-install", hidden: true });

  function renderStack() {
    const names = parseStack(items[openIndex].value);
    stackEl.replaceChildren(...names.map((n, i) => h("span", { class: "ed-font-name", "data-first": i === 0 || null },
      h("button", { type: "button", class: "ed-font-name-btn", style: `font-family:${formatStack([n])}`, title: i ? "Make this the first font" : "The first font: used when it's available",
        onclick: () => i && setStack([n, ...names.filter((x) => x !== n)]) }, n),
      names.length > 1 ? h("button", { type: "button", class: "ed-font-x", title: `Remove ${n}`, "aria-label": `Remove ${n}`,
        onclick: () => setStack(names.filter((x) => x !== n)) }, "×") : null)));
  }

  function pick(font, asFallback = false) {
    const names = parseStack(items[openIndex].value).filter((n) => n.toLowerCase() !== font.family.toLowerCase());
    let next;
    if (asFallback) {
      const g = names.findIndex((n) => GENERIC.has(n.toLowerCase()) && n.toLowerCase() !== "system-ui");
      next = g >= 0 ? [...names.slice(0, g), font.family, ...names.slice(g)] : [...names, font.family];
    } else {
      next = [font.family, ...names];
      // Keep a generic family at the end, matching the font's category
      const generic = FALLBACK[font.category];
      if (generic && !next.some((n) => GENERIC.has(n.toLowerCase()) && n !== "system-ui" && n !== "-apple-system")) next.push(generic);
    }
    if (font.google) previewFamily(font);
    setStack(next);
    chosen = memo.chosen = font.google ? font : null;
    renderInstall();
  }

  async function renderInstall() {
    const font = chosen;
    if (!font) { installBox.hidden = true; return; }
    const installed = (await installedFonts()).includes(font.family);
    const weights = font.variants.slice().sort((a, b) => (a.endsWith("i") - b.endsWith("i")) || parseInt(a, 10) - parseInt(b, 10));
    const defaults = new Set(["400", "700"].filter((v) => font.variants.includes(v)));
    if (!defaults.size) defaults.add(weights[0]);
    const checks = weights.map((v) => ({ v, box: h("input", { type: "checkbox", checked: defaults.has(v) }) }));
    const subsets = (font.subsets ?? ["latin"]).map((s) => ({ s, box: h("input", { type: "checkbox", checked: s === "latin" || s === "latin-ext" }) }));
    const status = h("p", { class: "ed-note" }, installed
      ? `${font.family} is installed in this project. Install again to change its weights.`
      : `${font.family} is previewed from Google. Install it to keep it: the files are downloaded into the project, and the app won't load anything from Google.`);
    const button = h("button", { type: "button", class: "ed-btn ed-btn-primary" }, icon("save", 14), installed ? " Reinstall" : " Install");
    button.addEventListener("click", async () => {
      const variants = checks.filter((c) => c.box.checked).map((c) => c.v);
      const subs = subsets.filter((c) => c.box.checked).map((c) => c.s);
      button.disabled = true;
      status.textContent = `Downloading ${font.family}…`;
      try {
        const r = await request("fonts-install", { family: font.family, variants, subsets: subs });
        await installedFonts(true);
        status.textContent = `Installed ${r.family} (${r.label}): ${r.files} file${r.files === 1 ? "" : "s"} in ${r.folder}, rules in ${r.sheet}${r.importedBy ? `, imported by ${r.importedBy}` : ""}. It loads from the project after a reload; until then it's previewed.`;
        ui.toast(`Installed ${r.family}.`);
        button.lastChild.textContent = " Reinstall";
        renderResults();
      } catch (err) {
        status.textContent = err.message;
        ui.toast(err.message, "error");
      } finally {
        button.disabled = false;
      }
    });
    installBox.hidden = false;
    installBox.replaceChildren(...[
      h("div", { class: "ed-font-install-head" }, h("strong", {}, font.family), h("span", { class: "ed-note" }, ` ${font.category}`)),
      h("div", { class: "ed-font-opts" }, h("span", { class: "ed-vars-label" }, "weights"), checks.map(({ v, box }) => h("label", { class: "ed-check" }, box, variantLabel(v)))),
      subsets.length > 1 ? h("div", { class: "ed-font-opts" }, h("span", { class: "ed-vars-label" }, "scripts"), subsets.map(({ s, box }) => h("label", { class: "ed-check" }, box, s))) : null,
      h("div", { class: "ed-actions-row" }, button),
      status,
    ].filter(Boolean));
  }

  async function renderResults() {
    const token = (shownFor = {});
    const q = query.trim().toLowerCase();
    const installed = await installedFonts();
    const used = stylesheetFonts().filter((f) => !q || f.toLowerCase().includes(q));
    const project = [...new Set([...installed, ...pageFamilies()])].filter((f) => !used.includes(f) && (!q || f.toLowerCase().includes(q)));
    const system = SYSTEM.filter((f) => !used.includes(f) && !project.includes(f) && (!q || f.toLowerCase().includes(q)));
    let google = [];
    let error = null;
    try {
      google = (await googleFonts()).filter((f) => (!q || f.family.toLowerCase().includes(q)) && (!category || f.category === category));
    } catch (err) { error = err.message; }
    if (token !== shownFor) return;
    const page = google.slice(0, PAGE);
    previewNames(page.map((f) => f.family));
    const byName = new Map((listPromise ? await googleFonts().catch(() => []) : []).map((f) => [f.family, f]));

    const resultRow = (font, meta) => h("div", { class: "ed-font-row", role: "option" },
      h("button", { type: "button", class: "ed-font-pick", style: `font-family:${formatStack([font.family])}, ${FALLBACK[font.category] ?? "sans-serif"}`,
        title: `Use ${font.family} first`, onclick: () => pick(font) }, font.family),
      h("span", { class: "ed-row-meta" }, meta),
      h("button", { type: "button", class: "ed-icon-btn ed-font-add", title: `Add ${font.family} as a fallback`, "aria-label": `Add ${font.family} as a fallback`, onclick: () => pick(font, true) }, icon("plus", 14)));
    const section = (title, rows) => (rows.length ? [h("div", { class: "ed-font-section" }, title), ...rows] : []);
    const typed = query.trim();
    const exact = typed && [...used, ...project, ...system, ...google.map((f) => f.family)].some((f) => f.toLowerCase() === typed.toLowerCase());

    results.replaceChildren(...[
      ...(typed && !exact ? [h("div", { class: "ed-font-row" },
        h("button", { type: "button", class: "ed-font-pick", onclick: () => pick({ family: typed }) }, `Use “${typed}”`),
        h("span", { class: "ed-row-meta" }, "as typed"))] : []),
      ...section("Used in stylesheets", used.map((f) => resultRow(byName.get(f) ? { ...byName.get(f), google: !installed.includes(f) && !pageFamilies().includes(f) } : { family: f }, installed.includes(f) ? "installed" : "stylesheet"))),
      ...section("In this project", project.map((f) => resultRow(byName.get(f) ? { ...byName.get(f), google: false } : { family: f }, installed.includes(f) ? "installed" : "loaded by the page"))),
      ...(category ? [] : section("System", system.map((f) => resultRow({ family: f }, GENERIC.has(f.toLowerCase()) ? "generic" : "system")))),
      ...section(`Google Fonts${google.length > PAGE ? ` (${PAGE} of ${google.length})` : google.length ? ` (${google.length})` : ""}`,
        page.map((f) => resultRow({ ...f, google: !installed.includes(f.family) }, `${f.category.toLowerCase()} · ${f.variants.length} style${f.variants.length === 1 ? "" : "s"}${installed.includes(f.family) ? " · installed" : ""}`))),
      error ? h("p", { class: "ed-note" }, `${error} Project and system fonts still work.`) : null,
      !used.length && !project.length && !system.length && !page.length && !typed ? h("p", { class: "ed-note" }, "No fonts match.") : null,
    ].filter(Boolean));
  }

  function openPicker(i, again = false) {
    openIndex = i;
    memo.open = true;
    chosen = again ? memo.chosen ?? null : (memo.chosen = null);
    const search = h("input", { class: "ed-input", type: "search", placeholder: "Search fonts", "aria-label": "Search fonts", value: query });
    let timer = 0;
    search.addEventListener("input", () => { query = memo.query = search.value; clearTimeout(timer); timer = setTimeout(renderResults, 120); });
    const cat = h("select", { class: "ed-input ed-font-cat", "aria-label": "Category" },
      h("option", { value: "" }, "All categories"), CATEGORIES.map((c) => h("option", { value: c, selected: c === category || null }, c)));
    cat.addEventListener("change", () => { category = memo.category = cat.value; renderResults(); });
    panel.hidden = false;
    panel.replaceChildren(
      h("div", { class: "ed-var-head" }, h("span", { class: "ed-var-name" }, items[i].prop), h("span", { class: "ed-note" }, "click a font to put it first"), iconButton("x", "Close", close)),
      stackEl, h("div", { class: "ed-font-search" }, search, cat), installBox, results);
    renderStack();
    installBox.hidden = true;
    if (chosen) renderInstall();
    results.replaceChildren(h("p", { class: "ed-note" }, "Loading fonts…"));
    renderResults();
    refresh();
    search.focus({ preventScroll: again });
    onToggle(true);
  }

  refresh();
  return {
    el: h("div", {}, row, panel),
    refresh,
    reopen() {
      refresh();
      if (memo.open && items.length) openPicker(0, true);
    },
    toggle() {
      if (openIndex >= 0) return close();
      refresh();
      if (items.length) openPicker(0);
    },
  };
}

/**
 * A font stack as a field (Symbology's font type): a button in the first
 * font's face that opens the picker. Each pick is one finished change. key:
 * names the field, so its picker stays open when it's rebuilt after a change.
 * Returns { el, set(value), setDisabled(bool) }, like config.js's controls.
 */
const fontMemos = new Map();   // a font field's picker state, by key, kept while the field is rebuilt

export function fontControl(value, { onInput = () => {}, onChange = () => {}, ui, key } = {}) {
  let current = String(value ?? "");
  const face = h("span", { class: "ed-font-current" });
  const button = h("button", { type: "button", class: "ed-input ed-font-field", "aria-haspopup": "dialog" }, face, icon("next", 12));
  const strip = fontStrip({
    ui, whole: true, chips: false, name: "font",
    getText: () => current,
    replace: (start, end, text) => {
      current = current.slice(0, start) + text + current.slice(end);
      show();
      onInput(current);
      onChange(current);
    },
    onToggle: (open) => button.setAttribute("aria-expanded", String(open)),
    memo: key ? fontMemos.get(key) ?? fontMemos.set(key, {}).get(key) : {},
  });
  function show() {
    const first = parseStack(current)[0] ?? "";
    face.textContent = first || "—";
    face.style.fontFamily = current;
    button.title = current;
  }
  show();
  button.addEventListener("click", () => strip.toggle());
  strip.reopen();
  return {
    el: h("div", { class: "ed-control ed-font-control" }, button, strip.el),
    set(v) { current = String(v ?? ""); show(); strip.refresh(); },
    setDisabled(d) { button.disabled = d; },
  };
}
