// The editor's AI requests: what Claude is asked, and what it may answer.
//
//   ai-style      Style mode's prompt: an instruction about one element and
//                 the rules shown for it. Claude returns new bodies for the
//                 rules it changes and any rules it adds; the editor shows
//                 them as suggestions to accept or reject, per declaration.
//   ai-proofread  Copy mode's Proofread: the strings in the popup. Claude
//                 returns each one corrected (spelling, grammar, sentence
//                 structure) plus notes on factual problems, which it doesn't
//                 change; the editor shows the corrections as tracked changes.
//
// The instructions below are the guidelines Claude follows for these
// requests. Answers are checked here before they reach the page.
import path from "node:path";

const STYLE_SYSTEM = `You are helping a developer restyle a web page from an in-browser CSS editor. They picked one element and wrote an instruction about it. You get the element, the instruction, and the stylesheet rules that apply to it (each with an id, its selector, its file and its body as written in the source, comments included), plus rules that define the custom properties those rules use.

How to answer:
- Do what the instruction asks, and nothing else. Keep every declaration you weren't asked to change.
- To change a rule, return its id and its complete new body: every declaration it should keep, in the same order and layout, comments kept, with your changes made in place. Leave out rules you don't change.
- Prefer the project's custom properties (var(--...)) where one fits, and edit a variable's definition only when the instruction is about what the variable controls everywhere.
- When no given rule is the right place (the change should only affect this element, or a state like :hover that has no rule yet), add a rule in newRules with a selector that targets the element precisely, in one of the listed files.
- Write plain, valid CSS that browsers support today. No !important unless nothing else works. Bodies hold declarations only: no selectors or braces, except nested rules already in a body.
- summary: one or two plain sentences on what you changed and why, for the developer. If the instruction can't be done in CSS, change nothing and say why there.`;

const PROOFREAD_SYSTEM = `You are proofreading the copy of a web app (its interface text) from an in-browser editor. You get one or more strings, each with an id.

How to answer:
- Correct spelling, grammar, punctuation and sentence structure. Keep the author's meaning, voice, tone and level of formality, and the spelling convention (US or UK) the text already uses. Don't rewrite what is already correct, and don't change wording for style alone. Interface text is often terse (labels, buttons, fragments): leave fragments as fragments.
- Never change facts: names, numbers, dates, places, claims, technical terms. When something looks factually wrong or doubtful, out of date, or missing context a reader needs, don't edit it: add a note with the exact words it concerns (quote, copied exactly from the text), what's wrong (issue) and a suggested replacement for those words (suggestion).
- Leave placeholders untouched: {name}, {{name}}, %s, $1, :name and similar.
- Rich strings are HTML: keep every tag and attribute exactly as it is, and correct only the text between them.
- Return every string, with its id: text is the whole string with your corrections (unchanged if it needs none), notes is empty when there's nothing to flag.`;

const STYLE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "rules", "newRules"],
  properties: {
    summary: { type: "string" },
    rules: {
      type: "array",
      items: { type: "object", additionalProperties: false, required: ["id", "body"], properties: { id: { type: "string" }, body: { type: "string" } } },
    },
    newRules: {
      type: "array",
      items: {
        type: "object", additionalProperties: false, required: ["selector", "file", "body"],
        properties: { selector: { type: "string" }, file: { type: "string" }, body: { type: "string" } },
      },
    },
  },
};

const PROOFREAD_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["items"],
  properties: {
    items: {
      type: "array",
      items: {
        type: "object", additionalProperties: false, required: ["id", "text", "notes"],
        properties: {
          id: { type: "string" },
          text: { type: "string" },
          notes: {
            type: "array",
            items: {
              type: "object", additionalProperties: false, required: ["quote", "issue", "suggestion"],
              properties: { quote: { type: "string" }, issue: { type: "string" }, suggestion: { type: "string" } },
            },
          },
        },
      },
    },
  },
};

