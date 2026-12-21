# carto-dev-editor

An in-app editor for web map projects. While the app runs on the Vite dev server, a toolbar lets you edit the app's copy, CSS, map symbology and global settings on the page, and watch its performance. Edits show live and are staged for the session. **Save** (or Ctrl+S) writes them into the source files. Nothing of the editor reaches a production build.

Status: all roadmap phases done (Copy, Style, Symbology, Global settings and Performance modes, for WebGL and ArcGIS maps; layered symbols; Claude in the editor; the skill). See [Roadmap](#roadmap).

## Add it to a project

The package is one local copy, linked from each project, so fixes reach every project.

Claude Code does this through the `carto-dev-editor` skill (`skill/carto-dev-editor/`): setting up a new app, wiring each feature as it's built, auditing an app's wiring, and changing the editor itself. Link it into your skills once (PowerShell):

```powershell
New-Item -ItemType Junction -Path "$env:USERPROFILE\.claude\skills\carto-dev-editor" -Target "$PWD\skill\carto-dev-editor"
```

```powershell
npm install -D ../carto-dev-editor
```

```js
// vite.config.js
import devEditor from "carto-dev-editor/vite";

export default defineConfig({
  plugins: [
    devEditor({
      copy: ["src/strings.js"],   // modules holding the app's copy
      css: ["src/style.css"],     // stylesheets Style mode may edit
      config: ["src/config.js"],  // modules whose values Symbology and Global settings may set
      // fonts: { dir: "src/fonts", sheet: "src/fonts.css" },   // where installed Google Fonts go (these are the defaults)
      // claude: { model: "sonnet", effort: "low" },   // options for the AI requests (default: Claude Code's own settings)
      // icons: "src/icons.js",   // where the symbol editor copies the icons symbols use (ArcGIS layered symbols)
      // effects: "src/symbol-effects.js",   // where effects made with Create new effect are kept
    }),
  ],
});
```

That's all Copy, Style and Global settings need. The AI features (Ask Claude in Style, Symbology and Global settings, Proofread in Copy mode) also need Claude Code installed and signed in on the machine (see [Claude in the editor](#claude-in-the-editor)). Symbology needs the app to describe its layers (below). The plugin injects the editor into every page the dev server serves. The editor can only write to the files listed here, plus the fonts folder and stylesheet when you install a Google Font.

### What the app needs to do

- **Keep copy in the copy modules** as string values in exported objects (`export const STRINGS = { ... }`). Read them at render time (`STRINGS.legend.title`) rather than copying them into other variables at load, so edits show in text the app builds later.
- **Render longer copy as rich text.** Copy `src/shared/rich.js` into the app, mark the element `data-rich`, and show the string with `setRich(el, value)` (it keeps only the allowed tags). Copy mode then gives that string the rich editor. Put strings that may hold paragraphs or lists in a block element (a `div`, not a `p`).
- **Put data into copy with `{name}` placeholders** (`first: "Under {max}%"`), filled in when the text is shown, rather than joining strings in code: the words around the data can then be edited. A value may be drawn in an element of its own (`<b>12</b> jobs`). A string needs some words besides its data to be recognised on the page.
- **Keep a list's copy in an array of strings** (`steps: ["...", "..."]`), one `<li>` per string. Copy mode then edits it as one list, with any number of items. Don't give each item its own key or rely on the number of items.
- **Ignore its own map clicks and hovers while a mode is on**: `document.body.dataset.devEditorMode` is set then (e.g. `"copy"`).
- **Keep its look in the config modules**, read when drawing, and redraw in one function (`refresh`), so the editor can change a value and call it. It's called many times a second while a slider or gradient stop is dragged, so redraw only the layers whose look changed (compare with what each layer was built with, recorded when it's built: the editor brings back unsaved edits as the page loads, possibly while the app awaits its view, and then calls `refresh` once), and change what's drawn in place: swapping a layer, image or texture for a new one shows a gap until it has loaded (flicker). For an ArcGIS `MediaLayer` raster, repaint the element's own canvas, then set its `animationOptions`, which makes ArcGIS take the picture again in the same frame (`samples/arcgis/src/main.js`).
- **Draw symbol hierarchies with the resolver.** Copy `src/shared/resolve.js` into the app (it has no dependencies, so builds never depend on the editor) and work out each property with `effective([layer, group, cls], "color", { color: "lighten" })`.
- **Draw layered symbols, on every layer.** Set the plugin's `icons` option, copy `src/shared/symbol.js` into the app, and give each layer entry a prop of type `symbol` (listed in `own` at each level, like any prop). Without it, Symbology has no symbol builder or icon libraries for that layer. Keep the simple symbol as the fallback for levels with no symbol, and show symbols in a legend with `toSVG(...)`. `samples/world/src/renderer.js` does all three geometries in raw WebGL2: a sprite atlas for markers, one pass per stroke with dashes, fills and hatches in the fill shader.
  - *ArcGIS:* draw a class with `toCIM(effective(chain, "symbol"), { color, size, opacity, icons: ICONS })`, importing `ICONS` from the icons module.
  - *WebGL:* paint point symbols into a sprite with `drawMarkers(ctx, symbol, { color, size, icons })` (`markerExtent()` gives its size), polygon fills and hatches into a texture with `fillPolygon(ctx, path, symbol, { color })`, and draw `strokeLayers(symbol, { color })` as stacked lines, bottom first. `samples/webgl/src/main.js` does all three.
