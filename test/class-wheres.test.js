import { test } from "node:test";
import assert from "node:assert/strict";
import { classWheres } from "../src/arcgis.js";

test("classWheres: unique values, grouped or not, with the rest as their own", () => {
  const grouped = classWheres({ type: "unique-value", field: "cls", uniqueValueGroups: [{ classes: [{ values: [{ value: "a" }, { value: "o'b" }] }] }] });
  assert.deepEqual(grouped, [{ path: "uniqueValueGroups.0.classes.0.symbol", sample: { cls: "a" }, where: "cls IS NOT NULL AND cls IN ('a', 'o''b')" }]);
  const flat = classWheres({ type: "unique-value", field: "n", uniqueValueInfos: [{ value: 1 }], defaultSymbol: {} });
  assert.deepEqual(flat.map((c) => [c.path, c.where]), [
    ["uniqueValueInfos.0.symbol", "n IS NOT NULL AND n IN (1)"],
    ["defaultSymbol", "n IS NULL OR n NOT IN (1)"],
  ]);
});

test("classWheres: class breaks meet without overlapping", () => {
  const out = classWheres({ type: "class-breaks", field: "v", classBreakInfos: [{ minValue: 0, maxValue: 10 }, { minValue: 10, maxValue: 20 }] });
  assert.deepEqual(out.map((c) => [c.where, c.sample.v]), [
    ["v IS NOT NULL AND v >= 0 AND v < 10", 5], ["v IS NOT NULL AND v >= 10 AND v <= 20", 15],
  ]);
});

test("classWheres: nothing for classes a filter can't name", () => {
  assert.deepEqual(classWheres({ type: "unique-value", valueExpression: "x", uniqueValueInfos: [{ value: 1 }] }), []);
  assert.deepEqual(classWheres({ type: "unique-value", field: "a", field2: "b", uniqueValueInfos: [{ value: "1,2" }] }), []);
  assert.deepEqual(classWheres({ type: "simple" }), []);
  assert.deepEqual(classWheres(undefined), []);
});
