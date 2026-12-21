// Symbology mode: the map's layers and their symbol hierarchy (layer ->
// group -> class ...), with every symbol property editable. Turning the mode
// on opens the layer tree; click a feature on the map to jump to its class.
// The map still pans and zooms while the mode is on.
//
// A level can set its own value for a property, derive it from the level
// above (a lighter colour, a bigger size), or inherit it. Editing a level
// changes every level below it that inherits. The app draws with the same
// rules (src/shared/resolve.js, copied into the app).
//
// Edits apply live and each finished change (slider released, colour picked)
// is one undo step, staged for Save. They write into the config module the
// layer's objects live in.
//
// The app registers its layers:
//
//   editor.register("symbology", {
//     refresh,                        redraw after a change
//     pick(event),                    optional: what's under the pointer -> { layer: id, node: configObject } | null
//     layers: [{
//       id, label,
//       geometry: "point",            point, line or polygon: the shape of its swatches (ArcGIS layers: read from the layer)
//       node: CONFIG.tracks,          the layer's config object
//       visible: { get, set },        shows and hides the layer, for the list's eye and solo buttons
//                                     (not needed with an ArcGIS layer: its own visible is used)
//       props: {                      every property, at any level: name -> field definition
//         width:   { type: "number", min: 0, max: 8, step: 0.5, unit: "px" },
//         opacity: { type: "opacity" },
//         color:   { type: "color" },
//       },
//       own: ["width", "opacity"],    the properties set at the layer level
//       derive: { color: "lighten" }, optional: how a level can derive a property (see resolve.js)
//       fallback: {                   optional: where a level that lists a prop but has no value gets one, when not from above
//         color: { from: "Points", get: (obj, chain) => ...,     from: a label for its source
//                  node: (obj, chain) => ... },                  optional: the config object it comes from, linked to
//       },
//       swatch: "landColor",          optional: the colour prop the list's swatch shows (default: color)
//       children: {                   optional: the next level down
//         key: "groups",              the array of child objects in each node
//         label: (obj) => ...,        a child's name (default: its id)
//         own: ["color"],             the properties a child can set
//         children: { ... },          and so on, as deep as needed
//         setVisible(obj, on),        on the deepest level: shows and hides one class, for the buttons on
//                                     groups and classes (not needed with an ArcGIS layer whose renderer
//                                     classes are one field's values or breaks: they're filtered, matched
//                                     to config with nodeFor({ [field]: value }))
//       },
//     }],
//     basemap: [{ ... }],             optional: the basemap's parts, as layers, listed in a Basemap section
//     labels: [{ ... }],              optional: label classes, listed in a Labels section at the top (below)
//   });
//
// ArcGIS maps: pass the view, and for each registered layer the ArcGIS layer
// it draws and which config object a feature's attributes belong to. Clicks
// are then hit-tested (no pick needed):
//
//   editor.register("symbology", {
//     refresh, view: mapElement.view,
//     layers: [{ id: "places", node: CONFIG.points, layer: placesLayer,
//                nodeFor: (attrs) => classObjectFor(attrs.kind), ... }],
//   });
//
// Layers on the view that no entry covers are read from their renderers and
// listed under "Other layers". Their edits are live only (nothing to save
// them into); "Copy renderer JSON" keeps a result. pick may return a Promise.
//
// A property a level lists that a level above also lists is inherited unless
// set; one only it lists is its own. Field types: color, opacity, number,
// boolean, select ({ options }), text, colormap, symbol.
//
// Class breaks (src/breaks.js): a prop of type "breaks" on the level above
// ranged classes edits their min and max keys together, as one list of
// breaks, so the classes always meet. Those keys don't show on the classes.
//
//   props: { breaks: { type: "breaks", min: 0, max: 100, step: 1, unit: "%" } }, own: ["breaks", ...]
//
// Layered symbols (src/shared/symbol.js): a prop of type "symbol" gives each
// level that lists it a Symbol button, which opens the symbol editor. It's
// inherited like any other prop, and a symbol's "class colour" part takes each
// level's colour. replaces: the props a symbol makes moot (hidden while one is
// set). The app draws with toCIM(symbol, { color, size, opacity, icons }).
//
//   props: { symbol: { type: "symbol", replaces: ["outlineColor", "outlineWidth"] }, ... }
//
// A symbol's effects (src/shared/effects.js: the built-in types and the
// project's own) have their own section under the Symbol row: + Effect adds
// one of the types for the layer's geometry, or Create new effect asks Claude
// for a new type. The section and each effect fold; an effect shows its
// type's main settings first. Effects reorder (drag, or the arrow), switch
// off and remove; a built-in one can be duplicated to the project, as a type
// of its own in the effects module. Stored in the symbol's effects key; the app needs nothing
// new: symbol.js draws them.
//
// Colour ramps (cmocean and Scientific colour maps, src/shared/ramp.js):
// - A continuous layer lists a `colormap` prop ({ type: "colormap" }); it's
//   stored as two keys, colormap and reverseColormap, and the app draws with
//   rampAt(colormap, position(value, node), reverseColormap). List its
//   rampMin, rampMax and scale too. A scale prop of type "scale" offers
//   linear, log, sqrt and custom; custom opens the curve editor
//   (src/curve-editor.js), which keeps its points in the curve key beside it.
//   The ramp may be a custom gradient (its stops in the colormap key), made
//   in the picker (src/ramp-picker.js, src/gradient-editor.js).
// - Any level whose children have their own colour (discrete classes) gets a
//   "Colour ramp" picker: choosing a ramp sets every child's colour from it,
//   evenly spaced, as one undo step. The ramp is kept in the level's
//   colormap key (rampKey on the layer to change it), and each class's colour
//   stays editable. The app needs nothing new for this.
//
// Labels (src/shared/labels.js, copied into the app): label classes, each a
// config object with nested classes if needed, entered like layers in the
// registration's labels list. They get the label settings without listing
// them: font (the font picker, with the stylesheets' fonts first), weight,
// size, colour, letter spacing, placement, zoom range, and an effects stack
// (halo, drop shadow). props adds settings of the app's own or changes one
// (a narrower zoomRange); own defaults to every label setting plus those, and
// each children's own to the entry's. The app draws with labelStyle(chain)
// and drawLabel(). A renderer that draws less (ArcGIS: arcgisLabelEntry()
// in labels.js gives these) lists fewer settings in own, and:
//   effectTypes: { halo: ["width", "color", "opacity"] }   the effects and settings it draws
//   fontAs: (stack) => family                             the font it draws a stack with, shown when it differs
//
//   labels: [{ id: "places", label: "Places", node: CONFIG.labels.places, geometry: "point",
//              visible: { get, set }, props: { gap: { type: "number", ... } },
//              children: { key: "classes", setVisible } }],
//   pick(event) may return { layer: "places", node: labelClass } for a label.
import { h, icon, iconButton } from "../ui.js";
import { createConfigAccess, control, humanize, pathText, symbologyLayers } from "../config.js";
import { effective, deriveOf, OPS } from "../shared/resolve.js";
import { arcgisPick, readLayer, setLive, getLive, mapLayers, classWheres, hideWhere } from "../arcgis.js";
import { rampSteps, rampCss, RAMP_SCALES, CURVE_LINEAR } from "../shared/ramp.js";
import { curveEditor } from "../curve-editor.js";
import { reverseKeyOf, rampEdits, rampValueOf } from "../ramp-picker.js";
import { toSVG, SHAPES } from "../shared/symbol.js";
import { createSymbologyAsk } from "../symbology-ai.js";
import { breakKeys, readBreaks, breaksEdits, breaksControl } from "../breaks.js";
import { openSymbolEditor } from "../symbol-editor.js";
import { BUILT_IN, effectType, newEffect } from "../shared/effects.js";
import { effectFields, effectLabel, openEffectMenu, createEffectPrompt, projectEffects, duplicateEffect } from "../effects-ui.js";
import { createVisibility, switchOf } from "../visibility.js";
import { LABEL_EFFECTS, LABEL_KEYS, labelProps, labelStyle, labelFont, newLabelEffect } from "../shared/labels.js";

const DERIVE_DEFAULT = { lighten: 0.25, scale: 1.25, offset: 1 };
const DERIVE_RANGE = {
  lighten: { min: -1, max: 1, step: 0.01, label: "Lighten (negative darkens)" },
  scale: { min: 0, max: 4, step: 0.05, unit: "×", label: "Scale" },
  offset: { min: -20, max: 20, step: 0.5, label: "Offset" },
};

