import test from "node:test";
import assert from "node:assert/strict";
import { pathToRings, ringsForCIM, toCIM, toSVG, symbolScale, symbolGeometry, SHAPES } from "../src/shared/symbol.js";

const area = (r) => r.slice(1).reduce((a, p, k) => a + r[k][0] * p[1] - p[0] * r[k][1], 0) / 2;

test("pathToRings: lines, relative commands, H/V, closing", () => {
  assert.deepEqual(pathToRings("M1 1h4v4H1z"), [[[1, 1], [5, 1], [5, 5], [1, 5], [1, 1]]]);
  assert.deepEqual(pathToRings("M0 0 L2 0 2 2Z m5 5 l1 0 0 1 z").length, 2);
});

test("pathToRings: curves and arcs become many points ending where they should", () => {
  const [c] = pathToRings("M0 0C0 10 10 10 10 0Z", 8);
  assert.ok(c.length >= 9);
  assert.deepEqual(c.at(-2), [10, 0]);
  const [circle] = pathToRings(SHAPES.circle);
  for (const [x, y] of circle) assert.ok(Math.abs(Math.hypot(x - 8, y - 8) - 7.5) < 1e-6);
});

test("ringsForCIM: outer rings clockwise, holes anticlockwise, whatever the path's own direction", () => {
  // A square with a square hole, both drawn the same way round, filled evenodd
  const d = "M0 0H10V10H0Z M3 3H7V7H3Z";
  const [outer, hole] = ringsForCIM(d, [0, 0, 10, 10], "evenodd");
  assert.ok(area(outer) < 0, "outer clockwise");
  assert.ok(area(hole) > 0, "hole anticlockwise");
  // nonzero: the inner one drawn the same way round is filled, not a hole
  const [o2, i2] = ringsForCIM(d, [0, 0, 10, 10]);
  assert.ok(area(o2) < 0 && area(i2) < 0);
  // nonzero, inner drawn the other way round: a hole
  const [, i3] = ringsForCIM("M0 0H10V10H0Z M3 3V7H7V3Z", [0, 0, 10, 10]);
  assert.ok(area(i3) > 0);
});

test("toCIM: a point symbol's markers, top first, with the class colour on the chosen part", () => {
  const symbol = { layers: [
    { icon: "custom/dot", size: 8, fill: "#ffffff" },
    { icon: "shape/circle", size: 16, fill: "#000000", stroke: "#ffffff", strokeWidth: 1, classColor: "fill" },
  ] };
  const icons = { "custom/dot": { d: "M0 0H4V4H0Z", box: [0, 0, 4, 4] } };
  const cim = toCIM(symbol, { color: "#ff0000", size: 32, opacity: 0.5, icons });
  assert.equal(cim.type, "cim");
  const [top, bottom] = cim.data.symbol.symbolLayers;
  assert.equal(top.size, 16);          // scaled x2: the largest marker becomes 32
  assert.equal(bottom.size, 32);
  assert.deepEqual(top.frame, { xmin: 0, ymin: 0, xmax: 4, ymax: 4 });
  const fill = (l) => l.markerGraphics[0].symbol.symbolLayers.find((s) => s.type === "CIMSolidFill").color;
  assert.deepEqual(fill(top), [255, 255, 255, 128]);
  assert.deepEqual(fill(bottom), [255, 0, 0, 128]);   // took the class colour
  assert.equal(bottom.markerGraphics[0].symbol.symbolLayers[0].type, "CIMSolidStroke");   // stroke on top of its fill
});

test("toCIM: polygon and line symbols", () => {
  const poly = toCIM({ layers: [{ type: "stroke", color: "#000", width: 2, dash: [4, 2] }, { type: "fill", color: "#00ff00", classColor: true, hatch: { angle: 30, spacing: 5 } }] }, { color: "#0000ff" });
  const [stroke, hatch] = poly.data.symbol.symbolLayers;
  assert.equal(poly.data.symbol.type, "CIMPolygonSymbol");
  assert.equal(stroke.effects[0].dashTemplate.join(), "4,2");
  assert.equal(hatch.type, "CIMHatchFill");
  assert.deepEqual(hatch.lineSymbol.symbolLayers[0].color, [0, 0, 255, 255]);
  assert.equal(toCIM({ layers: [{ type: "stroke", color: "#000" }] }).data.symbol.type, "CIMLineSymbol");
});

test("symbolScale, symbolGeometry, disabled layers, toSVG", () => {
  const s = { layers: [{ icon: "shape/star", size: 10 }, { icon: "shape/circle", size: 20, enabled: false }] };
  assert.equal(symbolScale(s, 30), 3);
  assert.equal(symbolGeometry(s), "point");
  assert.equal(toCIM(s).data.symbol.symbolLayers.length, 1);
  const svg = toSVG(s, { color: "#123456" });
  assert.match(svg, /^<svg[^>]+viewBox="0 0 24 24"/);
  assert.equal(svg.match(/<path/g).length, 1);
});

test("symbol: classColor both paints fill and stroke", () => {
  const cim = toCIM({ layers: [{ icon: "shape/circle", size: 10, fill: "#ffffff", stroke: "#000000", strokeWidth: 1, classColor: "both" }] }, { color: "#ff0000", size: 10 });
  const layers = cim.data.symbol.symbolLayers[0].markerGraphics[0].symbol.symbolLayers;
  for (const l of layers) assert.deepEqual(l.color.slice(0, 3), [255, 0, 0]);
});

test("symbol: canvas helpers for WebGL", async () => {
  const { markerExtent, strokeLayers } = await import("../src/shared/symbol.js");
  const sym = { layers: [{ icon: "shape/circle", size: 10, offsetX: 2, strokeWidth: 2 }, { icon: "shape/square", size: 20 }] };
  assert.equal(markerExtent(sym, 10), 5);   // scale 0.5: the square reaches 5, the circle 2.5 + 1 offset + 1 stroke
  assert.equal(markerExtent({ layers: [sym.layers[0]] }, 10), 5 + 2 + 1);
  const lines = strokeLayers({ layers: [{ type: "stroke", color: "#fff", width: 1 }, { type: "fill", color: "#000" }, { type: "stroke", color: "#000", width: 4, classColor: true, dash: [6, 3] }] }, { color: "#f00", opacity: 0.5 });
  assert.deepEqual(lines.map((l) => [l.color, l.width, l.opacity]), [["#f00", 4, 0.5], ["#fff", 1, 0.5]]);
});

test("symbol: several layers can take the class colour", () => {
  const sym = { layers: [{ type: "stroke", color: "#ffffff", width: 1, classColor: true }, { type: "fill", color: "#888888", classColor: true }] };
  const [stroke, fill] = toCIM(sym, { color: "#ff0000" }).data.symbol.symbolLayers;
  assert.deepEqual([stroke.color, fill.color], [[255, 0, 0, 255], [255, 0, 0, 255]]);
  assert.equal(toSVG(sym, { color: "#ff0000" }).match(/#ff0000/g).length, 2);
});
