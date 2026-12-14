import { test } from "node:test";
import assert from "node:assert/strict";
import { readBreaks, breaksBroken, breaksEdits, moveBreak, checkBreaks } from "../src/breaks.js";

const classes = [{ min: 0, max: 25 }, { min: 25, max: 50 }, { min: 50, max: 100 }];
const paths = [["z", "classes", 0], ["z", "classes", 1], ["z", "classes", 2]];

test("breaks: read, edit both neighbours, keep order", () => {
  assert.deepEqual(readBreaks(classes), [0, 25, 50, 100]);
  assert.equal(breaksBroken(classes), false);
  assert.equal(breaksBroken([{ min: 0, max: 20 }, { min: 25, max: 50 }]), true);
  assert.deepEqual(breaksEdits(classes, paths, [0, 30, 50, 100]), [
    { path: ["z", "classes", 0, "max"], from: 25, to: 30 },
    { path: ["z", "classes", 1, "min"], from: 25, to: 30 },
  ]);
  // A gap in the stored ranges closes on the first edit
  const gappy = [{ min: 0, max: 20 }, { min: 25, max: 50 }];
  assert.deepEqual(breaksEdits(gappy, paths, readBreaks(gappy)).map((e) => [e.path.at(-1), e.to]), [["max", 25]]);
  assert.deepEqual(moveBreak([0, 25, 50, 100], 1, 70), [0, 50, 50, 100]);
  assert.deepEqual(moveBreak([0, 25, 50, 100], 3, 140, { max: 100 }), [0, 25, 50, 100]);
  assert.deepEqual(readBreaks([{ lo: 1, hi: 2 }], { keys: ["lo", "hi"] }), [1, 2]);
});

test("breaks: checked for count, order and range", () => {
  assert.equal(checkBreaks([0, 25, 50, 100], 3, { min: 0, max: 100 }), null);
  assert.match(checkBreaks([0, 50, 100], 3), /4 breaks/);
  assert.match(checkBreaks([0, 60, 50, 100], 3), /order/);
  assert.match(checkBreaks([0, 25, 50, 120], 3, { max: 100 }), /outside/);
});