export const symbologyMode = {
  id: "symbology",
  label: "Symbology",
  icon: "layers",
  hint: "Click a feature on the map, or browse the layers.",
  takesClicks: false,
  available: (ui) => !!ui.registry.get("symbology"),

  create(ui) {
    const cfg = createConfigAccess(ui);
    const spec = () => ui.registry.get("symbology");
    let view = null;        // what the popup shows: { file, path } of a config node, { live: layer, key } of a live one, or null for the tree
    let popup = null;

    // A labels entry with the label settings filled in (kept, so it stays the same object)
    const labelEntries = new WeakMap();
    function labelEntry(entry) {
      if (labelEntries.has(entry)) return labelEntries.get(entry);
      const props = { ...labelProps(entry.geometry ?? "point"), ...(entry.props ?? {}) };
      const extra = Object.keys(entry.props ?? {}).filter((k) => !LABEL_KEYS.includes(k));
      const own = entry.own ?? [...LABEL_KEYS, ...extra];
      const fill = (desc) => desc && { ...desc, own: desc.own ?? own, children: fill(desc.children) };
      const out = { geometry: "point", ...fill(entry), props, isLabels: true };
      labelEntries.set(entry, out);
      return out;
    }
    const entries = () => [...(spec().layers ?? []), ...(spec().basemap ?? []), ...(spec().labels ?? []).map(labelEntry)];

    // ---- the tree, rebuilt from the config objects each time (they change)
    function tree() {
      const out = [];
      const basemap = new Set(spec().basemap ?? []);
      for (const layer of entries()) {
        const where = cfg.locate(layer.node);
        if (!where) {
          console.warn(`[dev-editor] symbology layer "${layer.id}": its node isn't in a config module`);
          continue;
        }
        const build = (obj, desc, path, parent, label) => {
          const node = {
            obj, desc, layer, parent, label, file: where.file, path,
            chain: parent ? [...parent.chain, obj] : [obj],
            children: [],
          };
          const kids = desc.children && obj[desc.children.key];
          if (Array.isArray(kids)) {
            node.children = kids.map((child, i) => build(child, desc.children, [...path, desc.children.key, i], node,
              desc.children.label?.(child, i) ?? child.id ?? `${humanize(desc.children.key)} ${i + 1}`));
          }
          return node;
        };
        const root = build(layer.node, layer, where.path, null, layer.label ?? humanize(layer.id));
        root.basemap = basemap.has(layer);
        root.labels = !!layer.isLabels;
        out.push(root);
      }
      return out;
    }
    const allNodes = (nodes) => nodes.flatMap((n) => [n, ...allNodes(n.children)]);

    // Properties listed at a level above this node's, or with a fallback
    const fallbackOf = (node, prop) => (node.desc.own?.includes(prop) && node.layer.fallback?.[prop]) || null;
    const fromAbove = (node, prop) => {
      for (let p = node.parent; p; p = p.parent) if (p.desc.own?.includes(prop)) return true;
      return false;
    };
    const inheritable = (node, prop) => fromAbove(node, prop) || !!fallbackOf(node, prop);
    const value = (node, prop) => effective(node.chain, prop, node.layer.derive) ?? fallbackOf(node, prop)?.get(node.obj, node.chain);
    const ownCount = (node) => (node.desc.own ?? []).filter((p) => inheritable(node, p) && (node.obj[p] !== undefined || (deriveOf(node.layer.derive, p) && node.obj[deriveOf(node.layer.derive, p).key] !== undefined))).length;
    // A colour's swatch, or a continuous ramp's gradient
    const rampPropOf = (node) => (node.desc.own ?? []).find((p) => node.layer.props[p]?.type === "colormap");
    const swatchOf = (node) => {
      const sp = node.layer.swatch ?? "color";
      if (node.layer.props[sp]) return value(node, sp);
      const rp = rampPropOf(node);
      if (!rp || !node.obj[rp]) return null;
      const def = node.layer.props[rp];
      return rampCss(node.obj[rp], !!node.obj[reverseKeyOf(rp, def)], node.obj.steps ?? 0);
    };
    // A swatch shaped by geometry: a dot, a stroke or a filled square. Ramps stay a gradient bar.
    const geometryOf = (layer) => {
      const g = layer?.geometry ?? layer?.layer?.geometryType ?? layer?.geometryType;
      return g === "polyline" ? "line" : g === "multipoint" ? "point" : g;
    };
    const swatchEl = (sw, geom) => {
      if (sw.startsWith("linear-gradient") || !["point", "line", "polygon"].includes(geom)) {
        return h("span", { class: "ed-swatch", "data-ramp": sw.startsWith("linear-gradient") || null, style: `background:${sw}` });
      }
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 16 16");
      svg.setAttribute("class", "ed-geom");
      svg.setAttribute("aria-hidden", "true");
      svg.innerHTML = geom === "point" ? `<circle cx="8" cy="8" r="5.5" fill="${sw}" stroke="rgb(255 255 255 / 0.6)"/>`
        : geom === "line" ? `<path d="M2 12 C6 12 10 4 14 4" fill="none" stroke="${sw}" stroke-width="2.5" stroke-linecap="round"/>`
          : `<rect x="2.5" y="2.5" width="11" height="11" rx="1" fill="${sw}" fill-opacity="0.75" stroke="${sw}" stroke-width="1.5"/>`;
      return svg;
    };
    // A level with no colour of its own: the geometry's outline, muted
    // A label class: "Aa" in its font, weight and colour
    const labelSwatch = (node) => {
      const st = labelStyle(node.chain, node.layer.derive);
      const halo = st.effects.find((e) => e.type === "halo" && e.enabled !== false);
      return h("span", { class: "ed-label-swatch", "aria-hidden": "true", style: `font:${labelFont({ ...st, fontSize: 12 })};color:${st.color};background:${halo?.color ?? "#eeeeee"}` }, "Aa");
    };
    const blankGeom = (geom, depth) => {
      if (!["point", "line", "polygon"].includes(geom)) return icon(depth ? "dot" : "layers", 14);
      const svg = swatchEl("none", geom);
      svg.querySelector("*").setAttribute("stroke", "currentColor");
      svg.classList.add("ed-geom-blank");
      return svg;
    };

    // ---- layered symbols
    const symbolProp = (layer) => Object.keys(layer.props ?? {}).find((p) => layer.props[p]?.type === "symbol");
    const iconsObj = () => ui.options.icons?.module?.ICONS ?? null;
    const symbolOf = (node) => { const sp = symbolProp(node.layer); return sp ? value(node, sp) : undefined; };
    const symbolEl = (node, box = 16, sym = symbolOf(node)) => {
      if (!sym?.layers?.length) return null;
      const span = h("span", { class: "ed-sympreview", style: `width:${box}px;height:${box}px` });
      span.innerHTML = toSVG(sym, { color: (node.layer.props.color ? value(node, "color") : undefined) ?? "#8a8f98", icons: iconsObj() ?? {}, geometry: geometryOf(node.layer), box });
      return span;
    };
    // The symbol a level draws: its own or inherited, else its simple look (size, outline...) as layers
    const drawnSymbol = (node) => { const sym = symbolOf(node); return sym?.layers?.length ? sym : presets(node)[0].symbol; };
    let symWin = null;   // { key, win }
    // Ask Claude (the sparkle on a level)
    const asker = createSymbologyAsk({
      ui, cfg, value, inheritable, geometryOf,
      // Props stored on the children (class breaks): read and written through them
      virtual: (node, p) => (node.layer.props[p]?.type === "breaks" && node.children.length ? {
        value: readBreaks(node.children.map((c) => c.obj), node.layer.props[p]),
        count: node.children.length,
        edits: (v) => breaksEdits(node.children.map((c) => c.obj), node.children.map((c) => c.path), v, node.layer.props[p]),
        managed: [],
      } : null),
      managedBy: (node) => new Set((node.parent?.desc.own ?? []).filter((p) => node.layer.props[p]?.type === "breaks").flatMap((p) => breakKeys(node.layer.props[p]))),
      nodes: () => allNodes(tree()),
      icons: iconsObj,
      redraw: () => render(),
    });
    function symbolCtx(node) {
      const sp = symbolProp(node.layer);
      const path = [...node.path, sp];
      let from = null;
      for (let p = node.parent; p; p = p.parent) if (p.obj[sp] !== undefined) { from = p; break; }
      return {
        title: node.label,
        geometry: geometryOf(node.layer),
        get: () => drawnSymbol(node),
        own: () => node.obj[sp] !== undefined,
        stored: () => node.obj[sp],
        parent: () => (node.parent ? value(node.parent, sp) : undefined),
        inheritedFrom: node.parent && (from || node.parent.desc.own?.includes(sp) || inheritable(node, sp)) ? (from ?? node.parent).label : null,
        showFrom: () => show(from ?? node.parent),
        classColor: () => (node.layer.props.color ? value(node, "color") : undefined),
        icons: iconsObj(),
        live: (sym) => { cfg.set(node.file, path, sym); cfg.refreshApp(); },
        commit: (label, to, from_) => cfg.commit(`${node.label} ${label}`, [{ file: node.file, path, from: from_, to }]),
      };
    }
    function openSymbol(node) {
      const key = `${node.file}|${pathText(node.path)}`;
      symWin?.win.close();
      const win = openSymbolEditor(ui, symbolCtx(node), { onClose: () => { if (symWin?.win === win) symWin = null; } });
      symWin = { key, win };
    }
    function refreshSymbolWindow() {
      if (!symWin) return;
      const node = allNodes(tree()).find((n) => `${n.file}|${pathText(n.path)}` === symWin.key);
      if (!node) { symWin.win.close(); return; }
      symWin.win.refresh(symbolCtx(node));
    }
    // Simple symbols to start from, by geometry; the level's size, outline and
    // opacities carry over. The first is the look it has with no symbol.
    function presets(node) {
      const geom = geometryOf(node.layer);
      const v = (p, d) => (node.layer.props[p] ? value(node, p) ?? d : d);
      const stroke = v("outlineColor", "#ffffff"), strokeWidth = v("outlineWidth", 1);
      const part = (key, o) => (o < 1 ? { [key]: o } : {});   // an opacity, unless it's full
      if (geom === "line") {
        return [["Solid", null], ["Dashed", [6, 3]], ["Dotted", [1, 3]]].map(([label, dash]) => ({
          label, symbol: { layers: [{ type: "stroke", color: "#888888", width: v("width", 2), ...(dash ? { dash } : {}), classColor: true }] },
        }));
      }
      if (geom === "polygon") {
        const outline = { type: "stroke", color: stroke, width: strokeWidth, ...part("opacity", v("outlineOpacity", 1)) };
        return [
          { label: "Solid", symbol: { layers: [outline, { type: "fill", color: "#888888", opacity: v("fillOpacity", 0.5), classColor: true }] } },
          { label: "Outline", symbol: { layers: [{ type: "stroke", color: "#888888", width: Math.max(1, strokeWidth), classColor: true }] } },
          { label: "Hatch", symbol: { layers: [outline, { type: "fill", color: "#888888", hatch: { angle: 45, spacing: 6, width: 1 }, classColor: true }] } },
        ];
      }
      return Object.keys(SHAPES).map((k) => ({
        label: k.replace(/-/g, " ").replace(/^\w/, (c) => c.toUpperCase()),
        symbol: { layers: [{ icon: `shape/${k}`, size: v("size", 12), fill: "#888888", ...part("fillOpacity", v("fillOpacity", 1)), stroke, strokeWidth, ...part("strokeOpacity", v("outlineOpacity", 1)), classColor: "fill" }] },
      }));
    }
    let menu = null;
    const closeMenu = () => { menu?.remove(); menu = null; };
    function openPresets(node, anchor) {
      closeMenu();
      const sp = symbolProp(node.layer);
      const set = (label, to) => {
        closeMenu();
        cfg.commit(`${node.label} symbol: ${label.toLowerCase()}`, [{ file: node.file, path: [...node.path, sp], to }]);
      };
      const item = (label, sym) => {
        const sw = h("span", { class: "ed-sympreview", style: "width:20px;height:20px" });
        if (sym) sw.innerHTML = toSVG(sym, { color: "#8a8f98", geometry: geometryOf(node.layer), box: 20 });
        return h("button", { type: "button", role: "menuitem", class: "ed-menu-item", onclick: () => set(label, sym ?? undefined) }, sw, label);
      };
      menu = h("div", { class: "ed-menu", role: "menu", "aria-label": "Simple symbols" },
        node.obj[sp] !== undefined ? item("Default", null) : null,
        presets(node).map((p) => item(p.label, p.symbol)));
      ui.root.append(menu);
      const r = anchor.getBoundingClientRect();
      menu.style.left = `${r.left}px`;
      menu.style.top = `${Math.min(r.bottom + 4, innerHeight - menu.offsetHeight - 8)}px`;
      const away = (e) => { if (!e.composedPath().includes(menu) && !e.composedPath().includes(anchor)) { closeMenu(); removeEventListener("pointerdown", away, true); } };
      addEventListener("pointerdown", away, true);
      menu.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); closeMenu(); anchor.focus(); } });
      menu.querySelector("button")?.focus();
    }
    function symbolRow(node) {
      const sp = symbolProp(node.layer);
      if (!sp || !(node.desc.own ?? []).includes(sp)) return null;
      const box = h("button", { type: "button", class: "ed-symrow-box", title: "Simple symbols", "aria-label": "Simple symbols", "aria-haspopup": "menu" },
        symbolEl(node, 36, drawnSymbol(node)));
      box.addEventListener("click", () => (menu ? closeMenu() : openPresets(node, box)));
      return h("div", { class: "ed-symrow" }, box,
        h("span", { class: "ed-field-label ed-symrow-text" }, "Symbol"),
        h("button", { type: "button", class: "ed-btn", onclick: () => openSymbol(node) }, "Edit"));
    }

    // ---- a level's symbol effects: a folding section, one folding block per effect
    let fxPrompt = null;   // Create new effect, while open: { key, el, close }
    function effectsSection(node) {
      const sp = symbolProp(node.layer);
      if (!sp || !(node.desc.own ?? []).includes(sp)) return null;
      const path = [...node.path, sp];
      const key = `fx|${node.file}|${pathText(path)}`;
      if (fxPrompt && fxPrompt.key !== key) { fxPrompt.close(); fxPrompt = null; }
      const stored = () => structuredClone(cfg.get(node.file, path));
      // The symbol an edit starts from: the level's own, or the one it draws
      const base = () => structuredClone(cfg.get(node.file, path) ?? drawnSymbol(node) ?? { layers: [] });
      const effects = drawnSymbol(node)?.effects ?? [];
      const change = (label, fn) => {
        const from = stored(), to = base();
        to.effects = [...(to.effects ?? [])];
        fn(to.effects);
        if (!to.effects.length) delete to.effects;
        cfg.commit(`${node.label} ${label}`, [{ file: node.file, path, from, to }]);
      };
      const move = (from, to) => change("reorder effects", (list) => {
        list.splice(to, 0, list.splice(from, 1)[0]);
        // Folds follow their effects
        const was = effects.map((_, i) => folded.has(`${key}|${i}`));
        was.splice(to, 0, was.splice(from, 1)[0]);
        was.forEach((f, i) => (f ? folded.add(`${key}|${i}`) : folded.delete(`${key}|${i}`)));
        localStorage.setItem(FOLD_KEY, JSON.stringify([...folded]));
      });

      function block(e, i) {
        const t = effectType(e.type);
        const fkey = `${key}|${i}`;
        const open = !folded.has(fkey);
        const off = e.enabled === false;
        const head = h("div", { class: "ed-effect-head", draggable: "true" },
          h("button", { type: "button", class: "ed-effect-fold", "aria-expanded": String(open), onclick: () => toggleFold(fkey) },
            h("span", { class: "ed-fold" }, icon("next", 12)),
            h("span", { class: "ed-effect-name" }, effectLabel(e)),
            t ? null : h("span", { class: "ed-tag" }, "missing")),
          iconButton("up", "Move up", () => i > 0 && move(i, i - 1), { disabled: i === 0 }),
          BUILT_IN[e.type] && projectEffects(ui) ? iconButton("copy", "Duplicate to project", async () => {
            let id;
            try { id = await duplicateEffect(ui, e.type); } catch (err) { ui.toast(err.message, "error"); return; }
            change(`duplicate ${effectLabel(e).toLowerCase()} to project`, (list) => { list[i] = { ...list[i], type: id }; });
          }) : null,
          iconButton(off ? "dot" : "eye", off ? "Switch on" : "Switch off",
            () => change(`${off ? "switch on" : "switch off"} ${effectLabel(e).toLowerCase()}`, (list) => { const { enabled, ...rest } = list[i]; list[i] = off ? rest : { ...rest, enabled: false }; }),
            { "aria-pressed": String(!off) }),
          iconButton("x", "Remove effect", () => change(`remove ${effectLabel(e).toLowerCase()}`, (list) => { list.splice(i, 1); })));
        head.addEventListener("dragstart", (ev) => { ev.dataTransfer.setData("text/x-symbol-effect", String(i)); ev.dataTransfer.effectAllowed = "move"; });
        const el = h("section", { class: "ed-effect", "data-off": off || null }, head);
        el.addEventListener("dragover", (ev) => { if (ev.dataTransfer.types.includes("text/x-symbol-effect")) { ev.preventDefault(); el.dataset.drop = ""; } });
        el.addEventListener("dragleave", () => { delete el.dataset.drop; });
        el.addEventListener("drop", (ev) => {
          ev.preventDefault();
          delete el.dataset.drop;
          const from = Number(ev.dataTransfer.getData("text/x-symbol-effect"));
          if (from !== i) move(from, i);
        });
        if (open && t) {
          // Main settings first, then the rest
          const keys = [...new Set([...(t.main ?? []), ...Object.keys(t.params ?? {})])];
          let before = stored();
          el.append(h("div", { class: "ed-effect-body" }, effectFields(e, {
            keys,
            get: () => drawnSymbol(node).effects[i],
            set: (k, v) => {
              const next = base();
              next.effects[i] = { ...next.effects[i], [k]: v };
              cfg.set(node.file, path, next);
            },
            live: () => cfg.refreshApp(),
            done: (label) => {
              const to = stored();
              cfg.commit(`${node.label} ${label}`, [{ file: node.file, path, from: before, to }]);
              before = structuredClone(to);
            },
          })));
        }
        return el;
      }

      function openCreate() {
        fxPrompt?.close();
        const was = stored();
        const prompt = createEffectPrompt({
          ui, geometry: geometryOf(node.layer), symbol: () => drawnSymbol(node),
          // Claude's effect, shown on the map before it's added
          preview: (id, effect) => {
            const next = structuredClone(was ?? drawnSymbol(node) ?? { layers: [] });
            next.effects = [...(next.effects ?? []), effect];
            cfg.set(node.file, path, next);
            cfg.refreshApp();
          },
          discard: () => { cfg.set(node.file, path, structuredClone(was)); cfg.refreshApp(); },
          add: (id, effect) => {
            cfg.set(node.file, path, structuredClone(was));
            change(`add ${effectLabel(effect).toLowerCase()}`, (list) => { list.push(effect); });
          },
          close: () => { fxPrompt = null; render(); },
        });
        fxPrompt = { key, ...prompt };
        render();
      }
      const add = h("button", { type: "button", class: "ed-btn", "aria-haspopup": "menu" }, icon("plus", 12), " Effect");
      let menu = null;
      add.addEventListener("click", () => {
        if (menu) { menu.close(); menu = null; return; }
        menu = openEffectMenu(ui, add, geometryOf(node.layer), {
          onPick: (id) => {
            menu = null;
            const e = newEffect(id);
            folded.delete(`${key}|${effects.length}`);
            change(`add ${effectLabel(e).toLowerCase()}`, (list) => { list.push(e); });
          },
          onCreate: () => { menu = null; openCreate(); },
          canCreate: !!projectEffects(ui),
        });
      });

      const open = !folded.has(key);
      return h("section", { class: "ed-childlist ed-effects" },
        h("button", { type: "button", class: "ed-section-title ed-childlist-head", "aria-expanded": String(open), onclick: () => toggleFold(key) },
          h("span", { class: "ed-fold" }, icon("next", 12)), effects.length ? `Effects (${effects.length})` : "Effects"),
        open ? h("div", { class: "ed-rows" },
          effects.map(block),
          fxPrompt?.key === key ? fxPrompt.el : h("div", { class: "ed-actions-row" }, add)) : null);
    }

    // ---- a label class's effects: like a symbol's, from the label effect types
    function labelEffectsSection(node, prop) {
      const path = [...node.path, prop];
      const key = `fx|${node.file}|${pathText(path)}`;
      const canInherit = inheritable(node, prop);
      const own = !canInherit || node.obj[prop] !== undefined;
      const effects = value(node, prop) ?? [];
      const stored = () => structuredClone(cfg.get(node.file, path));
      // The list an edit starts from: the level's own, or the one it draws
      const base = () => structuredClone(cfg.get(node.file, path) ?? value(node, prop) ?? []);
      const change = (label, fn) => {
        const from = stored(), to = base();
        fn(to);
        cfg.commit(`${node.label} ${label}`, [{ file: node.file, path, from, to }]);
      };
      const nameOf = (e) => LABEL_EFFECTS[e.type]?.label ?? humanize(String(e.type));
      const move = (from, to) => change("reorder effects", (list) => {
        list.splice(to, 0, list.splice(from, 1)[0]);
        const was = effects.map((_, i) => folded.has(`${key}|${i}`));
        was.splice(to, 0, was.splice(from, 1)[0]);
        was.forEach((f, i) => (f ? folded.add(`${key}|${i}`) : folded.delete(`${key}|${i}`)));
        localStorage.setItem(FOLD_KEY, JSON.stringify([...folded]));
      });

      // The effects the renderer draws, each with the settings it draws (all, without effectTypes)
      const allowed = node.layer.effectTypes;
      const typeOf = (id) => {
        const t = LABEL_EFFECTS[id];
        if (!t || !allowed) return t;
        if (!allowed[id]) return null;
        return { ...t, params: Object.fromEntries(Object.entries(t.params).filter(([k]) => allowed[id].includes(k))), main: (t.main ?? []).filter((k) => allowed[id].includes(k)) };
      };
      function block(e, i) {
        const t = typeOf(e.type);
        const fkey = `${key}|${i}`;
        const open = !folded.has(fkey);
        const off = e.enabled === false;
        const head = h("div", { class: "ed-effect-head", draggable: String(own) },
          h("button", { type: "button", class: "ed-effect-fold", "aria-expanded": String(open), onclick: () => toggleFold(fkey) },
            h("span", { class: "ed-fold" }, icon("next", 12)),
            h("span", { class: "ed-effect-name" }, nameOf(e)),
            t ? null : h("span", { class: "ed-tag" }, LABEL_EFFECTS[e.type] ? "not drawn" : "unknown")),
          own ? [
            iconButton("up", "Move up", () => i > 0 && move(i, i - 1), { disabled: i === 0 }),
            iconButton(off ? "dot" : "eye", off ? "Switch on" : "Switch off",
              () => change(`${off ? "switch on" : "switch off"} ${nameOf(e).toLowerCase()}`, (list) => { const { enabled, ...rest } = list[i]; list[i] = off ? rest : { ...rest, enabled: false }; }),
              { "aria-pressed": String(!off) }),
            iconButton("x", "Remove effect", () => change(`remove ${nameOf(e).toLowerCase()}`, (list) => { list.splice(i, 1); })),
          ] : null);
        head.addEventListener("dragstart", (ev) => { ev.dataTransfer.setData("text/x-label-effect", String(i)); ev.dataTransfer.effectAllowed = "move"; });
        const el = h("section", { class: "ed-effect", "data-off": off || null }, head);
        el.addEventListener("dragover", (ev) => { if (ev.dataTransfer.types.includes("text/x-label-effect")) { ev.preventDefault(); el.dataset.drop = ""; } });
        el.addEventListener("dragleave", () => { delete el.dataset.drop; });
        el.addEventListener("drop", (ev) => {
          ev.preventDefault();
          delete el.dataset.drop;
          const from = Number(ev.dataTransfer.getData("text/x-label-effect"));
          if (from !== i) move(from, i);
        });
        if (open && t) {
          let before = stored();
          const fields = effectFields(e, {
            type: t,
            keys: [...new Set([...(t.main ?? []), ...Object.keys(t.params ?? {})])],
            get: () => (value(node, prop) ?? [])[i] ?? e,
            set: (k, v) => {
              const next = base();
              next[i] = { ...next[i], [k]: v };
              cfg.set(node.file, path, next);
            },
            live: () => cfg.refreshApp(),
            done: (label) => {
              const to = stored();
              cfg.commit(`${node.label} ${label}`, [{ file: node.file, path, from: before, to }]);
              before = structuredClone(to);
            },
          });
          el.append(h("div", { class: "ed-effect-body", inert: own ? null : "" }, fields));
        }
        return el;
      }

      const add = h("button", { type: "button", class: "ed-btn", "aria-haspopup": "menu" }, icon("plus", 12), " Effect");
      let menu = null;
      add.addEventListener("click", () => {
        if (menu) { menu.close(); menu = null; return; }
        menu = openEffectMenu(ui, add, geometryOf(node.layer), {
          types: Object.keys(LABEL_EFFECTS).map((id) => [id, typeOf(id)]).filter(([, t]) => t),
          onPick: (id) => {
            menu = null;
            const e = newLabelEffect(id);
            for (const k of Object.keys(e)) if (k !== "type" && !typeOf(id).params[k]) delete e[k];
            folded.delete(`${key}|${effects.length}`);
            change(`add ${nameOf(e).toLowerCase()}`, (list) => { list.push(e); });
          },
        });
      });
      // Inherit or own, as a property's
      const setState = (to) => {
        if (to === (own ? "own" : "inherit")) return;
        cfg.commit(`${node.label} effects: ${to}`, [{ file: node.file, path, from: stored(), to: to === "own" ? structuredClone(effects) : undefined }]);
      };
      const chips = canInherit
        ? h("div", { class: "ed-seg", role: "group", "aria-label": "Effects: where they come from" },
          ["inherit", "own"].map((s) => h("button", { type: "button", "aria-pressed": String(s === (own ? "own" : "inherit")), onclick: () => setState(s) }, s)))
        : null;
      const open = !folded.has(key);
      return h("section", { class: "ed-childlist ed-effects", "data-state": own ? "own" : "inherit" },
        h("div", { class: "ed-field-head" },
          h("button", { type: "button", class: "ed-section-title ed-childlist-head", "aria-expanded": String(open), onclick: () => toggleFold(key) },
            h("span", { class: "ed-fold" }, icon("next", 12)), effects.length ? `Effects (${effects.length})` : "Effects"),
          chips),
        open ? h("div", { class: "ed-rows" },
          effects.map(block),
          own ? h("div", { class: "ed-actions-row" }, add) : fromNote(inheritedFrom(node, prop))) : null);
    }

    // Groups in the layer tree folded away (remembered)
    const FOLD_KEY = "carto-dev-editor:symbology-folded";
    const folded = new Set(JSON.parse(localStorage.getItem(FOLD_KEY) || "[]"));
    const toggleFold = (key) => {
      if (folded.has(key)) folded.delete(key); else folded.add(key);
      localStorage.setItem(FOLD_KEY, JSON.stringify([...folded]));
      render();
    };
    // A level's classes (or groups): a heading that folds the list, remembered per level
    const childList = (key, title, rows, rowsClass = "ed-rows") => {
      const open = !folded.has(key);
      return h("section", { class: "ed-childlist" },
        h("button", { type: "button", class: "ed-section-title ed-childlist-head", "aria-expanded": String(open), onclick: () => toggleFold(key) },
          h("span", { class: "ed-fold" }, icon("next", 12)), title),
        open ? h("div", { class: rowsClass }, rows) : null);
    };
    // A tree line: the fold toggle (for a level with children), then the row
    const treeLine = (key, depth, hasKids, rowEl) => h("div", { class: "ed-tree-line", style: `--depth:${depth}` },
      hasKids
        ? h("button", { type: "button", class: "ed-icon-btn ed-fold", "aria-expanded": String(!folded.has(key)), "aria-label": folded.has(key) ? "Open" : "Fold", onclick: () => toggleFold(key) }, icon("next", 12))
        : h("span", { class: "ed-fold" }),
      rowEl);

    // ---- layers read live from the ArcGIS view (not registered)
    function liveLayers() {
      const taken = new Set(symbologyLayers(spec()).map((l) => l.layer).filter(Boolean));
      return mapLayers(spec().view).filter((l) => !taken.has(l)).map(readLayer);
    }
    const liveKey = (n) => (n.symbolPath ? n.symbolPath.join(".") : `#${n.label}`);
    const liveAll = (n) => [n, ...n.children.flatMap(liveAll)];
    function findLive(v) {
      const root = liveLayers().find((r) => r.layer === v.live);
      return root && liveAll(root).find((n) => (v.key == null ? n === root : liveKey(n) === v.key));
    }
    function showLive(n) {
      view = { live: n.layer, key: n.parent || n.symbolPath?.length > 1 ? liveKey(n) : null };
      openPopup();
      render();
    }

    // ---- showing, hiding and soloing (src/visibility.js): only on the map, never staged
    const visibility = createVisibility();
    const off = new Set();      // keys of the groups and classes switched off (layers know their own)
    const told = new Map();     // class key -> what the app's setVisible was last told
    let rows = [];              // the list's rows with buttons: { key, sync(items) }
    const nodeKey = (n) => `${n.file}|${pathText(n.path)}`;
    const liveNodeKey = (n) => `live|${n.layer.id}|${liveKey(n)}`;
    const leavesOf = (n) => (n.children.length ? n.children.flatMap(leavesOf) : [n]);

    // How a layer's classes are hidden, or null: { leaves, apply(hidden leaves) }
    function classHider(root) {
      if (!root.children.length) return null;
      const leaves = leavesOf(root);
      const { layer } = root;
      if (!root.live && leaves.every((n) => n.desc.setVisible)) {
        return {
          leaves,
          apply(hidden) {
            for (const n of leaves) {
              const on = !hidden.includes(n), key = nodeKey(n);
              if ((told.get(key) ?? true) === on) continue;
              told.set(key, on);
              n.desc.setVisible(n.obj, on);
            }
          },
        };
      }
      const arc = root.live ? layer : layer.layer;
      if (!arc || !spec().view || (!root.live && !layer.nodeFor)) return null;
      const wheres = new Map();   // leaf -> its filters
      for (const k of classWheres(arc.renderer)) {
        const obj = root.live ? null : layer.nodeFor(k.sample);
        const leaf = leaves.find((n) => (root.live ? n.symbolPath?.join(".") === k.path : n.obj === obj));
        if (leaf) wheres.set(leaf, [...(wheres.get(leaf) ?? []), k.where]);
      }
      if (leaves.some((n) => !wheres.has(n))) return null;
      return { leaves, apply: (hidden) => hideWhere(spec().view, arc, hidden.flatMap((n) => wheres.get(n))).catch((err) => console.warn("[dev-editor] couldn't filter the layer", err)) };
    }
    // Everything that can be switched, and the layers' hiders
    function switchable() {
      const items = [], hiders = [];
      const add = (root, sw, keyOf) => {
        if (sw) items.push({ key: keyOf(root), get: sw.get, set: sw.set });
        const hider = classHider(root);
        if (!hider) return;
        hiders.push({ ...hider, root, keyOf });
        const walk = (n) => {
          for (const c of n.children) {
            const key = keyOf(c);
            items.push({ key, parent: n === root && !sw ? null : keyOf(n), get: () => !off.has(key), set: (v) => { if (v) off.delete(key); else off.add(key); } });
            walk(c);
          }
        };
        walk(root);
      };
      for (const n of tree()) add(n, switchOf(n.layer), nodeKey);
      for (const n of liveLayers()) add(n, switchOf(n), liveNodeKey);
      return { items, hiders };
    }
    // Put the groups' and classes' switches on the map (a layer's is set directly)
    function applyHidden(hiders) {
      for (const { leaves, apply, root, keyOf } of hiders) {
        apply(leaves.filter((n) => {
          for (let p = n; p && p !== root; p = p.parent) if (off.has(keyOf(p))) return true;
          return false;
        }));
      }
    }
    // A row's eye and solo buttons, with the row's arrow after them
    function withSwitches(line, key, label, open) {
      const act = (fn) => () => {
        const { items, hiders } = switchable();
        fn(items, key);
        applyHidden(hiders);
        syncSwitches(items);
      };
      const eye = iconButton("eye", "", act(visibility.toggle));
      const solo = iconButton("solo", `Solo ${label}`, act(visibility.solo));
      line.lastChild.lastChild.remove();
      line.append(h("div", { class: "ed-switches" }, eye, solo),
        h("button", { type: "button", class: "ed-tree-go", tabindex: "-1", "aria-hidden": "true", onclick: open }, icon("next", 14)));
      rows.push({
        key,
        sync(items) {
          const on = visibility.shown(items, key);
          eye.replaceChildren(icon(on ? "eye" : "eyeOff", 16));
          eye.title = `${on ? "Hide" : "Show"} ${label}`;
          eye.setAttribute("aria-label", eye.title);
          solo.setAttribute("aria-pressed", String(visibility.isSolo(key)));
          line.toggleAttribute("data-off", !on);
        },
      });
      return line;
    }
    const syncSwitches = (items = switchable().items) => rows.forEach((r) => r.sync(items));
    // Closing the panel puts the map back as it was
    function resetVisibility() {
      rows = [];
      const { items, hiders } = switchable();
      visibility.reset(items);
      applyHidden(hiders);
    }
    // The app's own layer switches change them too
    const onPageClick = () => setTimeout(() => { if (rows.length) syncSwitches(); });

    // ---- views
    function treeView() {
      rows = [];
      const { items } = switchable();
      const keys = new Set(items.map((i) => i.key));
      const switched = (line, key, label, open) => (keys.has(key) ? withSwitches(line, key, label, open) : line);
      const row = (node, depth) => {
        const sw = swatchOf(node);
        const n = ownCount(node);
        const geom = geometryOf(node.layer);
        const key = nodeKey(node);
        return [
          switched(treeLine(key, depth, node.children.length > 0, h("button", { type: "button", class: "ed-tree-row", onclick: () => show(node) },
            node.layer.isLabels ? labelSwatch(node) : symbolEl(node) ?? (sw ? swatchEl(sw, geom) : blankGeom(geom, depth)),
            h("span", { class: "ed-tree-label" }, node.label),
            n ? h("span", { class: "ed-tag", title: "Properties this level sets or derives itself" }, `own ${n}`) : null,
            icon("next", 14))), key, node.label, () => show(node)),
          ...(folded.has(key) ? [] : node.children.flatMap((c) => row(c, depth + 1))),
        ];
      };
      const live = liveLayers();
      const liveRow = (n, depth) => {
        const key = liveNodeKey(n);
        const geom = geometryOf(n.layer);
        return [
          switched(treeLine(key, depth, n.children.length > 0, h("button", { type: "button", class: "ed-tree-row", onclick: () => showLive(n) },
            n.swatch ? swatchEl(n.swatch, geom) : blankGeom(geom, depth),
            h("span", { class: "ed-tree-label" }, n.label),
            icon("next", 14))), key, n.label, () => showLive(n)),
          ...(folded.has(key) ? [] : n.children.flatMap((c) => liveRow(c, depth + 1))),
        ];
      };
      const roots = tree();
      const base = roots.filter((n) => n.basemap);
      // Sections that fold (remembered): labels, map layers, basemap, other layers. One alone has no heading.
      const sections = [
        ["labels", "Labels", roots.filter((n) => n.labels).flatMap((n) => row(n, 0))],
        ["layers", "Map layers", roots.filter((n) => !n.basemap && !n.labels).flatMap((n) => row(n, 0))],
        ["basemap", "Basemap", base.flatMap((n) => row(n, 0))],
        ["live", "Other layers (live only)", live.flatMap((n) => liveRow(n, 0))],
      ].filter(([, , rows]) => rows.length);
      if (sections.length === 1) return [h("div", { class: "ed-rows ed-tree" }, sections[0][2])];
      return h("div", { class: "ed-tree-sections" },
        sections.map(([id, title, rows]) => childList(`section|${id}`, title, rows, "ed-rows ed-tree")));
    }

    function liveView(n) {
      const fields = n.fields.map((f) => {
        const ctl = control(f, getLive(n, f), { onInput: (v) => setLive(n, f, v), onChange: (v) => setLive(n, f, v) });
        return h("div", { class: "ed-field" }, h("div", { class: "ed-field-head" }, h("span", { class: "ed-field-label" }, f.label)), ctl.el);
      });
      const copy = async () => {
        await navigator.clipboard.writeText(JSON.stringify(n.layer.renderer.toJSON(), null, 2));
        ui.toast("Renderer JSON copied.");
      };
      return [
        h("p", { class: "ed-note" }, "Read from the map. Edits show live but aren't saved: copy the renderer to keep them, or move this layer's symbology into config."),
        n.note ? h("p", { class: "ed-note" }, n.note) : null,
        n.children.length
          ? childList(`list|live|${n.layer.id}|${liveKey(n)}`, `Classes (${n.children.length})`,
            n.children.map((c) => h("button", { type: "button", class: "ed-tree-row", onclick: () => showLive(c) },
              c.swatch ? swatchEl(c.swatch, geometryOf(c.layer)) : blankGeom(geometryOf(c.layer), 1),
              h("span", { class: "ed-tree-label" }, c.label), icon("next", 14))))
          : null,
        ...fields,
        h("div", { class: "ed-actions-row" }, h("button", { type: "button", class: "ed-btn", onclick: copy }, "Copy renderer JSON")),
      ];
    }

    function nodeView(node) {
      const own = node.desc.own ?? [];
      const isRamp = (p) => node.layer.props[p]?.type === "colormap";
      const reverseKeys = new Set(own.filter(isRamp).map((p) => reverseKeyOf(p, node.layer.props[p])));
      const sp = symbolProp(node.layer);
      const replaced = new Set(sp && symbolOf(node)?.layers?.length ? node.layer.props[sp].replaces ?? [] : []);
      // Class ranges set by the level above, as its breaks
      const breaksAbove = (node.parent?.desc.own ?? []).filter((p) => node.layer.props[p]?.type === "breaks");
      const managed = new Set(breaksAbove.flatMap((p) => breakKeys(node.layer.props[p])));
      const isBreaks = (p) => node.layer.props[p]?.type === "breaks";
      const isScale = (p) => node.layer.props[p]?.type === "scale" && !inheritable(node, p);
      const isLabelFx = (p) => node.layer.props[p]?.type === "labelEffects";
      const fields = own.filter((p) => !reverseKeys.has(p) && p !== sp && !replaced.has(p) && !managed.has(p) && !isLabelFx(p))
        .filter((p) => !isBreaks(p) || node.children.length)
        .map((prop) => (isRamp(prop) ? rampField(node, prop, node.layer.props[prop])
          : isBreaks(prop) ? breaksField(node, prop, node.layer.props[prop])
            : isScale(prop) ? scaleField(node, prop, node.layer.props[prop]) : field(node, prop)));
      // Discrete classes with their own colours: a ramp to set them from
      const classColours = node.children.length && node.desc.children?.own?.includes("color") && !node.layer.isLabels;
      const autoRamp = classColours && !own.some(isRamp)
        ? rampField(node, node.layer.rampKey ?? "colormap", { type: "colormap", label: "Colour ramp", placeholder: "Set the colours from a ramp" })
        : null;
      const crumbs = [];
      for (let p = node.parent; p; p = p.parent) crumbs.unshift(p);
      return [
        asker.panelFor(node),
        crumbs.length
          ? h("nav", { class: "ed-crumbs" }, crumbs.map((p, i) => [i ? h("span", { class: "ed-crumb-sep" }, "›") : null,
            h("button", { type: "button", class: "ed-crumb", onclick: () => show(p) }, p.label)]))
          : null,
        node.children.length
          ? childList(`list|${node.file}|${pathText(node.path)}`, `${humanize(node.desc.children.key)} (${node.children.length})`,
            node.children.map((c) => {
              const sw = swatchOf(c);
              const n = ownCount(c);
              return h("button", { type: "button", class: "ed-tree-row", onclick: () => show(c) },
                c.layer.isLabels ? labelSwatch(c) : symbolEl(c) ?? (sw ? swatchEl(sw, geometryOf(c.layer)) : blankGeom(geometryOf(c.layer), 1)),
                h("span", { class: "ed-tree-label" }, c.label),
                n ? h("span", { class: "ed-tag" }, `own ${n}`) : null,
                icon("next", 14));
            }))
          : null,
        symbolRow(node),
        effectsSection(node),
        ...fields,
        ...own.filter(isLabelFx).map((p) => labelEffectsSection(node, p)),
        autoRamp,
      ];
    }

    // A colour ramp: the ramp and reverse keys on this node, and when its
    // children have their own colours, those colours, evenly spaced on it
    function rampField(node, key, def) {
      const label = def.label ?? humanize(key);
      const kids = node.desc.children?.own?.includes("color") ? node.children : [];
      const dkey = deriveOf(node.layer.derive, "color")?.key;
      const rk = reverseKeyOf(key, def);
      const pathsTouched = () => [
        [...node.path, key], [...node.path, rk],
        ...kids.flatMap((c) => [[...c.path, "color"], ...(dkey ? [[...c.path, dkey]] : [])]),
      ];
      // Every value a change can touch, as it was before it (undefined: not there)
      let before = new Map();
      const snap = () => {
        before = new Map(pathsTouched().map((p) => {
          const parent = cfg.get(node.file, p.slice(0, -1));
          return [pathText(p), { path: p, value: parent && p.at(-1) in parent ? parent[p.at(-1)] : undefined }];
        }));
      };
      snap();
      const restore = () => before.forEach(({ path, value }) => cfg.set(node.file, path, value));
      const editsFor = (v) => {
        const out = rampEdits(node.obj, node.path, key, def, v);
        if (kids.length) {
          const colors = rampSteps(v.id, kids.length, v.reverse);
          kids.forEach((c, i) => {
            out.push({ path: [...c.path, "color"], to: colors[i] });
            if (dkey && dkey in c.obj) out.push({ path: [...c.path, dkey], to: undefined });
          });
        }
        return out.map((e) => ({ file: node.file, ...e }));
      };
      // The bar shows bands for classes, or for a layer drawn in bands (a steps key)
      const ctl = control({ ...def, steps: () => kids.length || Math.round(node.obj.steps ?? 0) }, rampValueOf(node.obj, key, def), {
        onInput: (v) => {
          restore();
          if (v.id) editsFor(v).forEach((e) => cfg.set(e.file, e.path, e.to));
          cfg.refreshApp();
        },
        onChange: (v) => {
          restore();
          const edits = editsFor(v).map((e) => ({ ...e, from: before.get(pathText(e.path))?.value }));
          cfg.commit(`${node.label} ${label.toLowerCase()}`, edits);
          snap();
        },
      });
      return h("div", { class: "ed-field", "data-state": "own" },
        h("div", { class: "ed-field-head" }, h("span", { class: "ed-field-label", title: `${pathText([...node.path, key])} in ${node.file}` }, label)),
        ctl.el);
    }

    // A ramp's scale: linear, log, sqrt, or custom, drawn through a curve the
    // curve editor sets (kept in the curve key beside it)
    function scaleField(node, key, def) {
      const label = def.label ?? humanize(key);
      const ck = def.curve ?? "curve";
      const path = [...node.path, key], cpath = [...node.path, ck];
      const scale = node.obj[key] ?? "linear";
      const sel = control({ type: "select", options: def.options ?? RAMP_SCALES }, scale, {
        onChange: (v) => {
          cfg.set(node.file, path, scale);
          const edits = [{ file: node.file, path, from: scale, to: v }];
          // Custom starts as a straight line, end points only
          if (v === "custom" && !Array.isArray(node.obj[ck])) {
            edits.push({ file: node.file, path: cpath, from: undefined, to: CURVE_LINEAR.map((p) => p.slice()) });
          }
          cfg.commit(`${node.label} ${label.toLowerCase()}`, edits);
        },
      });
      let curve = null;
      if (scale === "custom") {
        const num = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 });
        let start = node.obj[ck];
        curve = curveEditor(node.obj[ck], {
          format: (x) => {
            const lo = value(node, "rampMin"), hi = value(node, "rampMax");
            return Number.isFinite(lo) && Number.isFinite(hi) ? num.format(lo + x * (hi - lo)) : x.toFixed(2);
          },
          onInput: (pts) => { cfg.set(node.file, cpath, pts); cfg.refreshApp(); },
          onChange: (pts) => {
            cfg.set(node.file, cpath, start);
            if (JSON.stringify(pts) !== JSON.stringify(start)) cfg.commit(`${node.label} curve`, [{ file: node.file, path: cpath, from: start, to: pts }]);
            start = pts;
          },
        });
      }
      return h("div", { class: "ed-field", "data-state": "own" },
        h("div", { class: "ed-field-head" }, h("span", { class: "ed-field-label", title: `${pathText(path)} in ${node.file}` }, label)),
        sel.el,
        curve?.el);
    }

    // Class breaks: the children's ranges, edited together so they always meet
    function breaksField(node, key, def) {
      const label = def.label ?? "Class breaks";
      const kids = node.children;
      const paths = kids.map((c) => c.path);
      const colors = kids.map((c) => (node.layer.props.color ? value(c, "color") : null) ?? "#8a8f98");
      const [lo, hi] = breakKeys(def);
      const objs = () => kids.map((c) => cfg.get(node.file, c.path));
      let before = [];
      const snap = () => { before = objs().map((o) => ({ [lo]: o[lo], [hi]: o[hi] })); };
      snap();
      const restore = () => kids.forEach((c, i) => { cfg.set(node.file, [...c.path, lo], before[i][lo]); cfg.set(node.file, [...c.path, hi], before[i][hi]); });
      const ctl = breaksControl(def, readBreaks(objs(), def), colors, {
        onInput: (b) => {
          restore();
          breaksEdits(before, paths, b, def).forEach((e) => cfg.set(node.file, e.path, e.to));
          cfg.refreshApp();
        },
        onChange: (b) => {
          restore();
          const edits = breaksEdits(before, paths, b, def).map((e) => ({ file: node.file, ...e }));
          if (edits.length) cfg.commit(`${node.label} ${label.toLowerCase()}`, edits);
          snap();
        },
      });
      return h("div", { class: "ed-field", "data-state": "own" },
        h("div", { class: "ed-field-head" }, h("span", { class: "ed-field-label", title: `${lo} and ${hi} of each of ${pathText([...node.path, node.desc.children.key])} in ${node.file}` }, label)),
        ctl.el);
    }

    // Where an inherited value comes from: { label, node } (node: the level to link to, or null).
    // The nearest level above that sets or derives it, else the layer's fallback, else the level above.
    const inheritedFrom = (node, prop) => {
      const dkey = deriveOf(node.layer.derive, prop)?.key;
      for (let p = node.parent; p; p = p.parent) {
        if (p.obj[prop] !== undefined || (dkey && p.obj[dkey] !== undefined)) return { label: p.label, node: p };
      }
      const fb = fallbackOf(node, prop);
      if (fb) {
        const target = fb.node?.(node.obj, node.chain);
        const at = target ? allNodes(tree()).find((n) => n.obj === target) : null;
        const label = at?.parent ? `${fb.from ?? at.layer.label ?? humanize(at.layer.id)} › ${at.label}` : fb.from ?? at?.label ?? "fallback";
        return { label, node: at ?? null };
      }
      return { label: node.parent.label, node: node.parent };
    };
    // "From <level>", the level a link to its settings
    const fromNote = ({ label, node }) => h("p", { class: "ed-note" }, "From ",
      node ? h("button", { type: "button", class: "ed-link", onclick: () => show(node) }, label) : label);

    // One property of a node: its control, and for an inherited one, how it gets its value
    function field(node, prop) {
      const def = { ...(node.layer.props[prop] ?? { type: "text" }) };
      const label = def.label ?? humanize(prop);
      const path = [...node.path, prop];
      const commitLabel = `${node.label} ${label.toLowerCase()}`;
      const d = deriveOf(node.layer.derive, prop);
      const canInherit = inheritable(node, prop);
      const state = !canInherit || node.obj[prop] !== undefined ? "own" : d && node.obj[d.key] !== undefined ? "derive" : "inherit";

      const main = control(def, value(node, prop), {
        ui, key: `${node.file}|${pathText(path)}`,
        onInput: (v) => { cfg.set(node.file, path, v); cfg.refreshApp(); },
        onChange: (v) => {
          cfg.set(node.file, path, start.value);   // back to where it started, so the change is one step from there
          cfg.commit(commitLabel, [{ file: node.file, path, to: v, from: start.value }]);
        },
      });
      const start = { value: node.obj[prop] };
      main.el.addEventListener("pointerdown", () => { start.value = node.obj[prop]; }, true);
      main.el.addEventListener("focusin", () => { start.value = node.obj[prop]; });
      if (state !== "own") main.setDisabled(true);

      let deriveCtl = null;
      if (state === "derive") {
        const op = d.op, dpath = [...node.path, d.key];
        const r = DERIVE_RANGE[op] ?? { min: -10, max: 10, step: 0.1 };
        const dstart = { value: node.obj[d.key] };
        const parentValue = value(node.parent, prop);
        deriveCtl = control({ type: "number", ...r }, node.obj[d.key], {
          onInput: (v) => {
            cfg.set(node.file, dpath, v);
            main.set(OPS[op](parentValue, v));
            cfg.refreshApp();
          },
          onChange: (v) => {
            cfg.set(node.file, dpath, dstart.value);
            cfg.commit(commitLabel, [{ file: node.file, path: dpath, to: v, from: dstart.value }]);
          },
        });
        deriveCtl.el.addEventListener("pointerdown", () => { dstart.value = node.obj[d.key]; }, true);
      }

      // Inherit / Derive / Own
      const setState = (to) => {
        if (to === state) return;
        const edits = [];
        const dkey = d ? [...node.path, d.key] : null;
        if (to === "own") {
          edits.push({ file: node.file, path, to: value(node, prop) });
          if (dkey) edits.push({ file: node.file, path: dkey, to: undefined });
        } else if (to === "inherit") {
          edits.push({ file: node.file, path, to: undefined });
          if (dkey) edits.push({ file: node.file, path: dkey, to: undefined });
        } else {
          edits.push({ file: node.file, path, to: undefined });
          edits.push({ file: node.file, path: dkey, to: DERIVE_DEFAULT[d.op] ?? 0 });
        }
        cfg.commit(`${commitLabel}: ${to}`, edits);
      };
      const chips = canInherit
        ? h("div", { class: "ed-seg", role: "group", "aria-label": `${label}: where the value comes from` },
          ["inherit", ...(d ? ["derive"] : []), "own"].map((s) => h("button", {
            type: "button", "aria-pressed": String(s === state), onclick: () => setState(s),
            title: s === "inherit" ? "Use the value from the level above" : s === "derive" ? `Work it out from the level above (${d.op})` : "Set a value for this level",
          }, s)))
        : null;

      // A font the renderer draws as another (ArcGIS's 2D fonts)
      const drawnAs = def.type === "font" && node.layer.fontAs ? node.layer.fontAs(value(node, prop)) : null;
      const first = String(value(node, prop) ?? "").split(",")[0].trim().replace(/^["']|["']$/g, "");
      const asTag = drawnAs && drawnAs.toLowerCase() !== first.toLowerCase() ? h("span", { class: "ed-tag" }, `drawn as ${drawnAs}`) : null;
      return h("div", { class: "ed-field", "data-state": state },
        h("div", { class: "ed-field-head" }, h("span", { class: "ed-field-label", title: `${pathText(path)} in ${node.file}` }, label), asTag, chips),
        main.el,
        deriveCtl ? h("div", { class: "ed-derive" }, h("span", { class: "ed-note" }, (DERIVE_RANGE[d.op] ?? {}).label ?? d.op), deriveCtl.el) : null,
        state === "inherit" ? fromNote(inheritedFrom(node, prop)) : null);
    }

    // ---- popup
    let shown = null;   // the view last drawn, so redrawing it keeps the scroll
    function render() {
      if (!popup || !ui.popup.isOpen() || ui.popup.current() !== popup) return;
      const key = JSON.stringify(view?.live ? [view.key, view.live?.id] : view ? [view.file, view.path] : null);
      const keepScroll = key === shown;
      shown = key;
      if (view?.live) {
        const n = findLive(view);
        if (n) {
          let root = n; while (root.parent) root = root.parent;
          popup.update({
            title: n.label, subtitle: n === root ? "Layer · live" : `${root.label} · live`, actions: [],
            body: liveView(n), back: () => (n.parent ? showLive(n.parent) : show(null)), keepScroll,
          });
          return;
        }
        view = null;
      }
      const node = view && allNodes(tree()).find((n) => pathText(n.path) === pathText(view.path) && n.file === view.file);
      if (view && !node) view = null;
      if (!node) {
        const count = (spec().layers ?? []).length, base = (spec().basemap ?? []).length, labels = (spec().labels ?? []).length;
        popup.update({ title: "Layers", subtitle: `${count} registered layer${count === 1 ? "" : "s"}${base ? ` · ${base} basemap` : ""}${labels ? ` · ${labels} label${labels === 1 ? "" : "s"}` : ""}`, body: treeView(), actions: [], keepScroll });
        syncSwitches();
      } else {
        popup.update({
          title: node.label,
          subtitle: node.parent ? `${node.layer.label ?? humanize(node.layer.id)} · ${node.file}` : `${node.basemap ? "Basemap" : node.labels ? "Labels" : "Layer"} · ${node.file}`,
          body: nodeView(node),
          back: () => show(node.parent),
          keepScroll,
          actions: [iconButton("sparkle", "Ask Claude", () => asker.toggle(), { "aria-pressed": String(asker.isOpen()) })],
        });
      }
    }
    function show(node) {
      view = node ? { file: node.file, path: node.path } : null;
      openPopup();
      render();
    }
    function openPopup() {
      if (!popup || ui.popup.current() !== popup) {
        popup = ui.popup.open({
          title: "Layers", body: [], wide: false, sizeKey: "symbology", at: { x: innerWidth - 420, y: 90 },
          onCancel: () => { asker.close(); resetVisibility(); },
        });
      }
    }

    // ---- picking on the map
    let down = null, hoverFrame = 0, hoverSeq = 0;
    const picker = () => spec().pick ?? (spec().view ? (e) => arcgisPick(spec(), e) : null);
    // What's under the pointer: a config node, a live node, or null
    async function resolveHit(e) {
      const hit = await picker()(e);
      if (!hit) return null;
      if (hit.live) {
        const root = readLayer(hit.live);
        // The live node for these attributes: match a unique value or class break
        const r = hit.live.renderer;
        const field = r?.field;
        const v = field != null ? hit.attributes[field] : undefined;
        const leaf = liveAll(root).find((n) => {
          if (!n.symbolPath) return false;
          const info = n.symbolPath.slice(0, -1).reduce((o, k) => o?.[k], r);
          if (info?.values) return info.values.some((x) => String(x.value) === String(v));
          if ("value" in (info ?? {})) return String(info.value) === String(v);
          if ("minValue" in (info ?? {})) return v >= info.minValue && v <= info.maxValue;
          return false;
        });
        return { live: leaf ?? root };
      }
      return { node: allNodes(tree()).find((n) => n.obj === hit.node) };
    }
    const onDown = (e) => { down = ui.inEditor(e) ? null : { x: e.clientX, y: e.clientY }; };
    const onClick = (e) => {
      if (!down || ui.inEditor(e) || e.altKey) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      down = null;
      if (moved > 4 || !picker()) return;
      resolveHit(e).then((hit) => {
        if (hit?.live) showLive(hit.live);
        else if (hit?.node) show(hit.node);
      }).catch((err) => console.warn("[dev-editor] pick failed", err));
    };
    const onMove = (e) => {
      if (!picker() || ui.inEditor(e) || e.buttons) return;
      cancelAnimationFrame(hoverFrame);
      hoverFrame = requestAnimationFrame(async () => {
        const seq = ++hoverSeq;
        const hit = await resolveHit(e).catch(() => null);
        if (seq !== hoverSeq) return;   // a newer hover has started
        const n = hit?.live ?? hit?.node;
        document.documentElement.style.cursor = n ? "pointer" : "";
        if (n) ui.highlight.show({ left: e.clientX - 8, top: e.clientY - 8, width: 16, height: 16 }, n.label);
        else ui.highlight.hide();
      });
    };

    return {
      start() {
        addEventListener("pointerdown", onDown, true);
        addEventListener("click", onClick, true);
        addEventListener("pointermove", onMove, true);
        addEventListener("click", onPageClick);
        show(null);
      },
      stop() {
        removeEventListener("pointerdown", onDown, true);
        removeEventListener("click", onClick, true);
        removeEventListener("pointermove", onMove, true);
        removeEventListener("click", onPageClick);
        cancelAnimationFrame(hoverFrame);
        hoverSeq++;
        ui.highlight.hide();
        document.documentElement.style.cursor = "";
        popup = null;
        symWin?.win.close();
        closeMenu();
        asker.close();
        resetVisibility();
      },
      refresh: () => {
        render();
        refreshSymbolWindow();
        if (off.size) applyHidden(switchable().hiders);   // class breaks may have moved
      },
    };
  },
};
