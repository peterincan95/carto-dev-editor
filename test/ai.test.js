import { test } from "node:test";
import assert from "node:assert/strict";
import { parseOutput, claudeArgs, childEnv } from "../server/claude.js";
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

test("claude env: runs on the user's sign-in, not nested", () => {
  const env = childEnv({ PATH: "p", ANTHROPIC_API_KEY: "k", CLAUDECODE: "1", CLAUDE_CODE_ENTRYPOINT: "x", CLAUDE_CODE_SSE_PORT: "1" });
  assert.deepEqual(env, { PATH: "p" });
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

test("ai-proofread: a correction that changes the data in a string is dropped", async () => {
  const ai = createAi({ claude: fake({ items: [{ id: "a", text: "Under {maximum}%", notes: [] }, { id: "b", text: "{n} results", notes: [] }] }), css: [], root: "/p" });
  const out = await ai["ai-proofread"]({ items: [{ id: "a", text: "Undr {max}%" }, { id: "b", text: "{n} resluts" }] });
  assert.deepEqual(out.items.map((i) => i.text), ["Undr {max}%", "{n} results"]);
});

test("style prompt: rules listed with their role and body", () => {
  const p = stylePrompt({ instruction: "x", rules: [{ id: "v1", selector: ":root", file: "a.css", role: "defines custom properties", body: "--ink: #111;" }], files: ["a.css"] });
  assert.match(p, /id: v1\nselector: :root\nfile: a\.css\nrole: defines custom properties\nbody:\n--ink: #111;/);
});

test("ai-symbology: checks each value against its property, offers matching library icons", async () => {
  const { checkValue, symbologyPrompt } = await import("../server/ai.js");
  let prompt = "";
  const claude = { run: async (req) => { prompt = req.prompt; return { data: {
    summary: "Houses on circles.",
    changes: [
      { level: "L1", prop: "color", value: "\"#3A7BD5\"" },
      { level: "L1", prop: "opacity", value: "1.5" },
      { level: "L2", prop: "color", value: "null" },
      { level: "L1", prop: "color", value: "null" },
      { level: "L1", prop: "width", value: "2" },
      { level: "L9", prop: "color", value: "\"#000000\"" },
      { level: "L1", prop: "symbol", value: JSON.stringify({ layers: [{ icon: "pinhead/house", size: 8, fill: "#ffffff" }, { icon: "shape/circle", size: 14, classColor: "fill" }] }) },
      { level: "L2", prop: "symbol", value: JSON.stringify({ layers: [{ icon: "pinhead/castle" }] }) },
    ] }, cost: 0, ms: 1 }; } };
  const icons = {
    "icons-module": () => ({}),
    "icons-list": async ({ lib }) => ({ version: "1.0", icons: lib === "pinhead" ? [{ id: "pinhead/house", name: "House", d: "M0 0H1V1Z", box: [0, 0, 15, 15] }, { id: "pinhead/castle", name: "Castle", d: "M0 0Z", box: [0, 0, 15, 15] }] : [] }),
  };
  const ai = createAi({ claude, css: [], root: "/p", icons });
  const out = await ai["ai-symbology"]({
    instruction: "Use a house on a circle, blue",
    layer: { label: "Places", geometry: "point" },
    props: { color: { type: "color" }, opacity: { type: "opacity" }, symbol: { type: "symbol" } },
    levels: [
      { id: "L1", label: "Places", kind: "layer", props: ["color", "opacity", "symbol"], inherits: [] },
      { id: "L2", label: "Parks", kind: "group", props: ["color", "symbol"], inherits: ["color", "symbol"] },
    ],
  });
  assert.deepEqual(out.changes.map((c) => [c.level, c.prop, c.value === null ? null : typeof c.value === "object" ? "symbol" : c.value]),
    [["L1", "color", "#3a7bd5"], ["L2", "color", null], ["L1", "symbol", "symbol"]]);
  assert.equal(out.skipped.length, 5);
  assert.deepEqual(out.icons.map((i) => [i.id, i.from]), [["pinhead/house", "pinhead 1.0"]]);
  assert.match(prompt, /pinhead\/house \(House\)/);
  assert.doesNotMatch(prompt, /castle/);
  assert.equal(checkValue({ type: "number", min: 0, max: 4 }, 5).error, "is outside 0–4");
  assert.equal(checkValue({ type: "colormap" }, "scm/batlow").value, "scm/batlow");
  assert.deepEqual(checkValue({ type: "colormap" }, [[0, "#ABCDEF"], [1, "#000000"]]).value, [[0, "#abcdef"], [1, "#000000"]]);
  assert.ok(checkValue({ type: "colormap" }, [[0, "#abcdef"]]).error);
  assert.ok(checkValue({ type: "colormap" }, [[0, "#abcdef"], [0.8, "#000000"]]).error);
  assert.ok(checkValue({ type: "colormap" }, [[0, "#abcdef"], [0.6, "#111111"], [0.4, "#222222"], [1, "#000000"]]).error);
  assert.ok(checkValue({ type: "colormap" }, [[0, "blue"], [1, "#000000"]]).error);
  assert.ok(checkValue({ type: "colormap" }, "no/such").error);
  assert.match(symbologyPrompt({ instruction: "x", props: { c: { type: "colormap" } } }), /scm\/batlow/);
});

test("ai-style and ai-symbology: an out-of-scope answer carries no edits", async () => {
  const claude = { run: async () => ({ data: {
    summary: "This needs a new layer in the app's code.", outOfScope: "adding a new layer",
    rules: [{ id: "r1", body: "color: red;" }], newRules: [{ selector: ".x", file: "src/style.css", body: "color: red;" }],
    changes: [{ level: "L1", prop: "color", value: "\"#ff0000\"" }],
  }, cost: 0, ms: 1 }) };
  const ai = createAi({ claude, css: ["src/style.css"], root: "/p" });
  const style = await ai["ai-style"]({ instruction: "x", rules: [{ id: "r1", selector: ".x", file: "src/style.css", role: "matches", body: "" }] });
  assert.deepEqual([style.outOfScope, style.rules, style.newRules], ["adding a new layer", [], []]);
  const sym = await ai["ai-symbology"]({ instruction: "x", props: { color: { type: "color" } }, levels: [{ id: "L1", label: "A", props: ["color"] }] });
  assert.deepEqual([sym.outOfScope, sym.changes, sym.icons], ["adding a new layer", [], []]);
  const inScope = await createAi({ claude: { run: async () => ({ data: { summary: "", outOfScope: " ", changes: [{ level: "L1", prop: "color", value: "\"#ff0000\"" }] } }) }, css: [], root: "/p" })["ai-symbology"]({ instruction: "x", props: { color: { type: "color" } }, levels: [{ id: "L1", label: "A", props: ["color"] }] });
  assert.equal(inScope.changes.length, 1);
});

test("ai-symbology: class breaks are checked against the level's class count", async () => {
  const claude = { run: async () => ({ data: { summary: "", outOfScope: "", changes: [
    { level: "L1", prop: "breaks", value: "[0, 20, 60, 100]" },
    { level: "L1", prop: "breaks", value: "[0, 60, 100]" },
    { level: "L1", prop: "breaks", value: "null" },
  ] }, cost: 0, ms: 1 }) };
  const out = await createAi({ claude, css: [], root: "/p" })["ai-symbology"]({
    instruction: "x",
    props: { breaks: { type: "breaks", min: 0, max: 100 } },
    levels: [{ id: "L1", label: "Canopy", props: ["breaks"], counts: { breaks: 3 } }],
  });
  assert.deepEqual(out.changes.map((c) => c.value), [[0, 20, 60, 100]]);
  assert.equal(out.skipped.length, 2);
});

test("ai-settings: checked values, unknown ids and bad values left out; out of scope points elsewhere", async () => {
  const settings = [
    { id: "S1", label: "Sun intensity", type: "number", min: 0, max: 5, value: 2.2 },
    { id: "S2", label: "Background color", type: "color", value: "#15191d" },
    { id: "S3", label: "Mode", type: "select", options: ["day", "night"], value: "day" },
  ];
  const run = (data) => createAi({ claude: fake(data), css: [], root: "/p" })["ai-settings"]({ instruction: "warmer", settings });
  const out = await run({ summary: "Warmer.", outOfScope: "", askIn: "chat", changes: [
    { id: "S1", value: "3" }, { id: "S2", value: "\"#FFAA00\"" }, { id: "S3", value: "dusk" }, { id: "S9", value: "1" }, { id: "S1", value: "9" },
  ] });
  assert.deepEqual(out.changes, [{ id: "S1", value: 3 }, { id: "S2", value: "#ffaa00" }]);
  assert.equal(out.skipped.length, 2);
  assert.match(fake.last.prompt, /id: S1\nsetting: Sun intensity\ntype: number, min 0, max 5/);
  assert.match(fake.last.system, /You are working in Global settings/);
  const scoped = await run({ summary: "", outOfScope: "the legend's font", askIn: "Style", changes: [{ id: "S1", value: "3" }] });
  assert.deepEqual([scoped.askIn, scoped.changes], ["Style", []]);
  // Its own mode, or nonsense, means the chat
  assert.equal((await run({ summary: "", outOfScope: "x", askIn: "Global settings", changes: [] })).askIn, "chat");
  assert.equal((await run({ summary: "", outOfScope: "x", askIn: "Elsewhere", changes: [] })).askIn, "chat");
});

test("curves: points in 0–1, x ascending, 2 to 32", async () => {
  const { checkValue } = await import("../server/ai.js");
  const def = { type: "curve" };
  assert.deepEqual(checkValue(def, [[0, 0], [0.3, 0.7], [1, 1]]).value, [[0, 0], [0.3, 0.7], [1, 1]]);
  assert.ok(checkValue(def, [[0, 0]]).error);
  assert.ok(checkValue(def, [[0, 0], [0.5, 1.2], [1, 1]]).error);
  assert.ok(checkValue(def, [[0, 0], [0.6, 0.5], [0.4, 0.6], [1, 1]]).error);
  assert.ok(checkValue(def, "linear").error);
  assert.ok(checkValue({ type: "datetime" }, "2026-07-01T14:00:00Z").value);
  assert.ok(checkValue({ type: "datetime" }, "tomorrow").error);
});
