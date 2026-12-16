import { test } from "node:test";
import assert from "node:assert/strict";
import { setValue, locate, evalLiteral } from "../server/js-source.js";

const SRC = `// App copy
export const STRINGS = {
  title: "Lorem ipsum",          // page heading
  url: "https://example.com/a", // a // inside a string
  legend: {
    heading: 'Dolor sit',
    items: ["One", "Two", \`Three\`],
  },
  nested: { a: 1, b: [1, 2] },
};

export default {
  pageTitle: "Amet",
};

const CONFIG = {
  pointSize: 6,
  color: "#ff0000",
  fn: (x) => x * 2,
  ...other,
  last: true // the end
};
`;

const read = (src, path) => {
  const at = locate(src, path);
  return evalLiteral(src.slice(at.start, at.end));
};

test("locates values by path", () => {
  assert.equal(read(SRC, ["STRINGS", "title"]), "Lorem ipsum");
  assert.equal(read(SRC, ["STRINGS", "legend", "heading"]), "Dolor sit");
  assert.equal(read(SRC, ["STRINGS", "legend", "items", 2]), "Three");
  assert.equal(read(SRC, ["STRINGS", "nested", "b", 1]), 2);
  assert.equal(read(SRC, ["default", "pageTitle"]), "Amet");
  assert.equal(read(SRC, ["CONFIG", "last"]), true);
});

test("keeps quote style and comment column", () => {
  const out = setValue(SRC, ["STRINGS", "title"], "Lorem");
  assert.match(out, /title: "Lorem",\s{16}\/\/ page heading/);
  assert.equal(out.indexOf("title: \"Lorem\",          ") >= 0, true);
  const out2 = setValue(SRC, ["STRINGS", "legend", "heading"], "It's");
  assert.match(out2, /heading: "It's",/);   // the other quote, rather than escaping
  const out2b = setValue(SRC, ["STRINGS", "legend", "heading"], "Plain");
  assert.match(out2b, /heading: 'Plain',/);   // otherwise the literal's own quote
  const out3 = setValue(SRC, ["STRINGS", "legend", "items", 2], "3");
  assert.match(out3, /`3`\]/);
});

test("ignores // inside strings", () => {
  const out = setValue(SRC, ["STRINGS", "url"], "https://example.org");
  assert.match(out, /url: "https:\/\/example.org", {3}\/\/ a \/\/ inside/);
});

test("skips functions and spreads when walking", () => {
  const out = setValue(SRC, ["CONFIG", "last"], false);
  assert.match(out, /last: false \/\/ the end/);
  assert.equal(read(out, ["CONFIG", "pointSize"]), 6);
});

test("adds a missing key, with a comma before a trailing comment", () => {
  const out = setValue(SRC, ["CONFIG", "newKey"], 0.5);
  assert.match(out, /last: true, \/\/ the end\n  newKey: 0.5,\n};/);
  const out2 = setValue(SRC, ["STRINGS", "nested", "c"], "x");
  assert.match(out2, /nested: \{ a: 1, b: \[1, 2\], c: "x" \}/);
});

test("removes a key and its line", () => {
  const out = setValue(SRC, ["CONFIG", "color"], undefined, { remove: true });
  assert.doesNotMatch(out, /color:/);
  assert.match(out, /pointSize: 6,\n  fn:/);
});

test("arrays and numbers serialize", () => {
  const out = setValue(SRC, ["STRINGS", "nested", "b"], [[3, 4.123456789], [5, 6]]);
  assert.match(out, /b: \[\[3, 4.123457\], \[5, 6\]\]/);
});

test("errors on bad paths", () => {
  assert.throws(() => locate(SRC, ["NOPE", "x"]), /declaration named NOPE/);
  assert.throws(() => locate(SRC, ["STRINGS", "zzz", "y"]), /No key "zzz"/);
});

test("TypeScript as const", () => {
  const ts = `export const COPY = {\n  a: "x",\n} as const;\n`;
  assert.equal(read(ts, ["COPY", "a"]), "x");
  assert.match(setValue(ts, ["COPY", "a"], "y"), /a: "y",\n} as const/);
});

test("multi-line string values", () => {
  const out = setValue(SRC, ["STRINGS", "title"], "Line one\nLine two");
  assert.match(out, /title: "Line one\\nLine two",/);
  assert.equal(read(out, ["STRINGS", "title"]), "Line one\nLine two");
});

