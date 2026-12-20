# carto-dev-editor

An in-app dev editor for the user's web map projects: a Vite plugin
(`server/`) plus a page overlay (`src/`). One local copy, linked from every
project that uses it, so a change here reaches all of them.

Working method, where things go and how to check them in the browser:
`skill/carto-dev-editor/references/editor-development.md` (the
`carto-dev-editor` skill, linked into `~/.claude/skills`). The README is the
reference apps follow; keep it current.

## Rules

- No dependencies. Plain DOM, the editor's own UI kit in `src/ui.js`.
- Keep registration formats backward compatible; a change that breaks one
  means updating the projects that link the package, after asking.
- Labels only in the editor's UI: no explanatory notes or help text.
- Build and check features in both samples (`samples/arcgis`,
  `samples/webgl`). New sample strings: short labels filled in, descriptive
  text as Lorem ipsum.
- `src/shared/` files are copied into apps and the samples; keep the sample
  copies matching (first line `// Copied from carto-dev-editor (src/shared/<file>). `).
- Every Claude request in `server/ai.js` checks its answer on the server, and
  instruction-taking ones carry the scope rule (any part out of scope: no
  edits, and a pointer to the mode that can do it, or the project's Claude
  Code chat).
- `npm test` before handing work back; add tests for server-side parsing,
  rewriting and checks.
- Update the README (the mode's section, "What the app needs to do", Layout,
  Roadmap) with each feature.
- Commit and push only when asked, to `main`. Never commit the user's private
  Caveat fonts: `samples/arcgis/src/fonts/`, `samples/arcgis/src/fonts.css`
  and the `@import "./fonts.css";` line in `samples/arcgis/src/style.css`.

## Peter's decisions (don't re-ask)

- Started 2026-12-02 as a general-purpose version of the CLIWOC editor
  (`../cliwoc-explorer/app/src/editor`, `editor/vite-plugin.js`).
- Vite is assumed for every project. One local copy, linked from each project,
  never copied per project. Added to new apps without asking, never to
  existing ones unless he asks.
- Stacks: three.js (aerial-firefighting, x-alps), raw WebGL (nyc-311-calls),
  and the ArcGIS JS SDK.
- Edits are staged per session and written by the toolbar's Save button.
- Symbol hierarchy: parent edits flow to children that haven't overridden
  them; children can derive from the parent ("parent colour, 20% lighter").
- UI: light and custom, CLIWOC's palette and popups. He dislikes an endlessly
  growing list of sliders (the aerial-firefighting panel).
- Claude prompting: the dev server calls the installed Claude Code CLI
  headless, one call per request (the desktop app's built-in copy can't be
  called from it). Style mode's prompt may edit the popup's rules, the
  `--variables` they use, and add rules, in editable stylesheets only; results
  preview live with accept/reject per declaration (plus Accept all) before
  Apply stages them. Copy mode's Proofread shows spelling, grammar and
  structure fixes as tracked changes; factual problems come back as notes with
  a suggested fix, never as edits.
- Symbol editor: layered symbols (shapes, Calcite and Pinhead icons, uploaded
  SVG; one layer takes the class colour), ArcGIS via CIM first, WebGL next.
  Picked icons are copied into the project (generated `src/icons.js`) and
  config refers to them by id. Icon library indexes refresh only through
  "Check for updates". Calcite is included unmodified (Esri licence).
- The skill's source is `skill/`, junctioned from `~/.claude/skills`. The
  global CLAUDE.md only says to use the skill.
