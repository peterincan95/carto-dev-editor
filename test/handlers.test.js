import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHandlers } from "../server/handlers.js";

let dir;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "dev-editor-"));
  fs.mkdirSync(path.join(dir, "src"));
  fs.writeFileSync(path.join(dir, "src/strings.js"), 'export const S = {\n  a: "One",\n  b: "Two",\n};\n');
  fs.writeFileSync(path.join(dir, "src/other.js"), 'export const X = { a: "x" };\n');
});

const handlers = () => createHandlers({ root: dir, copy: ["src/strings.js"] });
const read = () => fs.readFileSync(path.join(dir, "src/strings.js"), "utf8");

test("saves a batch to one file", () => {
  const { results, files } = handlers().save({ edits: [
    { kind: "value", file: "src/strings.js", path: ["S", "a"], value: "Uno", expect: "One" },
    { kind: "value", file: "src/strings.js", path: ["S", "b"], value: "Dos", expect: "Two" },
  ] });
  assert.deepEqual(results.map((r) => r.ok), [true, true]);
  assert.deepEqual(files, ["src/strings.js"]);
  assert.match(read(), /a: "Uno",\n  b: "Dos",/);
});

test("refuses an edit when the file changed since the page loaded", () => {
  const { results } = handlers().save({ edits: [
    { kind: "value", file: "src/strings.js", path: ["S", "a"], value: "Uno", expect: "Something else" },
    { kind: "value", file: "src/strings.js", path: ["S", "b"], value: "Dos", expect: "Two" },
  ] });
  assert.equal(results[0].ok, false);
  assert.match(results[0].error, /changed in the file/);
  assert.equal(results[1].ok, true);
  assert.match(read(), /a: "One",\n  b: "Dos",/);
});

test("refuses files that aren't listed", () => {
  const { results } = handlers().save({ edits: [
    { kind: "value", file: "src/other.js", path: ["X", "a"], value: "y" },
    { kind: "value", file: "../outside.js", path: ["X", "a"], value: "y" },
  ] });
  assert.deepEqual(results.map((r) => r.ok), [false, false]);
  assert.match(results[0].error, /isn't a file the editor may change/);
});

test("refuses a list edit when the list changed since the page loaded", () => {
  fs.writeFileSync(path.join(dir, "src/strings.js"), 'export const S = { list: ["One", "Two"] };\n');
  const edit = { kind: "value", file: "src/strings.js", path: ["S", "list"], value: ["One", "Two", "Three"] };
  assert.equal(handlers().save({ edits: [{ ...edit, expect: ["One"] }] }).results[0].ok, false);
  assert.equal(handlers().save({ edits: [{ ...edit, expect: ["One", "Two"] }] }).results[0].ok, true);
  assert.match(read(), /\["One", "Two", "Three"\]/);
});
