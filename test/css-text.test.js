import { test } from "node:test";
import assert from "node:assert/strict";
import { formatCss, cssTokens } from "../src/css-text.js";

test("formatCss: one declaration a line", () => {
  assert.equal(formatCss("margin:0;  padding : 2px 4px;color:red"), "margin: 0;\npadding: 2px 4px;\ncolor: red;");
  assert.equal(formatCss('background: url("data:a;b"); content: "x; y";'), 'background: url("data:a;b");\ncontent: "x; y";');
  assert.equal(formatCss("--a:;--b: 1px"), "--a:;\n--b: 1px;");
});

test("formatCss: comments, blank lines, long values and nested rules", () => {
  const tidy = `/* box */
padding: 4px; /* px */

grid-template-areas:
  "a b"
  "c d";
color: red /* why */;
& h1, & h2 {
  margin: 0;
  &:hover {
    color: blue;
  }
}
gap: 0;`;
  assert.equal(formatCss(tidy), tidy);
  assert.equal(formatCss("color:red;&:hover{color:blue;margin:0}gap:0"), "color: red;\n&:hover {\n  color: blue;\n  margin: 0;\n}\ngap: 0;");
  assert.equal(formatCss("a: b;\n\n\n\nc: d;"), "a: b;\n\nc: d;");
});

test("formatCss: half-typed text is left alone", () => {
  for (const s of ['content: "x; color:red', "color:red; /* note", "a:b; &:hover { c:d", "width:calc(1px; a:b"]) assert.equal(formatCss(s), s);
});

test("cssTokens: kinds, and every character kept", () => {
  const css = '/* c */ --ink: #1f2328;\nmargin: -2px auto calc(1.5rem + var(--gap)) !important;\nfont: "A b", serif;\n@media (x) { & h1 { color: red } }\nhalf';
  const toks = cssTokens(css);
  assert.equal(toks.map(([, t]) => t).join(""), css);
  const kind = (t) => toks.find(([, s]) => s === t)?.[0];
  assert.deepEqual(["/* c */", "--ink", "#1f2328", "margin", "-2px", "auto", "calc", "1.5rem", "--gap", "!important", '"A b"', "@media", "red"].map(kind),
    ["comment", "var", "value", "prop", "number", "value", "func", "number", "var", "important", "string", "at", "value"]);
  for (const s of ['a: "x', "a: /* b", "}{;:", "a: url(x"]) assert.equal(cssTokens(s).map(([, t]) => t).join(""), s);
});