// Braces balanced outside comments and strings: a body can't close its rule and start another
function balanced(body) {
  let depth = 0, quote = null;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quote) { if (c === "\\") i++; else if (c === quote) quote = null; continue; }
    if (c === "/" && body[i + 1] === "*") { const e = body.indexOf("*/", i + 2); if (e < 0) return false; i = e + 1; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === "{") depth++;
    else if (c === "}" && --depth < 0) return false;
  }
  return depth === 0 && !quote;
}

const block = (label, text) => `<${label}>\n${text}\n</${label}>`;

export function stylePrompt({ instruction, element = {}, rules = [], files = [] }) {
  return [
    block("instruction", instruction),
    block("element", [`${element.label ?? ""}`, element.html ? `HTML (shortened): ${element.html}` : "", element.text ? `Text: ${element.text}` : ""].filter(Boolean).join("\n")),
    block("stylesheets", files.join("\n")),
    block("rules", rules.map((r) => [
      `id: ${r.id}`,
      `selector: ${r.selector}`,
      `file: ${r.file}${r.context ? ` (inside ${r.context})` : ""}`,
      `role: ${r.role}`,
      `body:\n${r.body}`,
    ].join("\n")).join("\n\n---\n\n") || "(none: no rule in the editable stylesheets matches this element)"),
  ].join("\n\n");
}

export function proofreadPrompt({ items = [] }) {
  return items.map((it) => block("string", [`id: ${it.id}`, `kind: ${it.rich ? "rich (HTML)" : "plain text"}`, it.path ? `key: ${it.path}` : "", `text:\n${it.text}`].filter(Boolean).join("\n"))).join("\n\n");
}

export function createAi({ claude, css = [], root }) {
  const norm = (f) => path.normalize(path.resolve(root, f));
  const cssFile = (f) => css.find((c) => norm(c) === norm(f));

  return {
    async "ai-style"(body, { signal } = {}) {
      const instruction = String(body.instruction ?? "").trim();
      if (!instruction) throw new Error("Write what you'd like changed first.");
      const rules = Array.isArray(body.rules) ? body.rules : [];
      const { data, cost, ms } = await claude.run({
        system: STYLE_SYSTEM, schema: STYLE_SCHEMA, signal,
        prompt: stylePrompt({ ...body, instruction, rules, files: css }),
      });
      const ids = new Set(rules.map((r) => r.id));
      const skipped = [];
      const out = { summary: String(data.summary ?? ""), rules: [], newRules: [], cost, ms };
      for (const r of data.rules ?? []) {
        if (!ids.has(r.id)) skipped.push(`a rule that wasn't given (${r.id})`);
        else if (!balanced(r.body)) skipped.push(`a body with unbalanced braces (${r.id})`);
        else out.rules.push({ id: r.id, body: r.body.trim() });
      }
      for (const r of data.newRules ?? []) {
        const file = cssFile(r.file) ?? (css.length === 1 ? css[0] : null);
        if (!file) skipped.push(`a new rule in ${r.file}, which isn't an editable stylesheet`);
        else if (!r.selector.trim() || /[{}]/.test(r.selector) || !balanced(r.body)) skipped.push(`a new rule that isn't valid (${r.selector})`);
        else out.newRules.push({ selector: r.selector.trim(), file, body: r.body.trim() });
      }
      if (skipped.length) out.skipped = skipped;
      return out;
    },

    async "ai-proofread"(body, { signal } = {}) {
      const items = (Array.isArray(body.items) ? body.items : []).filter((it) => typeof it.text === "string" && it.text.trim());
      if (!items.length) throw new Error("There's no text to proofread.");
      const { data, cost, ms } = await claude.run({
        system: PROOFREAD_SYSTEM, schema: PROOFREAD_SCHEMA, signal,
        prompt: proofreadPrompt({ items }),
      });
      const byId = new Map((data.items ?? []).map((it) => [it.id, it]));
      return {
        items: items.map((it) => {
          const got = byId.get(it.id);
          return {
            id: it.id,
            text: typeof got?.text === "string" ? got.text : it.text,
            notes: (got?.notes ?? []).filter((n) => n.quote && n.issue),
          };
        }),
        cost, ms,
      };
    },
  };
}
