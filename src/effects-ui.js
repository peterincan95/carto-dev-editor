// Effects in the editor (src/shared/effects.js): an effect's settings as
// fields, the menu that adds one, and "Create new effect", which asks Claude
// for a new effect type built from the primitives (server/ai.js, ai-effect)
// and saves it in the project's effects module (server/effects.js).
import { h, icon, iconButton, aiRequest, request, outOfScopeNote } from "./ui.js";
import { control, humanize } from "./config.js";
import { BUILT_IN, effectId, effectType, effectTypesFor, registerEffects } from "./shared/effects.js";

/** The project's effects module object (id -> type), or null without the plugin's effects option */
export const projectEffects = (ui) => ui.options.effects?.module?.EFFECTS ?? null;

/** Register the project's effect types with the editor's copy of effects.js (once, at start) */
export function useProjectEffects(ui) {
  registerEffects(projectEffects(ui));
}

/**
 * Copy a built-in effect type into the project's effects module, as a type of
 * its own ("Halo copy", id custom/halo-copy) to change there. Returns its id.
 */
export async function duplicateEffect(ui, id) {
  const mod = projectEffects(ui), t = BUILT_IN[id];
  if (!mod || !t) throw new Error("Only built-in effects can be duplicated.");
  const label = `${t.label} copy`;
  const to = effectId(label, mod);
  const saved = await request("effects-add", { id: to, type: { ...structuredClone(t), label } });
  Object.assign(mod, saved.effects);
  return to;
}

export const effectLabel = (effect) => effectType(effect?.type)?.label ?? humanize(String(effect?.type ?? "").replace(/^custom\//, ""));

/**
 * Fields for an effect's settings. keys: which ones (default: all).
 * get() -> the effect as it is now; set(key, value) changes the draft;
 * done(label) after a finished change. type: the effect's type, when it
 * isn't a symbol effect (a label's).
 */
export function effectFields(effect, { keys, get, set, done, live, type }) {
  const t = type ?? effectType(effect.type);
  if (!t) return [];
  return (keys ?? Object.keys(t.params ?? {})).filter((k) => t.params?.[k]).map((k) => {
    const def = t.params[k];
    const label = def.label ?? humanize(k);
    const ctl = control(def, get()[k] ?? def.default, {
      onInput: (v) => { set(k, v); live(); },
      onChange: (v) => { set(k, v); live(); done(`${(t.label ?? effectLabel(effect)).toLowerCase()} ${label.toLowerCase()}`); },
    });
    return h("div", { class: "ed-field", "data-path": k }, h("div", { class: "ed-field-head" }, h("span", { class: "ed-field-label" }, label)), ctl.el);
  });
}

/**
 * The menu of effects for a geometry, with Create new effect last. types:
 * [[id, type]] to list instead of the symbol effects (then no Create new effect).
 */
export function openEffectMenu(ui, anchor, geometry, { onPick, onCreate, canCreate, types }) {
  const item = (label, fn, iconName) => h("button", { type: "button", role: "menuitem", class: "ed-menu-item", onclick: () => { close(); fn(); } },
    iconName ? icon(iconName, 14) : null, label);
  const menu = h("div", { class: "ed-menu", role: "menu", "aria-label": "Effects" },
    (types ?? effectTypesFor(geometry)).map(([id, t]) => item(t.label ?? humanize(id), () => onPick(id))),
    types ? null : h("div", { class: "ed-menu-sep", role: "separator" }),
    types ? null : canCreate ? item("Create new effect", onCreate, "sparkle") : h("span", { class: "ed-menu-item", "aria-disabled": "true" }, icon("sparkle", 14), "Create new effect"));
  ui.root.append(menu);
  const r = anchor.getBoundingClientRect();
  menu.style.left = `${Math.min(r.left, innerWidth - menu.offsetWidth - 8)}px`;
  menu.style.top = `${Math.min(r.bottom + 4, innerHeight - menu.offsetHeight - 8)}px`;
  const away = (e) => { if (!e.composedPath().includes(menu) && !e.composedPath().includes(anchor)) close(); };
  function close() { menu.remove(); removeEventListener("pointerdown", away, true); }
  addEventListener("pointerdown", away, true);
  menu.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); anchor.focus(); } });
  menu.querySelector("button")?.focus();
  return { close };
}

