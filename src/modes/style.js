// Style mode: click an element to edit the stylesheet rules that style it.
// Each rule is a list of declarations, each value in boxes (src/declarations.js:
// scrub numbers, pick colours and keywords, search for a property to add), or
// as text with the code button (laid out one declaration a line and coloured:
// src/css-text.js). Edits show live; Apply stages them, and Save
// writes each rule's body into its stylesheet (comments kept).
//
// The popup shows, for the element picked:
// - where it sits (its parents, as a breadcrumb: click one to edit that instead);
// - the rules that match it, in source order, including ones that only apply
//   in a state (:hover, :focus...) or a media query that isn't on right now;
// - inherited: rules on its parents that set inherited properties (colour,
//   font...), collapsed, since they often explain how text looks;
// - New rule: write a rule with a selector of your own, added at the end of the
//   stylesheet when saved.
// A font-family (or a --*font* variable) has a dropdown for the font picker:
// search project, system and Google fonts, put one first or add it as a
// fallback, and install a Google Font into the project, self-hosted (src/fonts.js).
//
// Click a custom property (under a rule, the --ink it uses) to see where it's
// defined and edit its value there. The hint's :root button opens the rules
// for the page's root element (:root and html), where the variables usually are.
//
// Find (open when the mode starts, and beside the hint): search the rules by selector, property or value, and
// the page's elements by selector; click a result to open it (Back returns).
//
// Ask Claude (the sparkle button): write what should change, and Claude
// answers with edits to the rules shown (and the variables they use) or new
// rules. They show live as suggestions: each changed, added or removed
// declaration has accept and reject buttons, and a suggested rule can be
// accepted or rejected whole. Apply keeps what's shown, suggestions not yet
// reviewed included. An instruction with any part CSS can't do gets no
// edits, and a note pointing to where it can be done. The request runs Claude Code on the dev server
// (server/ai.js has what Claude is told).
//
// Only the stylesheets in the plugin's `css` option are shown and edited.
import { h, icon, iconButton, request, aiRequest, outOfScopeNote } from "../ui.js";
import { declarationEditor, valueBoxes } from "../declarations.js";
import { dropEmpty, declChanges, applyDeclChanges } from "../css-values.js";
import { normSelector } from "../shared/selector.js";
import { formatCss } from "../css-text.js";
import { codeBox } from "../code-box.js";
import { ruleHit, selectorParts, declarationsOf } from "../css-find.js";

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

    // Edits kept from before a reload (session.restore): a rule by file, selector and occurrence
    ui.session.addApplier((edit) => {
      if (edit.kind !== "css" || !files.includes(edit.file)) return null;
      const find = () => allRules().find((r) => r.file === edit.file && normSelector(r.selector) === normSelector(edit.selector) && r.occurrence === edit.occurrence)?.rule;
      let added = null;
      return (v) => {
        const sheet = sheetFor(edit.file);
        let rule = (added && sheet && [...sheet.cssRules].includes(added)) ? added : find();
        if (v === undefined) {
          if (edit.add && rule && sheet) { const i = [...sheet.cssRules].indexOf(rule); if (i >= 0) sheet.deleteRule(i); }
          return;
        }
        if (!rule && edit.add && sheet) {
          sheet.insertRule(`${edit.selector} {}`, sheet.cssRules.length);
          rule = added = sheet.cssRules[sheet.cssRules.length - 1];
        }
        if (rule) rule.style.cssText = stripComments(v);
      };
    });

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

    // back: return to the list it was opened from (Find)
    async function open(el, at, back = null) {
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

      // An editable rule: declaration rows (or its text), and the variables it uses.
      // role: how it relates to the element, for Claude
      function ruleEditor(r, source, tags = [], role = "matches the element") {
        const original = r.rule.style.cssText;
        const ed = { r, original, source, role, dirty: false, editable: source != null, text: source ?? original.replace(/;\s*/g, ";\n").trim(), pending: new Map() };
        const code = codeBox({ label: r.selector, readOnly: !ed.editable });
        const area = code.area;
        code.el.hidden = ed.editable;
        code.set(formatCss(ed.text));
        // The rule as typed, laid out; untouched text keeps the file's own layout
        ed.tidy = () => { if (ed.typed) ed.text = formatCss(dropEmpty(ed.text)); };
        ed.update = () => {
          ed.dirty = true;
          r.rule.style.cssText = stripComments(ed.text);
          refreshVars(ed);
        };
        area.addEventListener("input", () => {
          ed.typed = !ed.editable || formatCss(area.value) !== formatCss(ed.source);
          ed.text = ed.typed ? area.value : ed.source;
          ed.update();
        });
        area.addEventListener("click", () => {
          if (area.selectionStart !== area.selectionEnd) return;
          const name = varAt(area.value, area.selectionStart);
          if (name) showVar(name, ed);
        });
        ed.decls = ed.editable ? declarationEditor({ text: ed.text, ui, el, onChange: (t) => { ed.text = t; ed.update(); } }) : null;
        // Show the text in both views after a change made from outside them
        ed.render = () => { code.set(formatCss(ed.text)); ed.decls?.setText(ed.text); };
        // The code button: edit the rule as text, comments and all
        const asText = ed.editable ? iconButton("code", "Edit as text", () => {
          const text = code.el.hidden;
          code.el.hidden = !text;
          ed.decls.el.hidden = text;
          asText.setAttribute("aria-pressed", String(text));
          if (text) { code.set(formatCss(ed.text)); area.focus(); } else { ed.tidy(); ed.decls.setText(ed.text); }
        }, { class: "ed-icon-btn ed-rule-mode", "aria-pressed": "false" }) : null;
        ed.vars = h("div", { class: "ed-vars" });
        ed.section = h("section", { class: "ed-rule", "data-inactive": r.active === false || null },
          h("div", { class: "ed-rule-head" },
            h("span", { class: "ed-rule-selector" }, r.selector),
            ...tags.map(([text, kind]) => h("span", { class: "ed-tag", "data-kind": kind }, text)),
            asText),
          r.context ? h("div", { class: "ed-rule-context" }, r.context, files.length > 1 ? ` · ${r.file}` : "") : files.length > 1 ? h("div", { class: "ed-rule-context" }, r.file) : null,
          ed.decls?.el, code.el, ed.vars,
          ed.editable ? null : h("p", { class: "ed-note" }, "Couldn't find this rule in the file, so it can't be saved."));
        refreshVars(ed);
        // Claude's new body for this rule: made live, each change marked to accept or reject
        ed.suggest = (body) => {
          const changes = declChanges(ed.text, body);
          if (!changes.length) return 0;
          ed.text = applyDeclChanges(ed.text, changes);
          for (const c of changes) ed.pending.set(c.name, c);
          ed.update();
          ed.render();
          ed.showMarks();
          return changes.length;
        };
        ed.resolve = (name, keep) => {
          const c = ed.pending.get(name);
          if (!c) return;
          ed.pending.delete(name);
          if (!keep) {
            // Undo just this change, whatever else was edited since
            ed.text = applyDeclChanges(ed.text, [{ name, to: c.from }]);
            ed.update();
            ed.render();
          }
          ed.showMarks();
          reviewChanged();
        };
        ed.showMarks = () => ed.decls?.setMarks(new Map([...ed.pending].map(([name, c]) => [name, {
          kind: c.from == null ? "added" : c.to == null ? "removed" : "changed",
          from: c.from,
          accept: () => ed.resolve(name, true),
          reject: () => ed.resolve(name, false),
        }])));
        editors.push(ed);
        return ed;
      }

      function refreshVars(ed) {
        const names = varsUsed(ed.text);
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
          const editable = inPopup ? inPopup.editable : defBodies[i] != null;
          const boxes = valueBoxes({ prop: name, value: current, ui, readOnly: !editable, onChange: (v) => onValue(v) });
          const nested = h("div", { class: "ed-vars" });
          const showNested = (v) => {
            const names = varsUsed(`x:${v}`).filter((n) => n !== name);
            nested.replaceChildren(...(names.length ? [h("span", { class: "ed-vars-label" }, "var"), ...names.map((n) => varLink(n, near))] : []));
          };
          showNested(current);
          function onValue(v) {
            showNested(v);
            if (inPopup) {
              inPopup.text = setDeclaration(inPopup.text, name, v);
              inPopup.update();
              inPopup.render();
              return;
            }
            if (!touched.has(def.rule)) touched.set(def.rule, def.rule.style.cssText);
            const e = varEdits.get(key) ?? { def, name, original: def.rule.style.getPropertyValue(name).trim(), body: defBodies[i] };
            e.value = v;
            varEdits.set(key, e);
            def.rule.style.setProperty(name, v);
          }
          return h("div", { class: "ed-var-def" },
            h("div", { class: "ed-rule-head" }, h("span", { class: "ed-rule-selector" }, def.selector),
              def.context ? h("span", { class: "ed-rule-context" }, def.context) : null),
            h("div", { class: "ed-decl" }, h("span", { class: "ed-decl-name" }, name), h("span", { class: "ed-decl-punct" }, ":"), boxes.el),
            boxes.below, nested);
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
            onclick: () => open(p, at, back),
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
                  if (existing) return existing.section.scrollIntoView({ block: "nearest" });
                  let body;
                  try { [body] = await sources([r]); } catch (err) { return ui.toast(err.message, "error"); }
                  row.replaceWith(ruleEditor(r, body, [], `on a parent (${describe(g.el)}); the element inherits its ${props.join(", ")}`).section);
                });
                return row;
              }))))
        : null;

      // ---- new rule (preset: one Claude suggests, { selector, file, body })
      const newRules = [];
      function addNewRule(preset = null) {
        const file = preset?.file ?? matched[0]?.file ?? files[0];
        const sel = h("input", { type: "text", class: "ed-input", value: preset?.selector ?? suggestSelector(el), spellcheck: false, "aria-label": "Selector" });
        const fileSel = files.length > 1
          ? h("select", { class: "ed-input", "aria-label": "Stylesheet" }, files.map((f) => h("option", { value: f, selected: f === file || null }, f)))
          : null;
        const status = h("p", { class: "ed-note" });
        const nr = { sel, fileSel, rule: null, sheet: null, file, text: preset?.body ?? "", pending: !!preset };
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
            nr.rule.style.cssText = stripComments(nr.text);
            status.textContent = matchInfo(el, s) ? "" : "This selector doesn't match the picked element.";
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
        const decls = declarationEditor({
          text: nr.text, ui, el,
          onChange: (t) => { nr.text = t; if (nr.rule) nr.rule.style.cssText = stripComments(t); },
        });
        place();
        newRules.push(nr);
        const tag = h("span", { class: "ed-tag" }, preset ? "suggested rule" : "new rule");
        const review = preset ? h("span", { class: "ed-suggest-btns" },
          iconButton("check", "Accept this rule", () => nr.resolve(true), { class: "ed-icon-btn ed-suggest-ok" }),
          iconButton("x", "Reject this rule", () => nr.resolve(false), { class: "ed-icon-btn ed-suggest-no" })) : null;
        const section = h("section", { class: "ed-rule ed-rule-new", "data-mark": preset ? "added" : null },
          h("div", { class: "ed-rule-head" }, tag, review),
          sel, fileSel, decls.el, status);
        nr.resolve = (keep) => {
          if (!nr.pending) return;
          nr.pending = false;
          review.remove();
          section.removeAttribute("data-mark");
          tag.textContent = "new rule";
          if (!keep) {
            nr.remove();
            section.remove();
            newRules.splice(newRules.indexOf(nr), 1);
          }
          reviewChanged();
        };
        const bodyEl = popup.el.querySelector(".ed-popup-body");
        if (preset) (askPanel ?? crumbs).after(section);
        else bodyEl.prepend(section);
        if (!preset) decls.openSearch();
      }

      // ---- Ask Claude
      let askPanel = null, askInput = null, aiReq = null, varAnchor = null;
      const reviewBar = h("div", { class: "ed-ai-review", hidden: true });
      const result = h("div", { class: "ed-ai-result", hidden: true });

      // Suggestions not yet accepted or rejected: [{ resolve(keep) }]
      const pendingSuggestions = () => [
        ...editors.flatMap((e) => [...e.pending.keys()].map((name) => ({ resolve: (keep) => e.resolve(name, keep) }))),
        ...newRules.filter((nr) => nr.pending).map((nr) => ({ resolve: (keep) => nr.resolve(keep) })),
      ];
      function reviewChanged() {
        const n = pendingSuggestions().length;
        reviewBar.hidden = !n;
        if (!n) return;
        reviewBar.replaceChildren(
          h("span", { class: "ed-note" }, `${n} suggestion${n === 1 ? "" : "s"} to review`),
          h("button", { type: "button", class: "ed-btn", onclick: () => pendingSuggestions().forEach((p) => p.resolve(true)) }, "Accept all"),
          h("button", { type: "button", class: "ed-btn", onclick: () => pendingSuggestions().forEach((p) => p.resolve(false)) }, "Reject all"));
      }

      // A short copy of the element's HTML, for Claude
      function snippet(node) {
        const html = node.outerHTML.replace(/\s+/g, " ");
        return html.length > 1200 ? `${html.slice(0, 1200)}…` : html;
      }

      function toggleAsk() {
        if (askPanel) {
          askPanel.hidden = !askPanel.hidden;
          if (!askPanel.hidden) askInput.focus();
          return;
        }
        askInput = h("textarea", {
          class: "ed-textarea ed-ai-input", rows: 3, spellcheck: true,
          placeholder: "What should change?", "aria-label": "Instruction for Claude",
        });
        const send = h("button", { type: "button", class: "ed-btn ed-btn-primary" }, "Ask Claude");
        const row = h("div", { class: "ed-ai-row" }, send, h("span", { class: "ed-note" }, "Ctrl+Enter sends."));
        askPanel = h("section", { class: "ed-ai" }, h("div", { class: "ed-ai-head" }, icon("sparkle", 14), "Ask Claude"), askInput, row, result, reviewBar);
        crumbs.before(askPanel);
        askInput.addEventListener("keydown", (e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); send.click(); }
        });
        send.addEventListener("click", async () => {
          if (aiReq) return aiReq.cancel();
          const instruction = askInput.value.trim();
          if (!instruction) return askInput.focus();
          let req;
          try {
            req = await askClaude(instruction, row, send);
          } finally {
            send.textContent = "Ask Claude";
            aiReq = null;
          }
          if (req) showResult(req);
        });
        askInput.focus();
      }

      // Send the instruction with the rules shown and the ones defining their variables
      async function askClaude(instruction, row, send) {
        result.hidden = true;
        const sent = editors.filter((e) => e.editable).map((e, i) => ({ id: `r${i + 1}`, ed: e, r: e.r, body: e.text, role: e.role }));
        const inPopup = new Set(editors.map((e) => e.r.rule));
        const names = new Set(sent.flatMap((s) => varsUsed(s.body)));
        // Rules defining the variables used, and the project's global ones (:root, html), so Claude can use its palette
        const global = (r) => /^\s*(:root|html)\s*$/i.test(r.selector) && [...r.rule.style].some((p) => p.startsWith("--"));
        const defs = allRules().filter((r) => !inPopup.has(r.rule) && (global(r) || [...names].some((n) => r.rule.style.getPropertyValue(n) !== "")));
        let defBodies;
        try {
          defBodies = await sources(defs);
        } catch (err) {
          ui.toast(err.message, "error");
          return null;
        }
        defs.forEach((def, i) => {
          if (defBodies[i] == null) return;
          // Variable edits made in this popup and not applied yet are part of it
          let body = defBodies[i];
          for (const v of varEdits.values()) if (v.def.rule === def.rule) body = setDeclaration(body, v.name, v.value);
          sent.push({ id: `v${i + 1}`, def, r: def, source: defBodies[i], body, role: global(def) ? "the project's global custom properties (its palette and tokens): use them where they fit" : "defines custom properties the rules above use" });
        });
        aiReq = aiRequest("ai-style", {
          instruction,
          element: { label: describe(el), html: snippet(el), text: el.textContent.replace(/\s+/g, " ").trim().slice(0, 200) },
          rules: sent.map((s) => ({ id: s.id, selector: s.r.selector, file: s.r.file, context: s.r.context || "", role: s.role, body: s.body })),
        });
        send.textContent = "Cancel";
        row.append(aiReq.el);
        try {
          return { res: await aiReq.promise, sent };
        } catch (err) {
          if (!aiReq?.signal.aborted) ui.toast(err.message, "error");
          return null;
        }
      }

      function showResult({ res, sent }) {
        if (res.outOfScope) {
          result.replaceChildren(outOfScopeNote(res));
          result.hidden = false;
          return;
        }
        let count = 0;
        for (const s of res.rules) {
          const item = sent.find((x) => x.id === s.id);
          if (!item) continue;
          let ed = item.ed ?? editors.find((e) => e.r.rule === item.r.rule);
          if (!ed) {
            // A variable's rule: shown in the popup now, with the unapplied variable edits in it
            ed = ruleEditor(item.def, item.source, [["variables", "muted"]], item.role);
            if (item.body !== item.source) {
              ed.text = item.body;
              ed.update();
              ed.render();
              for (const [k, v] of varEdits) if (v.def.rule === item.def.rule) varEdits.delete(k);
            }
            (varAnchor ?? matchedSections.at(-1) ?? crumbs).after(ed.section);
            varAnchor = ed.section;
          }
          count += ed.suggest(s.body);
        }
        for (const nr of res.newRules) { addNewRule(nr); count++; }
        result.replaceChildren(...[
          h("p", { class: "ed-ai-summary" }, res.summary || "Claude didn't say what it changed."),
          count ? null : h("p", { class: "ed-note" }, "No changes suggested."),
          ...(res.skipped ?? []).map((t) => h("p", { class: "ed-note" }, `Left out: ${t}.`)),
          res.ms ? h("p", { class: "ed-note" }, `${Math.round(res.ms / 1000)} s`) : null,
        ].filter(Boolean));
        result.hidden = false;
        reviewChanged();
      }

      const popup = ui.popup.open({
        title: describe(el),
        subtitle: `${matched.length} rule${matched.length === 1 ? "" : "s"}`,
        actions: [iconButton("sparkle", "Ask Claude", toggleAsk), iconButton("plus", "New rule", () => addNewRule())],
        wide: true,
        sizeKey: "style",
        at,
        back: back && (() => { if (ui.popup.leave()) back(); }),
        body: [
          crumbs,
          ...(matched.length
            ? matchedSections
            : [h("p", { class: "ed-note" }, "No rules in the editable stylesheets match this element. Pick a parent above, or add a new rule (+).")]),
          inheritedEl,
        ],
        isDirty: () => editors.some((e) => e.pending.size > 0 || (e.dirty && e.editable && dropEmpty(e.text) !== e.source))
          || [...varEdits.values()].some((v) => v.value !== v.original)
          || newRules.some((nr) => dropEmpty(nr.text).trim()),
        onCancel: () => {
          aiReq?.cancel();
          for (const e of editors) if (e.dirty) e.r.rule.style.cssText = e.original;
          for (const [rule, cssText] of touched) rule.style.cssText = cssText;
          for (const nr of newRules) nr.remove();
        },
        onApply: async () => {
          aiReq?.cancel();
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
            e.tidy();
            const body = dropEmpty(e.text);
            if (body === e.source) continue;
            changes.push(ruleChange(e.r, e.source, body));
            staged.set(e.r.rule, body);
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
            const body = dropEmpty(nr.text);
            if (!nr.rule || !s || !body.trim()) { nr.remove(); continue; }
            const occurrence = allRules().filter((r) => r.file === nr.file && r.rule !== nr.rule && normSelector(r.selector) === normSelector(s)).length;
            const r = { file: nr.file, selector: s, occurrence };
            let rule = nr.rule;
            changes.push({
              key: keyOf(r),
              edit: { kind: "css", file: nr.file, selector: s, occurrence, add: true },
              from: undefined,
              to: body,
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

    // ---- Find: rules by selector or declaration, elements by selector
    const LIMIT = 100;
    const shownEl = (el) => el.id !== "carto-dev-editor";
    function elementsFor(selector) {
      const out = new Set();
      for (const part of selectorParts(selector)) {
        try { document.querySelectorAll(part).forEach((el) => shownEl(el) && out.add(el)); } catch { /* not valid without its state */ }
      }
      return [...out];
    }
    function queryElements(q) {
      try { return [...document.querySelectorAll(q)].filter(shownEl); } catch { return null; }
    }
    const textOf = (el) => { const t = (el.textContent ?? "").replace(/\s+/g, " ").trim(); return t.length > 40 ? `${t.slice(0, 40)}…` : t; };
    const boxOf = (el) => { const r = el.getBoundingClientRect(); return r.width || r.height ? r : null; };
    function point(el) {
      const r = boxOf(el);
      if (!r) return ui.highlight.hide();
      ui.highlight.show(r, describe(el));
    }
    function elementRow(el, back) {
      const r = boxOf(el);
      return h("button", {
        type: "button", class: "ed-row",
        onclick: () => { if (!ui.popup.leave()) return; el.scrollIntoView?.({ block: "nearest" }); open(el, undefined, back); },
        onpointerenter: () => point(el),
        onpointerleave: () => ui.highlight.hide(),
      }, h("span", { class: "ed-row-main" }, describe(el)),
      h("span", { class: "ed-row-meta" }, [textOf(el), r ? `${Math.round(r.width)} × ${Math.round(r.height)}` : "hidden"].filter(Boolean).join(" · ")));
    }

    let lastQuery = "";
    let findPopup = null;
    function find() {
      if (!ui.popup.leave()) return;
      const search = h("input", { class: "ed-input", type: "search", placeholder: "Selector, property or value", "aria-label": "Find", value: lastQuery });
      const results = h("div", { class: "ed-find" });
      const reopen = () => find();
      const section = (title, rows) => [h("h3", { class: "ed-section-title" }, title), h("div", { class: "ed-rows" }, rows)];
      const render = () => {
        const q = lastQuery = search.value;
        if (!q.trim()) return results.replaceChildren();
        const rules = allRules().flatMap((r) => {
          const hit = ruleHit(r.selector, declarationsOf(r.rule.style.cssText), q);
          return hit ? [{ ...r, hit, els: elementsFor(r.selector) }] : [];
        });
        const els = queryElements(q.trim());
        const parts = [];
        if (rules.length) parts.push(section(`Rules (${rules.length})`, rules.slice(0, LIMIT).map((r) => h("button", {
          type: "button", class: "ed-row", disabled: !r.els.length,
          onclick: () => {
            if (r.els.length === 1) {
              if (!ui.popup.leave()) return;
              r.els[0].scrollIntoView?.({ block: "nearest" });
              return open(r.els[0], undefined, reopen);
            }
            ui.highlight.hide();
            popup.update({ title: r.selector, subtitle: `${r.els.length} elements`, body: h("div", { class: "ed-rows" }, r.els.slice(0, LIMIT).map((el) => elementRow(el, reopen))), back: reopen });
          },
          onpointerenter: () => r.els.length ? point(r.els[0]) : ui.highlight.hide(),
          onpointerleave: () => ui.highlight.hide(),
        }, h("span", { class: "ed-row-main" }, r.selector),
        h("span", { class: "ed-row-meta" }, [r.hit.text, r.context, r.file, `${r.els.length} element${r.els.length === 1 ? "" : "s"}`].filter(Boolean).join(" · "))))));
        if (els?.length) parts.push(section(`Elements (${els.length})`, els.slice(0, LIMIT).map((el) => elementRow(el, reopen))));
        results.replaceChildren(...(parts.length ? parts.flat() : [h("p", { class: "ed-note" }, "No matches.")]));
      };
      search.addEventListener("input", render);
      const popup = findPopup = ui.popup.open({ title: "Find", body: [search, results], wide: true, sizeKey: "style-find", hover: true });
      render();
      search.focus();
      search.select();
    }

    return {
      hintActions: () => [
        h("button", { type: "button", class: "ed-hint-action", onclick: find }, icon("search", 12), "Find"),
        h("button", { type: "button", class: "ed-hint-action", onclick: () => { if (ui.popup.leave()) open(document.documentElement); } }, icon("code", 12), ":root"),
      ],
      hover(e) {
        const el = e.target;
        if (!(el instanceof Element) || el === document.body || el === document.documentElement) return ui.highlight.hide();
        ui.highlight.show(el.getBoundingClientRect(), describe(el));
      },
      // Find is open from the start; an element picked from the page goes back to it too
      start() { find(); },
      stop() {
        if (findPopup && ui.popup.current() === findPopup) ui.popup.close();
        findPopup = null;
      },
      pick(e) {
        if (!ui.popup.leave()) return;
        if (e.target instanceof Element && e.target !== document.documentElement) open(e.target, { x: e.clientX, y: e.clientY }, find);
      },
    };
  },
};
