import test from "node:test";
import assert from "node:assert/strict";
import { COLORMAPS, colormap, rampAt, rampSteps, position, valueAt, rampStops, rampCss, rampBytes } from "../src/shared/ramp.js";

test("both libraries are built in", () => {
  const libs = new Set(COLORMAPS.map((m) => m.library));
  assert.deepEqual([...libs].sort(), ["Scientific colour maps", "cmocean"]);
  assert.ok(colormap("cmocean/thermal") && colormap("scm/batlow"));
  for (const m of COLORMAPS) assert.equal(m.stops.length, 64 * 6, m.id);
});

test("colours along a ramp, and reversed", () => {
  const first = rampAt("scm/batlow", 0), last = rampAt("scm/batlow", 1);
  assert.match(first, /^#[0-9a-f]{6}$/);
  assert.notEqual(first, last);
  assert.equal(rampAt("scm/batlow", 0, true), last);
  assert.equal(rampAt("scm/batlow", -3), first);   // clamped
  assert.equal(rampAt("no/such", 0), rampAt(COLORMAPS[0].id, 0));
});

test("class colours sit at each class's centre", () => {
  const c = rampSteps("cmocean/tempo", 4);
  assert.equal(c.length, 4);
  assert.equal(c[0], rampAt("cmocean/tempo", 0.125));
  assert.equal(c[3], rampAt("cmocean/tempo", 0.875));
});

test("positions on linear, log and sqrt scales", () => {
  assert.equal(position(50, { rampMin: 0, rampMax: 100 }), 0.5);
  assert.ok(Math.abs(position(1000, { rampMin: 10, rampMax: 100000, scale: "log" }) - 0.5) < 1e-12);
  assert.equal(position(25, { rampMin: 0, rampMax: 100, scale: "sqrt" }), 0.5);
  const cfg = { rampMin: 20, rampMax: 2e6, scale: "log" };
  assert.ok(Math.abs(valueAt(position(4321, cfg), cfg) - 4321) < 1e-6);
});

test("stops for a continuous renderer", () => {
  const stops = rampStops({ colormap: "scm/lajolla", reverseColormap: false, rampMin: 1, rampMax: 1000, scale: "log" }, 4);
  assert.deepEqual(stops.map((s) => Math.round(s.value)), [1, 10, 100, 1000]);
  assert.equal(stops[0].color, rampAt("scm/lajolla", 0));
});

test("gradients and lookup bytes", () => {
  assert.match(rampCss("scm/batlow"), /^linear-gradient\(to right, #/);
  assert.equal((rampCss("scm/batlow", false, 3).match(/%/g) ?? []).length, 6);   // hard bands: two stops each
  const b = rampBytes("scm/batlow", false, 16);
  assert.equal(b.length, 64);
  assert.equal(b[3], 255);
});

test("custom scale: a monotone curve through the points, inverted by valueAt", async () => {
  const { position, valueAt, rampStops, curveAt, curvePoints } = await import("../src/shared/ramp.js");
  const cfg = { rampMin: 0, rampMax: 100, scale: "custom", curve: [[0, 0], [0.2, 0.6], [1, 1]], colormap: "scm/batlow" };
  assert.equal(position(0, cfg), 0);
  assert.equal(position(20, cfg), 0.6);
  assert.equal(position(100, cfg), 1);
  assert.ok(position(-10, cfg) < 0 && position(120, cfg) > 1);
  // Never past its points: between 0.6 and 1 from x 0.2 to 1
  for (let x = 0.2; x <= 1; x += 0.05) { const y = curveAt(cfg.curve)(x); assert.ok(y >= 0.6 - 1e-9 && y <= 1 + 1e-9); }
  assert.ok(Math.abs(valueAt(0.6, cfg) - 20) < 0.5);
  assert.equal(rampStops(cfg).length, 16);
  // Messy points: sorted, clamped, ends added
  assert.deepEqual(curvePoints([[0.5, 2], [0.2, 0.1]]), [[0, 0.1], [0.2, 0.1], [0.5, 1], [1, 1]]);
  assert.deepEqual(curvePoints(null), [[0, 0], [1, 1]]);
  // The straight curve is the linear scale
  const lin = { rampMin: 0, rampMax: 50, scale: "linear" };
  for (const v of [5, 25, 40]) assert.ok(Math.abs(position(v, lin) - position(v, { ...lin, scale: "custom", curve: [[0, 0], [1, 1]] })) < 1e-9);
});

test("custom gradients: exact at their stops, blended in OKLab, reversible", async () => {
  const { isGradient, gradientStops, rampAt, rampSteps, rampCss, rampBytes, rampStops } = await import("../src/shared/ramp.js");
  const g = [[0, "#000000"], [0.4, "#FF0000"], [1, "#ffffff"]];
  assert.ok(isGradient(g));
  assert.ok(!isGradient("scm/batlow") && !isGradient([[0, "#000"]]) && !isGradient([[0, "red"], [1, "#ffffff"]]));
  assert.equal(rampAt(g, 0), "#000000");
  assert.equal(rampAt(g, 0.4), "#ff0000");
  assert.equal(rampAt(g, 1), "#ffffff");
  assert.equal(rampAt(g, 0, true), "#ffffff");
  assert.equal(rampAt(g, 0.6, true), "#ff0000");
  // OKLab: the black–red midpoint is darker red, not a muddy grey
  const [r, gg, b] = [1, 3, 5].map((i) => parseInt(rampAt(g, 0.2).slice(i, i + 2), 16));
  assert.ok(r > 60 && gg < 20 && b < 20);
  assert.equal(rampSteps(g, 3).length, 3);
  assert.match(rampCss(g), /^linear-gradient\(to right, #000000/);
  assert.equal(rampBytes(g, false, 8).length, 32);
  assert.equal(rampStops({ colormap: g, rampMin: 0, rampMax: 10 }, 3)[2].color, "#ffffff");
  // Stops cleaned: sorted, clamped, ends added
  assert.deepEqual(gradientStops([[0.5, "#112233"], [0.2, "#445566"]]), [[0, "#445566"], [0.2, "#445566"], [0.5, "#112233"], [1, "#112233"]]);
});

test("gradientFrom: a custom gradient that matches the ramp it starts from", async () => {
  const { gradientFrom } = await import("../src/ramp-picker.js");
  const { rampRgbAt, isGradient, COLORMAPS } = await import("../src/shared/ramp.js");
  for (const id of ["scm/batlow", "cmocean/thermal", COLORMAPS.at(-1).id]) {
    const g = gradientFrom(id);
    assert.ok(isGradient(g) && g.length <= 12 && g[0][0] === 0 && g.at(-1)[0] === 1, id);
    let off = 0;
    for (let i = 0; i <= 100; i++) {
      const a = rampRgbAt(id, i / 100), b = rampRgbAt(g, i / 100);
      off = Math.max(off, ...a.map((v, c) => Math.abs(v - b[c])));
    }
    assert.ok(off < 20, `${id} off by ${off}`);
  }
});
