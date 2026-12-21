// Apps' copies of src/shared files (symbol.js, effects.js, ...): each starts
// "// Copied from carto-dev-editor (src/shared/<file>). " followed by the
// file's own first line (without its "// "). Line endings don't count. stale() lists the copies in a project that no longer
// match the editor's file, so the editor can say which are out of date.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SHARED = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src/shared");
const HEAD = /^\/\/ Copied from carto-dev-editor \(src\/shared\/([\w.-]+\.js)\)\. /;
const SKIP = new Set(["node_modules", "dist", "build", ".git"]);
const lf = (t) => String(t).replace(/\r\n/g, "\n");

/** A shared file's text as an app's copy of it (its first line's "// " joins the header) */
export const copyText = (file, text) => `// Copied from carto-dev-editor (src/shared/${file}). ${lf(text).replace(/^\/\/ ?/, "")}`;

/** Which shared file a copy is of (or null), and whether it matches text (the editor's) */
export function copyOf(copy) {
  const m = lf(copy).match(HEAD);
  return m ? m[1] : null;
}
export const matches = (copy, text) => lf(copy) === copyText(copyOf(copy), text);

// The project's .js files under dir (not node_modules), at most `limit`
function jsFiles(dir, out = [], limit = 2000) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (out.length >= limit) break;
    if (e.isDirectory()) { if (!SKIP.has(e.name) && !e.name.startsWith(".")) jsFiles(path.join(dir, e.name), out, limit); }
    else if (e.name.endsWith(".js")) out.push(path.join(dir, e.name));
  }
  return out;
}

/** The copies under root/src that are out of date: [{ file (project path), of (shared file) }] */
export function staleCopies(root, shared = SHARED) {
  const out = [];
  for (const f of jsFiles(path.join(root, "src"))) {
    let head;
    try {
      const fd = fs.openSync(f, "r");
      const buf = Buffer.alloc(120);
      fs.readSync(fd, buf, 0, 120, 0);
      fs.closeSync(fd);
      head = buf.toString("utf8");
    } catch { continue; }
    const of = copyOf(head);
    if (!of || !fs.existsSync(path.join(shared, of))) continue;
    if (!matches(fs.readFileSync(f, "utf8"), fs.readFileSync(path.join(shared, of), "utf8"))) {
      out.push({ file: path.relative(root, f).split(path.sep).join("/"), of });
    }
  }
  return out;
}

export function createSharedCopies({ root }) {
  return { "shared-stale": () => ({ stale: staleCopies(root) }) };
}
