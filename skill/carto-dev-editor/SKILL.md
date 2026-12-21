---
name: carto-dev-editor
description: Set up and grow the user's in-app dev editor, carto-dev-editor (a Vite plugin with Copy, Style, Symbology, Global settings and Performance modes, at C:\Users\pet14110\ClaudeProjects\carto-dev-editor). Use it when starting any new interactive web app or map, when adding a feature, layer, setting or piece of UI copy to an app whose package.json lists carto-dev-editor, and when changing carto-dev-editor itself. Don't add the editor to an existing project unless the user asks.
---

# carto-dev-editor

An overlay on the Vite dev server that lets the user edit an app's copy, CSS,
map symbology and settings in the page and save them back to source. It only
works if the app is built the way it expects, so the wiring happens as the
app is built, not afterwards.

The package's README is the reference for every API named here:
`C:\Users\pet14110\ClaudeProjects\carto-dev-editor\README.md` ("Add it to a
project", "What the app needs to do"). Each mode's file in `src/modes/` opens
with its registration format. Read those rather than guessing a shape.

Pick the job:

| Job | When | Read |
|---|---|---|
| Set up | A new interactive web app (map, chart, tool), before its first feature | [references/setup.md](references/setup.md) |
| Wire a feature | Adding a layer, setting, control or copy to an app that has the editor | [references/features.md](references/features.md) |
| Grow the editor | Changing carto-dev-editor itself: a mode, a control, a field type, a fix | [references/editor-development.md](references/editor-development.md) |
| Audit | The user asks whether an app's wiring is current | [references/features.md](references/features.md), its checklist |

## Rules that hold for every job

- **New projects only.** Add the editor to every new interactive web app
  without asking. Never add it to an existing project unless the user asks.
- **One linked copy.** `npm install -D <relative path to carto-dev-editor>`.
  Never copy the package into a project, never publish it, never edit a
  project's `node_modules/carto-dev-editor`.
- **Dev only.** The plugin loads on `serve` only, and the runtime
  registration sits behind `import.meta.env.DEV`, so builds never need
  the package, CI included (setup.md).
- **The user writes the copy.** Strings live in the copy module. Short labels
  with one obvious name you fill in; descriptions, intros, help and
  notices are Lorem ipsum of the real length until the user writes them.
- **The look lives in config.** Colours, sizes, opacities, ramps, timings and
  camera values go in the config module with a comment giving the unit, read
  when drawing, and applied again by one `refresh()`.
- **Data layers go in Symbology, not Global settings.** Anything about how a
  data layer looks (its colour, ramp, range, scale, size, width, opacity,
  outline, symbol, classes, breaks) lives in that layer's own config object,
  registered as a Symbology layer, even when the layer has a single level and
  no classes. A basemap the app draws from config (land, sea, coast,
  graticule, terrain) goes in the registration's `basemap` list. Global
  settings is for what belongs to no one layer: an ArcGIS basemap id,
  lighting, fog, camera, animation, the page. When unsure, it's Symbology.
  Registered layers drop out of Global settings by themselves.
- **Layered symbols by default.** Every Symbology layer, of every geometry,
  gets a `symbol` prop at each level, the plugin's `icons` file, and drawing
  that honours it (markers, stacked and dashed strokes, fills and hatches),
  so the symbol builder and icon libraries work from the first version. The
  plain look stays the fallback. Not only when the user asks (features.md).
- **Name the main settings.** Each feature adds the few values that change its
  look most to `main` in the settings registration; the rest stay a + away.
- **Spare UI text.** Labels only, in the app's dev UI and in the editor:
  no explanatory notes.
