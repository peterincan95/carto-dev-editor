// ArcGIS support for the Symbology mode. Uses the view and layers the app
// passes in (duck-typed: the editor never imports @arcgis/core itself).
//
// 1. Picking: with `view` in the symbology registration, a click on the map
//    is hit-tested, and a layer entry's `layer` and `nodeFor(attributes)` say
//    which config object drew the feature.
// 2. Reading: layers on the map that no registered layer covers are read from
//    their renderers (unique values, with or without groups; class breaks;
//    simple), so their symbol hierarchy shows without any app code. Edits to
//    them are live only: there's no config behind them to save into. Copy the
//    renderer as JSON to keep a change, or move the layer's symbology into
//    config and register it.

/** What's under a pointer event on an ArcGIS view: { layer, node } | null */
export async function arcgisPick(spec, event) {
  const { view } = spec;
  if (!view?.container) return null;
  const r = view.container.getBoundingClientRect();
  const x = event.clientX - r.left, y = event.clientY - r.top;
  if (x < 0 || y < 0 || x > r.width || y > r.height) return null;
  const { results } = await view.hitTest({ x, y });
  for (const hit of results) {
    // A raster drawn as an image (MediaLayer): the layer's own node
    if (hit.type === "media") {
      const entry = [...(spec.layers ?? []), ...(spec.basemap ?? [])].find((l) => l.layer === hit.layer);
      if (entry) return { layer: entry.id, node: entry.node };
      continue;
    }
    if (hit.type !== "graphic" || !hit.graphic?.layer) continue;
    const entry = [...(spec.layers ?? []), ...(spec.basemap ?? [])].find((l) => l.layer === hit.graphic.layer);
    if (entry) return { layer: entry.id, node: (entry.nodeFor && entry.nodeFor(await fullAttributes(hit.graphic))) ?? entry.node };
    return { live: hit.graphic.layer, attributes: hit.graphic.attributes ?? {} };
  }
  return null;
}

// A hit graphic carries only the fields the layer needed to draw it (its
// outFields). nodeFor may need others, so fetch them once per feature.
const attrCache = new WeakMap();   // layer -> Map(objectId -> attributes)
async function fullAttributes(graphic) {
  const { layer } = graphic;
  const a = graphic.attributes ?? {};
  const oid = layer?.objectIdField && a[layer.objectIdField];
  if (oid == null || !layer.queryFeatures || (layer.fields ?? []).every((f) => f.name in a)) return a;
  if (!attrCache.has(layer)) attrCache.set(layer, new Map());
  const cache = attrCache.get(layer);
  if (!cache.has(oid)) {
    cache.set(oid, layer.queryFeatures({ objectIds: [oid], outFields: ["*"], returnGeometry: false })
      .then((r) => r.features[0]?.attributes ?? a)
      .catch(() => a));
  }
  return cache.get(oid);
}

// ---------------------------------------------------------------- reading renderers

const hex2 = (n) => Math.round(n).toString(16).padStart(2, "0");
const colorHex = (c) => (c ? `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}` : "#000000");
const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/**
 * Editable fields of a symbol, each { label, type, get(sym), set(sym, v) }
 * (set changes a clone the caller made).
 */
function symbolFields(sym) {
  if (!sym) return [];
  const fill = {
    color: { label: "Colour", type: "color", get: (s) => colorHex(s.color), set: (s, v) => { s.color = [...rgbOf(v), s.color?.a ?? 1]; } },
    alpha: { label: "Opacity", type: "opacity", get: (s) => s.color?.a ?? 1, set: (s, v) => { s.color = [s.color.r, s.color.g, s.color.b, v]; } },
  };
  const outline = {
    outlineColor: { label: "Outline colour", type: "color", get: (s) => colorHex(s.outline?.color), set: (s, v) => { s.outline = { color: [...rgbOf(v), s.outline?.color?.a ?? 1], width: s.outline?.width ?? 1 }; } },
    outlineWidth: { label: "Outline width", type: "number", min: 0, max: 6, step: 0.25, unit: "px", get: (s) => s.outline?.width ?? 0, set: (s, v) => { s.outline = { color: s.outline?.color ?? [0, 0, 0, 1], width: v }; } },
  };
  switch (sym.type) {
    case "simple-marker":
      return [fill.color, fill.alpha,
        { label: "Size", type: "number", min: 1, max: 40, step: 0.5, unit: "px", get: (s) => s.size, set: (s, v) => { s.size = v; } },
        outline.outlineColor, outline.outlineWidth];
    case "simple-fill":
      return [fill.color, fill.alpha, outline.outlineColor, outline.outlineWidth];
    case "simple-line":
      return [fill.color, fill.alpha,
        { label: "Width", type: "number", min: 0.25, max: 12, step: 0.25, unit: "px", get: (s) => s.width, set: (s, v) => { s.width = v; } }];
    default:
      return [];
  }
}

/**
 * A layer's renderer as a tree of live nodes:
 * { live: true, label, layer, swatch, fields, children, symbolPath, note }
 * symbolPath locates the node's symbol in the renderer (for editing a clone).
 */