/**
 * Create new effect: a description, sent to Claude, which answers with a new
 * effect type. It shows on the symbol at once (preview(id, effect)); Add saves
 * the type in the project and keeps the effect (add(id, effect)), Discard drops it.
 * ctx: { ui, geometry, symbol() -> the symbol as drawn, preview, add, discard, close }
 */
export function createEffectPrompt(ctx) {
  const { ui } = ctx;
  const mod = projectEffects(ui);
  let req = null, pending = null;   // pending: { id, type }
  const input = h("textarea", { class: "ed-textarea ed-ai-input", rows: 3, spellcheck: true, placeholder: "Describe the effect", "aria-label": "New effect" });
  const send = h("button", { type: "button", class: "ed-btn ed-btn-primary" }, "Create");
  const row = h("div", { class: "ed-ai-row" }, send);
  const result = h("div", { class: "ed-ai-result", hidden: true });
  const el = h("section", { class: "ed-ai ed-effect-ai" },
    h("div", { class: "ed-ai-head" }, icon("sparkle", 14), "Create new effect",
      iconButton("x", "Close", () => cancel())), input, row, result);
  // Close: stop a request, drop an effect not added
  function cancel() { req?.cancel(); drop(); ctx.close(); }
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancel(); return; }
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); send.click(); }
  });
  requestAnimationFrame(() => input.focus());

  function drop() {
    if (!pending) return;
    delete mod[pending.id];
    ctx.discard(pending.id);
    pending = null;
  }
  send.addEventListener("click", async () => {
    if (req) return req.cancel();
    const description = input.value.trim();
    if (!description) return input.focus();
    drop();
    result.hidden = true;
    req = aiRequest("ai-effect", { description, geometry: ctx.geometry, symbol: ctx.symbol(), taken: Object.keys(mod ?? {}) }, "Asking Claude");
    send.textContent = "Cancel";
    row.append(req.el);
    let res;
    try { res = await req.promise; } catch (err) { if (!req.signal.aborted) ui.toast(err.message, "error"); }
    send.textContent = "Create";
    req = null;
    if (!res) return;
    if (res.outOfScope) {
      result.replaceChildren(outOfScopeNote(res));
      result.hidden = false;
      return;
    }
    // Shown at once: the type goes into the module object (the app's too) until it's added or discarded
    pending = { id: res.id, type: res.type };
    mod[res.id] = res.type;
    const effect = { type: res.id };
    for (const [k, p] of Object.entries(res.type.params)) effect[k] = p.default;
    ctx.preview(res.id, effect);
    result.replaceChildren(...[
      h("p", { class: "ed-ai-summary" }, res.summary || res.type.label),
      ...(res.skipped ?? []).map((t) => h("p", { class: "ed-note" }, `Left out: ${t}.`)),
      h("div", { class: "ed-actions-row" },
        h("button", { type: "button", class: "ed-btn ed-btn-primary", onclick: async () => {
          const got = pending;
          try {
            const saved = await request("effects-add", { id: got.id, type: got.type });
            Object.assign(mod, saved.effects);
          } catch (err) { ui.toast(err.message, "error"); return; }
          pending = null;
          ctx.add(got.id, effect);
          ctx.close();
        } }, "Add"),
        h("button", { type: "button", class: "ed-btn", onclick: () => { drop(); ctx.close(); } }, "Discard")),
    ]);
    result.hidden = false;
  });
  return { el, close: () => { req?.cancel(); drop(); } };
}
