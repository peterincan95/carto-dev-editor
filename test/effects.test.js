import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  applyEffects, newEffect, settingsOf, registerEffects, effectTypesFor, waveAt, displaceLine,
  donutSteps, checkEffectType, effectId, hasEffects,
} from "../src/shared/effects.js";
import { toCIM, toSVG, strokeLayers, fillLayers, markerExtent } from "../src/shared/symbol.js";
import { createEffects, readEffectsModule, writeEffectsModule } from "../server/effects.js";
import { createAi, checkValue } from "../server/ai.js";

const stroke = { type: "stroke", color: "#333333", width: 1 };
const fill = { type: "fill", color: "#cc8844", opacity: 1, classColor: true };

test("effects: new ones take the type's defaults; types filter by geometry", () => {
  assert.deepEqual(newEffect("wave"), { type: "wave", period: 40, amplitude: 3, seed: 1, shape: "random" });
  assert.equal(settingsOf({ type: "donut", width: 3 }).softness, 0.7);
  assert.deepEqual(effectTypesFor("line").map(([id]) => id), ["shadow", "wave"]);
  assert.deepEqual(effectTypesFor("polygon").map(([id]) => id), ["shadow", "donut"]);
  assert.deepEqual(effectTypesFor("point").map(([id]) => id), ["shadow"]);
});

test("effects: a shadow copies the layers below, recoloured and moved", () => {
  const out = applyEffects({ layers: [stroke], effects: [newEffect("shadow")] }, "line");
  assert.equal(out.length, 2);
  assert.equal(out[0].color, "#333333");
  assert.equal(out[1].color, "#000000");
  assert.equal(out[1].opacity, 0.35);
  assert.deepEqual(out[1].fx, [{ op: "move", dx: 1.5, dy: -1.5 }]);
  // Markers move by shift (unscaled), and the class colour no longer applies to the copy
  const pt = applyEffects({ layers: [{ icon: "shape/circle", size: 10, fill: "#ff0000", classColor: "fill" }], effects: [newEffect("shadow")] }, "point");
  assert.equal(pt[1].shiftX, 1.5);
  assert.equal(pt[1].classColor, undefined);
  assert.equal(pt[1].fill, "#000000");
});

test("effects: switched off, wrong geometry or unknown types do nothing; the symbol isn't changed", () => {
  const sym = { layers: [stroke], effects: [{ ...newEffect("wave"), enabled: false }, newEffect("donut"), { type: "nope" }] };
  const before = JSON.stringify(sym);
  assert.deepEqual(applyEffects(sym, "line"), [stroke]);
  assert.equal(JSON.stringify(sym), before);
  assert.equal(hasEffects(sym), true);
  assert.equal(hasEffects({ layers: [], effects: [{ type: "nope" }] }), false);
});

test("effects: a donut splits each fill into a band and a paler inside", () => {
  const out = applyEffects({ layers: [stroke, fill], effects: [{ type: "donut", width: 6, softness: 0.5, interior: 0.25 }] }, "polygon");
  assert.equal(out.length, 3);
  assert.deepEqual(out[1].fx, [{ op: "donut", width: 6, softness: 0.5 }]);
  assert.equal(out[2].opacity, 0.25);
  assert.equal(out[2].fx, undefined);
  // interior 0: just the band
  assert.equal(applyEffects({ layers: [fill], effects: [{ type: "donut", interior: 0 }] }, "polygon").length, 1);
});

test("effects: stroke and fill lists say what's left for a renderer", () => {
  const lines = strokeLayers({ layers: [stroke], effects: [newEffect("wave"), newEffect("shadow")] });
  assert.equal(lines.length, 2);
  assert.deepEqual([lines[0].offsetX, lines[0].offsetY, lines[0].color], [1.5, -1.5, "#000000"]);
  assert.deepEqual(lines[1].wave, { amplitude: 3, period: 40, seed: 1, shape: "random" });
  const fills = fillLayers({ layers: [fill], effects: [newEffect("donut")] }, { color: "#123456" });
  assert.deepEqual(fills.map((f) => [f.color, f.opacity, !!f.donut]), [["#123456", 0.25, false], ["#123456", 1, true]]);
  // Waves are for lines: a polygon symbol's outlines don't get them
  assert.equal(strokeLayers({ layers: [stroke], effects: [newEffect("wave")] }, { geometry: "polygon" })[0].wave, null);
});