- **Draw symbol effects.** Copy `src/shared/effects.js` beside `symbol.js` (it imports it), set the plugin's `effects` option (`"src/symbol-effects.js"`), and register that module once at startup: `registerEffects(EFFECTS)`. ArcGIS and canvas drawing need nothing more: `toCIM`, `toSVG`, `drawMarkers` and `fillPolygon` apply effects themselves (shadows, waves, donuts and growth as CIM geometric effects; a soft donut as stacked bands). Markers that grow (halos, glows, rings) and line strokes that widen come out of `drawMarkers()` and `strokeLayers()` as bigger markers and wider strokes, so a renderer needs nothing for them. A renderer of its own draws what `strokeLayers()` and `fillLayers()` leave to it:
  - a stroke's `offsetX` / `offsetY` (screen px, up is +: shadows), `wave` (`{ amplitude, period, seed, shape }`, screen px along the line: `WAVE_GLSL` in a shader, or `displaceLine()` on the CPU) and, on a polygon's outline, `grow` (px to move it outward: water lines, halos; `growRing()`, or `displaceLine()` with the stroke's `fx`);
  - a fill's `offsetX` / `offsetY`, `donut` (`{ width, softness }`: only a band that wide inside the outline, fading inward over `softness` of it; the paler inside is a fill of its own) and `grow` (px it spreads beyond the outline: halos and glows).
  `samples/world/src/renderer.js` does moves, waves and donuts in WebGL2 (waves cut each segment into pieces in the vertex shader; donuts read a distance field drawn from the country edges), but not a polygon's growth: its country edges are shared borders, with no outside to grow to. `samples/webgl/src/main.js` moves its three.js lines on the CPU, outlines grown included.
- **Draw gradient fills.** A fill layer may have a `gradient` (format at the top of `src/shared/symbol.js`). `toCIM`, `toSVG` and `fillPolygon` draw it; give `fillPolygon` the polygon's box in canvas px (`{ bounds: [x0, y0, x1, y1] }`), which the gradient spans. A renderer of its own reads `fillLayers()`'s `gradient` (its stops worked out from the class colour) and places it with `gradientGeometry(gradient, box)`. The world sample draws gradient fills as their layer colour.
- **Keep the copied files current.** Apps' copies of `src/shared/` files start with `// Copied from carto-dev-editor (src/shared/<file>). `; the editor checks them against its own when it starts and shows a warning on the toolbar, naming the copies that are out of date. Copy the editor's file over them (keeping that first line). `node scripts/sync-shared.mjs` does it for the samples.
- **Draw labels from label classes.** Give each kind of label a config object (`CONFIG.labels.places`, classes nested in it like a layer's) and list it in the Symbology registration's `labels`. Copy `src/shared/labels.js` beside `resolve.js` and draw each label with `labelStyle([CONFIG.labels.places, cls])`: skip it outside `inZoomRange(style, zoom)`, place it with `placeLabel(ctx, text, style, x, y, { radius, gap })` (its `box` is for collisions and picking) and draw it on a 2D canvas with `drawLabel(ctx, text, style, x, y)`, which draws the halo and drop shadow too. Call `loadLabelFont(style, redraw)` before drawing, so a font picked in the editor is drawn once it has loaded. A map without Web Mercator zoom levels works out its own (`samples/webgl`: from the camera's distance). Make the `pick` return `{ layer, node: labelClass }` for a click on a label, from the boxes drawn. `samples/webgl/src/main.js` and `../cliwoc-webgl/src/map.ts` are worked examples. On an ArcGIS map, set the layer's `labelingInfo` to one `toLabelClass(labelStyle(chain), { expression, where, scene })` per class instead, and spread `arcgisLabelEntry({ scene })` into the registration entry so it offers only what ArcGIS draws (`samples/arcgis/src/symbology.js`, `placeLabels` and `editorLabels`).
- **Say what each layer draws:** `geometry: "point" | "line" | "polygon"` on a layer entry (ArcGIS layers are read from the layer), so the tree shows the right swatches.
- **Draw continuous data with the colour ramps.** Copy `src/shared/ramp.js` and `src/shared/colormaps.js` into the app (no dependencies) and keep each ramp in config as `colormap: "scm/lajolla", reverseColormap: false`, plus `rampMin`, `rampMax` and `scale` (linear, log, sqrt or custom) for a continuous layer; give the scale prop `{ type: "scale" }` so a custom scale gets the curve editor (the curve is kept in a `curve` key beside it, and `position()`, `valueAt()` and `rampStops()` follow it, so drawing code needs nothing new). Draw with `rampAt(cfg.colormap, position(value, cfg), cfg.reverseColormap)`, `rampStops(cfg)` (ArcGIS colour visual variables) or `rampBytes()` (a WebGL lookup texture). A custom gradient goes in the same `colormap` key as its stops (`[[0, "#0b1d3a"], [0.6, "#3fa7a0"], [1, "#f4e9c1"]]`), and every function in `ramp.js` takes either, so drawing code needs nothing new for it either. Discrete classes need nothing new: Symbology writes their colours.
- **Set class ranges as breaks.** For classes defined by value ranges, give the level above them a prop of type `breaks` (`{ type: "breaks", min: 0, max: 100, step: 1, unit: "%" }`, listed in its `own`; `keys: ["from", "to"]` if the classes don't use `min` and `max`), and don't list `min` and `max` on the classes. Build class labels from the ranges (a template in the copy module), so the legend follows the breaks.
- **Put each data layer's look in Symbology.** Every layer the app draws from data gets its own config object and a Symbology entry, even with a single level and no classes; its colours, ramp, sizes, widths and opacities belong there, not in Global settings (which leaves out values inside registered layers). A basemap the app draws from config (land, sea, coastlines, graticule, terrain) is registered the same way, in the registration's `basemap` list. Global settings is for what belongs to no one layer: an ArcGIS basemap id, lighting, camera, timing.
- **Name its main settings.** As each feature is added, add the few config values that change its look most to `main` in the `settings` registration (a fog feature: its density, not its near and far clip). The rest stay a + away in Global settings, so the panel stays short as the config grows.
- **Register what only it knows** from a dev-only import, so none of it reaches a build:

  ```js
  if (import.meta.env.DEV) {
    import("carto-dev-editor").then(({ editor }) => {
      editor.register("symbology", { refresh, pick, layers: [/* see src/modes/symbology.js */] });
      editor.register("settings", { refresh, main: ["CONFIG.sunIntensity"], fields: {/* optional */}, camera: { get } });   // see src/modes/settings.js
      editor.register("performance", { stats: () => ({ "Draw calls": 7 }) });              // optional: see src/modes/performance.js
    });
  }
  ```

## Using the editor

| Key | Action |
|---|---|
| Ctrl+S | Save all staged edits |
| Ctrl+Z / Ctrl+Shift+Z | Undo / redo (works across saves) |
| Alt (hold) | Use the app normally while a mode is on |
| Esc | Close the popup, then turn the mode off |
| Ctrl+Shift+E | Hide or show the whole editor |

Drag the toolbar by its grip; it remembers where you put it.

**Docking.** Drag the toolbar to the left or right edge of the window. It slides off the edge until the pointer reaches it; then a blue strip shows where it will go, and releasing there docks the editor as a full-height panel, with the toolbar along its top and the mode's panel below it. The page moves over to make room. The editor makes the page's `<body>` the box beside the panel, so the app's fixed elements move with it, and sends a `resize` event so maps redraw at the new size. Drag the panel's inner edge to change its width (double-click it to reset), or drag the toolbar away to float the editor again. The side and width are remembered in this browser. Other windows, like the symbol editor, open beside the dock rather than over it.

Drag a panel by its header to move it, or by any edge or corner to resize it: each kind of panel (Layers, Global settings, Performance...) remembers its size, and double-clicking an edge puts it back. The list button shows staged edits before you save; **Discard all** there puts every value back to the one in the file, as one undo step (so undo brings them back).

**Unsaved edits survive reloads.** Staged edits and the undo history are kept in the tab's sessionStorage, per page, so a reload keeps them: yours, or Vite's when a source file changes (Claude editing code, say). The editor shows them again on load and says how many it restored. Closing the tab drops them, and asks first.

**Two kinds of panel.** Copy and Style popups hold their changes until you apply them: their footer reads **Discard** / **Apply**, and Apply is on only once something has changed. While one holds changes it won't close any other way (×, Esc, picking something else, switching mode): it says "Not applied" instead, so you choose. Symbology and Global settings panels apply each change as you make it, as an undo step, and only have **Close**.

**Modal windows.** The editor works over an open `<dialog>` too. While a mode is on, Escape closes the editor's popup or the mode, and the app's window stays open.

### Copy mode

- Click text, or an element whose `title`, `aria-label`, `placeholder` or `alt` is copy. The popup shows each string with its key (`STRINGS.legend.heading`).
- Text from data or code is greyed out while the mode is on, and can't be edited.
- **Copy with data in it.** When a string has `{name}` placeholders ("Under {max}%"), only the filled-in values are greyed out. In the popup each value is a locked chip showing what's on the page (`25%`), and the words around it are edited freely, so "Under 25%" can become "<25%". The unit right beside a placeholder (`%`, `°`, `$`...) is locked with it. A change to the string changes every place that uses it, each keeping its own data.
- When the same text is in more than one string, the popup lists them all, and you choose which ones change.
- **All copy** (in the hint bar) lists every string, searchable, including ones not on screen (errors, notices, the page title).
- **Lists.** An array of strings the page shows as a `<ul>` or `<ol>`, one per `<li>`, is one block: click any item to edit the whole list. Enter adds an item, Backspace in an empty one removes it, and an item can be cut and pasted elsewhere in the list. Items shown in `data-rich` elements, or holding markup, get the rich toolbar. Saving changes the array item by item, so untouched items keep their quotes and comments.
- **Rich text.** A string the app shows in a `data-rich` element opens in a rich editor: bold, italic, superscript, subscript, links (Ctrl+K), bullet and numbered lists, paragraphs (Enter) and line breaks (Shift+Enter), clear formatting, and an HTML view. It's saved as a little HTML in the string (`<strong>`, `<em>`, `<a href>`, `<br>`, `<p>`, `<ul>`, `<ol>`, `<li>`, `<sup>`, `<sub>`; anything else is removed, as are unsafe links). Pasting keeps only those tags. Other strings (labels, titles, attributes) stay plain text.
- **Proofread** (bottom left of the popup) asks Claude to proofread every string in it. Corrections to spelling, grammar and sentence structure come back as tracked changes: deleted words struck through in red, inserted words underlined in green. Click a change (or focus it and press Enter) to accept or reject it, or use **Accept all** / **Reject all**. Factual problems (a doubtful claim, an outdated name, missing context) aren't edited: they come back as notes quoting the words, saying what's wrong and suggesting a fix. **Use suggestion** adds the fix as one more change, **Dismiss** drops the note. The page shows the text as if every change not rejected were taken, and Apply keeps that, so changes left unreviewed count as accepted. Rich strings keep their markup: only the text between tags is corrected.

### Style mode

- Click any element. The popup shows its parents as a breadcrumb (click one to edit it instead), then every rule in the listed stylesheets that matches it, in source order.
- Each declaration is a row, with each part of its value in a box (`padding: 18px 20px` is two boxes). Every box can be typed in.
  - **Numbers** have arrows: drag them to scrub the value (Shift for ×10, Alt for ×0.1), click ◂ or ▸ to step, or press the up and down arrow keys in the box. The step suits the unit (1px, 0.05rem, 100 for a font weight).
  - **Functions** (`calc(100% - 8px)`, `translate()`, `minmax()`, gradients) have a box for each part inside, so their numbers scrub and their colours have swatches too. `var()` and `url()` stay one box.
  - **Colours** have their swatch in the box: click it for the colour picker (the format and transparency are kept).
  - **Keywords** (`position`, `display`, `text-align`...) have a dropdown of the property's values.
  - **Font stacks** are one box, whose dropdown opens the font picker (below).
  - The **+** under a rule searches every property the browser supports; picking one adds it at the element's current value. × on a row removes it.
  - The `<>` button edits the rule as text instead, comments and all: one declaration a line, nested rules indented, coloured as in VS Code. Text you edit is saved laid out that way; a rule you don't edit as text keeps the layout it has in the file. Rows left with no value are dropped when you apply.
- Rules that only apply in a state (`:hover`, `:focus`, `::before`...) or in a media query that isn't on right now are included and tagged.
- **Inherited** (collapsed) lists rules on the element's parents that set inherited properties (colour, font, line height...). Open one to edit it.
- Click a `--variable` under a rule to see where it's defined and edit its value there, in the same boxes.
- **Find** is open when the mode starts (and beside the hint after it's closed). It searches the listed stylesheets' rules by selector, property or value (`.legend`, `box-shadow`, `#2b6`), each with how many elements on the page it styles, and, when the search is a valid selector, the elements it matches, with their text and size. Hover a row to see it on the page; click a rule to open its element (or pick one of its elements), or click an element to open it. Elements still highlight on the page while it's open, and clicking one there opens it too. Back returns to the search.
- **:root** (beside the hint, like Copy's All copy) opens the rules for the page's root element: `:root`, `html` and any other that matches it, where the variables usually live.
- **Fonts.** A `font-family` (or a `--*font*` variable) has a dropdown that opens the font picker, showing the stack. Click a font to put it first, or × to drop it. Search the fonts already in the project, system fonts and all of Google Fonts (filter by category); click one to put it first or **+** to add it as a fallback. The page previews the change at once (Google Fonts are previewed from Google).
- **Installing a Google Font** self-hosts it: choose weights and scripts, and the editor downloads the woff2 files into `src/fonts/<family>/`, writes their `@font-face` rules into `src/fonts.css`, and adds `@import "./fonts.css";` to the first stylesheet in `css`. Once installed, the app loads nothing from Google. Installing a family again replaces its files and rules. The Google Fonts list comes from fonts.google.com (no API key) and is cached for a week in `node_modules/.cache`.
- **+** in the header starts a new rule with a suggested selector. It's added at the end of the stylesheet when saved.
- **Ask Claude** (the sparkle in the header) opens a box for an instruction about the element ("a soft shadow, and more room around the text"). Claude gets the element, the rules shown and the rules defining the variables they use, and may change those or add rules (for a state like `:hover`, or one only this element should have). The changes show on the page at once, as suggestions: a changed or added declaration is highlighted in green with its old value under it, a removed one stays struck through in red, and each has ✓ and ×. A suggested rule has ✓ and × for the whole rule. **Accept all** / **Reject all** settle the rest. Rejecting undoes just that change, even after other edits. Apply keeps what's shown, so suggestions left unreviewed count as accepted.
- Saving writes each rule's body into its stylesheet, with the rule's indent, and keeps comments.

### Symbology mode

- Opens the layer tree: every layer and its levels (layer → group → class, as deep as the config goes), with an **own** count where a level sets its own values. Swatches are drawn for what the layer draws (a dot, a line or a filled shape), or as the level's symbol when it has one. The arrow by a level folds its children away (remembered). Click a feature on the map to jump to its class (the app's `pick`). The map still pans and zooms.
- **Show, hide and solo.** In the list, the eye on each layer, group and class shows or hides it on the map, and the solo button beside it shows it alone (solo another to switch to it; click again to bring back what showed before). Showing something inside a hidden group or layer opens that up for it alone. They only change what you see now: nothing is staged or saved, and closing the panel (or leaving the mode) puts the map back as it was.
  - *ArcGIS layers* have them with nothing to write. Classes are hidden with the layer view's `filter`, read from the renderer (one field's unique values or class breaks) and matched to config with `nodeFor({ [field]: value })`, so `nodeFor` should find a class from that field alone.
  - *Other maps:* give the layer entry `visible: { get, set }`, and its deepest `children` level `setVisible(obj, on)`, called with a class's config object. A group's button works through its classes.
- **Basemap.** Entries in the registration's `basemap` list (the same format as `layers`) are listed in their own **Basemap** section under **Map layers**, and edit the same way. Each section (and **Other layers** on ArcGIS maps) folds from its heading, remembered. Like layers, they drop out of Global settings. `swatch: "landColor"` picks the colour the list's swatch shows when it isn't `color`.
- **Labels.** Entries in the registration's `labels` list are label classes, listed in a **Labels** section at the top, above **Map layers**, with an "Aa" swatch in their font and colour (on their halo's colour). They nest and inherit like layers, and get the label settings without listing them: **Font** (Style mode's font picker, with the fonts the page's stylesheets set listed first, then project, system and Google fonts; Install self-hosts a Google Font), **Weight**, **Size**, **Color**, **Letter spacing**, **Placement** (from a point: right, left, above, below, the four corners or centre; lines and polygons have their own lists) and **Zoom range** (a two-thumb slider). Their **Effects** section holds the label effects, drawn under the text in list order: **Halo** (thickness, colour, opacity, blur) and **Drop shadow** (colour, opacity, offset, blur); they add, reorder, switch off and remove like a symbol's, and a class inherits its parent's list or sets its own. `props` adds settings of the app's own (a `gap`) or changes one (`zoomRange: { type: "range", min: 0, max: 14 }`). The format is at the top of `src/shared/labels.js`. A renderer that draws less lists only what it draws: on ArcGIS maps the entry offers Regular or Bold, a halo without blur, and no letter spacing or drop shadow, and on a 2D map a font ArcGIS doesn't have is tagged with the one drawn in its place ("drawn as Noto Sans").
- **Fallbacks.** When the app gives a level with no value one from elsewhere (voyage lines in their nationality's point colour), say so in the layer's `fallback`: `{ color: { from: "Log entries", get: (obj, chain) => ..., node: (obj, chain) => ... } }` (`node`, optional: the config object the value comes from). A level that lists the prop and has no value then shows that value, in its swatch and as inherited "From Log entries › England"; **own** starts from it.
- A level's property can **inherit** the level above's value (the note under it links to the level it comes from), **derive** it (a lighter or darker colour, a scaled size), or set its **own**. Editing a level changes everything below it that inherits or derives.
- Each finished change (slider released, colour picked) applies live and is one undo step. Saving writes into the config file, adding or removing keys as needed.

The registration format is documented at the top of `src/modes/symbology.js`, and the WebGL sample (`samples/webgl/src/main.js`) is a worked example, with a three-level track hierarchy and picking for lines and points.

**ArcGIS maps.** Register the `view`, and give each layer entry its ArcGIS `layer` and a `nodeFor(attributes)` that returns the config object a feature is drawn from. Clicks are then hit-tested, with no `pick` to write. Fields the hit doesn't carry are fetched once per feature. See `samples/arcgis/src/symbology.js`.

**Colour ramps.** Every ramp from [cmocean](https://matplotlib.org/cmocean/) and [Scientific colour maps](https://www.fabiocrameri.ch/colourmaps/) (57: sequential, diverging and multi-sequential) is built into the editor. A ramp field shows the ramp; open it to search the list or filter by type, and click a ramp to pick it: the map shows it at once. The arrows button reverses it.

- *Continuous layers* list a `colormap` property (`{ type: "colormap" }`) with `rampMin`, `rampMax` and `scale`. It's saved as two keys, `colormap` and `reverseColormap`.
- *Custom scale:* choosing **custom** as a continuous layer's scale opens a curve editor below it: value across (ramp start to end), place on the ramp up. Click the graph to add a point, drag a point to move it (the end points move only up and down), and double-click a point or drag it off the graph to remove it; arrow keys move a focused point and Delete removes it. The curve passes smoothly through every point without overshooting them. It starts as a straight line (the end points only), each finished drag is one undo step, and the map redraws as you drag.
- *Custom gradients:* the pencil on any ramp in the list (on hover), or beside the field for the current ramp, makes that ramp your own: a custom gradient that looks the same (stops placed where the ramp bends, until it's off by at most 6 in any channel, 12 stops at most), with a gradient editor under the field. On a custom gradient the pencil shows and hides the editor, and the gradient is listed under **Custom** at the top of the list. The editor shows the gradient as a bar with its stops as handles under it. Click the bar to add a stop (in the colour already there), drag a handle to move it (the end stops stay at the ends), and drag a handle well away from the bar, or press Delete, to remove it; arrow keys move a focused handle. The picked stop's colour and place are below the bar. Stops blend in OKLab, so the steps between them look even. Up to 16 stops; each change is one undo step and the map redraws as you drag. It's saved in the `colormap` key as `[[place, "#rrggbb"], ...]` (reversing keeps the stops and sets `reverseColormap`), and picking a built-in ramp again replaces it.
- *Discrete classes:* any level whose children have their own colours gets a **Colour ramp** field above them, with no app code. Picking a ramp sets every class's colour from it, evenly spaced (each class's centre on the ramp), as one undo step, and keeps the ramp in the level's `colormap` key. Each class stays editable afterwards.
- Global settings shows the same picker for any config value that's a ramp id or a custom gradient.

To update the ramps to the libraries' latest releases, run `npm run colormaps`: it downloads both packages from PyPI into a temporary folder (needs Python with pip) and rebuilds `src/shared/colormaps.js`. Copy the new file into apps that use it.

**Layered symbols.** A level whose layer has a `symbol` prop shows a **Symbol** row at the top of its settings. Click its swatch to pick a simple symbol (circle, square, pin… or, for polygons, solid, outline, hatch), or **Edit** to open the symbol editor beside the panel. The format is documented at the top of `src/shared/symbol.js`, and drawn as [CIM symbols](https://developers.arcgis.com/javascript/latest/api-reference/esri-symbols-CIMSymbol.html) in ArcGIS 2D and 3D, and as sprites, textures and stacked lines in WebGL.

- A symbol is a stack of layers, top first: for points, shapes and icons (size, offset, rotation, fill, stroke, each with its opacity); for lines and polygons, strokes (width, dashes, ends), fills, gradient fills and hatches.
- A fill's **Gradient** is none, linear (with an angle) or radial, spread over each polygon's box, with 2 to 4 stops. Each stop has a place, an opacity and a colour: its own, or the **Layer** colour made lighter or darker, so a gradient that follows the class colour works for every class. Add, hide, remove and reorder layers (drag a row, or its arrow).
- A level with no symbol shows its simple look as layers (a circle, a line, or a fill and stroke, from its size, outline and opacity values). The first edit makes that its own symbol.
- **Inherits class colour** makes a layer draw in each class's own colour: a house icon's fill, the circle behind it (a marker's fill, stroke or both), a polygon's fill, its stroke, or both. Any number of layers can. Classes below then only need their colour.
- A symbol is inherited like any other value, so one on the layer covers every class until a level sets its own. The class size scales the symbol so its largest marker is that size. While a level has a symbol, the simple-symbol fields it makes moot (the prop's `replaces`) are hidden.
- **Icons:** built-in shapes, [Calcite Point Symbols](https://developers.arcgis.com/calcite-design-system/icons/?library=Point%20Symbols) and [Pinhead](https://pinhead.ink/), each its own tab, listed by category or A–Z, with search, in a window of its own. **Uploaded** takes an SVG of your own (its shapes and transforms become one path, in one colour).
- Choosing an icon copies it into the icons module (`src/icons.js`), so the app never fetches an icon. A library's index is downloaded the first time its tab opens and kept in `node_modules/.cache/carto-dev-editor/`. Nothing updates by itself: **Check for updates** fetches the library again and says what's new, changed or removed, and **Update N icons in use** brings changed icons in the project up to the new version.

**Effects.** A symbol has a stack of effects, applied in order (`symbol.effects`, documented at the top of `src/shared/effects.js`). They're edited in the level's own settings, in an **Effects** section under the **Symbol** row; the symbol editor is only for the symbol's layers (its previews show the effects). **+ Effect** lists the ones for the layer's geometry, then the project's own:

| Effect | For | Settings |
|---|---|---|
| **Drop shadow** | any | colour, opacity, offset |
| **Halo** | any | colour, width, opacity: a solid band around the symbol (a casing, on lines) |
| **Glow** | any | colour, width, opacity: bands fading outward |
| **Ripple rings** | points | count, spacing, width, fade: outlines around the marker, in its colour |
| **Stack** | points | count, offset, fade: copies behind, each a step further |
| **Wave** | lines | period, amplitude, seed, random or sine |
| **Sketch** | lines, polygons | count, amplitude, period, seed, opacity: every stroke wavy, with more strokes over it, each with its own wave |
| **Donut** | polygons | a band inside the outline: its width, how softly it fades inward, how pale the inside is |
| **Water lines** | polygons | colour, count, spacing, width, opacity, fade: outlines spread out from the shape |
| **Paper cutout** | polygons | depth, offset, colour, opacity, highlight: sheets underneath and a light inner edge |

Sizes are screen px, so a wave keeps its size as the map zooms.

- Each effect is a block of its own with its settings, the type's main ones first (a wave's period, amplitude and seed; a donut's width, softness and interior). The section and each block fold (remembered in this browser). Drag a block's header (or use its arrow) to reorder, the eye switches an effect off, × removes it. Each change is one undo step. On a level with no symbol of its own, adding an effect makes the symbol it draws its own.
- **Duplicate to project** (on a built-in effect's header) copies its type into the project's effects module as one of its own ("Halo copy"), and the effect uses it from then on. Built-in types stay as they are, so a symbol that uses one keeps its look; change the copy instead (in `src/symbol-effects.js`, or from the project's Claude Code chat).
- **Create new effect** (the sparkle at the end of the menu) asks Claude for a new effect from a description. Claude builds it from primitives (copy, with a count and stepped settings; move, grow, outline, wave, donut, opacity) and picks which settings to expose and which matter most; the server checks it. It shows on the symbol at once: **Add** keeps it in the project's effects module (`src/symbol-effects.js`) for every symbol to use, **Discard** drops it. A look the primitives can't make (a blur, a texture, a taper, arrows) gets no effect and a pointer to the project's Claude Code chat, where it can be written as code: a type with its own `expand()` in a module the app registers beside `EFFECTS`, and the drawing its renderer needs.

**Class breaks.** Classes defined by ranges (canopy 0–25%, 25–50%, ...) get their ranges from the level above, as one list of breaks: a bar of the classes' colours with a handle on each break, and the breaks as number boxes. Moving a break moves the end of one class and the start of the next together, so the classes always meet and no value falls between them; each change is one undo step. The classes keep their own `min` and `max` in config (the app reads them as before) but no longer show them; a stored gap or overlap closes on the first edit.

**Ask Claude.** On a level's panel, the sparkle opens Ask Claude, the same as in Style mode: write what should change (Ctrl+Enter sends). Claude gets that level and every level below it, with each property's type and range, and answers with new values. Each shows live on the map as a suggestion, with accept and reject (or Accept all / Reject all); accepting stages it as one undo step, and closing the panel rejects what's left. For symbols it may use the built-in shapes, the project's icons, library icons whose names match words in the instruction, and the effect types there are (built-in and the project's); a library icon is copied into the project only when its suggestion is accepted. It can draw a continuous ramp's custom curve too (shown as a small drawing in the suggestion); accepting a curve switches the scale to custom. It picks built-in ramps, and makes a custom gradient only when asked for colours none of them has.

**Other layers (live only).** Layers on an ArcGIS view that no entry covers are read from their renderers (unique values with or without groups, class breaks, simple) and listed under their own heading, with colour, opacity, size and outline controls. There's no config behind them, so their edits apply live but aren't staged or saved, and the next app redraw replaces them. **Copy renderer JSON** keeps a result. Clicking one of their features opens its class.

### Global settings mode

Everything in the config modules that isn't a layer's or the basemap's symbology: an ArcGIS basemap id, lighting, time of day, atmosphere, weather, fog, background, camera, timing.

- **Groups come from the config file.** Each of the config module's objects is a group, and an object inside one is a subgroup of it, indented under it (`CONFIG.film.kodak` is Kodak inside Film), as deep as the config goes; a section a short comment line starts (`// Lighting`) is a subgroup too. In a group of ten or more values, three or more named after one of them (`bloom`, `bloomThreshold`, `bloomSpread`) fold into a subgroup of their own (Bloom), where the first of them was. A group's count covers its subgroups. Every group starts closed and stays open once opened, until the next save: after a save the mode opens with everything closed again. Search finds a value by name, key, comment or group (a subgroup's search includes its parents' names), and opens the groups it finds them in.
- **Only what this page uses.** Before the app starts, the editor has the config objects record which values the app's own code reads (`src/track.js`). Values the page hasn't read go in a closed group at the end, **Not read by this page yet**, with the same subgroups: usually settings for another page or a removed feature. A value read only in a code path that hasn't run yet (a paused animation, one weather type) moves up once it has. A field's tooltip says where the app read it (`src/main.js:93`).
- **Controls come from the value, key and comment.** A hex string gets a colour picker. A number gets a slider whose range is guessed from its key, value and comment (opacity 0–1, azimuth 0–360°...). A key named `basemap` lists the common ArcGIS basemaps, plus **Item ID…** for any other basemap by its portal item ID (the app turns a 32-character ID into `new Basemap({ portalItem: { id } })`, as `samples/arcgis/src/basemap.js` does). An ISO date-time string gets a date and an hour-of-day slider (UTC), for sun position. A comment that lists words including the value (`// sun or virtual`) makes those words a select. Labels come from keys (`sunAzimuth` → "Sun azimuth"), hints from comments.
- **Main settings first.** When the app lists its main settings (`main` in its `settings` registration: the values that change the look most), only those show. Each group's **+ N more** lists the rest; click one to keep it shown. × on a row (on hover) puts it away again. These choices are saved at once in `.dev-editor.json` at the project's root, so they hold across browsers; commit it with the project. Search still finds every value, and a found value that isn't shown has a + to keep it. A value with a staged edit stays shown. An app without `main` shows everything.
- **Use current view** writes the camera the app reports into config, as one undo step.
- **Ask Claude** (the sparkle in the header) works as in Symbology: Claude gets every setting this page reads, shown or not, with its type, range, options and comment, and suggests new values, live until you accept or reject them.
- Objects Symbology covers are left out.

The app refines or hides fields and offers the camera (format at the top of `src/modes/settings.js`):

```js
editor.register("settings", {
  refresh,
  main: ["CONFIG.backgroundColor", "CONFIG.sunIntensity", "CONFIG.fog"],   // shown at first: values, or objects (all their values)
  fields: { "CONFIG.sunIntensity": { min: 0, max: 6 }, "CONFIG.dataPath": false },
  camera: { label: "Start view", get: () => ({ "CONFIG.center": [x, y], "CONFIG.zoom": 11 }) },
});
```

### Performance mode

Live readouts, twice a second, from page load on (a small probe starts before the app):

- **Frames:** fps and frame time (average, 95th percentile, worst) over the last 2 seconds, a chart of the last 240 frames against 60 and 30 fps, long tasks (50 ms or more blocking the page), and page load times. A frame-to-frame time can't go under the display's refresh, so a smooth page shows about 16.7 ms; the app's own render time, if it reports one, shows the work.
- **Data loaded:** total size, bytes transferred and request count, by kind (code, data, images and tiles, fonts), and the five largest. The editor's own files aren't counted. Servers on other origins that don't send `Timing-Allow-Origin` (Esri's tiles, for one) hide their sizes; those requests are counted apart. On the dev server code is unbundled and uncompressed, so it's larger than in a build.
- **App:** whatever the app reports with `editor.register("performance", { stats })`: the samples report render time, draw calls, triangles, vertex data and feature counts.
- **Memory:** the JavaScript heap, in Chromium browsers.

The list button in its header copies a text summary.

### Claude in the editor

Ask Claude (Style, Symbology and Global settings) and Proofread run Claude Code headless on the dev server (`claude -p`), one process per request, in the project's folder with your own sign-in and settings, so your CLAUDE.md rules apply. Claude gets no tools: it only reads what the request holds and answers as JSON, which the editor turns into suggestions; nothing is written until you Save. A request can take a while; the status line counts the seconds, and the button turns into Cancel, which stops the process.

Setup, once per machine (PowerShell):

```powershell
irm https://claude.ai/install.ps1 | iex
```

Then run `claude` once in a new terminal to sign in (if PowerShell can't find it, the installer didn't add `~/.local/bin` to your PATH: run `& "$env:USERPROFILE\.local\bin\claude.exe"`). The dev server doesn't need a restart. The editor finds the native install in `~/.local/bin`; set `CARTO_DEV_EDITOR_CLAUDE` or the plugin's `claude.command` for another location. `claude: { model, effort }` picks the model and effort for these requests.

What Claude is told for each request (the guidelines for these answers) is in `server/ai.js`. Its answers are checked there too: a rule it wasn't given, a body that would break out of its rule or a new rule outside the listed stylesheets is left out, and so is a symbology value for a level it wasn't given, a property that level doesn't list, a setting it wasn't given, or a value outside the property's type, range or options (a symbol is checked layer by layer, and may only use icons it was offered and effects of known types, with settings in their ranges; a new effect type may only use the primitives, with settings of known types; a curve must run from 0 to 1 in order, and so must a custom gradient's stops). The editor lists what was left out. If any part of an Ask Claude instruction is outside what that editor may change (code, markup, text, data, other layers), Claude makes no edits at all, not even the parts it could do, and says what's outside; the server drops any edits that come with that answer, and the editor points you to where it can be done: another part of the editor (Copy, Style, Symbology or Global settings) when one can do all of it, otherwise the project's Claude Code chat.

### Saving safely

Each staged edit remembers the value it replaced. If the file changed since the page loaded it (for example, Claude edited it), that edit is refused instead of overwriting the change. Reload and edit again. A file the editor writes doesn't reload the page. Changes from anyone else reload as usual.

## Layout

```
server/vite.js       Vite plugin: injects the editor, serves /__dev-editor/ requests, skips reloads for its own writes
server/handlers.js   applies a batch of edits to the listed files
server/js-source.js  finds and rewrites values in JS source by path, keeping formatting and comments
server/icons.js      the icon libraries (index, cache, updates) and the project's icons module
server/effects.js    the project's effects module: effect types made with Create new effect or duplicated
server/shared-copies.js  finds the app's copies of src/shared files that are out of date
server/prefs.js      the project's editor preferences (.dev-editor.json): which Global settings show
server/ai.js         the AI requests (Ask Claude, Proofread): what Claude is told, the answer schemas, checks
server/claude.js     runs Claude Code headless for them
skill/carto-dev-editor/  the Claude Code skill: set up, wire features, audit, grow the editor
CLAUDE.md            rules for working on the editor itself
src/index.js         startEditor(), the registry, the toolbar and shortcuts
src/session.js       staged edits, undo/redo, save, discard; kept across reloads
src/ui.js            popup, highlight, toasts, icons
src/styles.css       the editor's look (inside a shadow root, so it and the app can't restyle each other)
src/fonts/           the editor's typefaces, bundled: Inter (OFL 1.1) and Roboto Mono for code (Apache 2.0)
src/modes/copy.js    Copy mode
src/modes/style.js   Style mode
src/modes/symbology.js  Symbology mode (and its registration format)
src/modes/settings.js   Global settings mode (and its registration format)
src/modes/performance.js  Performance mode (and its registration format)
src/perf-probe.js    frame and long task timing from page load (loaded before the app)
src/ramp-picker.js   the colour ramp field
src/curve-editor.js  the curve editor for a ramp's custom scale
src/gradient-editor.js  the stop editor for a custom gradient
src/breaks.js        class breaks: read, move, check, and the breaks field
src/shared/symbol.js layered symbols: shapes, SVG paths to CIM rings, toCIM and toSVG; apps copy this file
src/symbol-editor.js the symbol editor window
src/shared/effects.js symbol effects: built-in types, primitives, applying them, waves, checks for new types; apps copy this file
src/effects-ui.js    effect fields, the add-effect menu, Create new effect
src/symbology-ai.js  Ask Claude in Symbology mode: the request, live suggestions, accept and reject
src/settings-ai.js   Ask Claude in Global settings: the same, for settings
src/icon-picker.js   the icon picker (shapes, libraries, uploads)
src/svg-upload.js    an uploaded SVG as one path
src/shared/ramp.js   colour ramps: colours, positions on a scale (custom curves too), stops, CSS gradients, custom gradients (OKLab); apps copy this file
src/shared/colormaps.js  cmocean and Scientific colour maps, 64 stops each (generated); apps copy this file
scripts/build-colormaps.py  downloads both ramp libraries and rebuilds colormaps.js (npm run colormaps)
scripts/sync-shared.mjs  brings the samples' copies of src/shared files up to date
src/config.js        config access and field controls shared by Symbology and Global settings
src/track.js         records which config values the page reads (loaded before the app)
src/shared/resolve.js   the symbol hierarchy resolver: apps copy this file
src/shared/labels.js label classes: their settings, halo and drop shadow, placement and drawing on a 2D canvas; apps copy this file
src/shared/rich.js   rich copy: sanitize and render a string's HTML; apps copy this file
src/rich-editor.js   the rich text field Copy mode uses, for strings and whole lists
src/visibility.js    showing, hiding and soloing layers, groups and classes from the layer list
src/copy-template.js copy with data in it ({name}): finding it on the page, changing the words around the data
src/data-field.js    the locked data chips in Copy mode's text fields
src/copy-list.js     arrays of copy shown as a list on the page: finding them, showing edits
src/colors.js        colours for the picker: to #rrggbb and back in the original's format
src/css-values.js    declarations in a rule body, value parts and their kinds, scrub steps, the property list
src/css-text.js      laying out a rule body as text, and splitting it into parts to colour
src/code-box.js      the CSS text box with coloured syntax
src/declarations.js  Style mode's declaration rows and value boxes, the property search, suggestion marks
src/css-find.js      Style mode's Find: which rules a search matches
src/proofread.js     Proofread's tracked changes and notes
src/diff.js          word-level differences for tracked changes
src/fonts.js         the font stack picker and Google Fonts search, for Style mode and label fonts
server/fonts.js      the Google Fonts list, and installing a family self-hosted
src/shared/selector.js  selector normalisation shared by the page and the server
server/css-source.js finds and rewrites style rules by selector and occurrence
src/arcgis.js        ArcGIS hit-test picking and renderer reading for Symbology
samples/arcgis       ArcGIS sample: 2D map (index.html) and 3D scene (scene.html); unique-value groups with layered
                     symbols, polygon districts, class breaks, continuous points (colour visual variable) and an
                     elevation raster (MediaLayer canvas)
samples/webgl        three.js sample: terrain as an elevation raster on a ramp texture, fat lines, point classes with
                     fill and outline opacity, polygon zones draped on the terrain, layered symbols (point sprites,
                     painted fills and hatches, stacked dashed lines), effects (lines moved on the CPU), continuous
                     points, lighting
samples/world        WebGL2 sample on real data: Natural Earth 10m land, countries, coastline, borders, states, roads and
                     cities on Equal Earth, over tiled shaded relief; its own renderer (no library), per-feature
                     looks in float textures, layered symbols on every layer, zoom-gated ranks, CPU picking; a
                     generated graticule with a wave, countries with a soft donut (effects drawn in the shaders)
scripts/build-world-data.py  projects Natural Earth to Equal Earth and tiles the relief for samples/world
test/                node --test
```

## Samples

```powershell
npm --prefix samples install
```

```powershell
npm --prefix samples run arcgis
```

```powershell
npm --prefix samples run webgl
```

```powershell
npm --prefix samples run world
```

ArcGIS runs on port 5181 (the 3D scene is at /scene.html), WebGL on 5182, the world map on 5184. The places and data in the first two are made up: the continuous values are skewed like property values (lognormal, a few very high), for testing log ramps.

**The world sample's data** isn't in git. Download from [Natural Earth](https://www.naturalearthdata.com/downloads/) the 10m cultural and physical vectors (all themes) and the high-resolution shaded relief SR_HR_UD, and unzip them into `sample-data/` as `10m_cultural/10m_cultural/`, `10m_physical/` and `SR_HR_UD/`. Then build `samples/world/public/data/` (about 40 MB; the relief tiles take about six minutes):

```powershell
python -u scripts/build-world-data.py
```

`vectors`, `relief` or `land` after it builds only that part. It needs numpy, pillow, pyshp and shapely.

`node scripts/sync-shared.mjs` brings the samples' copies of `src/shared/` files up to date.

## Tests

```powershell
npm test
```

## Roadmap

1. ~~Core: toolbar, session, save, undo, Copy mode, sample apps~~
2. ~~Style mode: pick an element, edit the stylesheet rules that style it~~
3. ~~Symbology and tunables for WebGL maps, with a symbol hierarchy (inherit, override, derive)~~
4. ~~ArcGIS adapter (read renderers automatically) and a map/scene settings mode (basemap, lighting)~~
5. ~~Layered symbols, drawn by ArcGIS (CIM) and WebGL~~
6. ~~Prompting Claude from the editor: proofread a block, request changes to one element~~
7. ~~A Claude skill and CLAUDE.md rules for adding the editor to new projects and growing it with features~~
8. ~~Symbol effects: drop shadow, wave, donut, and new effects made by Claude from primitives~~
9. ~~More effects (halo, glow, ripple rings, stack, sketch, water lines, paper cutout), gradient fills, duplicating a built-in effect to the project, out-of-date copies flagged~~
10. ~~A Basemap section in Symbology, and fallback values a level takes from elsewhere~~
11. ~~Labels in Symbology: label classes with font, weight, size, colour, letter spacing, placement, zoom range and a halo and drop shadow (2D canvas; WebGL sample and the CLIWOC globe)~~
12. ~~Labels on ArcGIS maps (label classes as `labelingInfo`, 2D and 3D)~~
13. Labels along lines and inside polygons in the WebGL samples
14. Parallel offset and inset lines (an offset primitive), then tapers and direction arrows
