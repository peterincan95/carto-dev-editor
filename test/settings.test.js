import test from "node:test";
import assert from "node:assert/strict";

test("options in a comment: one-word choices, notes in brackets ignored", async () => {
  const { optionsInHint } = await import("../src/modes/settings.js");
  assert.deepEqual(optionsInHint("linear, log, sqrt or custom", "log"), ["linear", "log", "sqrt", "custom"]);
  assert.deepEqual(optionsInHint("linear, log, sqrt or custom (drawn through curve)", "log"), ["linear", "log", "sqrt", "custom"]);
  assert.deepEqual(optionsInHint("sun or virtual [lighting]", "sun"), ["sun", "virtual"]);
  assert.equal(optionsInHint("linear or log", "sqrt"), null);
  assert.equal(optionsInHint("degrees above the horizon", "x"), null);
});
