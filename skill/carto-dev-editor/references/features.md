# Wire a feature

Do this as part of building each feature in an app that has the editor, not as
a later pass. Formats are in the README ("What the app needs to do") and at
the top of each file in `carto-dev-editor/src/modes/`.

## Symbology or Global settings?

Decide this first for every value a feature adds, and err towards Symbology:

| Symbology (a layer entry) | Global settings |
|---|---|
| Anything that changes how one data layer draws: colour, colour ramp and its range and scale, size, line width, opacity, outline, layered symbol, class colours and breaks, height or extrusion driven by the data, the layer's own blend or glow. A basemap the app draws itself (land and sea, coastlines, graticule, terrain): entries in the registration's `basemap` list | What belongs to no one layer: an ArcGIS basemap id, lighting, fog, camera and start view, animation speed and timing, page and UI settings, data paths and budgets (usually hidden) |

- A layer with no classes is still a Symbology layer: one level, its props in
  `own`. A continuous layer (points on a ramp, a heat surface, a raster)
  especially.
- Keep each layer's values together in its own config object
  (`CONFIG.parcels = { colormap, rampMin, rampMax, scale, size, opacity }`),
  not as loose top-level keys (`parcelColormap`, `parcelSize`): Symbology
  edits a layer through its object, and Global settings leaves out every
  value inside a registered layer's object, so nothing shows twice.
- A value that seems global but is about one layer (the glow of the commute
  lines, the point size of the parcels) is the layer's.
- When the app fills a level's missing value from elsewhere (lines in their
  nationality's point colour), give the layer a `fallback` for that prop
  (`{ color: { from: label, get: (obj) => ... } }`) sharing one function with
  the drawing code, so the list's swatches match the map.
- Global settings `main` lists only global values; a layer's key values show
  in its Symbology panel.

## Every feature

1. **Copy.** Every new piece of UI text goes in `src/strings.js` (short labels
   filled in, descriptive text as Lorem ipsum). Static elements get
   `data-copy`; text built in JS reads STRINGS when it's built.
   A bulleted or numbered list is an array of strings, one `<li>` each, so
   Copy mode edits it as one list.
   Data inside copy is a `{name}` placeholder ("Under {max}%"), filled in when
   shown, never strings joined in code: Copy mode locks only the data.
2. **Look.** Every colour, size, opacity, width, ramp, duration and angle it
   uses goes in `src/config.js`, with a unit comment, read when drawing.
   No look values hard-coded in the drawing code.
3. **Refresh.** `refresh()` applies them again: a changed value shows without
   a reload. It runs on every step of a drag: redraw only what changed, in
   place, so nothing flickers (no new layers, images or elements). To know
   what changed, compare with what each layer was built with, recorded as it's
   built (before any `await`): the editor restores unsaved edits while the
   page loads and then calls `refresh()` once.
4. **Main settings.** For a global feature, add the one to three values that change its look most
   to `main` in the settings registration (a fog feature: its density, not its
   near and far clip). If the user has already put that value away with −,
   leave it out (their choices are in `.dev-editor.json`).
5. **CSS.** New UI is styled in the editable stylesheet, using the `:root`
   tokens, not inline styles, so Style mode can reach it.
6. **Check it** on the dev server: change one of its values in Global
   settings, or its text in Copy mode, and see it update.

## A map layer

- Every data layer gets a Symbology entry, from its first version, whether
  or not it has classes.
- Give it an object in CONFIG; discrete classes are an array of objects with
  an `id` (`classes: [{ id: "base", color: "#ee5253" }]`), labels from
  STRINGS by id.
- Make the layer one thing to show and hide: an ArcGIS `layer`, or
  `visible: { get, set }` on its entry (a group in three.js). The layer list's
  eye and solo buttons use it. For its classes: an ArcGIS `nodeFor` that finds
  a class from the renderer's field alone, or `setVisible(obj, on)` on the
  deepest `children` level.
- Add a `symbology` layer entry: `id`, `label` (from STRINGS), `geometry`,
  `node`, `props` with types and ranges, `own` at each level, `children` for
  each level down. ArcGIS: `layer` and `nodeFor(attrs)` for hit-testing.
  WebGL: a `pick(event)` that returns `{ layer, node }`.
- Work out each drawn property with `effective([layer, group, cls], prop)`
  from the copied `resolve.js`, so inherit, override and derive work.
- Classes defined by value ranges: a `breaks` prop on the level above them
  (`{ type: "breaks", min, max, step, unit }` in its `own`), never `min` and
  `max` listed on each class, so the classes can't drift apart and leave
  values unrepresented. Build class labels from the ranges with a template in
  the copy module.
- Continuous data: `colormap` / `reverseColormap` / `rampMin` / `rampMax` /
  `scale` in its config, drawn with the copied `ramp.js`. The scale prop is
  `{ type: "scale" }`, so it offers a custom curve; pass the whole config
  object to `position()` / `rampStops()` so the `curve` key goes along.
  `colormap` may hold a custom gradient (its stops) instead of an id: always
  pass it to the `ramp.js` functions, never look it up in `COLORMAPS`.
