import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTemplate, hasData, sameData, matchTemplate, findTemplate, refill } from "../src/copy-template.js";

const filled = (t, text) => matchTemplate(t, text)?.map(([a, b]) => text.slice(a, b)) ?? null;

test("a string's words and data, the unit locked with the value", () => {
  assert.deepEqual(parseTemplate("Under {max}%"), { tokens: ["{max}%"], words: ["Under ", ""] });
  assert.deepEqual(parseTemplate("{min}–{max}% or ${cost} in {{year}}").tokens, ["{min}", "{max}%", "${cost}", "{{year}}"]);
  assert.ok(!hasData("Use {} or { x }"));
  assert.ok(sameData("Under {max}%", "<{max}%"));
  assert.ok(!sameData("Under {max}%", "Under {max}"));
  assert.ok(!sameData("{a} to {b}", "{b} to {a}"));
});

test("finds the data in a filled-in text", () => {
  assert.deepEqual(filled("Under {max}%", "Under 25%"), ["25%"]);
  assert.deepEqual(filled("{min}–{max}%", "  25–50%\n"), ["25", "50%"]);
  assert.deepEqual(filled("No matches for “{query}”", "No matches for “a (b) c”"), ["a (b) c"]);
  assert.deepEqual(filled("{a} and {a}", "x and x"), ["x", "x"]);
  assert.equal(filled("{a} and {a}", "x and y"), null);
  assert.equal(filled("Under {max}%", "Under %"), null);
  assert.equal(filled("{value}", "anything"), null);
});

test("the template with the most words wins", () => {
  const all = ["{n} jobs", "{n} more jobs", "{n}"];
  assert.equal(findTemplate(all, "12 more jobs").template, "{n} more jobs");
  assert.equal(findTemplate(all, "12 jobs").template, "{n} jobs");
  assert.equal(findTemplate(all, "12 people"), null);
});

test("changes the words and keeps the data", () => {
  const to = (from, text, t) => refill(text, matchTemplate(from, text), t);
  assert.equal(to("Under {max}%", "Under 25%", "<{max}%"), "<25%");
  assert.equal(to("Under {max}%", "Under 25%", "{max}% or less"), "25% or less");
  assert.equal(to("{min}–{max}%", " 25–50% ", "From {min} to {max}%."), " From 25 to 50%. ");
  assert.equal(to("{min}% and over", "75% and over", "{min}%"), "75%");
});
