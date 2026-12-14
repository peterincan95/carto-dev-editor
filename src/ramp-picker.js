// The colour ramp control (field type "colormap"): the current ramp as a
// gradient, a reverse button, and a list of every cmocean and Scientific
// colour map to search and filter by type. Clicking a ramp picks it and
// shows it on the map (one undo step); hovering only highlights the row.
// "Custom gradient" at the top of the list makes the ramp the user's own,
// starting from the current one, and opens the gradient editor
// (src/gradient-editor.js) under the control.
//
// Its value is { id, reverse }: id a ramp id, or a custom gradient's stops.
// In config that's two keys, `colormap` and `reverseColormap`
// (reverseKeyOf() gives the reverse key for any key name).
import { h, icon } from "./ui.js";
import { COLORMAPS, colormap, rampCss, rampAt, isGradient } from "./shared/ramp.js";
import { gradientEditor } from "./gradient-editor.js";

const TYPES = { sequential: "Sequential", diverging: "Diverging", multi: "Multi-sequential" };

/** The reverse key that goes with a ramp key: "colormap" -> "reverseColormap" */
export const reverseKeyOf = (key, def = {}) => def.reverse ?? `reverse${key.charAt(0).toUpperCase()}${key.slice(1)}`;

/** Is a value a ramp: a ramp id, or a custom gradient's stops? */
export const isRampId = (v) => (typeof v === "string" && !!colormap(v)) || isGradient(v);

const nameOf = (id) => (isGradient(id) ? "Custom gradient" : colormap(id)?.name ?? (id || "none"));
const libOf = (id) => (isGradient(id) ? `${id.length} stops` : colormap(id)?.library ?? "unknown ramp");

/** A custom gradient that looks like a ramp: 5 stops taken from it */
const gradientFrom = (id) => Array.from({ length: 5 }, (_, i) => [i / 4, rampAt(id ?? COLORMAPS[0].id, i / 4)]);
// A gradient as shown, reversed or not, and back
const flip = (g) => g.map(([t, c]) => [+(1 - t).toFixed(4), c]).reverse();

