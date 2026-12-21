// The symbol editor: a window beside Symbology's panel for building a level's
// symbol from layers (src/shared/symbol.js). Layers are listed top first;
// drag a row (or use its arrows) to reorder. Any layer can take the class's
// colour ("class colour"), so each class draws the same symbol in its own
// colour. A level with no symbol starts from the simple one it draws. Edits show live and each finished change is one undo step.
// A symbol's effects are kept with it (they show in its previews), but are
// edited in Symbology's Effects section, not here.
import { h, icon, iconButton } from "./ui.js";
import { control } from "./config.js";
import { toSVG, iconOf, symbolGeometry, MAX_GRADIENT_STOPS } from "./shared/symbol.js";
import { iconPicker } from "./icon-picker.js";

const POS = "carto-dev-editor:symbol-window";
const STAND_IN = "#8a8f98";   // the class colour in previews, for a level without a colour of its own
// Drag a window by its header; remember where it was left (key)
function dragBy(header, win, key) {
  const place = (x, y) => {
    const r = win.getBoundingClientRect();
    win.style.left = `${Math.min(Math.max(8, x), innerWidth - r.width - 8)}px`;
    win.style.top = `${Math.min(Math.max(8, y), innerHeight - r.height - 8)}px`;
  };
  header.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button")) return;
    const r = win.getBoundingClientRect();
    const dx = e.clientX - r.left, dy = e.clientY - r.top;
    const move = (ev) => place(ev.clientX - dx, ev.clientY - dy);
    const up = () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      const b = win.getBoundingClientRect();
      if (key) localStorage.setItem(key, JSON.stringify({ x: Math.round(b.left), y: Math.round(b.top) }));
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
  });
}
const clone = (v) => (v === undefined ? undefined : structuredClone(v));
const humanize = (id) => String(id ?? "").replace(/^[a-z]+\//, "").replace(/[_-]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());

// A new gradient: the layer's colour, lighter at the start
const NEW_GRADIENT = { type: "linear", angle: 90, stops: [[0, 0.35], [1, 0]] };
const DASHES = { solid: null, dashed: [6, 3], dotted: [1, 3], "dash dot": [6, 3, 1, 3], "long dash": [12, 4] };
const dashName = (d) => Object.entries(DASHES).find(([, v]) => JSON.stringify(v) === JSON.stringify(d ?? null))?.[0] ?? "dashed";

/**
 * Open the window. ctx: {
 *   title, geometry,
 *   get() -> the level's symbol (its own, inherited, or its simple look as layers),
 *   own() -> whether it's its own, stored() -> its own as it is in config,
 *   parent() -> the symbol set above it, if any,
 *   inheritedFrom: label of the level above it would come from (or null),
 *   showFrom(): optional, opens that level's settings,
 *   classColor() -> the level's colour, for previews,
 *   live(symbol) -> show a value without staging it, commit(label, to, from) -> stage it,
 *   icons -> the project's ICONS object (or null),
 * }
 * Returns { refresh(), close(), ctx }.
 */
export function openSymbolEditor(ui, ctx, { onClose } = {}) {
  let selected = 0;
  let picker = null;   // the icon picker window, when open
  let draft = clone(ctx.get());
  let before = clone(ctx.stored());

  const body = h("div", { class: "ed-popup-body ed-symwin-body" });
  const titleEl = h("div", { class: "ed-popup-title" });
  const subtitleEl = h("div", { class: "ed-popup-subtitle" });
  const header = h("header", { class: "ed-popup-header" },
    h("div", { class: "ed-popup-heading" }, titleEl, subtitleEl),
    iconButton("x", "Close", () => close()));
  const el = h("div", { class: "ed-popup ed-popup-wide ed-symwin", role: "dialog", "aria-label": "Symbol" }, header, body);
  ui.root.append(el);

  // Where it opens: where it was last, else to the left of the panel
  const place = (x, y) => {
    const r = el.getBoundingClientRect();
    el.style.left = `${Math.min(Math.max(8, x), innerWidth - r.width - 8)}px`;
    el.style.top = `${Math.min(Math.max(8, y), innerHeight - r.height - 8)}px`;
  };
  const saved = JSON.parse(localStorage.getItem(POS) || "null");
  // Never over the docked editor: beside it instead
  requestAnimationFrame(() => {
    const d = ui.dockRect?.(), w = el.getBoundingClientRect().width;
    let x = saved?.x ?? Math.max(8, innerWidth - 980);
    if (d && x < d.right && x + w > d.left) x = d.left > innerWidth / 2 ? d.left - w - 8 : d.right + 8;
    place(x, saved?.y ?? 90);
  });
  el.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.stopPropagation(); close(); }
  });
  dragBy(header, el, POS);

  function close() {
    closePicker();
    el.remove();
    onClose?.();
  }

  // The icon picker: its own window, over the symbol editor
  function closePicker() {
    picker?.remove();
    picker = null;
  }
  function openPicker() {
    closePicker();
    const head = h("header", { class: "ed-popup-header" },
      h("div", { class: "ed-popup-heading" }, h("div", { class: "ed-popup-title" }, "Icon")),
      iconButton("x", "Close", closePicker));
    const win = h("div", { class: "ed-popup ed-popup-wide ed-symwin ed-iconwin", role: "dialog", "aria-label": "Icon" }, head,
      h("div", { class: "ed-popup-body ed-symwin-body" }, iconPicker({
        ui, icons: ctx.icons,
        onPick: (ic) => { const i = selected; closePicker(); change("symbol: icon", (d) => { d.layers[i].icon = ic.id; }); },
      })));
    win.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); closePicker(); } });
    ui.root.append(win);
    const r = el.getBoundingClientRect();
    win.style.left = `${Math.min(r.left + 24, innerWidth - 420)}px`;
    win.style.top = `${Math.min(r.top + 40, innerHeight - 200)}px`;
    dragBy(head, win);
    picker = win;
    requestAnimationFrame(() => win.querySelector("input[type=search]")?.focus());
  }

  // ---- changes: live while dragging, one undo step when done
  const geometry = () => ctx.geometry ?? symbolGeometry(draft);
  const layers = () => draft?.layers ?? [];
  function live() { ctx.live(clone(draft)); }
  function commit(label) {
    const to = clone(draft);
    ctx.commit(label, to, before);
    before = clone(to);
  }
  // A change to the structure (add, remove, reorder...): straight to one step
  function change(label, fn) {
    if (!draft) draft = { layers: [] };
    fn(draft);
    live();
    commit(label);
    render();
  }

  // ---- previews
  const preview = (sym, size, box = size) => {
    const wrap = h("span", { class: "ed-sympreview", style: `width:${box}px;height:${box}px` });
    wrap.innerHTML = toSVG(sym, { color: ctx.classColor() ?? STAND_IN, icons: ctx.icons ?? {}, geometry: geometry(), box });
    return wrap;
  };
  const layerPreview = (l) => preview({ layers: [{ ...l, enabled: true }] }, 22);

  // ---- the layer list
  function layerRow(l, i) {
    const name = l.type === "stroke" ? `Stroke${l.dash ? ` (${dashName(l.dash)})` : ""}` : l.type === "fill" ? (l.hatch ? "Hatch fill" : l.gradient ? "Gradient fill" : "Fill") : humanize(l.icon ?? "shape/circle");
    const cc = l.classColor ? (l.type ? "class colour" : `class colour: ${l.classColor}`) : null;
    const pick = () => { selected = i; render(); };
    const row = h("div", {
      class: "ed-symlayer", role: "option", "aria-selected": String(i === selected), draggable: "true", tabindex: "0",
      "data-off": l.enabled === false || null,
      onclick: (e) => { if (!e.target.closest("button")) pick(); },
      onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); } },
    },
    h("span", { class: "ed-symlayer-grip", "aria-hidden": "true" }, icon("grip", 12)),
    layerPreview(l),
    h("span", { class: "ed-symlayer-name" }, name, cc ? h("span", { class: "ed-tag" }, cc) : null),
    iconButton("up", "Move up", () => i > 0 && change("symbol: reorder", (d) => { d.layers.splice(i - 1, 0, d.layers.splice(i, 1)[0]); selected = i - 1; }), { disabled: i === 0 }),
    h("button", { type: "button", class: "ed-icon-btn", title: l.enabled === false ? "Show" : "Hide", "aria-pressed": String(l.enabled !== false),
      onclick: () => change(`symbol: ${l.enabled === false ? "show" : "hide"} layer`, (d) => { d.layers[i].enabled = d.layers[i].enabled === false ? undefined : false; }) },
    icon(l.enabled === false ? "dot" : "check", 14)),
    iconButton("x", "Remove layer", () => change("symbol: remove layer", (d) => { d.layers.splice(i, 1); selected = Math.max(0, Math.min(selected, d.layers.length - 1)); }), { disabled: layers().length === 1 }));
    // Drag to reorder
    row.addEventListener("dragstart", (e) => { e.dataTransfer.setData("text/x-symbol-layer", String(i)); e.dataTransfer.effectAllowed = "move"; });
    row.addEventListener("dragover", (e) => { if (e.dataTransfer.types.includes("text/x-symbol-layer")) { e.preventDefault(); row.dataset.drop = ""; } });
    row.addEventListener("dragleave", () => { delete row.dataset.drop; });
    row.addEventListener("drop", (e) => {
      e.preventDefault();
      const from = Number(e.dataTransfer.getData("text/x-symbol-layer"));
      if (from !== i) change("symbol: reorder", (d) => { d.layers.splice(i, 0, d.layers.splice(from, 1)[0]); selected = i; });
    });
    return row;
  }

  function addButtons() {
    const g = geometry();
    // New markers are sized to the ones there
    const biggest = Math.max(0, ...layers().filter((l) => !l.type).map((l) => l.size ?? 12)) || 12;
    const add = (label, layer) => h("button", { type: "button", class: "ed-btn", onclick: () => change(`symbol: add ${label.toLowerCase()}`, (d) => {
      // Until some part takes the class colour, the new layer does
      if (!d.layers.some((x) => x.classColor)) layer.classColor = layer.type ? true : "fill";
      d.layers.unshift(layer);
      selected = 0;
      if (layer.icon === "pick") { layer.icon = "shape/circle"; requestAnimationFrame(openPicker); }
    }) }, icon("plus", 12), ` ${label}`);
    if (g === "point") {
      return [add("Shape", { icon: "shape/circle", size: biggest, fill: "#ffffff", stroke: "#333333", strokeWidth: 0 }),
        add("Icon", { icon: "pick", size: Math.max(1, Math.round(biggest * 1.5) / 2), fill: "#ffffff" })];
    }
    return [add("Stroke", { type: "stroke", color: "#333333", width: 1 }),
      ...(g === "polygon" ? [add("Fill", { type: "fill", color: "#888888", opacity: 0.5 }), add("Gradient", { type: "fill", color: "#888888", gradient: clone(NEW_GRADIENT) }),
      add("Hatch", { type: "fill", color: "#333333", hatch: { angle: 45, spacing: 6, width: 1 } })] : [])];
  }

  // ---- the selected layer's properties
  function prop(label, def, get, set, path) {
    const ctl = control(def, get(), {
      onInput: (v) => { set(v); live(); },
      onChange: (v) => { set(v); live(); commit(`symbol: ${label.toLowerCase()}`); refreshPreviews(); },
    });
    return h("div", { class: "ed-field", "data-path": path }, h("div", { class: "ed-field-head" }, h("span", { class: "ed-field-label" }, label)), ctl.el);
  }
  function classColourChoice(l) {
    const opts = l.type ? [["none", "None"], ["on", "Yes"]] : [["none", "None"], ["fill", "Fill"], ["stroke", "Stroke"], ["both", "Both"]];
    const now = l.classColor ? (l.type ? "on" : l.classColor) : "none";
    return h("div", { class: "ed-field" },
      h("div", { class: "ed-field-head" }, h("span", { class: "ed-field-label" }, "Inherits class colour"),
        h("div", { class: "ed-seg", role: "group", "aria-label": "Which part inherits the class colour" }, opts.map(([id, label]) => h("button", {
          type: "button", "aria-pressed": String(id === now),
          onclick: () => change("symbol: class colour", (d) => {
            const target = d.layers[selected];
            if (id === "none") delete target.classColor;
            else target.classColor = l.type ? true : id;
          }),
        }, label)))));
  }
  function layerProps(l) {
    const L = () => draft.layers[selected];
    const num = (label, key, min, max, step, unit, dflt = 0) => prop(label, { type: "number", min, max, step, unit }, () => L()[key] ?? dflt, (v) => { L()[key] = v; }, key);
    const colour = (label, key, dflt) => prop(label, { type: "color" }, () => L()[key] ?? dflt, (v) => { L()[key] = v; }, key);
    const opacity = (label, key) => prop(label, { type: "opacity" }, () => L()[key] ?? 1, (v) => { L()[key] = v; }, key);
    const takes = (part) => (l.type ? !!l.classColor : l.classColor === part || l.classColor === "both");
    const out = [];
    if (!l.type) {
      const ic = iconOf(l.icon, ctx.icons ?? {});
      out.push(h("div", { class: "ed-field" },
        h("div", { class: "ed-field-head" }, h("span", { class: "ed-field-label" }, "Icon")),
        h("button", { type: "button", class: "ed-btn ed-symicon-btn", onclick: openPicker },
          ic ? layerPreview({ ...l, fill: "#dddddd", stroke: null, classColor: null }) : null, humanize(l.icon), icon("next", 12))));
      out.push(
        num("Size", "size", 1, 80, 0.5, "px", 12),
        num("Offset x", "offsetX", -40, 40, 0.5, "px"),
        num("Offset y", "offsetY", -40, 40, 0.5, "px"),
        num("Rotation", "rotation", -180, 180, 1, "°"),
        classColourChoice(l),
        takes("fill") ? null : colour("Fill", "fill", "#ffffff"),
        opacity("Fill opacity", "fillOpacity"),
        takes("stroke") ? null : colour("Stroke", "stroke", "#333333"),
        num("Stroke width", "strokeWidth", 0, 10, 0.25, "px"),
        opacity("Stroke opacity", "strokeOpacity"),
      );
    } else if (l.type === "stroke") {
      out.push(
        classColourChoice(l),
        takes() ? null : colour("Colour", "color", "#333333"),
        num("Width", "width", 0, 20, 0.25, "px", 1),
        opacity("Opacity", "opacity"),
        prop("Dashes", { type: "select", options: Object.keys(DASHES) }, () => dashName(L().dash), (v) => { L().dash = DASHES[v] ?? undefined; }, "dash"),
        prop("Ends", { type: "select", options: ["round", "butt", "square"] }, () => L().cap ?? "round", (v) => { L().cap = v; }, "cap"),
      );
    } else {
      out.push(
        classColourChoice(l),
        takes() ? null : colour("Colour", "color", "#888888"),
        opacity("Opacity", "opacity"),
      );
      if (!l.hatch) out.push(...gradientProps(l));
      if (l.hatch) {
        const hn = (label, key, min, max, step, unit, dflt) => prop(label, { type: "number", min, max, step, unit }, () => L().hatch[key] ?? dflt, (v) => { L().hatch[key] = v; }, key);
        out.push(hn("Hatch angle", "angle", -90, 90, 5, "°", 45), hn("Line spacing", "spacing", 2, 40, 0.5, "px", 6), hn("Line width", "width", 0.25, 10, 0.25, "px", 1));
      }
    }
    return out;
  }

  // A fill's gradient: none, linear or radial; its angle; 2–4 stops, each a colour or the layer's own (lighter or darker)
  function seg(label, opts, now, onPick, aria) {
    return h("div", { class: "ed-field" },
      h("div", { class: "ed-field-head" }, h("span", { class: "ed-field-label" }, label),
        h("div", { class: "ed-seg", role: "group", "aria-label": aria ?? label }, opts.map(([id, text]) => h("button", {
          type: "button", "aria-pressed": String(id === now), onclick: () => onPick(id),
        }, text)))));
  }
  function gradientProps(l) {
    const G = () => draft.layers[selected].gradient;
    const g = l.gradient;
    const out = [seg("Gradient", [["none", "None"], ["linear", "Linear"], ["radial", "Radial"]], g ? g.type ?? "linear" : "none",
      (id) => change("symbol: gradient", (d) => {
        const t = d.layers[selected];
        if (id === "none") delete t.gradient;
        else t.gradient = { ...(t.gradient ?? clone(NEW_GRADIENT)), type: id };
      }))];
    if (!g) return out;
    if ((g.type ?? "linear") === "linear") out.push(prop("Angle", { type: "number", min: -180, max: 180, step: 5, unit: "°" }, () => G().angle ?? 0, (v) => { G().angle = v; }, "gradient.angle"));
    const stops = g.stops ?? [];
    stops.forEach(([, c], j) => {
      const S = () => G().stops[j];
      const fromLayer = typeof c === "number";
      out.push(h("h4", { class: "ed-subhead" }, j === 0 ? "Start" : j === stops.length - 1 ? "End" : `Stop ${j}`,
        iconButton("x", "Remove stop", () => change("symbol: remove stop", (d) => { d.layers[selected].gradient.stops.splice(j, 1); }), { disabled: stops.length <= 2 })));
      out.push(
        prop("Place", { type: "number", min: 0, max: 100, step: 1, unit: "%" }, () => Math.round((S()[0] ?? 0) * 100), (v) => { S()[0] = v / 100; }, `gradient.stops.${j}.at`),
        seg("Colour", [["layer", "Layer"], ["own", "Own"]], fromLayer ? "layer" : "own",
          (id) => change("symbol: stop colour", (d) => { const st = d.layers[selected].gradient.stops[j]; st[1] = id === "layer" ? 0 : (typeof st[1] === "string" ? st[1] : "#888888"); }), "Stop colour"),
        fromLayer
          ? prop("Lighter / darker", { type: "number", min: -100, max: 100, step: 5, unit: "%" }, () => Math.round(S()[1] * 100), (v) => { S()[1] = v / 100; }, `gradient.stops.${j}.shade`)
          : prop("Stop colour", { type: "color" }, () => S()[1], (v) => { S()[1] = v; }, `gradient.stops.${j}.color`),
        prop("Stop opacity", { type: "opacity" }, () => S()[2] ?? 1, (v) => { if (v === 1) S().length = 2; else { S()[2] = v; } }, `gradient.stops.${j}.opacity`),
      );
    });
    out.push(h("div", { class: "ed-actions-row" }, h("button", {
      type: "button", class: "ed-btn", disabled: stops.length >= MAX_GRADIENT_STOPS,
      onclick: () => change("symbol: add stop", (d) => {
        const st = d.layers[selected].gradient.stops;
        // Halfway along the widest gap
        let at = 0.5, gap = -1;
        const sorted = [...st].sort((a, b) => a[0] - b[0]);
        for (let k = 1; k < sorted.length; k++) if (sorted[k][0] - sorted[k - 1][0] > gap) { gap = sorted[k][0] - sorted[k - 1][0]; at = (sorted[k][0] + sorted[k - 1][0]) / 2; }
        st.push([+at.toFixed(3), 0]);
        st.sort((a, b) => a[0] - b[0]);
      }),
    }, icon("plus", 12), " Stop")));
    return out;
  }

  let bigPreview = null;
  function refreshPreviews() {
    bigPreview?.replaceWith((bigPreview = preview(draft, 72, 96)));
    body.querySelectorAll(".ed-symlayer").forEach((row, i) => {
      const l = layers()[i];
      if (l) row.querySelector(".ed-sympreview")?.replaceWith(layerPreview(l));
    });
  }

  function render() {
    titleEl.textContent = `Symbol · ${ctx.title}`;
    if (ctx.own()) subtitleEl.textContent = "Custom";
    else if (ctx.parent()?.layers?.length) {
      subtitleEl.replaceChildren("From ", ctx.showFrom
        ? h("button", { type: "button", class: "ed-link", onclick: () => ctx.showFrom() }, ctx.inheritedFrom)
        : ctx.inheritedFrom);
    } else subtitleEl.textContent = "Default";
    selected = Math.min(selected, Math.max(0, layers().length - 1));
    bigPreview = preview(draft, 72, 96);
    const sel = layers()[selected];
    body.replaceChildren(...[
      h("div", { class: "ed-symhead" }, bigPreview,
        h("div", { class: "ed-symhead-text" },
          ctx.own() && ctx.inheritedFrom
            ? h("button", { type: "button", class: "ed-btn", onclick: () => { ctx.commit("symbol: use the level above's", undefined, before); draft = clone(ctx.get()); before = undefined; render(); } }, ctx.parent()?.layers?.length ? `Use ${ctx.inheritedFrom}'s` : "Use default")
            : null,
          ctx.own() && !ctx.inheritedFrom
            ? h("button", { type: "button", class: "ed-btn", onclick: () => { ctx.commit("symbol: remove", undefined, before); close(); } }, "Remove symbol")
            : null)),
      h("h3", { class: "ed-section-title" }, "Layers"),
      h("div", { class: "ed-symlayers", role: "listbox", "aria-label": "Symbol layers" }, layers().map(layerRow)),
      h("div", { class: "ed-actions-row" }, addButtons()),
      sel ? [h("h3", { class: "ed-section-title" }, "Layer"), ...layerProps(sel)] : null,
    ].flat(Infinity).filter(Boolean));
  }

  render();
  return {
    ctx,
    // After undo/redo or another change: start again from the level's symbol
    refresh(next = ctx) {
      ctx = next;
      draft = clone(ctx.get());
      before = clone(ctx.stored());
      render();
    },
    close,
  };
}
