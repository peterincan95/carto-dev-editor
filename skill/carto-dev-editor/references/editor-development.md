# Grow the editor

Changes to carto-dev-editor itself. The repo's own `CLAUDE.md` has the rules;
this is the working method. One linked copy serves every project, so a change
here reaches all of them at once: keep the registration formats backward
compatible, or update the projects that use them (ask first).

## Where things go

- A mode: `src/modes/<name>.js`, exported as `{ id, label, icon, hint, takesClicks?, available?, create(ui) }`
  and added to `MODES` in `src/index.js`. Its header comment documents what it
  does and its registration format: that comment is the reference apps follow.
- Server work (reading or writing project files, Claude requests):
  `server/`, exposed as a handler `createHandlers` / `createAi` / ... merged
  in `server/vite.js`, and called from the page with `request(name, body)`.
  The server may write only the files the plugin options list.
- Config edits go through `createConfigAccess(ui)` (`src/config.js`):
  `cfg.set` for live previews, `cfg.commit(label, edits)` for one undo step.
- Shared UI pieces live in `src/ui.js` (popup, `iconButton`, `toast`,
  `aiRequest`); styles in `src/styles.css`, inside the editor's shadow root.
  New clickable surfaces outside the popup need `pointer-events: auto` (the
  root is `none`, so the map stays usable).
- Code apps copy goes in `src/shared/` with no dependencies, and is copied
  into both samples (`samples/*/src/`) with the first line
  `// Copied from carto-dev-editor (src/shared/<file>). `.

## Rules

- No dependencies in the editor. Plain DOM via `h()`.
- UI text: labels only. No explanatory notes, hints or help paragraphs.
- Each new feature with a look adds its key values to settings `main` in the
  samples, and the editor's own new settings follow the same idea: the few
  that matter, the rest a click away.
- Both samples. A feature that applies to both map stacks gets built and
  tested in `samples/arcgis` (Portland Places, port 5181, 3D at
  `/scene.html`) and `samples/webgl` (Ridge Survey, port 5182). New sample
  strings: short labels filled in, anything descriptive as Lorem ipsum.
- Claude requests (`server/ai.js`): a system prompt and a JSON schema per
  request; every answer is checked on the server before the page sees it
  (unknown ids, values outside a type or range, files not listed: skipped
  and reported). Every instruction-taking request includes the scope rule:
  if any part is outside what it may change, no edits at all, and the
  editor points to where it can be done (`askIn`: another mode, or the
  project's Claude Code chat). A new mode's Ask Claude adds itself to
  `ASK_IN` and `EDITOR_PARTS` in `server/ai.js`.
- Tests: `npm test` (`node --test`). Add tests for anything parsed,
  rewritten, resolved or checked on the server.
- README: update the mode's section, "What the app needs to do" when apps
  must do something new, the Layout list for new files, and the Roadmap.

## Checking in the browser

- The sample servers are in `ClaudeProjects/.claude/launch.json` as
  `carto-dev-editor-arcgis` and `carto-dev-editor-webgl`; start them with
  `preview_start`.
- The editor is in a shadow root: `document.getElementById("carto-dev-editor").shadowRoot`.
- Test clicks with real pointer clicks as well as `.click()`: programmatic
  clicks skip hit-testing, so a `pointer-events` bug only shows with a real
  one.
- Don't `import("/src/main.js")` from the console: it starts a second copy of
  the app. Import `/src/config.js` to read values.
- Ask Claude requests run the real Claude Code CLI (a few seconds each).
- Afterwards, reset anything a test wrote (for example the samples'
  `src/icons.js`, emptied with `writeIconsModule({})` from `server/icons.js`).

## Committing

Only when the user asks. Never commit the user's private Caveat font files:
`samples/arcgis/src/fonts/`, `samples/arcgis/src/fonts.css`, and the
`@import "./fonts.css";` line at the top of `samples/arcgis/src/style.css`.
When style.css has other changes, stage it without that line.
