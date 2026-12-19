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

test("like settings: three or more named after one value fold into a subgroup where it was", async () => {
  const { clusters, allFields } = await import("../src/modes/settings.js");
  const keys = ["exposure", "bloom", "bloomThreshold", "bloomSpread", "bloomTint", "vignette", "vignetteSoftness",
    "grain", "grainSize", "grainColour", "softness", "monochrome"];
  const g = { id: "f|CONFIG.lens", title: "Lens", full: "Lens", items: keys.map((key) => ({ field: { key } })) };
  clusters(g);
  const shape = g.items.map((it) => (it.field ? it.field.key : `${it.group.title}: ${it.group.items.map((s) => s.field.key).join(" ")}`));
  assert.deepEqual(shape, ["exposure", "Bloom: bloom bloomThreshold bloomSpread bloomTint", "vignette", "vignetteSoftness",
    "Grain: grain grainSize grainColour", "softness", "monochrome"]);
  assert.equal(g.items[1].group.full, "Lens › Bloom");
  assert.equal(allFields(g).length, keys.length);
  // A small group stays as it is
  const small = { id: "s", title: "S", full: "S", items: keys.slice(0, 6).map((key) => ({ field: { key } })) };
  clusters(small);
  assert.equal(small.items.length, 6);
});
