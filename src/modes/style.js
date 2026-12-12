// Style mode: click an element to edit the stylesheet rules that style it,
// as CSS text. Edits show live; Apply stages them, and Save writes each rule's
// body into its stylesheet (comments kept).
//
// The popup shows, for the element picked:
// - where it sits (its parents, as a breadcrumb: click one to edit that instead);
// - the rules that match it, in source order, including ones that only apply
//   in a state (:hover, :focus...) or a media query that isn't on right now;
// - inherited: rules on its parents that set inherited properties (colour,
//   font...), collapsed, since they often explain how text looks;
// - New rule: write a rule with a selector of your own, added at the end of the
//   stylesheet when saved.
// A font-family (or a --*font* variable) gets a fonts button: search project,
// system and Google fonts, put one first or add it as a fallback, and install
// a Google Font into the project, self-hosted (src/fonts.js).
//
// Click a custom property (the --ink in var(--ink)) to see where it's defined
// and edit its value there. Each colour has a swatch: click it to pick another.
//
// Only the stylesheets in the plugin's `css` option are shown and edited.
import { h, icon, iconButton, request } from "../ui.js";
import { colorStrip } from "../colors.js";
import { fontStrip } from "../fonts.js";
import { normSelector } from "../shared/selector.js";

const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "");
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// States a rule can be written for: matched without them, and tagged
const STATES = /::?(hover|focus-visible|focus-within|focus|active|visited|link|before|after|placeholder|marker|selection|first-line|first-letter|backdrop|file-selector-button)\b(\([^)]*\))?/g;
const INHERITED = /^(color|font|font-[\w-]+|line-height|letter-spacing|word-spacing|text-align|text-indent|text-transform|text-shadow|white-space|visibility|cursor|direction|quotes|tab-size|hyphens|overflow-wrap|word-break)$/;

function describe(el) {
  const cls = [...el.classList].filter((c) => !/^(esri-|calcite-)/.test(c)).slice(0, 3).map((c) => `.${c}`).join("");
  return `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${cls}`;
}

// A selector to start a new rule with: the element's own class, else its tag under the nearest parent with one
function suggestSelector(el) {
  const own = [...el.classList].find((c) => !/^(esri-|calcite-)/.test(c));
  if (own) return `.${own}`;
  if (el.id) return `#${el.id}`;
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const c = [...p.classList][0];
    if (c) return `.${c} ${el.tagName.toLowerCase()}`;
    if (p.id) return `#${p.id} ${el.tagName.toLowerCase()}`;
  }
  return el.tagName.toLowerCase();
}

// Custom properties a declaration block uses through var()
const varsUsed = (text) => [...new Set([...stripComments(text).matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]))];

// The --name at a position in some text
function varAt(text, i) {
  const re = /--[\w-]+/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (i >= m.index && i <= m.index + m[0].length) return m[0];
  }
  return null;
}

// Set a declaration's value in a rule body (source text)
function setDeclaration(body, name, value) {
  const re = new RegExp(`(^|[;{\\s])(${escapeRe(name)}\\s*:\\s*)([^;]*?)(\\s*(;|$))`);
  return re.test(body) ? body.replace(re, (_, pre, decl, _v, end) => `${pre}${decl}${value}${end}`) : body;
}

// Whether `el` matches a selector: exactly, or once states are taken out of it (returns the states)
function matchInfo(el, selectorText) {
  try { if (el.matches(selectorText)) return { states: [] }; } catch { /* e.g. ::part */ }
  const states = new Set();
  const parts = selectorText.split(/,(?![^(]*\))/).map((p) => p.replace(STATES, (m, name) => { states.add(name); return ""; }).trim());
  for (const p of parts) {
    if (!p) continue;
    try { if (el.matches(p)) return { states: [...states] }; } catch { /* invalid without the state */ }
  }
  return null;
}

