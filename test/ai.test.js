import { test } from "node:test";
import assert from "node:assert/strict";
import { parseOutput, claudeArgs } from "../server/claude.js";
import { createAi, stylePrompt } from "../server/ai.js";

const fake = (data) => ({ run: async (req) => { fake.last = req; return { data, ms: 1000 }; } });

test("claude output: structured output, JSON in the result, errors", () => {
  assert.deepEqual(parseOutput(JSON.stringify({ type: "result", subtype: "success", structured_output: { a: 1 }, duration_ms: 5 })).data, { a: 1 });
  assert.deepEqual(parseOutput(JSON.stringify({ subtype: "success", result: "```json\n{\"a\":2}\n```" })).data, { a: 2 });
  assert.throws(() => parseOutput(JSON.stringify({ subtype: "error_max_turns", is_error: true, result: "nope" })), /Claude: nope/);
  assert.throws(() => parseOutput("not json"), /didn't answer/);
});

test("claude args: no tools, schema, optional model", () => {
  const args = claudeArgs({ system: "S", schema: { type: "object" }, model: "sonnet" });
  assert.equal(args[args.indexOf("--tools") + 1], "");
  assert.equal(args[args.indexOf("--json-schema") + 1], '{"type":"object"}');
  assert.equal(args[args.indexOf("--model") + 1], "sonnet");
});

test("ai-style: keeps given rules and valid new rules, reports the rest", async () => {
  const claude = fake({
    summary: "Added a shadow.",
    rules: [{ id: "r1", body: "padding: 12px;\nbox-shadow: 0 2px 6px #0003;" }, { id: "r9", body: "x: 1;" }, { id: "r1", body: "a: b; } body { c: d" }],
    newRules: [{ selector: ".card:hover", file: "src/style.css", body: "translate: 0 -2px;" }, { selector: ".x", file: "other.css", body: "a: b;" }],
  });
  const ai = createAi({ claude, css: ["src/style.css"], root: "/p" });
  const out = await ai["ai-style"]({ instruction: "float it", rules: [{ id: "r1", selector: ".card", file: "src/style.css", role: "matches", body: "padding: 12px;" }] });
  assert.deepEqual(out.rules, [{ id: "r1", body: "padding: 12px;\nbox-shadow: 0 2px 6px #0003;" }]);
  assert.match(fake.last.prompt, /<instruction>\nfloat it/);
  // An unknown file goes to the only stylesheet; with several it would be left out
  assert.deepEqual(out.newRules.map((r) => [r.selector, r.file]), [[".card:hover", "src/style.css"], [".x", "src/style.css"]]);
  assert.equal(out.skipped.length, 2);
  const two = await createAi({ claude, css: ["a.css", "src/style.css"], root: "/p" })["ai-style"]({ instruction: "x", rules: [] });
  assert.deepEqual(two.newRules.map((r) => r.selector), [".card:hover"]);
  await assert.rejects(ai["ai-style"]({ instruction: " " }), /Write what/);
});

test("ai-proofread: every string back, unchanged when Claude skips it", async () => {
  const ai = createAi({ claude: fake({ items: [{ id: "s0", text: "Receive", notes: [{ quote: "1850", issue: "Doubtful year", suggestion: "1851" }] }] }), css: [], root: "/p" });
  const out = await ai["ai-proofread"]({ items: [{ id: "s0", text: "Recieve" }, { id: "s1", text: "Fine." }] });
  assert.deepEqual(out.items.map((i) => [i.id, i.text, i.notes.length]), [["s0", "Receive", 1], ["s1", "Fine.", 0]]);
});

test("style prompt: rules listed with their role and body", () => {
  const p = stylePrompt({ instruction: "x", rules: [{ id: "v1", selector: ":root", file: "a.css", role: "defines custom properties", body: "--ink: #111;" }], files: ["a.css"] });
  assert.match(p, /id: v1\nselector: :root\nfile: a\.css\nrole: defines custom properties\nbody:\n--ink: #111;/);
});
