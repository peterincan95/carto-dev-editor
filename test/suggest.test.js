import { test } from "node:test";
import assert from "node:assert/strict";
import { declChanges, applyDeclChanges } from "../src/css-values.js";
import { diffText, composeText, tokenizeText } from "../src/diff.js";

test("declaration changes: changed, removed, added", () => {
  const before = "/* card */\npadding: 8px;\ncolor: red;\nborder: 1px solid  #ccc;";
  const after = "padding: 12px;\nborder: 1px solid #ccc;\nbox-shadow: 0 2px 6px rgb(0 0 0 / 0.2);";
  assert.deepEqual(declChanges(before, after), [
    { name: "padding", from: "8px", to: "12px" },
    { name: "color", from: "red", to: null },
    { name: "box-shadow", from: null, to: "0 2px 6px rgb(0 0 0 / 0.2)" },
  ]);
});

test("declaration changes: applying some keeps comments and the rest", () => {
  const before = "/* card */\npadding: 8px;\ncolor: red;";
  const all = declChanges(before, "padding: 12px;\ngap: 4px;");
  assert.equal(applyDeclChanges(before, all), "/* card */\npadding: 12px;\ngap: 4px;");
  assert.equal(applyDeclChanges(before, all.filter((c) => c.name !== "color")), "/* card */\npadding: 12px;\ncolor: red;\ngap: 4px;");
  assert.equal(applyDeclChanges(before, []), before);
  // One-line rules keep their spacing
  assert.equal(applyDeclChanges("margin: 0; line-height: 1.5;", [{ name: "line-height", to: null }]), "margin: 0;");
  assert.equal(applyDeclChanges("margin: 0; line-height: 1.5;", [{ name: "margin", to: null }]), "line-height: 1.5;");
});

test("text diff: word changes, merged across a space, composed either way", () => {
  const a = "Teh quick brown fox jump over the dog.";
  const b = "The fast brown fox jumps over the lazy dog.";
  const parts = diffText(a, b);
  const changes = parts.filter((p) => "id" in p);
  assert.deepEqual(changes.map((c) => [c.del, c.ins]), [["Teh quick", "The fast"], ["jump", "jumps"], ["", " lazy"]]);
  assert.equal(composeText(parts, () => true), b);
  assert.equal(composeText(parts, () => false), a);
  assert.equal(composeText(parts, (id) => id === 1), "Teh quick brown fox jumps over the dog.");
});

test("text diff: tags are single tokens", () => {
  assert.deepEqual(tokenizeText('<a href="x">it&apos;s</a>', true), ['<a href="x">', "it", "&apos;", "s", "</a>"]);
  const parts = diffText("<strong>Recieve</strong> it", "<strong>Receive</strong> it", { html: true });
  assert.deepEqual(parts.filter((p) => "id" in p).map((c) => [c.del, c.ins]), [["Recieve", "Receive"]]);
  assert.equal(diffText("same", "same").length, 1);
});

import { setValue } from "../server/js-source.js";
test("setValue: a long object is written over several lines at the key's indent", () => {
  const src = "export const CONFIG = {\n  points: {\n    size: 8,\n  },\n};\n";
  const symbol = { layers: [{ icon: "pinhead/house", size: 9, fill: "#ffffff" }, { icon: "shape/circle", size: 18, fill: "#2f6fb0", stroke: "#ffffff", strokeWidth: 1, classColor: "fill" }] };
  const out = setValue(src, ["CONFIG", "points", "symbol"], symbol);
  assert.match(out, /\n    symbol: \{\n      layers: \[\n        \{ icon: "pinhead\/house", size: 9, fill: "#ffffff" \},\n        \{ icon: "shape\/circle"/);
  const again = setValue(out, ["CONFIG", "points", "symbol"], { layers: [] });
  assert.match(again, /\n    symbol: \{ layers: \[\] \},\n/);
  const m = {}; new Function("m", again.replace("export const CONFIG", "m.CONFIG"))(m);
  assert.deepEqual(m.CONFIG.points.symbol, { layers: [] });
});
