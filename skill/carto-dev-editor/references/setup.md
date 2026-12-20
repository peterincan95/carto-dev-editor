# Set up a new app

Do this when the app is scaffolded, before its first feature. The user's
CLAUDE.md asks for an outline and questions before any code in a new project:
mention the editor in the outline, but don't ask whether to include it.

## 1. Link the package

From the project folder (most projects sit beside it in `ClaudeProjects`):

```powershell
npm install -D ../carto-dev-editor
```

This writes `"carto-dev-editor": "file:../carto-dev-editor"` to
devDependencies. Run `npm install` in carto-dev-editor itself only if it
has never been installed (it has no dependencies of its own).

## 2. The Vite plugin, on the dev server only

```js
// vite.config.js
import { defineConfig } from "vite";

export default defineConfig(async ({ command }) => ({
  server: { port: 51xx },   // pick a free port: other projects use 5181–5197
  // The dev editor is a linked local package, loaded only by the dev server,
  // so builds (and CI, which doesn't have it) never need it.
  plugins: [
    ...(command === "serve"
      ? [(await import("carto-dev-editor/vite")).default({
          copy: ["src/strings.js"],
          css: ["src/style.css"],
          config: ["src/config.js"],
          icons: "src/icons.js",   // layered symbols' icons (always: every layer gets a symbol prop)
          effects: "src/symbol-effects.js",   // effect types made in the editor (with layered symbols)
        })]
      : []),
  ],
}));
```

React and TypeScript apps: the same, with `react()` first and
`// @ts-ignore` above the dynamic import (the package has no types).

## 3. The three modules

- **`src/strings.js`**: `export const STRINGS = { ... }`, every piece of UI
  text, nested by where it shows (`legend.title`, `controls.reset`). Fill in
  short obvious labels; give descriptive text as Lorem ipsum of about the
  real length, under a `// Placeholders: lorem ipsum until the copy is written`
  comment. The app's title and other project-specific names are the user's
  too. Read strings at render time; mark `data-copy="legend.title"` on static
  elements and fill them from STRINGS in one `applyStrings()`.
- **`src/config.js`**: `export const CONFIG = { ... }`, everything that
  shapes the look: grouped under short comment lines (`// Lighting`), one
  value per line, each with a comment giving its unit or range
  (`// px`, `// 0–1`, `// "sun or virtual"`). Global settings builds its
  controls from those comments, and its groups from the objects: nest
  variants of one thing (`CONFIG.film.kodak`, `CONFIG.film.vhs`) in one
  object so they show as subgroups of it, and name related values after the
  main one (`bloom`, `bloomThreshold`) so they fold together. Layers get one object each
  (`CONFIG.parcels`), with class arrays inside for discrete classes. A layer's
  look values go in its object, never as loose top-level keys: they're edited
  in Symbology, not Global settings (features.md).
- **`src/style.css`**: the app's stylesheet, with its palette and tokens as
  custom properties on `:root`, so Style mode and Ask Claude can reuse them.

## 4. Draw from config, redraw in one place

Read CONFIG and STRINGS where drawing happens, not into copies at load. One
`refresh()` re-applies strings, rebuilds styles and renderers, and requests a
frame. The editor calls it after every change. While a mode is on,
`document.body.dataset.devEditorMode` is set: ignore the app's own map clicks
and hovers then.

## 5. Register, dev only

```js
if (import.meta.env.DEV) {
  import("carto-dev-editor").then(({ editor }) => {
    editor.register("settings", { refresh, main: ["CONFIG.someKeyValue"] });
    editor.register("symbology", { refresh, layers: [/* one entry per data layer */] });   // whenever it draws data
    editor.register("performance", { stats: () => ({ /* label: value */ }) });       // when it renders a lot
  });
}
```

Only these three keys are read. Each format is at the top of its file in
`carto-dev-editor/src/modes/`. In React, register in a `useEffect` that
returns the function `register` gives back.

## 6. Shared helpers, copied in

The app copies what it draws with from `carto-dev-editor/src/shared/`, so
builds never depend on the editor. Keep the first-line comment saying where
each came from:

| File | When |
|---|---|
| `resolve.js` | a symbol hierarchy (layer → group → class) |
| `ramp.js`, `colormaps.js` | continuous colour ramps |
| `symbol.js`, `effects.js` | layered symbols and their effects (`registerEffects(EFFECTS)` at startup) |
| `rich.js` | strings that hold rich text |

## 7. CI and the project's CLAUDE.md

CI (GitHub Pages) has no carto-dev-editor folder. Plain `npm ci` still works:
the lockfile records the package as a link, and npm makes it without checking
the target (LAParcels and LODES-Explorer deploy this way). What matters is
that nothing a build loads imports it: the plugin is behind `serve`, the
registration behind `import.meta.env.DEV`. Some projects also drop it before
installing, which is fine too:

```yaml
      - name: Install
        run: |
          npm pkg delete devDependencies.carto-dev-editor
          npm install --no-audit --no-fund
```

Add a line to the project's CLAUDE.md or README: look settings live in
`src/config.js`, UI text in `src/strings.js`, and the dev editor is
dev-server only.

## 8. Check it

Start the dev server with `preview_start`. The toolbar should show; Copy
mode should outline the text; Global settings should list the config. With
layers registered, Symbology appears too. Build once (`npm run build`) and
check that the output has no `carto-dev-editor` in it.
