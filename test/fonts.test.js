import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cssUrl, parseFaces, putBlock, ensureImport, installedIn, createFonts } from "../server/fonts.js";

const CSS = `/* latin-ext */
@font-face {
  font-family: 'Inter';
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url(https://fonts.gstatic.com/s/inter/a.woff2) format('woff2');
  unicode-range: U+0100-02BA;
}
/* latin */
@font-face {
  font-family: 'Inter';
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url(https://fonts.gstatic.com/s/inter/b.woff2) format('woff2');
  unicode-range: U+0000-00FF;
}
/* cyrillic */
@font-face {
  font-family: 'Inter';
  font-style: normal;
  font-weight: 700;
  src: url(https://fonts.gstatic.com/s/inter/c.woff2) format('woff2');
}
/* latin */
@font-face {
  font-family: 'Inter';
  font-style: italic;
  font-weight: 400;
  src: url(https://fonts.gstatic.com/s/inter/d.woff2) format('woff2');
}
`;

test("css2 URLs", () => {
  assert.equal(cssUrl("Open Sans", ["700", "400"]), "https://fonts.googleapis.com/css2?family=Open+Sans:wght@400;700&display=swap");
  assert.equal(cssUrl("Inter", ["400i", "400", "700"]), "https://fonts.googleapis.com/css2?family=Inter:ital,wght@0,400;0,700;1,400&display=swap");
});

test("parses @font-face blocks by subset", () => {
  const faces = parseFaces(CSS);
  assert.equal(faces.length, 4);
  assert.deepEqual(faces.map((f) => [f.subset, f.style, f.weight]), [["latin-ext", "normal", "400"], ["latin", "normal", "400"], ["cyrillic", "normal", "700"], ["latin", "italic", "400"]]);
  assert.equal(faces[0].url, "https://fonts.gstatic.com/s/inter/a.woff2");
});

test("family blocks are replaced, not duplicated", () => {
  let css = "/* header */\n";
  css = putBlock(css, "Inter", "/* Inter: 400 */\n@font-face {}\n/* end Inter */\n");
  css = putBlock(css, "Lora", "/* Lora: 400 */\n@font-face {}\n/* end Lora */\n");
  css = putBlock(css, "Inter", "/* Inter: 400, 700 */\n@font-face {}\n/* end Inter */\n");
  assert.deepEqual(installedIn(css).map((f) => [f.family, f.label]), [["Inter", "400, 700"], ["Lora", "400"]]);
  assert.equal(css.match(/end Inter/g).length, 1);
});

test("the import goes after @charset, imports and a header comment, once", () => {
  assert.equal(ensureImport(":root { color: red; }\n", "./fonts.css"), '@import "./fonts.css";\n\n:root { color: red; }\n');
  const withHead = '/* Site styles */\n@import "./reset.css";\n\nbody {}\n';
  const out = ensureImport(withHead, "./fonts.css");
  assert.equal(out, '/* Site styles */\n@import "./reset.css";\n@import "./fonts.css";\n\nbody {}\n');
  assert.equal(ensureImport(out, "./fonts.css"), out);
});

test("installs a family self-hosted, with a fake Google", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "fonts-"));
  fs.mkdirSync(path.join(root, "src"));
  fs.writeFileSync(path.join(root, "src/style.css"), "body { margin: 0; }\n");
  const list = { familyMetadataList: [{ family: "Inter", category: "Sans Serif", fonts: { 400: {}, 700: {}, "400i": {} }, popularity: 1, subsets: ["menu", "latin", "latin-ext", "cyrillic"] }] };
  const fakeFetch = async (url) => {
    if (url.startsWith("https://fonts.google.com/metadata")) return new Response(`)]}'\n${JSON.stringify(list)}`);
    if (url.startsWith("https://fonts.googleapis.com/css2")) return new Response(CSS);
    if (url.startsWith("https://fonts.gstatic.com/")) return new Response(new Uint8Array([1, 2, 3]));
    return new Response("", { status: 404 });
  };
  const written = [];
  const fonts = createFonts({ root, css: ["src/style.css"], fetch: fakeFetch, onWrite: (f) => written.push(path.relative(root, f)) });

  assert.deepEqual((await fonts.list()).map((f) => f.subsets), [["latin", "latin-ext", "cyrillic"]]);
  const r = await fonts.install({ family: "Inter", variants: ["400", "400i"] });
  assert.equal(r.files, 3);   // latin-ext + latin 400, latin italic; cyrillic left out
  const files = fs.readdirSync(path.join(root, "src/fonts/inter")).sort();
  assert.deepEqual(files, ["inter-latin-400-italic.woff2", "inter-latin-400.woff2", "inter-latin-ext-400.woff2"]);
  const sheet = fs.readFileSync(path.join(root, "src/fonts.css"), "utf8");
  assert.match(sheet, /\/\* Inter: 400, 400 italic \*\//);
  assert.match(sheet, /url\("\.\/fonts\/inter\/inter-latin-400\.woff2"\)/);
  assert.doesNotMatch(sheet, /gstatic/);
  assert.match(fs.readFileSync(path.join(root, "src/style.css"), "utf8"), /^@import "\.\/fonts\.css";\n\nbody/);
  assert.deepEqual(written.map((f) => f.replace(/\\/g, "/")).sort(), ["src/fonts.css", "src/style.css"]);

  await assert.rejects(fonts.install({ family: "Inter", variants: ["900"] }), /no 900/);
  await assert.rejects(fonts.install({ family: "../evil", variants: ["400"] }), /Not a font family/);
  fs.rmSync(root, { recursive: true, force: true });
});

test("a variable font's shared file is named without a weight", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "fonts-"));
  const list = { familyMetadataList: [{ family: "Lora", category: "Serif", fonts: { 400: {}, 700: {} }, popularity: 1, subsets: ["latin"] }] };
  const face = (w) => `/* latin */\n@font-face {\n  font-family: 'Lora';\n  font-style: normal;\n  font-weight: ${w};\n  src: url(https://fonts.gstatic.com/s/lora/v.woff2) format('woff2');\n}\n`;
  const fakeFetch = async (url) => {
    if (url.startsWith("https://fonts.google.com/metadata")) return new Response(JSON.stringify(list));
    if (url.startsWith("https://fonts.googleapis.com/css2")) return new Response(face(400) + face(700));
    return new Response(new Uint8Array([1]));
  };
  const fonts = createFonts({ root, fetch: fakeFetch });
  const r = await fonts.install({ family: "Lora", variants: ["400", "700"], subsets: ["latin"] });
  assert.equal(r.files, 1);
  assert.deepEqual(fs.readdirSync(path.join(root, "src/fonts/lora")), ["lora-latin.woff2"]);
  assert.equal(fs.readFileSync(path.join(root, "src/fonts.css"), "utf8").match(/lora-latin\.woff2/g).length, 2);
  fs.rmSync(root, { recursive: true, force: true });
});
