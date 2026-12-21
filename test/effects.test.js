import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  applyEffects, newEffect, settingsOf, registerEffects, effectTypesFor, waveAt, displaceLine,
  donutSteps, checkEffectType, effectId, hasEffects, growRing, BUILT_IN,
} from "../src/shared/effects.js";
import { toCIM, toSVG, strokeLayers, fillLayers, markerExtent, gradientOf, gradientGeometry, shade } from "../src/shared/symbol.js";
import { staleCopies, copyText, matches } from "../server/shared-copies.js";
import { createEffects, readEffectsModule, writeEffectsModule } from "../server/effects.js";
import { createAi, checkValue, checkFillGradient } from "../server/ai.js";

const stroke = { type: "stroke", color: "#333333", width: 1 };
const fill = { type: "fill", color: "#cc8844", opacity: 1, classColor: true };

test("effects: new ones take the type's defaults; types filter by geometry", () => {
  assert.deepEqual(newEffect("wave"), { type: "wave", period: 40, amplitude: 3, seed: 1, shape: "random" });
  assert.equal(settingsOf({ type: "donut", width: 3 }).softness, 0.7);
  assert.deepEqual(effectTypesFor("line").map(([id]) => id), ["shadow", "wave", "halo", "glow", "sketch"]);
  assert.deepEqual(effectTypesFor("polygon").map(([id]) => id), ["shadow", "donut", "halo", "glow", "sketch", "waterlines", "cutout"]);
  assert.deepEqual(effectTypesFor("point").map(([id]) => id), ["shadow", "halo", "glow", "rings", "stack"]);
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

// ---------------------------------------------------------------- grow, outline, counted copies

const dot = { icon: "shape/circle", size: 10, fill: "#336699", classColor: "fill" };

test("effects: a halo is a grown, recoloured copy below", () => {
  const pt = applyEffects({ layers: [dot], effects: [newEffect("halo")] }, "point");
  assert.equal(pt.length, 2);
  assert.equal(pt[1].grow, 2);
  assert.equal(pt[1].fill, "#ffffff");
  assert.equal(pt[1].classColor, undefined);
  const ln = applyEffects({ layers: [stroke], effects: [newEffect("halo")] }, "line");
  assert.equal(ln[1].width, 5);   // 1 + 2 × 2: a line's halo is a wider stroke
  assert.equal(ln[1].fx, undefined);
  const pg = applyEffects({ layers: [fill, stroke], effects: [newEffect("halo")] }, "polygon");
  assert.deepEqual(pg.slice(2).map((l) => l.fx), [[{ op: "grow", width: 2 }], [{ op: "grow", width: 2 }]]);
  assert.ok(pg.every((l) => !("copy" in l)));
  // A recoloured copy of a gradient fill is one colour
  const gr = applyEffects({ layers: [{ ...fill, gradient: { stops: [[0, "#000000"], [1, 0]] } }], effects: [newEffect("halo")] }, "polygon");
  assert.ok(gr[0].gradient && !gr[1].gradient);
});

test("effects: counted copies step their arguments and fade", () => {
  const out = applyEffects({ layers: [dot], effects: [{ type: "rings", count: 3, spacing: 4, width: 1, fade: 0.6 }] }, "point");
  assert.equal(out.length, 4);
  const rings = out.slice(1);
  assert.deepEqual(rings.map((l) => l.grow), [4, 8, 12]);
  assert.ok(rings.every((l) => l.fill === null && l.stroke === "#336699" && l.strokeWidth === 1 && l.classColor === "stroke"));
  assert.deepEqual(rings.map((l) => +l.strokeOpacity.toFixed(3)), [1, 0.7, 0.4]);
  // { from, to } runs from the first copy to the last
  const glow = applyEffects({ layers: [dot], effects: [{ type: "glow", width: 11 }] }, "point").slice(1);
  assert.equal(glow.length, 6);
  assert.deepEqual(glow.map((l) => l.grow), [1, 3, 5, 7, 9, 11]);
  const stack = applyEffects({ layers: [dot], effects: [{ type: "stack", count: 2, offsetX: 2, offsetY: -1 }] }, "point").slice(1);
  assert.deepEqual(stack.map((l) => [l.shiftX, l.shiftY]), [[2, -1], [4, -2]]);
});

test("effects: sketch waves every stroke, and its copies each with a seed of its own", () => {
  const out = applyEffects({ layers: [stroke], effects: [{ type: "sketch", count: 2, seed: 5 }] }, "line");
  assert.equal(out.length, 3);
  const seeds = out.map((l) => l.fx.filter((f) => f.op === "wave").map((f) => f.seed));
  assert.deepEqual(seeds.at(-1), [5]);                     // the original, at the bottom
  assert.deepEqual(seeds.slice(0, 2).map((s) => s[1]).sort(), [42, 79]);
  // Only strokes are copied
  const pg = applyEffects({ layers: [stroke, fill], effects: [{ type: "sketch", count: 1 }] }, "polygon");
  assert.equal(pg.filter((l) => l.type === "fill").length, 1);
});

test("effects: water lines are outlines of the fills, spread out; a cutout's sheets skip the highlight", () => {
  const out = applyEffects({ layers: [stroke, fill], effects: [{ type: "waterlines", count: 3, spacing: 5, width: 0.5 }] }, "polygon");
  const lines = out.slice(2);
  assert.equal(lines.length, 3);
  assert.ok(lines.every((l) => l.type === "stroke" && l.width === 0.5 && l.color === "#4f7593" && !l.hatch));
  assert.deepEqual(lines.map((l) => l.fx), [[{ op: "grow", width: 5 }], [{ op: "grow", width: 10 }], [{ op: "grow", width: 15 }]]);
  const cut = applyEffects({ layers: [fill], effects: [{ type: "cutout", depth: 2 }] }, "polygon");
  // highlight above, the fill, then two dark sheets (copies of the fill only)
  assert.equal(cut.length, 4);
  assert.equal(cut[0].color, "#ffffff");
  assert.equal(cut[0].fx[0].op, "donut");
  assert.ok(cut.slice(2).every((l) => l.color === "#000000" && l.fx.every((f) => f.op === "move")));
});

test("effects: renderers draw growth", () => {
  const sym = { layers: [dot], effects: [newEffect("halo")] };
  const cim = toCIM(sym, { size: 10 }).data.symbol.symbolLayers;
  assert.deepEqual(cim.map((l) => l.size), [10, 14]);
  assert.equal(markerExtent(sym, 10), 7);
  const pg = toCIM({ layers: [fill], effects: [newEffect("halo")] }, { geometry: "polygon" }).data.symbol.symbolLayers;
  assert.deepEqual(pg[1].effects, [{ type: "CIMGeometricEffectBuffer", size: 2 }]);
  const strokes = strokeLayers({ layers: [stroke, fill], effects: [{ type: "waterlines", count: 1, spacing: 3 }] }, { geometry: "polygon" });
  assert.deepEqual(strokes.map((s) => s.grow), [3, 0]);
  const fills = fillLayers({ layers: [fill], effects: [newEffect("halo")] }, { color: "#112233" });
  assert.deepEqual(fills.map((f) => f.grow), [2, 0]);
  assert.match(toSVG({ layers: [fill], effects: [newEffect("halo")] }, { geometry: "polygon", box: 48 }), /A2 2 0 0 1/);
});

test("effects: growRing moves a closed ring outward, either way round", () => {
  const sq = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]];
  const out = growRing(sq, 1);
  assert.deepEqual(out[0].map((v) => +v.toFixed(6)), [-1, -1]);
  assert.deepEqual(growRing([...sq].reverse(), 1)[0].map((v) => +v.toFixed(6)), [-1, -1]);
  assert.deepEqual(growRing([[0, 0], [5, 0], [5, 5], [9, 9]], 1), [[0, 0], [5, 0], [5, 5], [9, 9]]);   // open: as it is
  assert.deepEqual(displaceLine(sq, [{ op: "grow", width: 2 }], 0.5)[2].map((v) => +v.toFixed(6)), [11, 11]);
});

