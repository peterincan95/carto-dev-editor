// The project's editor preferences, kept in .dev-editor.json at its root (so
// they're in the project, shared across browsers, and Claude can read them).
// Today: which Global settings are shown beyond the app's main ones.
//
//   { "settings": { "added": ["CONFIG.fogColor"], "hidden": ["CONFIG.zoom"] } }
//
// Written at once (they're a view choice, not an edit to stage).
import fs from "node:fs/promises";
import path from "node:path";

export const PREFS_FILE = ".dev-editor.json";

const paths = (v) => (Array.isArray(v) ? [...new Set(v.filter((p) => typeof p === "string" && p.length < 300))].sort() : []);

export function createPrefs({ root }) {
  const file = path.join(root, PREFS_FILE);
  async function read() {
    try { return JSON.parse(await fs.readFile(file, "utf8")); } catch { return {}; }
  }
  return {
    "prefs-get": () => read(),
    // { settings: { added, hidden } }: replaces those lists, keeps anything else in the file
    "prefs-set": async (body) => {
      const prefs = await read();
      if (body.settings) prefs.settings = { added: paths(body.settings.added), hidden: paths(body.settings.hidden) };
      await fs.writeFile(file, `${JSON.stringify(prefs, null, 2)}\n`);
      return prefs;
    },
  };
}