- Layered symbols, on every layer by default (not on request): a `symbol`
  prop (with `replaces`) in the layer's props and in `own` at every level,
  the plugin's `icons` option with an `icons.js` exporting `ICONS = {}`, and
  the copied `symbol.js`: `toCIM` for ArcGIS; for WebGL, `drawMarkers` into a
  sprite (one per class, in an atlas), `strokeLayers` drawn as stacked passes
  with dashes, and a symbol's fills and hatches (`fillPolygon` into a texture,
  or the same in a shader). Keep the simple symbol as the fallback when a
  level has none. A renderer that can't draw a symbol yet must be extended
  before the layer ships: a `symbol` prop with no effect on the map is worse
  than none. `samples/webgl` (three.js) and `samples/world` (raw WebGL2) are
  worked examples.
- Symbol effects, with layered symbols: the plugin's `effects` option with a
  `symbol-effects.js` exporting `EFFECTS = {}`, the copied `effects.js`, and
  `registerEffects(EFFECTS)` once at startup. ArcGIS and canvas drawing get
  them from `toCIM` / `drawMarkers` / `fillPolygon`; a renderer of its own
  must draw what `strokeLayers()` and `fillLayers()` return: each stroke's
  `offsetX`/`offsetY`, `wave` and (polygon outlines) `grow`, each fill's
  `offsetX`/`offsetY`, `donut`, `grow` and `gradient`, in screen px
  (`WAVE_GLSL` or `displaceLine()` for waves, `growRing()` for outlines,
  `gradientGeometry()` for gradients; `fillPolygon` needs `bounds` for them).
  When the user asks for an effect, add it to the symbol's `effects` in config
  (built-in types: `shadow`, `halo`, `glow`, `rings`, `stack`, `wave`,
  `sketch`, `donut`, `waterlines`, `cutout`); for a new look, use Create new
  effect or write a type from the primitives in `symbol-effects.js`. Only a look the primitives
  can't make gets a code type (`expand()`) and renderer work.
- The legend draws from the same resolved values (`toSVG` for symbols), so it
  follows edits.

## Labels

- Every kind of label the map draws (place names, feature names) is a label
  class: a config object under `CONFIG.labels` (`CONFIG.labels.places`),
  with `classes` nested in it when labels differ by class (ids matching the
  layer's classes), registered in the Symbology registration's `labels` list.
  No label look in a layer's own object (`labelColor`, `labelSize`): it goes
  in the label class.
- Keys (format at the top of `src/shared/labels.js`, copied beside
  `resolve.js`): `font`, `fontWeight`, `fontSize`, `color`, `letterSpacing`,
  `placement`, `zoomRange`, `effects` (halo, drop shadow). Symbology gives
  them their fields; list only the app's own extras in `props` (a `gap`).
- Draw with `labelStyle(chain)`, `inZoomRange`, `placeLabel` and `drawLabel`
  on a 2D canvas over the map, `loadLabelFont(style, redraw)` first; keep
  the drawn boxes for collisions and for `pick` (a label click returns its
  label class).
- ArcGIS: ArcGIS draws the labels. Set the layer's `labelingInfo` to
  `toLabelClass(labelStyle([top, cls]), { expression, where, scene })` per
  class (`where` picks the class's features), again in `refresh()`, and
  spread `arcgisLabelEntry({ scene })` into the entry: it narrows the fields
  to what ArcGIS draws. Hiding a class drops its label class
  (`samples/arcgis/src/symbology.js`).

## Performance

A feature that renders a lot (thousands of features, a big texture, a custom
pass) adds a line to the `performance` stats: its count, or its time.

## Audit checklist

For "is this app's wiring current?" Report first; change nothing unless the
user asks.

- [ ] devDependency is `file:../carto-dev-editor` and resolves (a link in
      `node_modules`, not a copy).
- [ ] The plugin loads only on `serve`; `copy`, `css` and `config` list files
      that exist; `icons` and `effects` are set, every Symbology layer has a
      `symbol` prop that the renderer draws, and its effects show on the map.
- [ ] Registration is behind `import.meta.env.DEV` and uses only
      `symbology`, `settings` and `performance` (an older `"config"` or
      `"map"` key is read by nothing).
- [ ] `settings` has a `refresh` and a `main` list.
- [ ] Ranged classes use a `breaks` prop on the level above, not `min` and
      `max` on each class.
- [ ] Labels are label classes under `CONFIG.labels`, registered in
      `labels` and drawn with the copied `labels.js`.
- [ ] Every data layer is registered in `symbology`, with its look in its own
      config object; no data-layer values (colours, ramps, sizes, widths,
      opacities of one layer) left in Global settings or in loose top-level
      config keys.
- [ ] Copied shared files match the current `src/shared/` versions (the
      editor's toolbar shows a warning naming any that don't).
- [ ] UI text is in the copy module, read at render time; no stray literals in
      markup or components.
- [ ] Look values are in config with unit comments; none hard-coded in drawing.
- [ ] A production build contains no `carto-dev-editor`.