test("effects: every built-in type passes the check, so it can be duplicated to a project", () => {
  for (const [id, t] of Object.entries(BUILT_IN)) {
    const { type, problems } = checkEffectType(t);
    assert.ok(type, `${id}: ${problems.join(" ")}`);
    assert.deepEqual(problems, [], id);
    assert.deepEqual(type.ops, t.ops, id);
  }
  // Steps: { from, each } or { from, to }, numbers or number settings only
  const { problems } = checkEffectType({ label: "X", geometry: ["point"], params: { c: { type: "color" } },
    ops: [{ op: "copy", count: 3, ops: [{ op: "grow", width: { from: 0, each: "$c" } }, { op: "move", dx: { from: 1, by: 2 } }] }] });
  assert.equal(problems.length, 2);
});

// ---------------------------------------------------------------- gradients

test("gradients: stops from the layer's colour, geometry over a box, CIM and SVG", () => {
  assert.equal(shade("#808080", 1), "#ffffff");
  assert.equal(shade("#808080", -0.5), "#404040");
  const l = { type: "fill", color: "#000000", classColor: true, gradient: { type: "linear", angle: 0, stops: [[1, "#ff0000", 0.5], [0, 0.5]] } };
  const g = gradientOf(l, "#000000");
  assert.deepEqual(g.stops, [[0, "#808080", 1], [1, "#ff0000", 0.5]]);
  assert.deepEqual(gradientGeometry(g, [0, 0, 10, 4]), { x0: 0, y0: 2, x1: 10, y1: 2 });
  const up = gradientGeometry({ type: "linear", angle: 90 }, [0, 0, 10, 4]);
  assert.deepEqual([up.y0, up.y1].map((v) => +v.toFixed(6) + 0), [4, 0]);   // y down: runs upward
  assert.deepEqual(gradientGeometry({ type: "radial" }, [0, 0, 10, 4]), { cx: 5, cy: 2, r: 5 });
  const cim = toCIM({ layers: [l] }, { color: "#000000", geometry: "polygon" }).data.symbol.symbolLayers[0];
  assert.equal(cim.type, "CIMGradientFill");
  assert.equal(cim.colorRamp.type, "CIMLinearContinuousColorRamp");
  assert.deepEqual(cim.colorRamp.toColor, [255, 0, 0, 128]);
  assert.equal(cim.angle, 180);   // CIM's angle points at the ramp's start
  const radial = toCIM({ layers: [{ ...l, gradient: { ...l.gradient, type: "radial" } }] }, { color: "#000000", geometry: "polygon" }).data.symbol.symbolLayers[0];
  assert.equal(radial.gradientMethod, "Circular");
  assert.deepEqual(radial.colorRamp.fromColor, [255, 0, 0, 128]);   // the edge first
  // Stops not at the ends get solid parts
  const three = toCIM({ layers: [{ ...l, gradient: { stops: [[0.25, "#ffffff"], [0.5, "#000000"], [0.75, "#ffffff"]] } }] }, { geometry: "polygon" }).data.symbol.symbolLayers[0];
  assert.deepEqual(three.colorRamp.weights, [0.25, 0.25, 0.25, 0.25]);
  assert.match(toSVG({ layers: [l] }, { geometry: "polygon", box: 24 }), /<linearGradient[^>]*><stop offset="0" stop-color="#808080"/);
  assert.equal(fillLayers({ layers: [l] }, { color: "#000000" })[0].gradient.stops.length, 2);
});

