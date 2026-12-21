import { test } from "node:test";
import assert from "node:assert/strict";
import { checkValue, symbologyPrompt, optionValues } from "../server/ai.js";
import { labelProps, labelStyle, inZoomRange, labelFont, newLabelEffect, placeLabel, LABEL_KEYS } from "../src/shared/labels.js";

test("labels: values resolve down the chain, with defaults", () => {
  const top = { font: "Inter, sans-serif", fontSize: 11, color: "#333333", zoomRange: [2, 22], effects: [newLabelEffect("halo")] };
  const cls = { fontSize: 14, zoomRange: [5, 22] };
  const st = labelStyle([top, cls]);
  assert.equal(st.fontSize, 14);
  assert.equal(st.font, "Inter, sans-serif");
  assert.equal(st.fontWeight, 400);
  assert.equal(st.effects[0].type, "halo");
  assert.equal(st.effects[0].width, 2);
  assert.equal(labelFont(st), "400 14px Inter, sans-serif");
  assert.ok(inZoomRange(st, 5) && inZoomRange(st, 22) && !inZoomRange(st, 4.9));
  assert.deepEqual(Object.keys(labelProps("line")), LABEL_KEYS);
  assert.ok(labelProps("line").placement.options.some((o) => o.value === "along" && o.label === "Along"));
  assert.equal(labelProps().placement.options.find((o) => o.value === "above-right").label, "Above right");
});

test("labels: placement from the point, the box taking in the halo", () => {
  const ctx = { measureText: () => ({ width: 40 }) };
  const st = { fontSize: 10, placement: "right", effects: [{ type: "halo", width: 2 }] };
  const r = placeLabel(ctx, "Cadiz", st, 100, 50, { radius: 3, gap: 2 });
  assert.equal(r.x, 105);
  assert.equal(r.y, 50);
  assert.deepEqual(r.box, [103, 43, 147, 57]);
  const above = placeLabel(ctx, "Cadiz", { ...st, placement: "above", effects: [] }, 100, 50, { radius: 3, gap: 2 });
  assert.equal(above.x, 80);
  assert.equal(above.y, 40);
  const left = placeLabel(ctx, "Cadiz", { ...st, placement: "left", effects: [] }, 100, 50);
  assert.equal(left.x, 57);
});

test("labels: Claude's values checked (font, range, label effects, select options)", () => {
  const props = labelProps("point");
  assert.equal(checkValue(props.font, '"Inter", sans-serif').value, '"Inter", sans-serif');
  assert.ok(checkValue(props.font, "Inter; color: red").error);
  assert.ok(checkValue(props.font, "").error);
  assert.deepEqual(checkValue(props.zoomRange, [3, 12]).value, [3, 12]);
  assert.ok(checkValue(props.zoomRange, [12, 3]).error);
  assert.ok(checkValue(props.zoomRange, [3, 40]).error);
  assert.ok(checkValue(props.zoomRange, 3).error);
  assert.equal(checkValue(props.fontWeight, 700).value, 700);
  assert.ok(checkValue(props.fontWeight, 750).error);
  assert.deepEqual(optionValues([{ value: 1, label: "a" }, "b"]), [1, "b"]);
  const fx = [{ type: "halo", width: 3, color: "#ffffff", opacity: 0.5, blur: 1 }, { type: "shadow", offsetX: 2, enabled: false }];
  assert.deepEqual(checkValue(props.effects, fx).value, fx);
  assert.match(checkValue(props.effects, [{ type: "glow" }]).error, /unknown effect/);
  assert.match(checkValue(props.effects, [{ type: "halo", width: 99 }]).error, /outside/);
  assert.match(checkValue(props.effects, [{ type: "halo", size: 2 }]).error, /doesn't have/);
});

test("labels: the prompt describes fonts, ranges, label effects and option values", () => {
  const p = symbologyPrompt({ instruction: "bigger", layer: { label: "Places" }, props: labelProps("point"), levels: [] });
  assert.match(p, /fontWeight: select \("Weight"\), one of 100 \| 200/);
  assert.match(p, /label effect types/);
  assert.match(p, /halo \("Halo"\): width number 0–10 px/);
  assert.match(p, /range: \[low, high\]/);
});