export const styleMode = {
  id: "style",
  label: "Style",
  icon: "brush",
  hint: "Click an element to edit its CSS.",
  takesClicks: true,
  available: (ui) => ui.options.css.length > 0,

  create(ui) {
    const files = ui.options.css;

    // The stylesheet for a file as the page has it (Vite injects it with its path)
    function sheetFor(file) {
      return [...document.styleSheets].find((s) => {
        const id = s.ownerNode?.dataset?.viteDevId || s.href || "";
        return id.replace(/\\/g, "/").split("?")[0].endsWith(`/${file.replace(/^\.?\//, "")}`);
      }) ?? null;
    }

    // Style rules of the listed stylesheets in source order: { rule, file, selector, occurrence, context, active }
    function allRules() {
      const out = [];
      for (const file of files) {
        const sheet = sheetFor(file);
        if (!sheet) continue;
        const seen = new Map();
        const walk = (list, context, active) => {
          for (const rule of list) {
            if (rule instanceof CSSStyleRule) {
              const key = normSelector(rule.selectorText);
              const occurrence = seen.get(key) ?? 0;
              seen.set(key, occurrence + 1);
              out.push({ rule, file, sheet, selector: rule.selectorText, occurrence, context, active });
            } else if (rule.cssRules) {
              const cond = rule.conditionText ?? rule.media?.mediaText ?? "";
              const kind = rule instanceof CSSMediaRule ? "@media" : rule.constructor.name.replace(/^CSS|Rule$/g, "").toLowerCase().replace(/^/, "@");
              const on = rule instanceof CSSMediaRule ? matchMedia(cond).matches : true;
              walk(rule.cssRules, cond ? `${kind} ${cond}` : kind, active && on);
            }
          }
        };
        walk(sheet.cssRules, "", true);
      }
      return out;
    }

    const keyOf = (r) => `css|${r.file}|${normSelector(r.selector)}|${r.occurrence}`;

    // Rule bodies as staged this session, else as in the file (null: not found in it)
    async function sources(rules) {
      const out = rules.map((r) => ui.session.valueOf(keyOf(r)));
      const missing = rules.map((r, i) => (out[i] === undefined ? i : -1)).filter((i) => i >= 0);
      const byFile = new Map();
      for (const i of missing) {
        if (!byFile.has(rules[i].file)) byFile.set(rules[i].file, []);
        byFile.get(rules[i].file).push(i);
      }
      for (const [file, idx] of byFile) {
        const res = await request("css-source", { file, rules: idx.map((i) => ({ selector: rules[i].selector, occurrence: rules[i].occurrence })) });
        idx.forEach((i, k) => { out[i] = res.rules[k].body; });
      }
      return out;
    }

    async function open(el, at) {
      ui.highlight.hide();
      const rules = allRules();
      const matched = rules.map((r) => ({ ...r, info: matchInfo(el, r.selector) })).filter((r) => r.info);

      // Inherited: the nearest parents' rules that set inherited properties
      const inherited = [];
      const shown = new Set(matched.map((r) => r.rule));   // each rule once, at its nearest parent
      for (let p = el.parentElement, n = 0; p && n < 4; p = p.parentElement) {
        const own = rules.filter((r) => {
          if (shown.has(r.rule)) return false;
          try { if (!p.matches(r.selector)) return false; } catch { return false; }
          return [...r.rule.style].some((prop) => INHERITED.test(prop));
        });
        if (own.length) {
          own.forEach((r) => shown.add(r.rule));
          inherited.push({ el: p, rules: own });
          n++;
        }
      }

      let bodies;
      try {
        bodies = await sources(matched);
      } catch (err) {
        return ui.toast(err.message, "error");
      }

      const editors = [];    // every rule editor in the popup (matched, inherited once opened, new)
      const varEdits = new Map();
      const touched = new Map();   // rule -> its cssText before any variable edit (to cancel)
      const varPanel = h("div", { class: "ed-var-panel" });

      // An editable rule: textarea, colour swatches, the variables it uses
      function ruleEditor(r, source, tags = []) {
        const original = r.rule.style.cssText;
        const area = h("textarea", { class: "ed-code", spellcheck: false });
        area.value = source ?? original.replace(/;\s*/g, ";\n").trim();
        area.rows = Math.min(14, area.value.split("\n").length + 1);
        const ed = { r, original, source, area, dirty: false, editable: source != null };
        ed.update = (fromSwatch = false) => {
          ed.dirty = true;
          r.rule.style.cssText = stripComments(area.value);
          refreshVars(ed);
          if (!fromSwatch) { ed.colors?.refresh(); ed.fonts?.refresh(); }
        };
        area.addEventListener("input", () => ed.update());
        if (ed.editable) {
          ed.colors = colorStrip({
            getText: () => area.value,
            replace: (start, end, text) => {
              area.value = area.value.slice(0, start) + text + area.value.slice(end);
              ed.update(true);
            },
          });
          ed.fonts = fontStrip({
            ui,
            getText: () => area.value,
            replace: (start, end, text) => {
              area.value = area.value.slice(0, start) + text + area.value.slice(end);
              ed.update(true);
              ed.colors?.refresh();
            },
          });
        } else area.readOnly = true;
        area.addEventListener("click", () => {
          if (area.selectionStart !== area.selectionEnd) return;
          const name = varAt(area.value, area.selectionStart);
          if (name) showVar(name, ed);
        });
        ed.vars = h("div", { class: "ed-vars" });
        ed.section = h("section", { class: "ed-rule", "data-inactive": r.active === false || null },
          h("div", { class: "ed-rule-head" },
            h("span", { class: "ed-rule-selector" }, r.selector),
            ...tags.map(([text, kind]) => h("span", { class: "ed-tag", "data-kind": kind }, text))),
          r.context ? h("div", { class: "ed-rule-context" }, r.context, files.length > 1 ? ` · ${r.file}` : "") : files.length > 1 ? h("div", { class: "ed-rule-context" }, r.file) : null,
          area, ed.colors?.el, ed.fonts?.el, ed.vars,
          ed.editable ? null : h("p", { class: "ed-note" }, "Couldn't find this rule in the file, so it can't be saved."));
        refreshVars(ed);
        editors.push(ed);
        return ed;
      }

      function refreshVars(ed) {
        const names = varsUsed(ed.area.value);
        ed.vars.replaceChildren(...(names.length ? [h("span", { class: "ed-vars-label" }, "var"), ...names.map((n) => varLink(n, ed))] : []));
      }
      function varLink(name, near) {
        return h("button", { type: "button", class: "ed-var", title: `Where ${name} is defined`, onclick: () => showVar(name, near) }, name);
      }

      // Where a custom property is defined, with its values editable
      async function showVar(name, near) {
        const defs = allRules().filter(({ rule }) => rule.style.getPropertyValue(name) !== "");
        const computed = getComputedStyle(el).getPropertyValue(name).trim();
        let defBodies;
        try {
          defBodies = await sources(defs);
        } catch (err) {
          return ui.toast(err.message, "error");
        }
        const rows = defs.map((def, i) => {
          const key = `${keyOf(def)}|${name}`;
          const inPopup = editors.find((e) => e.r.rule === def.rule);
          const current = varEdits.get(key)?.value ?? def.rule.style.getPropertyValue(name).trim();
          const input = h("input", { type: "text", class: "ed-input", value: current, spellcheck: false });
          const editable = inPopup ? inPopup.editable : defBodies[i] != null;
          const colors = editable
            ? colorStrip({
              getText: () => input.value,
              replace: (start, end, text) => {
                input.value = input.value.slice(0, start) + text + input.value.slice(end);
                onValue(true);
              },
            })
            : null;
          const fonts = editable && /font/i.test(name)
            ? fontStrip({
              ui, whole: true, name,
              getText: () => input.value,
              replace: (start, end, text) => {
                input.value = input.value.slice(0, start) + text + input.value.slice(end);
                onValue(true);
              },
            })
            : null;
          const nested = h("div", { class: "ed-vars" });
          const showNested = (v) => {
            const names = varsUsed(`x:${v}`).filter((n) => n !== name);
            nested.replaceChildren(...(names.length ? [h("span", { class: "ed-vars-label" }, "var"), ...names.map((n) => varLink(n, near))] : []));
          };
          showNested(current);
          input.addEventListener("input", () => onValue(false));
          function onValue(fromSwatch) {
            const v = input.value;
            if (!fromSwatch) { colors?.refresh(); fonts?.refresh(); }
            showNested(v);
            if (inPopup) {
              inPopup.area.value = setDeclaration(inPopup.area.value, name, v);
              inPopup.update();
              return;
            }
            if (!touched.has(def.rule)) touched.set(def.rule, def.rule.style.cssText);
            const e = varEdits.get(key) ?? { def, name, original: def.rule.style.getPropertyValue(name).trim(), body: defBodies[i] };
            e.value = v;
            varEdits.set(key, e);
            def.rule.style.setProperty(name, v);
          }
          if (!editable) input.readOnly = true;
          return h("div", { class: "ed-var-def" },
            h("div", { class: "ed-rule-head" }, h("span", { class: "ed-rule-selector" }, def.selector),
              def.context ? h("span", { class: "ed-rule-context" }, def.context) : null),
            input, colors?.el, fonts?.el, nested);
        });
        varPanel.replaceChildren(
          h("div", { class: "ed-var-head" },
            h("span", { class: "ed-var-name" }, name),
            h("span", { class: "ed-value" }, computed ? `= ${computed}` : "not set here"),
            iconButton("x", "Close", () => varPanel.remove())),
          ...(rows.length ? rows : [h("p", { class: "ed-note" }, "Not defined in the editable stylesheets: it comes from a library, the map or the browser.")]));
        near.section.after(varPanel);
        varPanel.scrollIntoView({ block: "nearest" });
      }

      // ---- breadcrumb: the element's parents, nearest last
      const chain = [];
      for (let p = el; p && p !== document.documentElement && chain.length < 5; p = p.parentElement) chain.unshift(p);
      const crumbs = h("nav", { class: "ed-crumbs", "aria-label": "Parents" }, chain.map((p, i) => [
        i ? h("span", { class: "ed-crumb-sep", "aria-hidden": "true" }, "›") : null,
        p === el
          ? h("span", { class: "ed-crumb", "aria-current": "true" }, describe(p))
          : h("button", {
            type: "button", class: "ed-crumb", title: `Edit ${describe(p)} instead`,
            onclick: () => open(p, at),
            onpointerenter: () => ui.highlight.show(p.getBoundingClientRect(), describe(p)),
            onpointerleave: () => ui.highlight.hide(),
          }, describe(p)),
      ]));

      // ---- matched rules
      const matchedSections = matched.map((r, i) => {
        const tags = [];
        if (r.info.states.length) tags.push([r.info.states.join(" "), "muted"]);
        if (r.active === false) tags.push(["not on now", "muted"]);
        return ruleEditor(r, bodies[i], tags).section;
      });

      // ---- inherited, collapsed: open a rule to edit it
      const inheritedEl = inherited.length
        ? h("details", { class: "ed-inherited" },
            h("summary", {}, `Inherited (${inherited.reduce((n, g) => n + g.rules.length, 0)})`),
            inherited.map((g) => h("div", { class: "ed-inherited-group" },
              h("div", { class: "ed-note" }, `from ${describe(g.el)}`),
              g.rules.map((r) => {
                const props = [...r.rule.style].filter((p) => INHERITED.test(p));
                const row = h("button", { type: "button", class: "ed-row" },
                  h("span", { class: "ed-rule-selector" }, r.selector),
                  h("span", { class: "ed-row-meta" }, props.join(", ")));
                row.addEventListener("click", async () => {
                  const existing = editors.find((e) => e.r.rule === r.rule);
                  if (existing) return existing.area.focus();
                  let body;
                  try { [body] = await sources([r]); } catch (err) { return ui.toast(err.message, "error"); }
                  row.replaceWith(ruleEditor(r, body).section);
                });
                return row;
              }))))
        : null;

      // ---- new rule
      const newRules = [];
      function addNewRule() {
        const file = matched[0]?.file ?? files[0];
        const sel = h("input", { type: "text", class: "ed-input", value: suggestSelector(el), spellcheck: false, "aria-label": "Selector" });
        const fileSel = files.length > 1
          ? h("select", { class: "ed-input", "aria-label": "Stylesheet" }, files.map((f) => h("option", { value: f, selected: f === file || null }, f)))
          : null;
        const area = h("textarea", { class: "ed-code", rows: 4, spellcheck: false, placeholder: "property: value;" });
        const status = h("p", { class: "ed-note" });
        const nr = { sel, area, fileSel, rule: null, sheet: null, file };
        const place = () => {
          nr.remove();
          nr.file = fileSel?.value ?? file;
          nr.sheet = sheetFor(nr.file);
          const s = sel.value.trim();
          status.textContent = "";
          if (!s || !nr.sheet) return;
          try {
            nr.sheet.insertRule(`${s} {}`, nr.sheet.cssRules.length);
            nr.rule = nr.sheet.cssRules[nr.sheet.cssRules.length - 1];
            nr.rule.style.cssText = stripComments(area.value);
            try { status.textContent = el.matches(s) ? "" : "This selector doesn't match the picked element."; } catch { /* ok */ }
          } catch {
            status.textContent = "Not a valid selector.";
          }
        };
        nr.remove = () => {
          if (nr.rule && nr.sheet) {
            const i = [...nr.sheet.cssRules].indexOf(nr.rule);
            if (i >= 0) nr.sheet.deleteRule(i);
          }
          nr.rule = null;
        };
        sel.addEventListener("input", place);
        fileSel?.addEventListener("change", place);
        const applyText = () => { if (nr.rule) nr.rule.style.cssText = stripComments(area.value); };
        const fonts = fontStrip({
          ui,
          getText: () => area.value,
          replace: (start, end, text) => { area.value = area.value.slice(0, start) + text + area.value.slice(end); applyText(); },
        });
        area.addEventListener("input", () => { applyText(); fonts.refresh(); });
        place();
        newRules.push(nr);
        const section = h("section", { class: "ed-rule ed-rule-new" },
          h("div", { class: "ed-rule-head" }, h("span", { class: "ed-tag" }, "new rule")),
          sel, fileSel, area, fonts.el, status);
        popup.el.querySelector(".ed-popup-body").prepend(section);
        area.focus();
      }

      const popup = ui.popup.open({
        title: describe(el),
        subtitle: `${matched.length} rule${matched.length === 1 ? "" : "s"}`,
        actions: [iconButton("plus", "New rule", addNewRule)],
        wide: true,
        sizeKey: "style",
        at,
        body: [
          crumbs,
          ...(matched.length
            ? [h("p", { class: "ed-note" }, "Click a --variable to see where it's defined."), ...matchedSections]
            : [h("p", { class: "ed-note" }, "No rules in the editable stylesheets match this element. Pick a parent above, or add a new rule (+).")]),
          inheritedEl,
        ],
        onCancel: () => {
          for (const e of editors) if (e.dirty) e.r.rule.style.cssText = e.original;
          for (const [rule, cssText] of touched) rule.style.cssText = cssText;
          for (const nr of newRules) nr.remove();
        },
        onApply: async () => {
          const changes = [];
          const ruleChange = (r, from, to) => ({
            key: keyOf(r),
            edit: { kind: "css", file: r.file, selector: r.selector, occurrence: r.occurrence },
            from, to,
            apply: (v) => { r.rule.style.cssText = stripComments(v ?? ""); },
          });
          const staged = new Map();   // rule -> body after this popup's rule edits
          for (const e of editors) {
            if (!e.dirty || !e.editable) continue;
            changes.push(ruleChange(e.r, e.source, e.area.value));
            staged.set(e.r.rule, e.area.value);
          }
          // Variable edits, grouped by the rule that defines them
          const byRule = new Map();
          for (const v of varEdits.values()) {
            if (v.body == null || v.value === v.original) continue;
            if (!byRule.has(v.def.rule)) byRule.set(v.def.rule, []);
            byRule.get(v.def.rule).push(v);
          }
          for (const list of byRule.values()) {
            const { def } = list[0];
            let body = list[0].body;
            for (const v of list) body = setDeclaration(body, v.name, v.value);
            changes.push(ruleChange(def, list[0].body, body));
          }
          // New rules: added at the end of their stylesheet when saved
          for (const nr of newRules) {
            const s = nr.sel.value.trim();
            if (!nr.rule || !s || !nr.area.value.trim()) { nr.remove(); continue; }
            const occurrence = allRules().filter((r) => r.file === nr.file && r.rule !== nr.rule && normSelector(r.selector) === normSelector(s)).length;
            const r = { file: nr.file, selector: s, occurrence };
            let rule = nr.rule;
            changes.push({
              key: keyOf(r),
              edit: { kind: "css", file: nr.file, selector: s, occurrence, add: true },
              from: undefined,
              to: nr.area.value,
              apply: (v) => {
                const sheet = sheetFor(nr.file);
                const i = [...sheet.cssRules].indexOf(rule);
                if (v === undefined) { if (i >= 0) sheet.deleteRule(i); return; }
                if (i < 0) {
                  sheet.insertRule(`${s} {}`, sheet.cssRules.length);
                  rule = sheet.cssRules[sheet.cssRules.length - 1];
                }
                rule.style.cssText = stripComments(v);
              },
            });
          }
          ui.session.commit(changes.length === 1 ? `style ${changes[0].edit.selector}` : `${changes.length} style edits`, changes);
        },
      });
    }

    return {
      hover(e) {
        const el = e.target;
        if (!(el instanceof Element) || el === document.body || el === document.documentElement) return ui.highlight.hide();
        ui.highlight.show(el.getBoundingClientRect(), describe(el));
      },
      pick(e) {
        if (e.target instanceof Element && e.target !== document.documentElement) open(e.target, { x: e.clientX, y: e.clientY });
      },
    };
  },
};
