import test from "node:test";
import assert from "node:assert/strict";

// A sessionStorage for node
const store = new Map();
globalThis.sessionStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };

test("session: kept across a reload, restored through appliers; discard all is one undo step", async () => {
  const { createSession } = await import("../src/session.js");
  const page = { a: 1, b: "x" };   // what the app shows
  const change = (key, from, to) => ({ key, edit: { kind: "value", file: "c.js", path: [key] }, from, to, apply: (v) => { page[key] = v; } });

  const s1 = createSession(() => {}, { store: "t" });
  page.a = 2; s1.commit("a", [change("a", 1, 2)]);
  page.b = "y"; s1.commit("b", [change("b", "x", "y")]);
  page.c = 5; s1.commit("new c", [change("c", undefined, 5)]);
  assert.equal(s1.count(), 3);

  // The reload: the page shows the file's values again
  page.a = 1; page.b = "x"; delete page.c;
  const s2 = createSession(() => {}, { store: "t" });
  s2.addApplier((edit) => (edit.kind === "value" ? (v) => { if (v === undefined) delete page[edit.path[0]]; else page[edit.path[0]] = v; } : null));
  assert.equal(s2.restore(), 3);
  assert.deepEqual(page, { a: 2, b: "y", c: 5 });
  assert.equal(s2.undoLabel(), "new c");
  s2.undo();
  assert.deepEqual(page, { a: 2, b: "y" });
  s2.redo();

  assert.equal(s2.discardAll(), 3);
  assert.deepEqual(page, { a: 1, b: "x" });
  assert.equal(s2.count(), 0);
  s2.undo();
  assert.deepEqual(page, { a: 2, b: "y", c: 5 });
  assert.equal(s2.count(), 3);

  // Nothing kept: storage cleared
  const s3 = createSession(() => {}, { store: "u" });
  s3.commit("a", [change("a", 2, 3)]);
  s3.undo();
  s3.commit("none", []);
  assert.ok(store.has("u"));   // the undone step is still redoable
});
