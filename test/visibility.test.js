import { test } from "node:test";
import assert from "node:assert/strict";
import { createVisibility, switchOf } from "../src/visibility.js";

function layers(shown) {
  const on = { ...shown };
  return { on, items: Object.keys(on).map((key) => ({ key, get: () => on[key], set: (v) => { on[key] = v; } })) };
}

test("solo shows one layer, moves to another, and puts back what showed before", () => {
  const { on, items } = layers({ a: true, b: false, c: true });
  const vis = createVisibility();
  vis.solo(items, "b");
  assert.deepEqual(on, { a: false, b: true, c: false });
  vis.solo(items, "c");
  assert.deepEqual(on, { a: false, b: false, c: true });
  assert.ok(vis.isSolo("c") && !vis.isSolo("b"));
  vis.solo(items, "c");
  assert.deepEqual(on, { a: true, b: false, c: true });
  assert.ok(!vis.isSolo("c"));
});

test("a layer switched during a solo stays switched after it", () => {
  const { on, items } = layers({ a: true, b: false, c: true });
  const vis = createVisibility();
  vis.solo(items, "a");
  vis.toggle(items, "b");
  assert.deepEqual(on, { a: true, b: true, c: false });
  vis.solo(items, "a");
  assert.deepEqual(on, { a: true, b: true, c: true });
  vis.toggle(items, "a");
  assert.equal(on.a, false);
});

test("switchOf: a layer's own visible, else its ArcGIS layer, else nothing", () => {
  const visible = { get: () => true, set() {} };
  assert.equal(switchOf({ visible, layer: { visible: false } }), visible);
  const layer = { visible: true };
  switchOf({ layer }).set(false);
  assert.equal(layer.visible, false);
  assert.equal(switchOf({ node: {} }), null);
});

// a (g1 (x, y), g2 (z)), b
function nested() {
  const on = { a: true, g1: true, x: true, y: false, g2: true, z: true, b: true };
  const parent = { g1: "a", g2: "a", x: "g1", y: "g1", z: "g2" };
  const items = Object.keys(on).map((key) => ({ key, parent: parent[key], get: () => on[key], set: (v) => { on[key] = v; } }));
  const vis = createVisibility();
  return { on, items, vis, seen: () => ["x", "y", "z", "b"].filter((k) => vis.shown(items, k)).join("") };
}

test("soloing a class or a group hides the rest, inside its layer and out", () => {
  const { on, items, vis, seen } = nested();
  const start = { ...on };
  vis.solo(items, "y");
  assert.equal(seen(), "y");
  vis.solo(items, "g1");
  assert.equal(seen(), "x");   // the group as it was: y was off
  vis.solo(items, "a");
  assert.equal(seen(), "xz");
  vis.solo(items, "a");
  assert.deepEqual(on, start);
});

test("hiding a group hides its classes; showing one of them shows it alone", () => {
  const { on, items, vis, seen } = nested();
  vis.toggle(items, "a");
  assert.equal(seen(), "b");
  vis.toggle(items, "z");
  assert.equal(seen(), "zb");
  assert.equal(on.g1, false);
});

test("a class shown during a solo leaves the others as they were after it", () => {
  const { items, vis, seen } = nested();
  vis.solo(items, "z");
  vis.toggle(items, "y");
  assert.equal(seen(), "yz");
  vis.solo(items, "z");
  assert.equal(seen(), "xyzb");
});

test("reset puts everything back, solo included, but keeps what the app switched since", () => {
  const { on, items, vis } = nested();
  const start = { ...on };
  vis.toggle(items, "g2");
  vis.solo(items, "y");
  vis.reset(items);
  assert.deepEqual(on, start);
  assert.ok(!vis.isSolo("y"));
  vis.toggle(items, "b");
  on.b = true;    // the app's own switch
  vis.toggle(items, "a");
  vis.reset(items);
  assert.deepEqual(on, start);
  vis.solo(items, "a");   // hides b
  on.b = true; on.b = false; on.a = false;   // the app hides a
  vis.reset(items);
  assert.equal(on.a, false);
  assert.equal(on.b, true);
});
