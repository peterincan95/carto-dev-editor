// The icon picker of the symbol editor: built-in shapes, the icon libraries
// (one tab each), and the project's own uploaded SVGs. Each library lists by
// category or A–Z, with search. Libraries refresh only from "Check for updates".
import { h, icon, request } from "./ui.js";
import { SHAPES } from "./shared/symbol.js";
import { svgToIcon, slugOfFile } from "./svg-upload.js";

const STORE = "carto-dev-editor:icon-picker";
const PAGE = 300;   // icons drawn at first in an A–Z list (more on demand)
const memo = {};    // lib -> { version, checked, icons, stale }
const humanize = (id) => id.replace(/[_-]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());

/** An icon as a small SVG element */
export function iconSvg(d, box, size = 24, rule = "nonzero") {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", box.join(" ").replace(/^(\S+) (\S+) (\S+) (\S+)$/, (_, a, b, c, e) => `${a} ${b} ${c - a} ${e - b}`));
  svg.setAttribute("width", size);
  svg.setAttribute("height", size);
  svg.setAttribute("aria-hidden", "true");
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p.setAttribute("d", d);
  p.setAttribute("fill", "currentColor");
  p.setAttribute("fill-rule", rule);
  svg.append(p);
  return svg;
}

/**
 * The picker: el to put in a panel. onPick({ id, d, box, rule, from }) with a
 * chosen icon (already copied into the project for library icons and uploads).
 * icons: the project's icons module object (ICONS), or null without one.
 */
