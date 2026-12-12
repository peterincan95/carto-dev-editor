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