test("collects comments describing values", async () => {
  const { valueComments } = await import("../server/js-source.js");
  const c = valueComments(SRC);
  assert.equal(c["STRINGS.title"], "page heading");
  assert.equal(c["CONFIG.last"], "the end");
  const src2 = `export const CONFIG = {\n  // Sun direction,\n  // in degrees\n  sunAzimuth: 135,\n  tracks: {\n    width: 2, // px\n  },\n};\n`;
  const c2 = valueComments(src2);
  assert.equal(c2["CONFIG.sunAzimuth"], "Sun direction, in degrees");
  assert.equal(c2["CONFIG.tracks.width"], "px");
});

test("removes keys from one-line objects cleanly", () => {
  const src = `const C = {\n  list: [{ id: "a", color: "#fff", size: 14 }, { id: "b", size: 2, color: "#000" }],\n};\n`;
  assert.match(setValue(src, ["C", "list", 0, "size"], undefined, { remove: true }), /\{ id: "a", color: "#fff" \}/);
  assert.match(setValue(src, ["C", "list", 1, "size"], undefined, { remove: true }), /\{ id: "b", color: "#000" \}/);
  assert.match(setValue(src, ["C", "list", 0, "id"], undefined, { remove: true }), /\[\{ color: "#fff", size: 14 \}/);
});

test("short comments above keys head sections", async () => {
  const { describeValues } = await import("../server/js-source.js");
  const src = `export const CONFIG = {\n  // Scene\n  background: "#000",\n  // Sun direction, in degrees\n  sun: 135,\n};\n`;
  const { comments, sections } = describeValues(src);
  assert.equal(sections["CONFIG.background"], "Scene");
  assert.equal(comments["CONFIG.background"], undefined);
  assert.equal(comments["CONFIG.sun"], "Sun direction, in degrees");
});

test("a string with attribute quotes switches quote style instead of escaping", () => {
  const src = `export const S = { intro: "Plain", note: 'It\'s here' };\n`;
  let out = setValue(src, ["S", "intro"], 'See <a href="https://example.com">this</a>');
  assert.match(out, /intro: 'See <a href="https:\/\/example.com">this<\/a>'/);
  out = setValue(src, ["S", "note"], "It's <strong>here</strong>");
  assert.match(out, /note: "It's <strong>here<\/strong>"/);
  // Both quotes: keep the style and escape
  out = setValue(src, ["S", "intro"], `It's <a href="x">y</a>`);
  assert.match(out, /intro: "It's <a href=\\"x\\">y<\/a>"/);
});

test("lists of strings change item by item, keeping the rest", () => {
  const src = `export const S = {\n  steps: [\n    'One', // first\n    "Two",\n    'Three'\n  ],\n  one: ["a", "b"],\n};\n`;
  const set = (v, p = "steps", s = src) => setValue(s, ["S", p], v);
  assert.equal(set(["One", "Two", "Three", "Four"]), src.replace("'Three'\n", "'Three',\n    'Four'\n"));
  assert.equal(set(["One", "New", "Two", "Three"]), src.replace(`"Two",\n`, `"New",\n    "Two",\n`));
  assert.equal(set(["Zero", "One", "Two", "Three"]), src.replace("'One'", "'Zero',\n    'One'"));
  assert.equal(set(["One", "Three"]), src.replace(`    "Two",\n`, ""));
  assert.equal(set(["One", "2", "Three"]), src.replace("Two", "2"));
  assert.equal(set(["One"]), src.replace(`    "Two",\n    'Three'\n`, ""));
  assert.match(set(["a", "x", "b"], "one"), /one: \["a", "x", "b"\]/);
  assert.match(set(["b"], "one"), /one: \["b"\]/);
  assert.match(set([], "one"), /one: \[\]/);
  assert.match(set(["z"], "one", set([], "one")), /one: \["z"\]/);
  assert.match(set(["a", "b", "c".repeat(120)], "one"), /one: \[\n    "a",\n    "b",\n    "c+",\n  \],/);
});

test("lists keep Windows line endings", () => {
  const src = `export const S = {\r\n  steps: [\r\n    "One", // first\r\n    "Two",\r\n  ],\r\n};\r\n`;
  for (const v of [["One", "Two", "Three"], ["Zero", "One", "Two"], ["One", "x", "Two"], ["Two"]]) {
    const out = setValue(src, ["S", "steps"], v);
    assert.doesNotMatch(out, /[^\r]\n/);
    assert.deepEqual(v.map((_, i) => read(out, ["S", "steps", i])), v);
  }
});

test("a list item that's an expression is left alone", () => {
  const src = "const S = {\n  a: [`x ${n}`, \"b\"],\n};\n";
  const base = ["x 1", "b"];
  assert.match(setValue(src, ["S", "a"], ["x 1", "b", "c"], { base }), /\[`x \$\{n\}`, "b", "c"\]/);
  assert.throws(() => setValue(src, ["S", "a"], ["y", "b"], { base }), /isn't a plain string/);
});
