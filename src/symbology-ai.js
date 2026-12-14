// Ask Claude in Symbology mode (the sparkle button on a level): write what
// should change, and Claude answers with new values for that level and the
// levels below it. Each shows live on the map as a suggestion to accept or
// reject; accepting stages it (one undo step), rejecting puts the value back.
// Closing the panel or leaving the mode rejects what's left. Library icons a
// suggested symbol uses are shown at once and copied into the project only
// when it's accepted. A continuous ramp's custom curve counts as a property
// of the level with its scale (the curve key); accepting a curve switches the
// scale to custom too. An instruction with any part beyond these values gets
// no edits, and a note pointing to where it can be done. The request runs
// Claude Code on the dev server (server/ai.js has what Claude is told).
import { h, icon, iconButton, request, aiRequest, outOfScopeNote } from "./ui.js";
import { humanize, pathText } from "./config.js";
import { toSVG } from "./shared/symbol.js";
import { curveAt, rampCss } from "./shared/ramp.js";

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const MAX_LEVELS = 200;

/**
 * ctx: { ui, cfg, nodes() -> every config node, value(node, prop),
 *        inheritable(node, prop), geometryOf(layer), icons() -> ICONS or null,
 *        redraw() -> redraw the panel }
 */
export function createSymbologyAsk(ctx) {
  const { ui, cfg } = ctx;
  let panel = null, input = null, req = null, open = false;
  let suggestions = [];       // [{ key, file, path, prop, node label, from, to, icons }]
  let lastResult = null;      // { summary, count, skipped, ms }
  const previewIcons = new Map();   // id -> icon data shown but not yet in the project
  const result = h("div", { class: "ed-ai-result", hidden: true });
  const list = h("div", { class: "ed-ai-suggestions" });
  const reviewBar = h("div", { class: "ed-ai-review", hidden: true });

  const keyOf = (node) => `${node.file}|${pathText(node.path)}`;
  const nodeAt = (key) => ctx.nodes().find((n) => keyOf(n) === key);
  const kindOf = (node) => (node.parent ? humanize(node.parent.desc.children.key).replace(/(?<!s)s$/, "").toLowerCase() : "layer");

  // ---- the panel
  function build() {
    input = h("textarea", {
      class: "ed-textarea ed-ai-input", rows: 3, spellcheck: true,
      placeholder: "What should change?", "aria-label": "Instruction for Claude",
    });
    const send = h("button", { type: "button", class: "ed-btn ed-btn-primary" }, "Ask Claude");
    const row = h("div", { class: "ed-ai-row" }, send, h("span", { class: "ed-note" }, "Ctrl+Enter sends."));
    panel = h("section", { class: "ed-ai" }, h("div", { class: "ed-ai-head" }, icon("sparkle", 14), "Ask Claude"), input, row, result, list, reviewBar);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); send.click(); }
    });
    send.addEventListener("click", async () => {
      if (req) return req.cancel();
      const instruction = input.value.trim();
      if (!instruction || !panel.node) return input.focus();
      const node = panel.node;
      let got;
      try {
        got = await ask(instruction, node, row, send);
      } finally {
        send.textContent = "Ask Claude";
        req = null;
      }
      if (got) show(got);
    });
  }

  /** The panel for a level's view (null when it's closed) */
  function panelFor(node) {
    if (!open) return null;
    if (!panel) build();
    panel.node = node;
    renderList();
    return panel;
  }
  function toggle() {
    open = !open;
    if (!open) rejectAll();
    ctx.redraw();
    if (open) requestAnimationFrame(() => input?.focus());
  }

  // Curve keys of the layer's scales: curve key -> its scale prop
  const curvesOf = (layer) => new Map(Object.entries(layer.props ?? {})
    .filter(([, d]) => d.type === "scale").map(([k, d]) => [d.curve ?? "curve", k]));
  const CURVE_DEF = { type: "curve", label: "Custom curve" };
  const defOf = (node, p) => node.layer.props[p] ?? (curvesOf(node.layer).has(p) ? CURVE_DEF : {});

  // ---- the request: the level, the levels below it, and their properties
  async function ask(instruction, node, row, send) {
    result.hidden = true;
    rejectAll();
    const curves = curvesOf(node.layer);
    const levels = [];
    const ids = new Map();
    const walk = (n) => {
      if (levels.length >= MAX_LEVELS) return;
      const id = `L${levels.length + 1}`;
      ids.set(id, keyOf(n));
      // Class ranges set as breaks on the level above aren't the class's to change
      const managed = ctx.managedBy(n);
      const props = (n.desc.own ?? []).filter((p) => n.layer.props[p] && !managed.has(p))
        .filter((p) => n.layer.props[p].type !== "breaks" || ctx.virtual(n, p));
      // A scale set on this level brings its curve along
      for (const [ck, sk] of curves) if (props.includes(sk) && !ctx.inheritable(n, sk)) props.push(ck);
      const valueOf = (p) => ctx.virtual(n, p)?.value ?? ctx.value(n, p);
      const counts = Object.fromEntries(props.filter((p) => ctx.virtual(n, p)).map((p) => [p, ctx.virtual(n, p).count]));
      levels.push({
        id, label: n.label, kind: kindOf(n), parent: n.parent?.label ?? null,
        props,
        inherits: props.filter((p) => ctx.inheritable(n, p) && !ctx.virtual(n, p)),
        own: Object.fromEntries(props.filter((p) => ctx.virtual(n, p) || n.obj[p] !== undefined).map((p) => [p, valueOf(p)])),
        values: Object.fromEntries(props.map((p) => [p, valueOf(p)]).filter(([, v]) => v !== undefined)),
        ...(Object.keys(counts).length ? { counts } : {}),
      });
      n.children.forEach(walk);
    };
    walk(node);
    const props = Object.fromEntries(Object.entries(node.layer.props ?? {}).map(([k, d]) => [k, { ...d }]));
    for (const ck of curves.keys()) if (levels.some((l) => l.props.includes(ck))) props[ck] = { ...CURVE_DEF };
    req = aiRequest("ai-symbology", {
      instruction,
      layer: { label: node.layer.label ?? humanize(node.layer.id), geometry: ctx.geometryOf(node.layer) ?? null, picked: node.label },
      props, levels,
    });
    send.textContent = "Cancel";
    row.append(req.el);
    try {
      return { res: await req.promise, ids };
    } catch (err) {
      if (!req?.signal.aborted) ui.toast(err.message, "error");
      return null;
    }
  }

  // ---- suggestions: shown live until accepted or rejected
  function show({ res, ids }) {
    if (res.outOfScope) {
      suggestions = [];
      result.replaceChildren(outOfScopeNote(res));
      result.hidden = false;
      ctx.redraw();
      return;
    }
    const icons = ctx.icons();
    for (const ic of res.icons ?? []) {
      if (icons && !icons[ic.id]) { icons[ic.id] = { d: ic.d, box: ic.box, ...(ic.rule ? { rule: ic.rule } : {}) }; previewIcons.set(ic.id, ic); }
    }
    suggestions = [];
    for (const c of res.changes) {
      const node = nodeAt(ids.get(c.level));
      if (!node) continue;
      const virtual = ctx.virtual(node, c.prop);
      const from = virtual ? virtual.value : node.obj[c.prop];
      const to = c.value === null ? undefined : c.value;
      if (same(from, to)) continue;
      const def = defOf(node, c.prop);
      // What accepting writes: the prop itself, or (class breaks) each class's range
      const edits = virtual ? virtual.edits(to) : [{ path: [...node.path, c.prop], from, to }];
      // A curve draws only on a custom scale
      const sk = def.type === "curve" ? curvesOf(node.layer).get(c.prop) : null;
      if (sk && node.obj[sk] !== "custom" && !res.changes.some((o) => o.level === c.level && o.prop === sk)) {
        edits.push({ path: [...node.path, sk], from: node.obj[sk], to: "custom" });
      }
      suggestions.push({
        key: `${keyOf(node)}|${c.prop}`, node, file: node.file, prop: c.prop, def, edits,
        label: `${node.label} · ${(def.label ?? humanize(c.prop)).toLowerCase()}`,
        from, to,
        icons: (to?.layers ?? []).map((l) => l.icon).filter((id) => previewIcons.has(id)),
      });
      for (const e of edits) cfg.set(node.file, e.path, e.to);
    }
    lastResult = { summary: res.summary, count: suggestions.length, skipped: res.skipped ?? [], ms: res.ms };
    result.replaceChildren(...[
      h("p", { class: "ed-ai-summary" }, res.summary || "Claude didn't say what it changed."),
      suggestions.length ? null : h("p", { class: "ed-note" }, "No changes suggested."),
      ...lastResult.skipped.map((t) => h("p", { class: "ed-note" }, `Left out: ${t}.`)),
      res.ms ? h("p", { class: "ed-note" }, `${Math.round(res.ms / 1000)} s`) : null,
    ].filter(Boolean));
    result.hidden = false;
    cfg.refreshApp();
    ctx.redraw();
  }

  // A value as shown in a suggestion: a colour chip, a symbol, or text
  function valueEl(s, v, node) {
    if (s.def.type === "curve") return curveIcon(v);
    if (v === undefined) return h("span", { class: "ed-note" }, "inherit");
    if (s.def.type === "colormap" && v != null) return h("span", { class: "ed-sugg-value" }, h("span", { class: "ed-swatch", "data-ramp": "", style: `background:${rampCss(v)}` }), Array.isArray(v) ? "Custom gradient" : v);
    if (s.def.type === "color") return h("span", { class: "ed-sugg-value" }, h("span", { class: "ed-swatch", style: `background:${v}` }), v);
    if (s.def.type === "symbol") {
      const span = h("span", { class: "ed-sympreview", style: "width:20px;height:20px" });
      span.innerHTML = toSVG(v, { color: (node.layer.props.color ? ctx.value(node, "color") : undefined) ?? "#8a8f98", icons: ctx.icons() ?? {}, geometry: ctx.geometryOf(node.layer), box: 20 });
      return span;
    }
    const t = typeof v === "object" ? JSON.stringify(v) : String(v);
    return h("span", { class: "ed-sugg-value" }, t.length > 40 ? `${t.slice(0, 40)}…` : t);
  }
  // A small drawing of a curve
  function curveIcon(points) {
    const f = curveAt(points);
    const d = Array.from({ length: 21 }, (_, i) => { const x = i / 20; return `${i ? "L" : "M"}${(x * 36 + 2).toFixed(1)} ${(20 - Math.max(0, Math.min(1, f(x))) * 18).toFixed(1)}`; }).join(" ");
    const span = h("span", { class: "ed-sugg-value" });
    span.innerHTML = `<svg width="40" height="22" viewBox="0 0 40 22" aria-label="Curve"><rect x="2" y="2" width="36" height="18" fill="none" stroke="currentColor" stroke-opacity="0.3"/><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`;
    return span;
  }

  function renderList() {
    list.replaceChildren(...suggestions.map((s) => h("div", { class: "ed-sugg", "data-mark": "changed" },
      h("div", { class: "ed-sugg-head" },
        h("span", { class: "ed-sugg-label" }, s.label),
        h("span", { class: "ed-suggest-btns" },
          iconButton("check", `Accept the change to ${s.label}`, () => accept([s]), { class: "ed-icon-btn ed-suggest-ok" }),
          iconButton("x", `Reject the change to ${s.label}`, () => reject([s]), { class: "ed-icon-btn ed-suggest-no" }))),
      h("div", { class: "ed-sugg-values" }, h("s", {}, valueEl(s, s.from, s.node)), h("span", { "aria-hidden": "true" }, "→"), valueEl(s, s.to, s.node)))));
    const n = suggestions.length;
    reviewBar.hidden = !n;
    if (n) {
      reviewBar.replaceChildren(
        h("span", { class: "ed-note" }, `${n} suggestion${n === 1 ? "" : "s"} to review`),
        h("button", { type: "button", class: "ed-btn", onclick: () => accept([...suggestions]) }, "Accept all"),
        h("button", { type: "button", class: "ed-btn", onclick: () => reject([...suggestions]) }, "Reject all"));
    }
  }

  // Still showing what was suggested (not edited since)
  const live = (s) => s.edits.every((e) => same(cfg.get(s.file, e.path), e.to));
  const undo = (s) => { for (const e of s.edits) cfg.set(s.file, e.path, e.from); };

  async function accept(items) {
    const keep = items.filter(live);
    suggestions = suggestions.filter((s) => !items.includes(s));
    // Copy the library icons the accepted symbols use into the project first
    const ids = new Set(keep.flatMap((s) => s.icons));
    const install = [...ids].map((id) => previewIcons.get(id)).filter(Boolean);
    if (install.length) {
      try {
        const res = await request("icons-install", { icons: install });
        Object.assign(ctx.icons(), res.icons);
        for (const ic of install) previewIcons.delete(ic.id);
      } catch (err) {
        ui.toast(err.message, "error");
        suggestions.push(...keep);
        renderList();
        return;
      }
    }
    if (keep.length) {
      keep.forEach(undo);   // back to the start, so the change is one step from there
      cfg.commit(keep.length === 1 ? keep[0].label : `Claude: ${keep.length} symbology changes`,
        keep.flatMap((s) => s.edits.map((e) => ({ file: s.file, path: e.path, from: e.from, to: e.to }))));
    } else cfg.refreshApp();
    dropUnusedIcons();
    ctx.redraw();
  }
  function reject(items) {
    for (const s of items) if (live(s)) undo(s);
    suggestions = suggestions.filter((s) => !items.includes(s));
    dropUnusedIcons();
    cfg.refreshApp();
    ctx.redraw();
  }
  function rejectAll() {
    if (suggestions.length) reject([...suggestions]);
  }
  // Preview icons no suggestion uses any more leave the page's icon set
  function dropUnusedIcons() {
    const used = new Set(suggestions.flatMap((s) => s.icons));
    const icons = ctx.icons();
    for (const id of previewIcons.keys()) {
      if (used.has(id)) continue;
      if (icons) delete icons[id];
      previewIcons.delete(id);
    }
  }

  return {
    panelFor, toggle,
    isOpen: () => open,
    /** Closing: cancel the request and reject what's left */
    close() {
      req?.cancel();
      rejectAll();
      open = false;
    },
  };
}
