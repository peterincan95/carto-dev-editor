// The project's effects module: effect types made with "Create new effect"
// or duplicated from a built-in one (Symbology's Effects section), kept in the file the plugin's `effects` option
// names (e.g. src/symbol-effects.js) so the built app has them:
//
//   export const EFFECTS = {
//     "custom/ripple": { "label": "Ripple", "geometry": ["line"], "params": { ... }, "main": [...], "ops": [...] },
//   };
//
// The app passes it to registerEffects() (src/shared/effects.js) once at
// startup. Every type is checked (checkEffectType) before it's written.
// Types written as code live in a module of the app's own, registered beside it.
import fs from "node:fs";
import path from "node:path";
import { checkEffectType } from "../src/shared/effects.js";

const HEADER = `// Symbol effects this app's symbols use, made in the dev editor
// (carto-dev-editor: "Create new effect", or a built-in one duplicated to the
// project). Each is built from the primitives in effects.js.
`;
const ID = /^custom\/[a-z][a-z0-9-]{0,40}$/;

export function readEffectsModule(text) {
  const m = String(text ?? "").match(/export const EFFECTS = (\{[\s\S]*\});/);
  if (!m) return {};
  try { return JSON.parse(m[1]); } catch { return {}; }
}
export function writeEffectsModule(effects) {
  const ids = Object.keys(effects).sort();
  const body = ids.map((id) => `  ${JSON.stringify(id)}: ${JSON.stringify(effects[id])}`).join(",\n");
  return `${HEADER}export const EFFECTS = {${ids.length ? `\n${body}\n` : ""}};\n`;
}

export function createEffects({ root, file = "src/symbol-effects.js", onWrite = () => {} }) {
  const moduleFile = path.resolve(root, file);
  const readModule = () => { try { return readEffectsModule(fs.readFileSync(moduleFile, "utf8")); } catch { return {}; } };
  function writeModule(effects) {
    const text = writeEffectsModule(effects);
    fs.mkdirSync(path.dirname(moduleFile), { recursive: true });
    onWrite(moduleFile, text);
    fs.writeFileSync(moduleFile, text);
  }
  return {
    /** Create an empty effects module if there isn't one, so the app can import it */
    ensureModule() {
      if (!fs.existsSync(moduleFile)) writeModule({});
    },
    "effects-module": () => readModule(),
    // Keep a new type in the project: { id, type }
    "effects-add": ({ id, type }) => {
      if (!ID.test(id ?? "")) throw new Error(`"${id}" isn't an id for a new effect.`);
      const { type: checked, problems } = checkEffectType(type);
      if (!checked) throw new Error(`The effect can't be used: ${problems.join(" ")}`);
      const mod = readModule();
      mod[id] = checked;
      writeModule(mod);
      return { effects: mod };
    },
  };
}
