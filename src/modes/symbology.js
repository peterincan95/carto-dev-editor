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
//       node: CONFIG.tracks,          the layer's config object
//       props: {                      every property, at any level: name -> field definition
//         width:   { type: "number", min: 0, max: 8, step: 0.5, unit: "px" },
//         opacity: { type: "opacity" },
//         color:   { type: "color" },
//       },
//       own: ["width", "opacity"],    the properties set at the layer level
//       derive: { color: "lighten" }, optional: how a level can derive a property (see resolve.js)
//       children: {                   optional: the next level down
//         key: "groups",              the array of child objects in each node
//         label: (obj) => ...,        a child's name (default: its id)
//         own: ["color"],             the properties a child can set
//         children: { ... },          and so on, as deep as needed
//       },
//     }],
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
// boolean, select ({ options }), text, colormap.
//
// Colour ramps (cmocean and Scientific colour maps, src/shared/ramp.js):
// - A continuous layer lists a `colormap` prop ({ type: "colormap" }); it's
//   stored as two keys, colormap and reverseColormap, and the app draws with
//   rampAt(colormap, position(value, node), reverseColormap). List its
//   rampMin, rampMax and scale too.
// - Any level whose children have their own colour (discrete classes) gets a
//   "Colour ramp" picker: choosing a ramp sets every child's colour from it,
//   evenly spaced, as one undo step. The ramp is kept in the level's
//   colormap key (rampKey on the layer to change it), and each class's colour
//   stays editable. The app needs nothing new for this.
import { h, icon, iconButton } from "../ui.js";
import { createConfigAccess, control, humanize, pathText } from "../config.js";
import { effective, deriveOf, OPS } from "../shared/resolve.js";
import { arcgisPick, readLayer, setLive, getLive, mapLayers } from "../arcgis.js";
import { rampSteps, rampCss } from "../shared/ramp.js";
import { reverseKeyOf, rampEdits, rampValueOf } from "../ramp-picker.js";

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

    // ---- the tree, rebuilt from the config objects each time (they change)
    function tree() {
      const out = [];
      for (const layer of spec().layers ?? []) {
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
        out.push(build(layer.node, layer, where.path, null, layer.label ?? humanize(layer.id)));
      }
      return out;
    }
    const allNodes = (nodes) => nodes.flatMap((n) => [n, ...allNodes(n.children)]);

    // Properties listed at a level above this node's
    const inheritable = (node, prop) => {
      for (let p = node.parent; p; p = p.parent) if (p.desc.own?.includes(prop)) return true;
      return false;
    };
    const value = (node, prop) => effective(node.chain, prop, node.layer.derive);
    const ownCount = (node) => (node.desc.own ?? []).filter((p) => inheritable(node, p) && (node.obj[p] !== undefined || (deriveOf(node.layer.derive, p) && node.obj[deriveOf(node.layer.derive, p).key] !== undefined))).length;
    // A colour's swatch, or a continuous ramp's gradient
    const rampPropOf = (node) => (node.desc.own ?? []).find((p) => node.layer.props[p]?.type === "colormap");
    const swatchOf = (node) => {
      if (node.layer.props.color) return value(node, "color");
      const rp = rampPropOf(node);
      if (!rp || !node.obj[rp]) return null;
      const def = node.layer.props[rp];
      return rampCss(node.obj[rp], !!node.obj[reverseKeyOf(rp, def)], node.obj.steps ?? 0);
    };
    const swatchEl = (sw) => h("span", { class: "ed-swatch", "data-ramp": sw.startsWith("linear-gradient") || null, style: `background:${sw}` });

    // ---- layers read live from the ArcGIS view (not registered)
    function liveLayers() {
      const taken = new Set((spec().layers ?? []).map((l) => l.layer).filter(Boolean));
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

    // ---- views
    function treeView() {
      const row = (node, depth) => {
        const sw = swatchOf(node);
        const n = ownCount(node);
        return [
          h("button", {
            type: "button", class: "ed-tree-row", style: `padding-left:${8 + depth * 16}px`, onclick: () => show(node),
          },
          sw ? swatchEl(sw) : icon(depth ? "dot" : "layers", 14),
          h("span", { class: "ed-tree-label" }, node.label),
          n ? h("span", { class: "ed-tag", title: "Properties this level sets or derives itself" }, `own ${n}`) : null,
          icon("next", 14)),
          ...node.children.flatMap((c) => row(c, depth + 1)),
        ];
      };
      const live = liveLayers();
      const liveRow = (n, depth) => [
        h("button", { type: "button", class: "ed-tree-row", style: `padding-left:${8 + depth * 16}px`, onclick: () => showLive(n) },
          n.swatch ? h("span", { class: "ed-swatch", style: `background:${n.swatch}` }) : icon(depth ? "dot" : "layers", 14),
          h("span", { class: "ed-tree-label" }, n.label),
          icon("next", 14)),
        ...n.children.flatMap((c) => liveRow(c, depth + 1)),
      ];
      return [
        h("div", { class: "ed-rows ed-tree" }, tree().flatMap((n) => row(n, 0))),
        live.length
          ? [h("h3", { class: "ed-section-title", title: "Read from the map's renderers. Edits show live but aren't saved." }, "Other layers (live only)"),
            h("div", { class: "ed-rows ed-tree" }, live.flatMap((n) => liveRow(n, 0)))]
          : null,
      ];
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
        ...fields,
        n.children.length
          ? [h("h3", { class: "ed-section-title" }, `Classes (${n.children.length})`),
            h("div", { class: "ed-rows" }, n.children.map((c) => h("button", { type: "button", class: "ed-tree-row", onclick: () => showLive(c) },
              c.swatch ? h("span", { class: "ed-swatch", style: `background:${c.swatch}` }) : icon("dot", 14),
              h("span", { class: "ed-tree-label" }, c.label), icon("next", 14))))]
          : null,
        h("div", { class: "ed-actions-row" }, h("button", { type: "button", class: "ed-btn", onclick: copy }, "Copy renderer JSON")),
      ];
    }

    function nodeView(node) {
      const own = node.desc.own ?? [];
      const isRamp = (p) => node.layer.props[p]?.type === "colormap";
      const reverseKeys = new Set(own.filter(isRamp).map((p) => reverseKeyOf(p, node.layer.props[p])));
      const fields = own.filter((p) => !reverseKeys.has(p)).map((prop) => (isRamp(prop) ? rampField(node, prop, node.layer.props[prop]) : field(node, prop)));
      // Discrete classes with their own colours: a ramp to set them from
      const classColours = node.children.length && node.desc.children?.own?.includes("color");
      const autoRamp = classColours && !own.some(isRamp)
        ? rampField(node, node.layer.rampKey ?? "colormap", { type: "colormap", label: "Colour ramp", placeholder: "Set the colours from a ramp" })
        : null;
      const crumbs = [];
      for (let p = node.parent; p; p = p.parent) crumbs.unshift(p);
      return [
        crumbs.length
          ? h("nav", { class: "ed-crumbs" }, crumbs.map((p, i) => [i ? h("span", { class: "ed-crumb-sep" }, "›") : null,
            h("button", { type: "button", class: "ed-crumb", onclick: () => show(p) }, p.label)]))
          : null,
        ...fields,
        autoRamp,
        node.children.length
          ? [h("h3", { class: "ed-section-title" }, `${humanize(node.desc.children.key)} (${node.children.length})`),
            h("div", { class: "ed-rows" }, node.children.map((c) => {
              const sw = swatchOf(c);
              const n = ownCount(c);
              return h("button", { type: "button", class: "ed-tree-row", onclick: () => show(c) },
                sw ? swatchEl(sw) : icon("dot", 14),
                h("span", { class: "ed-tree-label" }, c.label),
                n ? h("span", { class: "ed-tag" }, `own ${n}`) : null,
                icon("next", 14));
            }))]
          : null,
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
        ctl.el,
        kids.length ? h("p", { class: "ed-note" }, `Sets the colours of the ${kids.length} ${humanize(node.desc.children.key).toLowerCase()} below, evenly spaced along the ramp. Each stays editable.`) : null);
    }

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

      return h("div", { class: "ed-field", "data-state": state },
        h("div", { class: "ed-field-head" }, h("span", { class: "ed-field-label", title: `${pathText(path)} in ${node.file}` }, label), chips),
        main.el,
        deriveCtl ? h("div", { class: "ed-derive" }, h("span", { class: "ed-note" }, (DERIVE_RANGE[d.op] ?? {}).label ?? d.op), deriveCtl.el) : null,
        state === "inherit" ? h("p", { class: "ed-note" }, `From ${node.parent.label}.`) : null);
    }

    // ---- popup
    function render() {
      if (!popup || !ui.popup.isOpen() || ui.popup.current() !== popup) return;
      if (view?.live) {
        const n = findLive(view);
        if (n) {
          let root = n; while (root.parent) root = root.parent;
          popup.update({
            title: n.label, subtitle: n === root ? "Layer · live" : `${root.label} · live`,
            body: liveView(n), back: () => (n.parent ? showLive(n.parent) : show(null)),
          });
          return;
        }
        view = null;
      }
      const node = view && allNodes(tree()).find((n) => pathText(n.path) === pathText(view.path) && n.file === view.file);
      if (view && !node) view = null;
      if (!node) {
        const count = (spec().layers ?? []).length;
        popup.update({ title: "Layers", subtitle: `${count} registered layer${count === 1 ? "" : "s"}`, body: treeView() });
      } else {
        popup.update({
          title: node.label,
          subtitle: node.parent ? `${node.layer.label ?? humanize(node.layer.id)} · ${node.file}` : `Layer · ${node.file}`,
          body: nodeView(node),
          back: () => show(node.parent),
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
        popup = ui.popup.open({ title: "Layers", body: [], wide: false, sizeKey: "symbology", at: { x: innerWidth - 420, y: 90 } });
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
        show(null);
      },
      stop() {
        removeEventListener("pointerdown", onDown, true);
        removeEventListener("click", onClick, true);
        removeEventListener("pointermove", onMove, true);
        cancelAnimationFrame(hoverFrame);
        hoverSeq++;
        ui.highlight.hide();
        document.documentElement.style.cursor = "";
        popup = null;
      },
      refresh: render,
      hintActions: () => [h("button", { type: "button", class: "ed-hint-action", onclick: () => show(null) }, icon("layers", 12), " Layers")],
    };
  },
};
