// Vite plugin for the editor. Dev server only: it never runs in `vite build`,
// so nothing of the editor reaches the published site.
//
//   import devEditor from "carto-dev-editor/vite";
//   plugins: [devEditor({
//     copy:   ["src/strings.js"],   // modules holding the app's copy (Copy mode)
//     css:    ["src/style.css"],    // stylesheets Style mode may edit
//     config: ["src/config.js"],    // modules whose values Symbology and Global settings may set
//     fonts:  { dir: "src/fonts", sheet: "src/fonts.css" },   // optional: where installed Google Fonts go (these are the defaults)
//     claude: { model: "sonnet" },  // optional: options for the AI requests (command, model, effort)
//     icons:  "src/icons.js",       // optional: where icons used by symbols are copied (Symbology's symbol editor)
//     effects: "src/symbol-effects.js",  // optional: where effects made with "Create new effect" are kept
//   })]
//
// It does four things:
// - before the app starts, has the config modules record which values the
//   app reads (src/track.js), so Global settings shows only what this page uses;
// - injects the editor into every page the dev server serves, with the copy
//   and config modules already loaded (the same module instances the app uses, so edits
//   show in the app's own objects too);
// - answers POST /__dev-editor/save, which writes the session's edits into the
//   files above and no others (handlers.js);
// - answers the AI requests (Style mode's prompt, Copy mode's Proofread) by
//   running Claude Code headless (ai.js, claude.js); they only return
//   suggestions, which the editor stages like any other edit;
// - keeps the project's editor preferences in .dev-editor.json (prefs.js);
// - keeps a file it just wrote from reloading the page: the editor has already
//   applied the change live, and a reload would lose the map view. A change
//   made by anyone else (an editor, Claude) still reloads as usual.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHandlers } from "./handlers.js";
import { createFonts } from "./fonts.js";
import { createClaude } from "./claude.js";
import { createAi } from "./ai.js";
import { createPrefs } from "./prefs.js";
import { createIcons } from "./icons.js";
import { createEffects } from "./effects.js";
import { createSharedCopies } from "./shared-copies.js";

const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const VIRTUAL = "virtual:carto-dev-editor";
const TRACK = "virtual:carto-dev-editor-track";
const ROUTE = "/__dev-editor/";
const slash = (p) => p.replace(/\\/g, "/");