export function readLayer(layer) {
  const renderer = layer.renderer;
  const root = { live: true, layer, label: layer.title || layer.id, children: [], fields: [], note: null };
  if (!renderer) {
    root.note = "No renderer to read (this layer draws in its own way).";
    return root;
  }
  const leaf = (label, symbolPath, parent) => {
    const sym = symbolPath.reduce((o, k) => o?.[k], renderer);
    return {
      live: true, layer, parent, label, symbolPath,
      swatch: sym?.color ? colorHex(sym.color) : null,
      fields: symbolFields(sym),
      children: [],
      note: sym && !symbolFields(sym).length ? `A ${sym.type} symbol: not editable here.` : null,
    };
  };
  if (renderer.type === "unique-value") {
    const groups = renderer.uniqueValueGroups ?? [];
    if (groups.length) {
      root.children = groups.map((g, gi) => {
        const node = { live: true, layer, parent: root, label: g.heading || `Group ${gi + 1}`, fields: [], children: [] };
        node.children = (g.classes ?? []).map((c, ci) => leaf(c.label || String(c.values?.[0]?.value ?? ci), ["uniqueValueGroups", gi, "classes", ci, "symbol"], node));
        return node;
      });
    } else {
      root.children = (renderer.uniqueValueInfos ?? []).map((info, i) => leaf(info.label || String(info.value), ["uniqueValueInfos", i, "symbol"], root));
    }
    if (renderer.defaultSymbol) root.children.push(leaf(renderer.defaultLabel || "Other", ["defaultSymbol"], root));
  } else if (renderer.type === "class-breaks") {
    root.children = (renderer.classBreakInfos ?? []).map((info, i) => leaf(info.label || `${info.minValue}–${info.maxValue}`, ["classBreakInfos", i, "symbol"], root));
  } else if (renderer.type === "simple") {
    return Object.assign(leaf(layer.title || layer.id, ["symbol"], null), { label: layer.title || layer.id });
  } else {
    root.note = `A ${renderer.type} renderer: shown, not editable here.`;
  }
  const vv = renderer.visualVariables ?? [];
  if (vv.length) root.note = `Also styled by visual variables (${vv.map((v) => v.type).join(", ")}): not editable here.`;
  return root;
}

/** Set a field on a live node: clones the renderer, changes the symbol, puts it back. */
export function setLive(node, field, value) {
  const renderer = node.layer.renderer.clone();
  const path = node.symbolPath;
  const parent = path.slice(0, -1).reduce((o, k) => o[k], renderer);
  const sym = parent[path.at(-1)].clone();
  field.set(sym, value);
  parent[path.at(-1)] = sym;
  node.layer.renderer = renderer;
  node.swatch = sym.color ? colorHex(sym.color) : node.swatch;
}

/** The node's current value for a field. */
export function getLive(node, field) {
  const sym = node.symbolPath.reduce((o, k) => o?.[k], node.layer.renderer);
  return sym ? field.get(sym) : undefined;
}

/** Layers on the view's map that can be read (feature-like layers with a renderer), flattened out of groups. */
export function mapLayers(view) {
  const out = [];
  const walk = (list) => list?.forEach?.((l) => {
    if (l.type === "group") walk(l.layers);
    else if ("renderer" in l) out.push(l);
  });
  walk(view?.map?.layers);
  return out;
}

/**
 * A renderer's classes as filters: [{ path (the class's symbol in the
 * renderer), sample (attributes drawn as that class), where }]. Empty when a
 * field alone doesn't decide the class.
 */
export function classWheres(renderer) {
  const f = renderer?.field;
  if (!f || typeof f !== "string" || renderer.valueExpression || renderer.field2 || renderer.normalizationType) return [];
  const sql = (v) => (typeof v === "number" ? String(v) : `'${String(v).replaceAll("'", "''")}'`);
  if (renderer.type === "class-breaks") {
    const infos = renderer.classBreakInfos ?? [];
    return infos.map((b, i) => ({
      path: `classBreakInfos.${i}.symbol`,
      sample: { [f]: (b.minValue + b.maxValue) / 2 },
      where: `${f} IS NOT NULL AND ${f} >= ${b.minValue} AND ${f} ${i === infos.length - 1 ? "<=" : "<"} ${b.maxValue}`,
    }));
  }
  if (renderer.type !== "unique-value") return [];
  const groups = renderer.uniqueValueGroups ?? [];
  const classes = groups.length
    ? groups.flatMap((g, gi) => (g.classes ?? []).map((c, ci) => ({ path: `uniqueValueGroups.${gi}.classes.${ci}.symbol`, values: (c.values ?? []).map((v) => v.value) })))
    : (renderer.uniqueValueInfos ?? []).map((info, i) => ({ path: `uniqueValueInfos.${i}.symbol`, values: [info.value] }));
  const named = classes.filter((k) => k.values.length);
  const out = named.map((k) => ({ path: k.path, sample: { [f]: k.values[0] }, where: `${f} IS NOT NULL AND ${f} IN (${k.values.map(sql).join(", ")})` }));
  if (renderer.defaultSymbol && named.length) {
    out.push({ path: "defaultSymbol", sample: {}, where: `${f} IS NULL OR ${f} NOT IN (${named.flatMap((k) => k.values).map(sql).join(", ")})` });
  }
  return out;
}

// Classes hidden on the map, with the layer view's filter: layer -> { base (the app's own filter), where }
const filtered = new WeakMap();

/** Hide the features these filters match (none: show them all), on top of any filter the app has set */
export async function hideWhere(view, layer, wheres) {
  const where = wheres.map((w) => `NOT (${w})`).join(" AND ");
  let state = filtered.get(layer);
  if (!state && !where) return;
  if (!state) filtered.set(layer, (state = { where: "" }));
  if (state.where === where) return;
  state.where = where;
  const layerView = await view.whenLayerView(layer);
  if (state.where !== where) return;   // changed again while waiting
  if (!("base" in state)) state.base = layerView.filter ?? null;
  const { base } = state;
  if (!where) {
    layerView.filter = base;
    filtered.delete(layer);
  } else if (base) {
    const both = base.clone();
    both.where = base.where ? `(${base.where}) AND ${where}` : where;
    layerView.filter = both;
  } else layerView.filter = { where };
}
