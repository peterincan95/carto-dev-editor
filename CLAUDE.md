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
