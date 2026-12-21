import { test } from "node:test";
import assert from "node:assert/strict";
import { ruleHit, selectorParts, declarationsOf } from "../src/css-find.js";

test("ruleHit matches the selector first, case ignored", () => {
  assert.deepEqual(ruleHit(".Panel h2", [["color", "red"]], "panel"), { by: "selector" });
});

test("ruleHit matches a declaration and says which", () => {
  assert.deepEqual(ruleHit(".panel", [["color", "red"], ["box-shadow", "0 1px 2px #000"]], "shadow"),
    { by: "declaration", text: "box-shadow: 0 1px 2px #000" });
  assert.deepEqual(ruleHit(".panel", [["color", "#2b6cb0"]], "#2B6"), { by: "declaration", text: "color: #2b6cb0" });
});

test("ruleHit: no match, or an empty query", () => {
  assert.equal(ruleHit(".panel", [["color", "red"]], "blue"), null);
  assert.equal(ruleHit(".panel", [["color", "red"]], "  "), null);
});

test("selectorParts splits a list and takes states out", () => {
  assert.deepEqual(selectorParts(".a:hover, .b::before, :is(.c, .d):focus"), [".a", ".b", ":is(.c, .d)"]);
  assert.deepEqual(selectorParts("::selection"), []);
});

test("declarationsOf keeps shorthands and semicolons inside functions", () => {
  assert.deepEqual(declarationsOf("border: 1px solid red; background: url(\"data:a;b\"); --x: 2px;"),
    [["border", "1px solid red"], ["background", 'url("data:a;b")'], ["--x", "2px"]]);
});