export function rampControl(def, value, { onInput = () => {}, onChange = () => {} } = {}) {
  // id null: no ramp yet (a class list whose colours were set by hand)
  let current = { id: value?.id ?? null, reverse: !!value?.reverse };
  let disabled = false;
  const steps = () => (typeof def.steps === "function" ? def.steps() : def.steps ?? 0);

  const bar = h("span", { class: "ed-ramp-bar" });
  const name = h("span", { class: "ed-ramp-name" });
  const lib = h("span", { class: "ed-note" });
  const button = h("button", { type: "button", class: "ed-ramp-btn", "aria-expanded": "false", "aria-haspopup": "listbox" },
    bar, h("span", { class: "ed-ramp-label" }, name, lib), icon("next", 14));
  const rev = h("button", { type: "button", class: "ed-icon-btn ed-ramp-rev", title: "Reverse the ramp", "aria-label": "Reverse the ramp", "aria-pressed": "false" }, icon("swap", 16));
  const panel = h("div", { class: "ed-ramp-panel", hidden: true });
  const custom = h("div", { class: "ed-ramp-custom" });
  let editor = null;

  // The gradient editor, while the ramp is custom (it edits the gradient as shown)
  function showEditor() {
    if (!isGradient(current.id)) { editor = null; custom.replaceChildren(); return; }
    const shown = current.reverse ? flip(current.id) : current.id;
    const value = (g) => ({ id: current.reverse ? flip(g) : g, reverse: current.reverse });
    if (editor) { editor.set(shown); return; }
    editor = gradientEditor(shown, {
      onInput: (g) => { current = value(g); showBar(); onInput(current); },
      onChange: (g) => { current = value(g); showBar(); onChange(current); },
    });
    custom.replaceChildren(editor.el);
  }

  function show() {
    showBar();
    showEditor();
  }
  function showBar() {
    bar.style.background = current.id ? rampCss(current.id, current.reverse, steps()) : "";
    bar.toggleAttribute("data-empty", !current.id);
    name.textContent = current.id ? nameOf(current.id) : def.placeholder ?? "Choose a ramp";
    lib.textContent = current.id ? ` ${libOf(current.id)}${current.reverse ? " · reversed" : ""}` : "";
    rev.setAttribute("aria-pressed", String(current.reverse));
    rev.disabled = disabled || !current.id;
  }

  // ---- the list
  let query = "", type = "";
  let before = null;   // the value when the list opened: its row is marked
  const search = h("input", { class: "ed-input", type: "search", placeholder: "Search ramps", "aria-label": "Search ramps" });
  const typeSel = h("select", { class: "ed-input ed-ramp-type", "aria-label": "Ramp type" },
    h("option", { value: "" }, "All types"), Object.entries(TYPES).map(([v, l]) => h("option", { value: v }, l)));
  const list = h("div", { class: "ed-ramp-list", role: "listbox", "aria-label": "Colour ramps" });

  function renderList() {
    const q = query.trim().toLowerCase();
    const maps = COLORMAPS.filter((m) => (!type || m.type === type) && (!q || `${m.name} ${m.library} ${m.type}`.toLowerCase().includes(q)));
    const libs = [...new Set(maps.map((m) => m.library))];
    // Custom: the gradient there is, or one to start from the current ramp
    const own = isGradient(before?.id);
    const g = own ? before.id : gradientFrom(before?.id);
    const customRow = !type && (!q || "custom gradient".includes(q)) ? [
      h("div", { class: "ed-font-section" }, "Custom"),
      (() => {
        const row = h("button", { type: "button", class: "ed-ramp-row", role: "option", "aria-selected": String(own), title: "Custom gradient" },
          h("span", { class: "ed-ramp-bar", style: `background:${rampCss(g, current.reverse, steps())}` }),
          h("span", { class: "ed-ramp-row-name" }, "Custom gradient"),
          h("span", { class: "ed-note" }, `${g.length} stops`));
        row.addEventListener("click", () => pick({ id: g, reverse: current.reverse }));
        return row;
      })(),
    ] : [];
    list.replaceChildren(...customRow, ...libs.flatMap((l) => [
      h("div", { class: "ed-font-section" }, l),
      ...maps.filter((m) => m.library === l).map((m) => {
        const row = h("button", {
          type: "button", class: "ed-ramp-row", role: "option", "aria-selected": String(m.id === before?.id),
          title: `${m.name} (${TYPES[m.type] ?? m.type})`,
        },
        h("span", { class: "ed-ramp-bar", style: `background:${rampCss(m.id, current.reverse, steps())}` }),
        h("span", { class: "ed-ramp-row-name" }, m.name),
        h("span", { class: "ed-note" }, (TYPES[m.type] ?? m.type).toLowerCase()));
        row.addEventListener("click", () => pick({ id: m.id, reverse: current.reverse }));
        return row;
      }),
    ]));
    if (!maps.length && !customRow.length) list.append(h("p", { class: "ed-note" }, "No ramps match."));
  }

  function open() {
    before = { ...current };
    panel.hidden = false;
    button.setAttribute("aria-expanded", "true");
    renderList();
    list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "center" });
    search.focus();
  }
  function close() {
    if (panel.hidden) return;
    before = null;
    panel.hidden = true;
    button.setAttribute("aria-expanded", "false");
  }
  function pick(v) {
    current = v;
    before = null;
    show();
    close();
    onChange(v);
  }

  search.addEventListener("input", () => { query = search.value; renderList(); });
  search.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.stopPropagation(); close(); button.focus(); }
    if (e.key === "ArrowDown") { e.preventDefault(); list.querySelector(".ed-ramp-row")?.focus(); }
  });
  list.addEventListener("keydown", (e) => {
    const rows = [...list.querySelectorAll(".ed-ramp-row")];
    const i = rows.indexOf(document.activeElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
    }
    if (e.key === "Escape") { e.stopPropagation(); close(); button.focus(); }
  });
  typeSel.addEventListener("change", () => { type = typeSel.value; renderList(); });
  button.addEventListener("click", () => (panel.hidden ? open() : close()));
  rev.addEventListener("click", () => pick({ id: current.id, reverse: !current.reverse }));
  panel.append(h("div", { class: "ed-font-search" }, search, typeSel), list);

  show();
  return {
    el: h("div", { class: "ed-ramp" }, h("div", { class: "ed-control" }, button, rev), panel, custom),
    set(v) { current = { id: v?.id ?? null, reverse: !!v?.reverse }; show(); },
    setDisabled(d) { disabled = d; button.disabled = d; custom.inert = d; if (d) close(); show(); },
    redraw: show,
  };
}

/**
 * The edits that store a ramp value under an object: [{ path, to }] for the
 * ramp key, and the reverse key when it's there or now true.
 */
export function rampEdits(obj, objPath, key, def, v) {
  const rk = reverseKeyOf(key, def);
  const out = [{ path: [...objPath, key], to: v.id }];
  if (rk in obj || v.reverse) out.push({ path: [...objPath, rk], to: !!v.reverse });
  return out;
}

/** A ramp value as stored under an object */
export const rampValueOf = (obj, key, def) => ({ id: obj?.[key], reverse: !!obj?.[reverseKeyOf(key, def)] });
