import { test } from "node:test";
import assert from "node:assert/strict";
import { cssRules, readBody, setRule, sameBody } from "../server/css-source.js";

const SRC = `/* Base */
:root {
  --ink: #111; /* text */
}

.btn,
.link { color: var(--ink); }

/* buttons */
.btn {
  padding: 4px;
  content: "a { b }";
}

@media (max-width: 600px) {
  .btn {
    padding: 2px;
  }
}

.card {
  color: red;
  & h1 { margin: 0; }
}
`;

test("finds rules, in @media too, skipping comments and strings", () => {
  const sels = cssRules(SRC).map((r) => r.selector);
  assert.deepEqual(sels, [":root", ".btn,.link", ".btn", ".btn", ".card"]);
});

test("reads a body by selector and occurrence", () => {
  assert.equal(readBody(SRC, ".btn", 0), 'padding: 4px;\ncontent: "a { b }";');
  assert.equal(readBody(SRC, ".btn", 1), "padding: 2px;");
  assert.equal(readBody(SRC, ".btn, .link", 0), "color: var(--ink);");
  assert.equal(readBody(SRC, ".nope", 0), null);
});

test("writes a body with the rule's indent", () => {
  const out = setRule(SRC, { selector: ".btn", occurrence: 1, body: "padding: 1px;\nmargin: 0;" });
  assert.match(out, /@media \(max-width: 600px\) \{\n  \.btn \{\n    padding: 1px;\n    margin: 0;\n  \}\n\}/);
  const out2 = setRule(SRC, { selector: ".btn,.link", body: "color: blue;" });
  assert.match(out2, /\.link \{ color: blue; \}/);   // it was on one line
  const out3 = setRule(SRC, { selector: ".btn,.link", body: "color: blue;\nmargin: 0;" });
  assert.match(out3, /\.link \{\n  color: blue;\n  margin: 0;\n\}/);
});

test("adds a new rule at the end, and removes it again", () => {
  const out = setRule(SRC, { selector: ".new  >  p", body: "color: red;", add: true });
  assert.ok(out.endsWith("\n\n.new>p {\n  color: red;\n}\n"));
  assert.equal(setRule(out, { selector: ".new>p", remove: true }), SRC);
  assert.throws(() => setRule(SRC, { selector: ".missing", body: "x: y;" }), /Couldn't find/);
});

test("removes a rule between others", () => {
  const out = setRule(SRC, { selector: ".btn", occurrence: 0, remove: true });
  assert.doesNotMatch(out, /padding: 4px/);
  assert.match(out, /\.link \{ color: var\(--ink\); \}\n\n\/\* buttons \*\/\n\n@media/);
});

test("compares bodies ignoring indentation", () => {
  assert.ok(sameBody("a: b;\n  c: d;", "  a: b;\nc: d;\n"));
  assert.ok(!sameBody("a: b;", "a: c;"));
});

test("selectors match the way the browser writes them", async () => {
  const { normSelector } = await import("../src/shared/selector.js");
  assert.equal(normSelector("input[type=checkbox]:before"), normSelector('input[type="checkbox"]::before'));
  assert.equal(normSelector(".a  >  .b ,\n.c"), ".a>.b,.c");
});
