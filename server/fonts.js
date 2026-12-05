// Google Fonts for Style mode: the list of families to search, and
// installing one into the project, self-hosted. Installing downloads the
// font files (woff2, the chosen weights and scripts) into the fonts folder
// and writes their @font-face rules into the fonts stylesheet, which the
// app's first stylesheet imports. Nothing is loaded from Google at run time.
//
//   src/fonts.css            /* Inter: 400, 700 */ @font-face {...} /* end Inter */
//   src/fonts/inter/*.woff2
//
// The list comes from fonts.google.com/metadata/fonts (no API key), cached
// for a week in node_modules/.cache.
import fs from "node:fs";
import path from "node:path";

const LIST_URL = "https://fonts.google.com/metadata/fonts";
const CSS_URL = "https://fonts.googleapis.com/css2";
// Google sends woff2 (and unicode-range subsets) to modern browsers only
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const WEEK = 7 * 24 * 3600 * 1000;
const FAMILY = /^[A-Za-z0-9][A-Za-z0-9 ]{0,60}$/;
const VARIANT = /^[1-9]00i?$/;

export const slugOf = (family) => family.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const slash = (p) => p.replace(/\\/g, "/");

/** "Inter", ["400", "700", "400i"] -> the css2 URL */
export function cssUrl(family, variants) {
  const axes = variants.map((v) => [v.endsWith("i") ? 1 : 0, parseInt(v, 10)]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const hasItalic = axes.some(([i]) => i);
  const spec = hasItalic ? `ital,wght@${axes.map(([i, w]) => `${i},${w}`).join(";")}` : `wght@${axes.map(([, w]) => w).join(";")}`;
  return `${CSS_URL}?family=${encodeURIComponent(family).replace(/%20/g, "+")}:${spec}&display=swap`;
}

/** The @font-face blocks of a css2 response: [{ subset, style, weight, url, body }] */
export function parseFaces(css) {
  const out = [];
  for (const m of css.matchAll(/\/\*\s*([\w-]+)\s*\*\/\s*@font-face\s*\{([^}]*)\}/g)) {
    const body = m[2];
    const url = body.match(/url\(([^)]+)\)/)?.[1]?.replace(/['"]/g, "");
    if (!url) continue;
    out.push({
      subset: m[1],
      style: body.match(/font-style:\s*(\w+)/)?.[1] ?? "normal",
      weight: body.match(/font-weight:\s*([\d ]+)/)?.[1]?.trim() ?? "400",
      url,
      body,
    });
  }
  return out;
}

/** The families installed in a fonts stylesheet: [{ family, variants }] */
export function installedIn(css) {
  return [...css.matchAll(/\/\* (.+?): (.*?) \*\/[\s\S]*?\/\* end \1 \*\//g)].map((m) => ({ family: m[1], label: m[2] }));
}

/** css with one family's block replaced (or added at the end) */
export function putBlock(css, family, block) {
  const esc = family.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`/\\* ${esc}: .*? \\*/[\\s\\S]*?/\\* end ${esc} \\*/\\n?`);
  if (re.test(css)) return css.replace(re, block);
  return `${css.replace(/\s*$/, "")}${css.trim() ? "\n\n" : ""}${block}`;
}

/** css with `@import "<spec>";` after any @charset, @import and header comments at the top, if it isn't there */
export function ensureImport(css, spec) {
  const esc = spec.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (new RegExp(`@import\\s+(url\\()?["']?${esc}["']?\\)?`).test(css)) return css;
  const head = css.match(/^(?:\s*(?:@charset[^;]*;|@import[^;]*;|\/\*[\s\S]*?\*\/))*/)[0];
  const rest = css.slice(head.length).replace(/^[ \t]*\n/, "");
  return `${head}${head ? "\n" : ""}@import "${spec}";\n${rest && !rest.startsWith("\n") ? "\n" : ""}${rest}`;
}

const variantLabel = (v) => `${parseInt(v, 10)}${v.endsWith("i") ? " italic" : ""}`;

export function createFonts({ root, css = [], dir = "src/fonts", sheet = "src/fonts.css", onWrite = () => {}, fetch: get = globalThis.fetch }) {
  const abs = (p) => path.resolve(root, p);
  const cacheFile = path.resolve(root, "node_modules/.cache/carto-dev-editor/google-fonts.json");
  let memo = null;

  async function list() {
    if (memo) return memo;
    try {
      const st = fs.statSync(cacheFile);
      if (Date.now() - st.mtimeMs < WEEK) return (memo = JSON.parse(fs.readFileSync(cacheFile, "utf8")));
    } catch { /* no cache yet */ }
    const res = await get(LIST_URL);
    if (!res.ok) throw new Error(`Couldn't get the Google Fonts list (${res.status}).`);
    const raw = JSON.parse((await res.text()).replace(/^\)\]\}'\s*/, ""));
    memo = raw.familyMetadataList
      .map((f) => ({ family: f.family, category: f.category, variants: Object.keys(f.fonts ?? {}), popularity: f.popularity, subsets: (f.subsets ?? []).filter((s) => s !== "menu") }))
      .sort((a, b) => a.popularity - b.popularity);
    fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
    fs.writeFileSync(cacheFile, JSON.stringify(memo));
    return memo;
  }

  function installed() {
    const file = abs(sheet);
    return { sheet, families: fs.existsSync(file) ? installedIn(fs.readFileSync(file, "utf8")) : [] };
  }

  async function install({ family, variants, subsets = ["latin", "latin-ext"] }) {
    if (!FAMILY.test(family ?? "")) throw new Error("Not a font family name.");
    variants = [...new Set(variants ?? [])].filter((v) => VARIANT.test(v));
    if (!variants.length) throw new Error("Choose at least one weight.");
    const known = (await list()).find((f) => f.family === family);
    if (!known) throw new Error(`${family} isn't in Google Fonts.`);
    const missing = variants.filter((v) => !known.variants.includes(v));
    if (missing.length) throw new Error(`${family} has no ${missing.map(variantLabel).join(", ")}.`);

    const res = await get(cssUrl(family, variants), { headers: { "User-Agent": UA } });
    if (!res.ok) throw new Error(`Google Fonts refused ${family} (${res.status}).`);
    const faces = parseFaces(await res.text()).filter((f) => subsets.includes(f.subset));
    if (!faces.length) throw new Error(`${family} has none of the scripts ${subsets.join(", ")}.`);

    // Download into a fresh folder for the family
    const slug = slugOf(family);
    const folder = abs(path.join(dir, slug));
    if (!folder.startsWith(abs(dir) + path.sep)) throw new Error("Bad font folder.");
    fs.rmSync(folder, { recursive: true, force: true });
    fs.mkdirSync(folder, { recursive: true });
    const names = new Map();   // url -> file name
    // A variable font shares one file across weights: name it without a weight
    const weightsOf = new Map();
    for (const f of faces) weightsOf.set(f.url, new Set([...(weightsOf.get(f.url) ?? []), f.weight]));
    for (const face of faces) {
      if (names.has(face.url)) continue;
      const weight = weightsOf.get(face.url).size > 1 ? "" : `-${face.weight.replace(/\s+/g, "-")}`;
      const name = `${slug}-${face.subset}${weight}${face.style === "italic" ? "-italic" : ""}.woff2`;
      const file = await get(face.url);
      if (!file.ok) throw new Error(`Couldn't download ${family} (${file.status}).`);
      fs.writeFileSync(path.join(folder, name), Buffer.from(await file.arrayBuffer()));
      names.set(face.url, name);
    }

    // The family's block in the fonts stylesheet
    const rel = slash(path.relative(path.dirname(abs(sheet)), folder));
    const label = variants.slice().sort().map(variantLabel).join(", ");
    const block = [
      `/* ${family}: ${label} */`,
      ...faces.map((f) => `/* ${f.subset} */\n@font-face {${f.body.replace(/url\([^)]+\)/, `url("./${rel}/${names.get(f.url)}")`)}}`),
      `/* end ${family} */`,
      "",
    ].join("\n");
    const sheetFile = abs(sheet);
    const before = fs.existsSync(sheetFile) ? fs.readFileSync(sheetFile, "utf8")
      : "/* Fonts installed with carto-dev-editor: self-hosted Google Fonts (SIL Open Font License). */\n";
    const after = putBlock(before, family, block);
    fs.mkdirSync(path.dirname(sheetFile), { recursive: true });
    fs.writeFileSync(sheetFile, after);
    onWrite(sheetFile, after);

    // The app's first stylesheet imports the fonts stylesheet
    let importedBy = null;
    if (css[0]) {
      const main = abs(css[0]);
      const spec = slash(path.relative(path.dirname(main), sheetFile));
      const text = fs.readFileSync(main, "utf8");
      const next = ensureImport(text, spec.startsWith(".") ? spec : `./${spec}`);
      if (next !== text) {
        fs.writeFileSync(main, next);
        onWrite(main, next);
      }
      importedBy = css[0];
    }
    return { family, files: names.size, folder: slash(path.join(dir, slug)), sheet, importedBy, label };
  }

  return { list, installed, install };
}