test("gradients: a symbol's gradient is checked", () => {
  assert.equal(checkFillGradient({ type: "radial", stops: [[0, 0.4], [1, "#112233", 0.5]] }), null);
  assert.match(checkFillGradient({ stops: [[0, "red"], [1, 0]] }), /colour/);
  assert.match(checkFillGradient({ stops: [[0, 0]] }), /2 to 4/);
  assert.match(checkFillGradient({ type: "conic", stops: [[0, 0], [1, 0]] }), /linear or radial/);
  const good = checkValue({ type: "symbol" }, { layers: [{ type: "fill", color: "#112233", gradient: { stops: [[0, 0.3], [1, 0]] } }] });
  assert.ok(good.value);
  const bad = checkValue({ type: "symbol" }, { layers: [{ type: "fill", gradient: { stops: [[0, 2], [1, 0]] } }] });
  assert.ok(bad.error);
});

// ---------------------------------------------------------------- apps' copies

test("shared copies: the header joins the first line, and stale copies are found", async () => {
  const text = "// Symbol effects.\r\nconst a = 1;\r\n";
  assert.equal(copyText("effects.js", text), "// Copied from carto-dev-editor (src/shared/effects.js). Symbol effects.\nconst a = 1;\n");
  assert.ok(matches(copyText("effects.js", text).replace(/\n/g, "\r\n"), text));
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "shared-"));
  const shared = path.join(root, "shared");
  await fs.mkdir(path.join(root, "src", "lib"), { recursive: true });
  await fs.mkdir(shared);
  await fs.writeFile(path.join(shared, "effects.js"), text);
  await fs.writeFile(path.join(shared, "symbol.js"), "// Symbols.\n");
  await fs.writeFile(path.join(root, "src", "effects.js"), copyText("effects.js", text));
  await fs.writeFile(path.join(root, "src", "lib", "symbol.js"), copyText("symbol.js", "// Symbols, older.\n"));
  await fs.writeFile(path.join(root, "src", "main.js"), "// Not a copy.\n");
  assert.deepEqual(staleCopies(root, shared), [{ file: "src/lib/symbol.js", of: "symbol.js" }]);
  await fs.rm(root, { recursive: true, force: true });
});
