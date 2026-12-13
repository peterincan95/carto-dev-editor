import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDeclarations, tokenize, joinTokens, dropEmpty, numberStep, clampNumber, formatNumber } from "../src/css-values.js";

const names = (text) => parseDeclarations(text).map((d) => [d.name, text.slice(d.valueStart, d.valueEnd)]);

test("declarations: positions, comments and strings kept out", () => {
  const body = "/* layout */\npadding: 18px 20px; /* roomy */\n--muted: #3672fd;\nbackground: url(\"a;b.png\");\nposition: fixed";
  assert.deepEqual(names(body), [
    ["padding", "18px 20px"],
    ["--muted", "#3672fd"],
    ["background", 'url("a;b.png")'],
    ["position", "fixed"],
  ]);
  const [d] = parseDeclarations(body);
  assert.equal(body.slice(d.start, d.end), "padding: 18px 20px;");
});

test("declarations: a trailing comment isn't part of the value, nested rules are skipped", () => {
  assert.deepEqual(names("color: red /* brand */;\n&:hover { color: blue; }\nopacity: 0.5;"), [["color", "red"], ["opacity", "0.5"]]);
});

test("tokens: split at spaces and commas outside brackets, joined back as written", () => {
  const v = "0 2px 4px rgb(0 0 0 / 0.2), inset 0 0 0 1px #fff";
  const t = tokenize(v);
  assert.deepEqual(t.map((x) => x.text), ["0", "2px", "4px", "rgb(0 0 0 / 0.2)", "inset", "0", "0", "0", "1px", "#fff"]);
  assert.equal(t[3].sep, ", ");
  assert.equal(joinTokens(t), v);
  assert.deepEqual(tokenize('"Segoe UI", sans-serif').map((x) => x.text), ['"Segoe UI"', "sans-serif"]);
});

test("empty declarations are dropped when applying", () => {
  assert.equal(dropEmpty("color: red;\nwidth: ;\nopacity: 1;"), "color: red;\nopacity: 1;");
  assert.equal(dropEmpty("color: red; width:; opacity: 1;"), "color: red; opacity: 1;");
});

test("scrubbing steps and limits", () => {
  assert.equal(numberStep("padding", "18", "px"), 1);
  assert.equal(numberStep("font-size", "1.25", "rem"), 0.05);
  assert.equal(numberStep("font-weight", "400", ""), 100);
  assert.equal(numberStep("z-index", "3", ""), 1);
  assert.equal(numberStep("flex", "1.5", ""), 0.1);
  assert.equal(clampNumber("opacity", 1.2), 1);
  assert.equal(clampNumber("padding", -2), 0);
  assert.equal(clampNumber("margin-top", -2), -2);
  assert.equal(formatNumber(0.1 + 0.2), "0.3");
});

test("functions: parts get boxes, var() and url() stay whole", async () => {
  const { functionParts } = await import("../src/css-values.js");
  assert.deepEqual(functionParts("calc(100% - 8px)"), { name: "calc", inner: "100% - 8px" });
  assert.deepEqual(tokenize("100% - 8px").map((t) => t.text), ["100%", "-", "8px"]);
  assert.deepEqual(functionParts("minmax(200px, 1fr)"), { name: "minmax", inner: "200px, 1fr" });
  assert.equal(functionParts("var(--gap)"), null);
  assert.equal(functionParts("url(a.png)"), null);
});
