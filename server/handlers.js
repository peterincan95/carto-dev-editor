// The dev server's side of the editor: applies a batch of staged edits to the
// source files. Independent of Vite, so another dev server could use it too.
//
// Edit kinds:
//   value   { kind: "value", file, path, value, remove?, expect? }
//           set (or, with remove, delete) a value in a JS module by path (see
//           js-source.js). With `expect`, the value in the file must still be
//           that, else the edit is refused: the file changed since the page
//           loaded it (someone else edited it), and saving would overwrite that.
//   css     { kind: "css", file, selector, occurrence, value, add?, remove?, expect? }
//           set a style rule's body (value) by selector and occurrence (see
//           css-source.js). add appends the rule if the file doesn't have it;
//           remove deletes it. expect works as above, for the body.
//
// Only files listed in the options can be written: `copy` and `config` files
// take value edits, `css` files take css edits (Style mode).
import fs from "node:fs";
import path from "node:path";
import { setValue, sameStrings, locate, evalLiteral, pathText, describeValues } from "./js-source.js";
import { setRule, readBody, sameBody } from "./css-source.js";

const changedError = (edit) => new Error(`${pathText(edit.path)} changed in the file since the page loaded it. Reload to pick up the change, then edit again.`);

export function createHandlers({ root, copy = [], config = [], css = [], onWrite = () => {} }) {
  const resolve = (f) => path.resolve(root, f);
  const rel = (abs) => path.relative(root, abs).replace(/\\/g, "/");
  const allowedIn = (list, file) => {
    const abs = path.normalize(resolve(file));
    return list.some((f) => path.normalize(resolve(f)) === abs) ? abs : null;
  };

  // Apply one edit to a file's text; returns the new text or throws
  function applyEdit(src, edit) {
    if (edit.kind === "value") {
      if (!Array.isArray(edit.path) || edit.path.length < 1) throw new Error("No path to set.");
      // Simple values and arrays of strings are compared (other objects and arrays aren't evaluated)
      if ("expect" in edit && (edit.expect === null || typeof edit.expect !== "object")) {
        const at = locate(src, edit.path);
        const present = at.missing === undefined;
        const now = present ? evalLiteral(src.slice(at.start, at.end)) : undefined;
        const comparable = !present || now !== undefined;   // not a literal (an expression): can't tell
        if (comparable && now !== edit.expect) {
          throw changedError(edit);
        }
      }
      const isList = Array.isArray(edit.expect) && edit.expect.every((s) => typeof s === "string");
      if (isList && !sameStrings(src, edit.path, edit.expect)) throw changedError(edit);
      return setValue(src, edit.path, edit.value, { remove: !!edit.remove, base: isList ? edit.expect : null });
    }
    if (edit.kind === "css") {
      if (typeof edit.selector !== "string" || !edit.selector.trim()) throw new Error("No selector.");
      if ("expect" in edit) {
        const now = readBody(src, edit.selector, edit.occurrence ?? 0);
        if (now == null ? edit.expect != null : edit.expect == null || !sameBody(now, edit.expect)) {
          throw new Error(`The rule "${edit.selector}" changed in the file since the page loaded it. Reload to pick up the change, then edit again.`);
        }
      }
      return setRule(src, { selector: edit.selector, occurrence: edit.occurrence ?? 0, body: edit.value ?? "", add: !!edit.add, remove: !!edit.remove });
    }
    throw new Error(`Unknown edit kind "${edit.kind}".`);
  }

  function fileFor(edit) {
    const list = edit.kind === "value" ? [...copy, ...config] : edit.kind === "css" ? css : [];
    const abs = allowedIn(list, edit.file);
    if (!abs) throw new Error(`${edit.file} isn't a file the editor may change (see the devEditor options in vite.config).`);
    return abs;
  }

  return {
    // { file, rules: [{ selector, occurrence }] } -> { rules: [{ body }] }, body null when not in the file
    "css-source"({ file, rules = [] }) {
      const abs = allowedIn(css, file);
      if (!abs) throw new Error(`${file} isn't a stylesheet the editor may change (see the devEditor options in vite.config).`);
      const src = fs.readFileSync(abs, "utf8");
      return { rules: rules.map(({ selector, occurrence }) => ({ body: readBody(src, selector, occurrence ?? 0) })) };
    },

    // { file } -> { comments: { "CONFIG.tracks.width": "px" }, sections: { "CONFIG.backgroundColor": "Scene" } }
    "config-info"({ file }) {
      const abs = allowedIn([...config, ...copy], file);
      if (!abs) throw new Error(`${file} isn't a config file the editor may change.`);
      return describeValues(fs.readFileSync(abs, "utf8"));
    },

    // { edits: [...] } -> { results: [{ ok, file?, error? }], files: [...] }
    // Edits are applied per file in order; a file is written once, with only the edits that worked.
    save({ edits = [] }) {
      const results = edits.map(() => null);
      const byFile = new Map();
      edits.forEach((edit, i) => {
        try {
          const abs = fileFor(edit);
          if (!byFile.has(abs)) byFile.set(abs, []);
          byFile.get(abs).push(i);
        } catch (err) {
          results[i] = { ok: false, error: err.message };
        }
      });
      const files = [];
      for (const [abs, indexes] of byFile) {
        let src;
        try {
          src = fs.readFileSync(abs, "utf8");
        } catch {
          for (const i of indexes) results[i] = { ok: false, error: `Couldn't read ${rel(abs)}.` };
          continue;
        }
        const before = src;
        for (const i of indexes) {
          try {
            src = applyEdit(src, edits[i]);
            results[i] = { ok: true, file: rel(abs) };
          } catch (err) {
            results[i] = { ok: false, file: rel(abs), error: err.message };
          }
        }
        if (src !== before) {
          onWrite(abs, src);
          fs.writeFileSync(abs, src, "utf8");
          files.push(rel(abs));
        }
      }
      return { results, files };
    },
  };
}