test("effects in CIM: waves and moves before dashes, a soft donut as bands, marker shadows", () => {
  const cim = toCIM({ layers: [{ ...stroke, dash: [4, 2] }], effects: [newEffect("wave"), newEffect("shadow")] }, { geometry: "line" }).data.symbol;
  assert.deepEqual(cim.symbolLayers.map((l) => l.effects.map((e) => e.type)), [
    ["CIMGeometricEffectWave", "CIMGeometricEffectDashes"],
    ["CIMGeometricEffectWave", "CIMGeometricEffectMove", "CIMGeometricEffectDashes"],
  ]);
  assert.equal(cim.symbolLayers[0].effects[0].waveform, "Random");
  const poly = toCIM({ layers: [fill], effects: [{ type: "donut", width: 8, softness: 0.7, interior: 0 }] }, { color: "#123456" }).data.symbol;
  assert.equal(poly.symbolLayers.length, donutSteps(8, 0.7).length);
  assert.ok(poly.symbolLayers.every((l) => l.effects[0].type === "CIMGeometricEffectDonut"));
  const hard = toCIM({ layers: [fill], effects: [{ type: "donut", width: 8, softness: 0, interior: 0 }] }).data.symbol;
  assert.deepEqual(hard.symbolLayers.map((l) => l.effects[0].width), [8]);
  const pt = toCIM({ layers: [{ icon: "shape/circle", size: 10, fill: "#ff0000" }], effects: [newEffect("shadow")] }, { size: 20 }).data.symbol;
  assert.deepEqual(pt.symbolLayers.map((l) => [l.offsetX, l.offsetY]), [[0, 0], [1.5, -1.5]]);
  assert.equal(markerExtent({ layers: [{ icon: "shape/circle", size: 10 }], effects: [newEffect("shadow")] }, 10), 6.5);
});

test("effects in SVG: waves, donuts and moves show in previews", () => {
  const line = toSVG({ layers: [stroke], effects: [newEffect("wave")] }, { geometry: "line", box: 96 });
  assert.match(line, /<path d="M[\d.]+ [\d.]+L/);
  const poly = toSVG({ layers: [fill], effects: [newEffect("donut")] }, { box: 24 });
  assert.match(poly, /clipPath/);
  assert.match(poly, /feGaussianBlur/);
  assert.match(toSVG({ layers: [stroke], effects: [newEffect("shadow")] }, { geometry: "line" }), /translate\(1.5 1.5\)/);
});

test("waves: repeatable, smooth across knots, sine on request", () => {
  const w = { amplitude: 4, period: 20, seed: 7 };
  assert.equal(waveAt(13, w), waveAt(13, w));
  assert.notEqual(waveAt(13, w), waveAt(13, { ...w, seed: 8 }));
  for (const s of [10, 20, 30]) assert.ok(Math.abs(waveAt(s - 0.01, w) - waveAt(s + 0.01, w)) < 0.05);
  assert.ok(Math.abs(waveAt(5, { ...w, shape: "sine" }) - 4) < 1e-9);
  assert.ok(Math.max(...Array.from({ length: 200 }, (_, i) => Math.abs(waveAt(i, w)))) <= 4 + 1e-9);
  assert.equal(waveAt(3, { ...w, amplitude: 0 }), 0);
});

test("displaceLine: cuts long pieces, moves points across the line", () => {
  const out = displaceLine([[0, 0], [100, 0]], [{ op: "wave", amplitude: 2, period: 10, seed: 1, shape: "sine" }]);
  assert.equal(out.length, 51);   // pieces of a fifth of the period
  assert.ok(out.every(([, y]) => Math.abs(y) <= 2 + 1e-9));
  assert.ok(out.some(([, y]) => Math.abs(y) > 1.5));
  assert.deepEqual(displaceLine([[0, 0], [1, 1]], [{ op: "move", dx: 2, dy: 3 }], 0.5), [[1, 1.5], [2, 2.5]]);
});

test("donutSteps: the bands add up to the fade asked for", () => {
  const steps = donutSteps(10, 0.6, 5);
  // Coverage at a depth: 1 - product of (1 - alpha) over the bands wider than it
  const cover = (d) => 1 - steps.filter((b) => b.width > d).reduce((p, b) => p * (1 - b.alpha), 1);
  assert.ok(cover(1) > 0.99);       // inside the solid part
  assert.ok(Math.abs(cover(4.6) - 0.9) < 1e-6);
  assert.ok(Math.abs(cover(9.4) - 0.1) < 1e-6);
  assert.equal(cover(10.5), 0);
  assert.deepEqual(donutSteps(4, 0), [{ width: 4, alpha: 1 }]);
});

test("checkEffectType: keeps what's valid, reports the rest", () => {
  const { type, problems } = checkEffectType({
    label: "Double line", geometry: ["line", "blob"],
    params: { gap: { type: "number", min: 0, max: 10, step: 0.5, unit: "px", default: 30 }, tint: { type: "color", default: "#AABBCC" }, bad: { type: "file" } },
    main: ["gap", "missing"],
    ops: [
      { op: "copy", place: "above", color: "$tint", opacity: 0.5, ops: [{ op: "move", dx: 0, dy: "$gap" }, { op: "move", dx: "$tint" }] },
      { op: "explode" },
    ],
  });
  assert.deepEqual(type.geometry, ["line"]);
  assert.equal(type.params.gap.default, 10);           // clamped into its range
  assert.equal(type.params.tint.default, "#aabbcc");
  assert.equal(type.params.bad, undefined);
  assert.deepEqual(type.main, ["gap"]);
  assert.deepEqual(type.ops, [{ op: "copy", place: "above", color: "$tint", opacity: 0.5, ops: [{ op: "move", dx: 0, dy: "$gap" }, { op: "move" }] }]);
  assert.equal(problems.length, 3);
  assert.equal(checkEffectType({ label: "x", geometry: ["line"], ops: [] }).type, null);
  // Nested too deep
  const deep = { op: "copy", ops: [{ op: "copy", ops: [{ op: "copy", ops: [{ op: "copy", ops: [{ op: "move", dx: 1 }] }] }] }] };
  assert.match(checkEffectType({ label: "x", geometry: ["line"], ops: [deep] }).problems.join(" "), /too deep/);
});

test("project effect types: registered by reference, drawn like built-in ones, ids unique", () => {
  const EFFECTS = {};
  registerEffects(EFFECTS);
  EFFECTS["custom/double"] = checkEffectType({ label: "Double", geometry: ["line"], params: { gap: { type: "number", min: 0, max: 10, step: 1, default: 3 } }, ops: [{ op: "copy", place: "above", ops: [{ op: "move", dx: 0, dy: "$gap" }] }] }).type;
  const out = strokeLayers({ layers: [stroke], effects: [{ type: "custom/double", gap: 4 }] });
  assert.deepEqual(out.map((l) => l.offsetY), [0, 4]);
  assert.equal(effectId("Double", EFFECTS), "custom/double-2");
  assert.equal(effectId("Glow!", {}), "custom/glow");
  registerEffects();
});

test("effects module: written and read back, checked when added", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "fx-"));
  const fx = createEffects({ root, file: "src/symbol-effects.js" });
  fx.ensureModule();
  assert.deepEqual(fx["effects-module"](), {});
  const type = { label: "Glow", geometry: ["point"], params: {}, ops: [{ op: "copy", place: "below", opacity: 0.4 }] };
  const { effects } = fx["effects-add"]({ id: "custom/glow", type });
  assert.equal(effects["custom/glow"].label, "Glow");
  assert.deepEqual(readEffectsModule(await fs.readFile(path.join(root, "src/symbol-effects.js"), "utf8")), effects);
  assert.throws(() => fx["effects-add"]({ id: "shadow", type }), /isn't an id/);
  assert.throws(() => fx["effects-add"]({ id: "custom/x", type: { label: "", ops: [] } }), /can't be used/);
  assert.match(writeEffectsModule({}), /export const EFFECTS = \{\};/);
});