export default function devEditor(options = {}) {
  const opts = { copy: [], css: [], config: [], ...options };
  let root = process.cwd();
  // absolute file -> texts we wrote in the last few seconds
  const recent = new Map();

  function remember(abs, text) {
    const key = path.normalize(abs);
    if (!recent.has(key)) recent.set(key, new Set());
    const texts = recent.get(key);
    texts.add(text);
    setTimeout(() => {
      texts.delete(text);
      if (!texts.size && recent.get(key) === texts) recent.delete(key);
    }, 5000);
  }
  const ours = async (file, read) => {
    const texts = recent.get(path.normalize(file));
    return texts ? texts.has(await read()) : false;
  };

  return {
    name: "carto-dev-editor",
    apply: "serve",

    // Linked from outside the project: let the dev server serve the editor's files
    config(config) {
      const projectRoot = path.resolve(config.root ?? process.cwd());
      return { server: { fs: { allow: [projectRoot, PKG] } } };
    },
    configResolved(config) { root = config.root; },

    resolveId(id) {
      for (const v of [VIRTUAL, TRACK]) if (id === v || id === `/@id/${v}`) return `\0${v}`;
      return null;
    },
    load(id) {
      const mods = (list, prefix) => list.map((f, i) => ({ f: slash(f), name: `${prefix}${i}` }));
      const imp = ({ f, name }) => `import * as ${name} from ${JSON.stringify(`/${f.replace(/^\.?\//, "")}`)};`;
      if (id === `\0${TRACK}`) {
        const config = mods(opts.config, "config");
        return [
          `import { startProbe } from ${JSON.stringify(slash(path.join(PKG, "src/perf-probe.js")))};`,
          "startProbe();",
          `import { trackConfig } from ${JSON.stringify(slash(path.join(PKG, "src/track.js")))};`,
          ...config.map(imp),
          `trackConfig([${config.map(({ f, name }) => `{ file: ${JSON.stringify(f)}, module: ${name} }`).join(", ")}]);`,
        ].join("\n");
      }
      if (id !== `\0${VIRTUAL}`) return null;
      const copy = mods(opts.copy, "copy");
      const config = mods(opts.config, "config");
      const list = (items) => `[${items.map(({ f, name }) => `{ file: ${JSON.stringify(f)}, module: ${name} }`).join(", ")}]`;
      return [
        `import { startEditor } from ${JSON.stringify(slash(path.join(PKG, "src/index.js")))};`,
        ...[...copy, ...config].map(imp),
        ...(opts.icons ? [imp({ f: slash(opts.icons), name: "icons" })] : []),
        ...(opts.effects ? [imp({ f: slash(opts.effects), name: "effects" })] : []),
        "startEditor({",
        `  copy: ${list(copy)},`,
        `  config: ${list(config)},`,
        `  css: ${JSON.stringify(opts.css.map(slash))},`,
        ...(opts.icons ? [`  icons: { file: ${JSON.stringify(slash(opts.icons))}, module: icons },`] : []),
        ...(opts.effects ? [`  effects: { file: ${JSON.stringify(slash(opts.effects))}, module: effects },`] : []),
        "});",
      ].join("\n");
    },
    transformIndexHtml() {
      return [
        // First of all scripts, so it runs before the app (module scripts run in document order)
        { tag: "script", attrs: { type: "module", src: `/@id/${TRACK}` }, injectTo: "head-prepend" },
        { tag: "script", attrs: { type: "module", src: `/@id/${VIRTUAL}` }, injectTo: "body" },
      ];
    },

    configureServer(server) {
      const handlers = createHandlers({ root, ...opts, onWrite: remember });
      // Google Fonts, self-hosted (Style mode's font picker)
      const fonts = createFonts({ root, css: opts.css, ...(opts.fonts ?? {}), onWrite: remember });
      handlers["fonts-list"] = () => fonts.list();
      handlers["fonts-installed"] = () => fonts.installed();
      handlers["fonts-install"] = (body) => fonts.install(body);
      Object.assign(handlers, createPrefs({ root }));
      Object.assign(handlers, createSharedCopies({ root }));
      let icons = null;
      if (opts.icons) {
        icons = createIcons({ root, file: opts.icons, onWrite: remember });
        icons.ensureModule();
        Object.assign(handlers, icons);
      }
      let effects = null;
      if (opts.effects) {
        effects = createEffects({ root, file: opts.effects, onWrite: remember });
        effects.ensureModule();
        Object.assign(handlers, effects);
      }
      Object.assign(handlers, createAi({ claude: createClaude({ root, ...(opts.claude ?? {}) }), css: opts.css, root, icons, effects }));
      server.middlewares.use(ROUTE, (req, res) => {
        const name = req.url.replace(/^\//, "").split("?")[0];
        const send = (status, data) => {
          res.statusCode = status;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify(data));
        };
        if (req.method !== "POST" || !handlers[name]) return send(404, { error: "Unknown editor request." });
        let raw = "";
        // The page gave up on the request (Cancel, closed): stop its work (an AI request's process)
        const aborter = new AbortController();
        res.on("close", () => { if (!res.writableEnded) aborter.abort(); });
        req.on("data", (c) => { raw += c; });
        req.on("end", async () => {
          try {
            send(200, await handlers[name](JSON.parse(raw || "{}"), { signal: aborter.signal }));
          } catch (err) {
            send(400, { error: err.message });
          }
        });
      });
    },

    // Vite 6+: the per-environment hook; older Vite: handleHotUpdate
    async hotUpdate({ file, read }) {
      if (await ours(file, read)) return [];
      return undefined;
    },
    async handleHotUpdate({ file, read }) {
      if (await ours(file, read)) return [];
      return undefined;
    },
  };
}
