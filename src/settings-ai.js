// Ask Claude in Global settings (the sparkle button in the panel's header):
// write what should change, and Claude answers with new values for the
// settings this page uses. Each shows live as a suggestion to accept or
// reject; accepting stages it (one undo step), rejecting puts the value back.
// Closing the panel or leaving the mode rejects what's left. An instruction
// with any part beyond these settings gets no edits, and a note pointing to
// where it can be done. server/ai.js (ai-settings) has what Claude is told.
import { rampCss } from "./shared/ramp.js";
import { h, icon, iconButton, aiRequest, outOfScopeNote } from "./ui.js";
import { humanize, pathText } from "./config.js";

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const MAX_SETTINGS = 400;

/**
 * ctx: { ui, cfg, fields() -> Promise<[{ file, path, key, def, hint, group }]>,
 *        redraw() -> redraw the panel }
 */
export function createSettingsAsk(ctx) {
  const { ui, cfg } = ctx;
  let panel = null, input = null, req = null, open = false;
  let suggestions = [];   // [{ key, file, path, label, def, from, to }]
  const result = h("div", { class: "ed-ai-result", hidden: true });
  const list = h("div", { class: "ed-ai-suggestions" });
  const reviewBar = h("div", { class: "ed-ai-review", hidden: true });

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
      if (!instruction) return input.focus();
      let got;
      try {
        got = await ask(instruction, row, send);
      } finally {
        send.textContent = "Ask Claude";
        req = null;
      }
      if (got) show(got);
    });
  }

  async function ask(instruction, row, send) {
    result.hidden = true;
    rejectAll();
    const fields = (await ctx.fields()).slice(0, MAX_SETTINGS);
    const ids = new Map();
    const settings = fields.map((f, i) => {
      const id = `S${i + 1}`;
      ids.set(id, f);
      const { type, min, max, step, unit, options } = f.def;
      return {
        id, label: f.def.label ?? humanize(f.key), group: f.group, type,
        ...(min != null ? { min } : {}), ...(max != null ? { max } : {}), ...(step != null ? { step } : {}),
        ...(unit ? { unit } : {}), ...(options ? { options } : {}),
        hint: f.hint || undefined,
        value: cfg.get(f.file, f.path),
      };
    });
    req = aiRequest("ai-settings", { instruction, settings });
    send.textContent = "Cancel";
    row.append(req.el);
    try {
      return { res: await req.promise, ids };
    } catch (err) {
      if (!req?.signal.aborted) ui.toast(err.message, "error");
      return null;
    }
  }

  function show({ res, ids }) {
    suggestions = [];
    if (res.outOfScope) {
      result.replaceChildren(outOfScopeNote(res));
      result.hidden = false;
      ctx.redraw();
      return;
    }
    for (const c of res.changes) {
      const f = ids.get(c.id);
      if (!f) continue;
      const from = cfg.get(f.file, f.path);
      if (same(from, c.value)) continue;
      suggestions.push({ key: `${f.file}|${pathText(f.path)}`, file: f.file, path: f.path, def: f.def, label: f.def.label ?? humanize(f.key), from, to: c.value });
      cfg.set(f.file, f.path, c.value);
    }
    result.replaceChildren(...[
      h("p", { class: "ed-ai-summary" }, res.summary || "Claude didn't say what it changed."),
      suggestions.length ? null : h("p", { class: "ed-note" }, "No changes suggested."),
      ...(res.skipped ?? []).map((t) => h("p", { class: "ed-note" }, `Left out: ${t}.`)),
      res.ms ? h("p", { class: "ed-note" }, `${Math.round(res.ms / 1000)} s`) : null,
    ].filter(Boolean));
    result.hidden = false;
    cfg.refreshApp();
    ctx.redraw();
  }

  const valueEl = (s, v) => {
    if (s.def.type === "colormap" && v != null) return h("span", { class: "ed-sugg-value" }, h("span", { class: "ed-swatch", "data-ramp": "", style: `background:${rampCss(v)}` }), Array.isArray(v) ? "Custom gradient" : v);
    if (s.def.type === "color") return h("span", { class: "ed-sugg-value" }, h("span", { class: "ed-swatch", style: `background:${v}` }), v);
    const t = typeof v === "object" ? JSON.stringify(v) : String(v);
    return h("span", { class: "ed-sugg-value" }, t.length > 40 ? `${t.slice(0, 40)}…` : t);
  };
  function renderList() {
    list.replaceChildren(...suggestions.map((s) => h("div", { class: "ed-sugg", "data-mark": "changed" },
      h("div", { class: "ed-sugg-head" },
        h("span", { class: "ed-sugg-label" }, s.label),
        h("span", { class: "ed-suggest-btns" },
          iconButton("check", `Accept the change to ${s.label}`, () => accept([s]), { class: "ed-icon-btn ed-suggest-ok" }),
          iconButton("x", `Reject the change to ${s.label}`, () => reject([s]), { class: "ed-icon-btn ed-suggest-no" }))),
      h("div", { class: "ed-sugg-values" }, h("s", {}, valueEl(s, s.from)), h("span", { "aria-hidden": "true" }, "→"), valueEl(s, s.to)))));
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
  const live = (s) => same(cfg.get(s.file, s.path), s.to);

  function accept(items) {
    const keep = items.filter(live);
    suggestions = suggestions.filter((s) => !items.includes(s));
    if (keep.length) {
      for (const s of keep) cfg.set(s.file, s.path, s.from);   // back to the start: one step from there
      cfg.commit(keep.length === 1 ? keep[0].label.toLowerCase() : `Claude: ${keep.length} settings`,
        keep.map((s) => ({ file: s.file, path: s.path, from: s.from, to: s.to })));
    }
    ctx.redraw();
  }
  function reject(items) {
    for (const s of items) if (live(s)) cfg.set(s.file, s.path, s.from);
    suggestions = suggestions.filter((s) => !items.includes(s));
    cfg.refreshApp();
    ctx.redraw();
  }
  function rejectAll() {
    if (suggestions.length) reject([...suggestions]);
  }

  return {
    /** The panel (null when it's closed) */
    panel() {
      if (!open) return null;
      if (!panel) build();
      renderList();
      return panel;
    },
    toggle() {
      open = !open;
      if (!open) rejectAll();
      ctx.redraw();
      if (open) requestAnimationFrame(() => input?.focus());
    },
    isOpen: () => open,
    close() {
      req?.cancel();
      rejectAll();
      open = false;
    },
  };
}