const fake = (data) => ({ run: async (req) => { fake.last = req; return { data, ms: 10 }; } });

test("ai-effect: a checked type with a free id; out of scope makes none", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "fx-"));
  const effects = createEffects({ root });
  effects.ensureModule();
  const claude = fake({
    summary: "A thin copy above the line.", outOfScope: "", askIn: "chat", label: "Double line", geometry: ["line"],
    paramsJson: JSON.stringify({ gap: { type: "number", min: 0, max: 10, step: 0.5, unit: "px", default: 3 } }),
    main: ["gap"], opsJson: JSON.stringify([{ op: "copy", place: "above", ops: [{ op: "move", dx: 0, dy: "$gap" }] }]),
  });
  const ai = createAi({ claude, root, effects });
  const out = await ai["ai-effect"]({ description: "a doubled line", geometry: "line", taken: ["custom/double-line"] });
  assert.equal(out.id, "custom/double-line-2");
  assert.deepEqual(out.type.main, ["gap"]);
  assert.match(fake.last.system, /- copy \{ place: "below" \| "above"/);
  assert.match(fake.last.prompt, /<geometry>\nline/);
  const scoped = await createAi({ claude: fake({ summary: "Needs a blur.", outOfScope: "a blurred glow", askIn: "chat", label: "", geometry: [], paramsJson: "{}", main: [], opsJson: "[]" }), root, effects })["ai-effect"]({ description: "glow", geometry: "point" });
  assert.equal(scoped.outOfScope, "a blurred glow");
  assert.equal(scoped.type, null);
  await assert.rejects(createAi({ claude, root })["ai-effect"]({ description: "x" }), /no effects module/);
  await assert.rejects(ai["ai-effect"]({ description: " " }), /Describe/);
});

test("symbols Claude suggests: effects checked against their types", () => {
  const def = { type: "symbol" };
  const ok = checkValue(def, { layers: [stroke], effects: [{ type: "wave", amplitude: 5, enabled: false }] });
  assert.equal(ok.error, undefined);
  assert.match(checkValue(def, { layers: [stroke], effects: [{ type: "sparkles" }] }).error, /unknown effect/);
  assert.match(checkValue(def, { layers: [stroke], effects: [{ type: "wave", amplitude: 99 }] }).error, /Wave amplitude/);
  assert.match(checkValue(def, { layers: [stroke], effects: [{ type: "wave", size: 1 }] }).error, /doesn't have/);
  const custom = { "custom/glow": { label: "Glow", params: {}, ops: [] } };
  assert.equal(checkValue(def, { layers: [stroke], effects: [{ type: "custom/glow" }] }, { effects: custom }).error, undefined);
});