export function iconPicker({ ui, icons, onPick }) {
  const saved = JSON.parse(localStorage.getItem(STORE) || "{}");
  const state = { tab: saved.tab ?? "shape", sort: saved.sort ?? "category", query: "", shown: PAGE, open: new Set(saved.open ?? []), message: "" };
  const save = () => localStorage.setItem(STORE, JSON.stringify({ tab: state.tab, sort: state.sort, open: [...state.open] }));
  const el = h("div", { class: "ed-iconpick" });
  let libs = [];
  request("icons-libraries", {}).then((l) => { libs = l; render(); }).catch(() => {});

  const tabs = () => [
    { id: "shape", label: "Shapes" },
    ...(icons ? [{ id: "calcite", label: "Calcite" }, { id: "pinhead", label: "Pinhead" }, { id: "custom", label: "Uploaded" }] : []),
  ];

  async function load(lib) {
    if (memo[lib]) return memo[lib];
    memo[lib] = request("icons-list", { lib }).catch((err) => { delete memo[lib]; throw err; });
    return memo[lib];
  }

  // Copy a chosen icon into the project, then hand it on
  async function choose(ic) {
    if (ic.id.startsWith("shape/")) { onPick(ic); return; }
    try {
      if (!icons[ic.id] || icons[ic.id].d !== ic.d) {
        const res = await request("icons-install", { icons: [{ id: ic.id, d: ic.d, box: ic.box, rule: ic.rule, from: ic.from }] });
        Object.assign(icons, res.icons);
      }
      onPick(ic);
    } catch (err) { ui.toast(err.message, "error"); }
  }

  async function upload(file) {
    try {
      const parsed = svgToIcon(await file.text());
      const id = `custom/${slugOfFile(file.name)}`;
      await choose({ id, ...parsed, from: `upload ${file.name}`.slice(0, 60) });
      if (parsed.colours.length > 1) ui.toast(`${file.name} had ${parsed.colours.length} colours; it's one colour now, set by the symbol layer.`);
    } catch (err) { ui.toast(err.message, "error"); }
  }

  async function check(lib) {
    state.message = "Checking…";
    render();
    try {
      const r = await request("icons-check", { lib });
      delete memo[lib];
      libs = await request("icons-libraries", {});
      const what = [r.added.length && `${r.added.length} new`, r.changed.length && `${r.changed.length} changed`, r.removed.length && `${r.removed.length} removed`].filter(Boolean).join(", ");
      state.message = r.from === r.to && !what ? `Up to date (${r.to}).` : `${r.from ?? "—"} → ${r.to}${what ? `: ${what}` : ""}.`;
    } catch (err) { state.message = err.message; }
    render();
  }
  async function updateUsed(lib) {
    try {
      const r = await request("icons-update-used", { lib });
      Object.assign(icons, r.icons);
      delete memo[lib];
      state.message = `Updated ${r.updated.length} icon${r.updated.length === 1 ? "" : "s"} in use.`;
      ui.toast("Icons updated. Reload the page to redraw them everywhere.");
      render();
    } catch (err) { ui.toast(err.message, "error"); }
  }

  const cell = (ic) => h("button", {
    type: "button", class: "ed-iconpick-cell", title: `${ic.name}${ic.keywords?.length ? ` · ${ic.keywords.slice(0, 4).join(", ")}` : ""}`,
    "aria-label": ic.name, onclick: () => choose(ic),
  }, iconSvg(ic.d, ic.box, 24, ic.rule));

  async function render() {
    const tab = state.tab;
    const q = state.query.trim().toLowerCase();
    const search = h("input", { type: "search", class: "ed-input", placeholder: "Search icons", "aria-label": "Search icons", value: state.query });
    search.addEventListener("input", () => {
      state.query = search.value;
      state.shown = PAGE;
      render().then(() => { const s = el.querySelector("input[type=search]"); s.focus(); s.setSelectionRange(s.value.length, s.value.length); });
    });
    const head = h("div", { class: "ed-iconpick-head" },
      h("div", { class: "ed-seg ed-iconpick-tabs", role: "tablist" }, tabs().map((t) => h("button", {
        type: "button", role: "tab", "aria-selected": String(t.id === tab), "aria-pressed": String(t.id === tab),
        onclick: () => { state.tab = t.id; state.shown = PAGE; state.message = ""; save(); render(); },
      }, t.label))),
      search,
      ["calcite", "pinhead"].includes(tab)
        ? h("div", { class: "ed-seg", role: "group", "aria-label": "Order" }, [["category", "Category"], ["az", "A–Z"]].map(([id, label]) => h("button", {
          type: "button", "aria-pressed": String(state.sort === id), onclick: () => { state.sort = id; state.shown = PAGE; save(); render(); },
        }, label)))
        : null);

    let list = [], foot = null, body;
    if (tab === "shape") {
      list = Object.entries(SHAPES).map(([k, d]) => ({ id: `shape/${k}`, name: humanize(k), d, box: [0, 0, 16, 16] }));
    } else if (tab === "custom") {
      list = Object.entries(icons ?? {}).filter(([id]) => id.startsWith("custom/")).map(([id, ic]) => ({ id, name: humanize(id.slice(7)), ...ic }));
      const input = h("input", { type: "file", accept: ".svg,image/svg+xml", hidden: true });
      input.addEventListener("change", () => { if (input.files[0]) upload(input.files[0]); input.value = ""; });
      foot = h("div", { class: "ed-iconpick-foot" }, input,
        h("button", { type: "button", class: "ed-btn", onclick: () => input.click() }, icon("plus", 12), " Upload SVG"));
    } else {
      el.replaceChildren(head, h("p", { class: "ed-note" }, "Loading…"));
      let data;
      try { data = await load(tab); } catch (err) {
        el.replaceChildren(head, h("p", { class: "ed-note", "data-kind": "error" }, err.message));
        return;
      }
      if (state.tab !== tab) return;
      list = data.icons.filter((ic) => !ic.sensitive).map((ic) => ({ ...ic, from: `${tab} ${data.version}` }));
      const info = libs.find((l) => l.id === tab);
      foot = h("div", { class: "ed-iconpick-foot" },
        h("span", { class: "ed-note" }, `${info?.label ?? tab} ${data.version} · ${list.length} icons · checked ${new Date(data.checked).toLocaleDateString()}`),
        h("button", { type: "button", class: "ed-btn", onclick: () => check(tab) }, "Check for updates"),
        data.stale?.length ? h("button", { type: "button", class: "ed-btn", onclick: () => updateUsed(tab) }, `Update ${data.stale.length} icon${data.stale.length === 1 ? "" : "s"} in use`) : null,
        state.message ? h("span", { class: "ed-note", role: "status" }, state.message) : null,
        info?.licence ? h("p", { class: "ed-note ed-iconpick-licence" }, info.licence) : null);
    }
    const matches = q ? list.filter((ic) => [ic.name, ic.id, ic.category, ...(ic.keywords ?? [])].join(" ").toLowerCase().includes(q)) : list;
    if (!matches.length) body = h("p", { class: "ed-note" }, q ? "No icons match." : tab === "custom" ? "No uploaded icons yet." : "No icons.");
    else if (state.sort === "category" && ["calcite", "pinhead"].includes(tab)) {
      const cats = new Map();
      for (const ic of matches) { if (!cats.has(ic.category)) cats.set(ic.category, []); cats.get(ic.category).push(ic); }
      body = [...cats.entries()].sort(([a], [b]) => (a === "Other") - (b === "Other") || a.localeCompare(b)).map(([cat, items]) => {
        const key = `${tab}|${cat}`;
        const det = h("details", { class: "ed-group", open: !!q || state.open.has(key) },
          h("summary", {}, cat, h("span", { class: "ed-note" }, ` ${items.length}`)));
        // Icons drawn when the category opens
        const fill = () => { if (det.open && det.children.length === 1) det.append(h("div", { class: "ed-iconpick-grid" }, items.map(cell))); };
        det.addEventListener("toggle", () => {
          if (!q) { if (det.open) state.open.add(key); else state.open.delete(key); save(); }
          fill();
        });
        fill();
        return det;
      });
    } else {
      const sorted = [...matches].sort((a, b) => a.name.localeCompare(b.name));
      body = [h("div", { class: "ed-iconpick-grid" }, sorted.slice(0, state.shown).map(cell)),
        sorted.length > state.shown ? h("button", { type: "button", class: "ed-btn", onclick: () => { state.shown += PAGE * 3; render(); } }, `Show more (${sorted.length - state.shown})`) : null];
    }
    const scroll = el.querySelector(".ed-iconpick-body")?.scrollTop ?? 0;
    el.replaceChildren(head, h("div", { class: "ed-iconpick-body" }, body), foot);
    el.querySelector(".ed-iconpick-body").scrollTop = scroll;
  }
  render();
  return el;
}
