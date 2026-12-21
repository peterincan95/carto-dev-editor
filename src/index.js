// carto-dev-editor: an in-app editor for dialling in a web map app while it
// runs on the local dev server. The Vite plugin (server/vite.js) injects it
// into every page and calls startEditor(); it is never part of a build.
//
// Edits show live and collect in the session (session.js). The toolbar's Save
// button (or Ctrl+S) writes them all to the source files at once. Undo/redo:
// Ctrl+Z, Ctrl+Shift+Z. Unsaved edits and undo survive a reload (Vite's too),
// in sessionStorage; closing the tab drops them (the page warns).
//
// Drag the toolbar to the left or right edge of the window to dock the editor
// (it slides off the edge until the pointer reaches it, as windows do)
// there: a full-height panel (drag its inner edge for width) with the toolbar
// on top and the mode's panel below, and the page moved over to make room
// (<html data-dev-editor-dock="left">). Drag the toolbar off to float it again.
//
// While a mode is on, <body data-dev-editor-mode="copy"> is set: the app
// should ignore its own map clicks and hovers then. Hold Alt to use the app
// normally. Esc closes the popup, then turns the mode off. Ctrl+Shift+E hides
// the whole editor.
//
// Apps add what only they know through the registry, from a dev-only import:
//
//   if (import.meta.env.DEV) {
//     import("carto-dev-editor").then(({ editor }) => {
//       editor.register("symbology", { ... });     src/modes/symbology.js
//       editor.register("settings", { ... });      src/modes/settings.js
//       editor.register("performance", { ... });   src/modes/performance.js
//     });
//   }
//
// Those are the only keys the modes read. Symbology appears on the toolbar
// once it's registered.
import css from "./styles.css?inline";
import monoLatin from "./fonts/roboto-mono-latin.woff2?url";
import monoLatinExt from "./fonts/roboto-mono-latin-ext.woff2?url";
import sansLatin from "./fonts/inter-latin.woff2?url";
import sansLatinExt from "./fonts/inter-latin-ext.woff2?url";
import { h, icon, createPopup, createHighlight, toast, request } from "./ui.js";
import { createSession } from "./session.js";
import { createConfigAccess } from "./config.js";
import { copyMode } from "./modes/copy.js";
import { styleMode } from "./modes/style.js";
import { symbologyMode } from "./modes/symbology.js";
import { settingsMode } from "./modes/settings.js";
import { performanceMode } from "./modes/performance.js";
import { useProjectEffects } from "./effects-ui.js";

const MODES = [copyMode, styleMode, symbologyMode, settingsMode, performanceMode];
const STORE = "carto-dev-editor:";

// ---------------------------------------------------------------- registry

const registrations = new Map();
const listeners = new Set();

export const editor = {
  /** Register something for the editor's modes (e.g. "map"); returns a function that removes it. */
  register(key, value) {
    registrations.set(key, value);
    listeners.forEach((fn) => fn(key));
    return () => {
      if (registrations.get(key) !== value) return;
      registrations.delete(key);
      listeners.forEach((fn) => fn(key));
    };
  },
  get: (key) => registrations.get(key),
  onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};

// ---------------------------------------------------------------- shell

let started = false;

export function startEditor(options = {}) {
  if (started) return;
  started = true;
  const opts = { copy: [], css: [], config: [], ...options };
  // The project's own symbol effects, for the editor's previews and fields
  useProjectEffects({ options: opts });

  // The editor sits in the browser's top layer, above the app's own top-layer
  // UI (dialogs, popovers). The layer stacks in opening order, so the editor
  // re-opens itself whenever something else opens. A modal <dialog> makes
  // everything outside it inert, so while one is open the editor sits inside it.
  const host = h("div", { id: "carto-dev-editor", "data-dev-editor": "", popover: "manual" });
  const root = host.attachShadow({ mode: "open" });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  root.adoptedStyleSheets = [sheet];
  document.body.append(host);
  // Styles that must live in the page: the editor's typefaces, Inter and Roboto
  // Mono for code (fonts can't be declared inside a shadow root; names of their
  // own keep them apart from the app's fonts), Copy mode's marking of text that
  // isn't copy (::highlight) and the docked layout
  const LATIN_EXT = "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF";
  const LATIN = "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD";
  const face = (family, weights, url, range) => `@font-face { font-family: "${family}"; font-style: normal; font-weight: ${weights}; font-display: swap; src: url("${url}") format("woff2"); unicode-range: ${range}; }\n`;
  document.head.append(h("style", { "data-dev-editor": "" },
    face("Dev Editor Sans", "100 900", sansLatinExt, LATIN_EXT) + face("Dev Editor Sans", "100 900", sansLatin, LATIN)
      + face("Dev Editor Mono", "100 700", monoLatinExt, LATIN_EXT) + face("Dev Editor Mono", "100 700", monoLatin, LATIN)
      + "::highlight(dev-editor-data) { background-color: rgb(120 120 120 / 0.45); color: #b5b5b5; }\n"
      // Docked: the page's body becomes the box beside the panel, and holds the app's fixed elements too
      + "html[data-dev-editor-dock] { overflow: hidden !important; }\n"
      + "html[data-dev-editor-dock] > body { position: fixed !important; top: 0 !important; bottom: 0 !important; width: auto !important; height: auto !important; min-height: 0 !important; margin: 0 !important; overflow: auto; transform: translate(0); }\n"
      + "html[data-dev-editor-dock=left] > body { left: var(--dev-editor-dock-width) !important; right: 0 !important; }\n"
      + "html[data-dev-editor-dock=right] > body { left: 0 !important; right: var(--dev-editor-dock-width) !important; }"));

  let hidden = localStorage.getItem(`${STORE}hidden`) === "1";
  const modals = [];   // open modal dialogs, in opening order
  const place = () => {
    for (const d of document.querySelectorAll("dialog:modal")) if (!modals.includes(d)) modals.push(d);
    for (let i = modals.length - 1; i >= 0; i--) if (!modals[i].isConnected || !modals[i].matches(":modal")) modals.splice(i, 1);
    const home = modals.at(-1) ?? document.body;
    if (host.parentNode === home) return false;
    home.append(host);
    return true;
  };
  const raise = () => {
    place();
    if (hidden) return;
    if (host.matches(":popover-open")) host.hidePopover();
    host.showPopover();
  };
  const raiseSoon = () => requestAnimationFrame(raise);
  // A dialog that closes, or is taken off the page, gives the editor back
  document.addEventListener("close", (e) => { if (e.target instanceof HTMLDialogElement && place()) raise(); }, true);
  new MutationObserver(() => { if (!host.isConnected) raise(); }).observe(document.body, { childList: true, subtree: true });
  document.addEventListener("toggle", (e) => { if (e.target !== host && e.newState === "open") raiseSoon(); }, true);
  for (const type of ["calciteDialogOpen", "calciteModalOpen", "calciteSheetOpen", "calcitePopoverOpen", "calciteDropdownOpen"]) {
    document.addEventListener(type, raiseSoon, true);
  }

  // ---- dock: where the editor sits when docked (side null: floating)
  const DOCK_W = 360, DOCK_MIN = 280;
  const dockSlot = h("div", { class: "ed-dock-slot" });
  const dockHead = h("div", { class: "ed-dock-head" });
  const dockResize = h("div", { class: "ed-dock-resize", "aria-hidden": "true", title: "Drag to resize, double-click to reset" });
  const dockEl = h("div", { class: "ed-dock", hidden: true }, dockHead, dockSlot, dockResize);
  const preview = h("div", { class: "ed-dock-preview", hidden: true });
  root.append(dockEl, preview);
  let dock = null;   // { side, width } while docked
  try {
    const d = JSON.parse(localStorage.getItem(`${STORE}dock`));
    if (d?.side === "left" || d?.side === "right") dock = { side: d.side, width: d.width || DOCK_W };
  } catch { /* floating */ }

  const session = createSession(() => refresh(), { store: `${STORE}session:${location.pathname}` });
  const inEditor = (e) => e.composedPath().includes(host);
  const ui = {
    root, host, session, options: opts, registry: editor, inEditor,
    popup: createPopup(root, { slot: () => (dock ? dockSlot : null) }),
    dockRect: () => (dock && !hidden ? dockEl.getBoundingClientRect() : null),
    highlight: createHighlight(root),
    toast: (m, k) => toast(root, m, k),
    setMode: (id) => setMode(id),
  };

  // ---- modes
  const modes = new Map();   // id -> { def, impl }
  let active = null;
  const modeBar = h("div", { class: "ed-modes", style: "display:contents" });
  function buildModes() {
    for (const def of MODES) {
      const ok = def.available ? def.available(ui) : true;
      if (ok && !modes.has(def.id)) modes.set(def.id, { def, impl: def.create(ui) });
      if (!ok && modes.has(def.id)) {
        if (active === def.id) setMode(null);
        modes.delete(def.id);
      }
    }
    // Always in MODES order, whenever each became available
    modeBar.replaceChildren(...MODES.filter((d) => modes.has(d.id)).map((def) => h("button", {
      type: "button", class: "ed-tool", "data-mode": def.id, "aria-pressed": String(active === def.id),
      "aria-label": def.label, title: `${def.label}: ${def.hint}`,
      onclick: () => setMode(active === def.id ? null : def.id),
    }, icon(def.icon))));
  }
  editor.onChange(buildModes);

  // ---- toolbar
  const grip = h("div", { class: "ed-grip", title: "Drag to move, or to a side to dock. Ctrl+Shift+E hides the editor." }, icon("grip", 16));
  const undoBtn = h("button", { type: "button", class: "ed-tool", onclick: () => undo() }, icon("undo"));
  const redoBtn = h("button", { type: "button", class: "ed-tool", onclick: () => redo() }, icon("redo"));
  const listBtn = h("button", { type: "button", class: "ed-tool", "aria-label": "Unsaved edits", title: "Unsaved edits", onclick: () => showChanges() }, icon("list"));
  const count = h("span", { class: "ed-count", "aria-hidden": "true" });
  const saveBtn = h("button", { type: "button", class: "ed-tool", onclick: () => saveAll() }, icon("save"), count);
  // The app's copies of the editor's shared files (symbol.js, effects.js...) that are out of date
  const staleBtn = h("button", { type: "button", class: "ed-tool ed-tool-alert", hidden: true }, icon("alert"));
  const toolbar = h("div", { class: "ed-toolbar", role: "toolbar", "aria-label": "Dev editor" },
    grip, modeBar, h("span", { class: "ed-divider" }), undoBtn, redoBtn, h("span", { class: "ed-divider" }), listBtn, saveBtn, staleBtn);
  request("shared-stale", {}).then(({ stale = [] }) => {
    if (!stale.length) return;
    const label = `Out of date: ${stale.map((s) => s.file).join(", ")}`;
    staleBtn.title = label;
    staleBtn.setAttribute("aria-label", label);
    staleBtn.onclick = () => ui.toast(label, "error");
    staleBtn.hidden = false;
  }).catch(() => { /* an older plugin: no check */ });
  const hint = h("div", { class: "ed-hint", hidden: true });
  root.append(toolbar, hint);

  function refresh() {
    const n = session.count();
    count.textContent = n || "";
    count.hidden = !n;
    saveBtn.disabled = !n;
    listBtn.disabled = !n;
    const saveLabel = n ? `Save ${n} edit${n > 1 ? "s" : ""} to the source files (Ctrl+S)` : "No unsaved edits";
    saveBtn.title = saveLabel;
    saveBtn.setAttribute("aria-label", saveLabel);
    undoBtn.disabled = !session.canUndo();
    redoBtn.disabled = !session.canRedo();
    undoBtn.title = session.canUndo() ? `Undo ${session.undoLabel()} (Ctrl+Z)` : "Nothing to undo";
    redoBtn.title = session.canRedo() ? `Redo ${session.redoLabel()} (Ctrl+Shift+Z)` : "Nothing to redo";
    undoBtn.setAttribute("aria-label", undoBtn.title);
    redoBtn.setAttribute("aria-label", redoBtn.title);
    for (const { impl } of modes.values()) impl.refresh?.();
  }

  // ---- docking
  const clampWidth = (w) => Math.round(Math.min(Math.max(DOCK_MIN, w), Math.max(DOCK_MIN, innerWidth - 240)));
  let resizeFrame = 0;
  // The page's layout changed size: tell the app (maps listen for resize)
  const pageResized = () => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => dispatchEvent(new Event("resize")));
  };
  function applyDock() {
    const html = document.documentElement;
    const on = dock && !hidden;
    if (on) {
      dock.width = clampWidth(dock.width);
      html.dataset.devEditorDock = dock.side;
      html.style.setProperty("--dev-editor-dock-width", `${dock.width}px`);
      dockEl.dataset.side = dock.side;
      dockEl.style.width = `${dock.width}px`;
    } else {
      delete html.dataset.devEditorDock;
      html.style.removeProperty("--dev-editor-dock-width");
    }
    dockEl.hidden = !dock;
  }
  function setDock(side, at) {
    dock = side ? { side, width: dock?.width ?? JSON.parse(localStorage.getItem(`${STORE}dock`) || "{}").width ?? DOCK_W } : null;
    localStorage.setItem(`${STORE}dock`, JSON.stringify(dock ?? { side: null, width: JSON.parse(localStorage.getItem(`${STORE}dock`) || "{}").width }));
    if (dock) {
      dockHead.append(toolbar, hint);
      toolbar.style.left = toolbar.style.top = "";
      delete toolbar.dataset.placed;
    } else {
      root.insertBefore(toolbar, preview.nextSibling);
      root.insertBefore(hint, toolbar.nextSibling);
      if (at) placeToolbar(at.x, at.y);
    }
    applyDock();
    ui.popup.rehome();
    placeHint();
    pageResized();
  }
  // The edge the pointer has reached in a drag, if any (the toolbar slides off before it, as windows do)
  const EDGE = 6;
  const edgeAt = (x) => (x < EDGE ? "left" : x > innerWidth - EDGE ? "right" : null);
  function showPreview(side) {
    preview.hidden = !side;
    if (!side) return;
    const w = clampWidth(dock?.width ?? JSON.parse(localStorage.getItem(`${STORE}dock`) || "{}").width ?? DOCK_W);
    preview.style.width = `${w}px`;
    preview.style.left = side === "left" ? "0" : "";
    preview.style.right = side === "right" ? "0" : "";
  }
  dockResize.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    dockResize.setPointerCapture(e.pointerId);
    dockResize.dataset.active = "";
    const move = (ev) => {
      dock.width = clampWidth(dock.side === "left" ? ev.clientX : innerWidth - ev.clientX);
      applyDock();
      pageResized();
    };
    const up = () => {
      dockResize.removeEventListener("pointermove", move);
      dockResize.removeEventListener("pointerup", up);
      delete dockResize.dataset.active;
      localStorage.setItem(`${STORE}dock`, JSON.stringify(dock));
    };
    dockResize.addEventListener("pointermove", move);
    dockResize.addEventListener("pointerup", up);
  });
  dockResize.addEventListener("dblclick", () => {
    dock.width = DOCK_W;
    applyDock();
    pageResized();
    localStorage.setItem(`${STORE}dock`, JSON.stringify(dock));
  });

  // Toolbar position: dragged by its grip, remembered in this browser
  // free: while dragging, it may slide past the window's edges
  function placeToolbar(x, y, free = false) {
    const r = toolbar.getBoundingClientRect();
    if (!free) {
      x = Math.min(Math.max(4, x), innerWidth - r.width - 4);
      y = Math.min(Math.max(4, y), innerHeight - r.height - 4);
    }
    toolbar.dataset.placed = "";
    toolbar.style.left = `${x}px`;
    toolbar.style.top = `${y}px`;
    placeHint();
  }
  function placeHint() {
    if (dock) return;
    const r = toolbar.getBoundingClientRect();
    const below = r.bottom + 40 < innerHeight;
    hint.style.left = `${Math.max(4, r.left)}px`;
    hint.style.top = below ? `${r.bottom + 6}px` : "";
    hint.style.bottom = below ? "" : `${innerHeight - r.top + 6}px`;
  }
  // With the pointer at the left or right edge, a release docks it there; docked, pulling it
  // away floats it again under the pointer
  grip.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    const r = toolbar.getBoundingClientRect();
    let dx = e.clientX - r.left, dy = e.clientY - r.top;
    const start = { x: e.clientX, y: e.clientY };
    let edge = null;
    const move = (ev) => {
      if (dock) {
        if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 24) return;
        dx = 12; dy = 16;
        setDock(null, { x: ev.clientX - dx, y: ev.clientY - dy });
      }
      placeToolbar(ev.clientX - dx, ev.clientY - dy, true);
      edge = edgeAt(ev.clientX);
      showPreview(edge);
    };
    const up = () => {
      removeEventListener("pointermove", move, true);
      removeEventListener("pointerup", up, true);
      showPreview(null);
      if (dock) return;
      if (edge) return setDock(edge);
      // Back inside the window
      const r = toolbar.getBoundingClientRect();
      placeToolbar(r.left, r.top);
      const p = toolbar.getBoundingClientRect();
      localStorage.setItem(`${STORE}toolbar`, JSON.stringify({ x: p.left, y: p.top }));
    };
    // On the window, capturing: moving the toolbar into or out of the dock would
    // drop a pointer capture, and modes that take clicks stop the page's events
    addEventListener("pointermove", move, true);
    addEventListener("pointerup", up, true);
  });
  addEventListener("resize", () => {
    if (dock) return;
    if (toolbar.dataset.placed !== undefined) {
      const r = toolbar.getBoundingClientRect();
      placeToolbar(r.left, r.top);
    } else placeHint();
  });

  function setMode(id) {
    if (!ui.popup.cancel()) return;
    ui.highlight.hide();
    if (active) modes.get(active)?.impl.stop?.();
    active = id;
    for (const b of modeBar.children) b.setAttribute("aria-pressed", String(b.dataset.mode === id));
    if (id) {
      const { def, impl } = modes.get(id);
      document.body.dataset.devEditorMode = id;
      hint.replaceChildren(
        h("span", {}, def.hint),
        h("span", { class: "ed-note" }, h("kbd", {}, "Alt"), " use the app · ", h("kbd", {}, "Esc"), " stop"),
        ...(impl.hintActions?.() ?? []));
      hint.hidden = false;
      placeHint();
      impl.start?.();
    } else {
      delete document.body.dataset.devEditorMode;
      hint.hidden = true;
    }
  }

  // ---- undo, redo, save
  function undo() {
    if (ui.popup.current()?.editing && !ui.popup.cancel()) return;
    const label = session.undo();
    if (label) ui.toast(`Undid ${label}`);
  }
  function redo() {
    if (ui.popup.current()?.editing && !ui.popup.cancel()) return;
    const label = session.redo();
    if (label) ui.toast(`Redid ${label}`);
  }

  async function saveAll() {
    if (!session.count() || saveBtn.dataset.busy !== undefined) return;
    if (ui.popup.current()?.editing) ui.toast("The open edit isn't included until you apply it.");
    saveBtn.dataset.busy = "";
    try {
      const n = session.count();
      const { files, errors } = await session.save();
      for (const { impl } of modes.values()) impl.saved?.();
      if (errors.length) {
        const ok = n - errors.length;
        ui.toast(`${ok ? `Saved ${ok}, but ` : ""}${errors.length} edit${errors.length > 1 ? "s" : ""} not saved. ${errors[0].label}: ${errors[0].error}`, "error");
      } else {
        ui.toast(`Saved ${n} edit${n > 1 ? "s" : ""} to ${files.join(", ")}`, "ok");
      }
    } catch (err) {
      ui.toast(err.message, "error");
    } finally {
      delete saveBtn.dataset.busy;
    }
  }

  function showChanges() {
    const list = session.list();
    const fmt = (v) => (v === undefined ? "(removed)" : typeof v === "string" ? v : JSON.stringify(v));
    ui.popup.open({
      title: "Unsaved edits",
      sizeKey: "changes",
      subtitle: `${list.length} edit${list.length === 1 ? "" : "s"}`,
      wide: true,
      body: list.length
        ? h("div", { class: "ed-rows" }, list.map((p) => h("div", { class: "ed-row" },
            h("div", { class: "ed-row-meta" }, `${p.edit.file} · ${p.label}`),
            p.base !== undefined && typeof p.base !== "object"
              ? h("div", { class: "ed-row-main ed-diff-from" }, fmt(p.base)) : null,
            h("div", { class: "ed-row-main" }, fmt(p.value)))))
        : h("p", { class: "ed-note" }, "No unsaved edits."),
      applyLabel: "Save all",
      cancelLabel: "Close",
      // One undo step, so it needs no confirming
      footer: list.length ? [h("button", { type: "button", class: "ed-btn", onclick: () => {
        const n = session.discardAll();
        if (n) ui.toast(`Discarded ${n} edit${n === 1 ? "" : "s"}`);
        showChanges();
      } }, "Discard all")] : [],
      onApply: list.length ? () => saveAll() : null,
    });
  }

  // ---- show / hide the whole editor
  function setHidden(v) {
    if (v && !ui.popup.leave()) return;
    hidden = v;
    localStorage.setItem(`${STORE}hidden`, v ? "1" : "0");
    if (v) {
      setMode(null);
      if (host.matches(":popover-open")) host.hidePopover();
    } else raise();
    // The page gets its full width back while the editor is hidden
    if (dock) { applyDock(); pageResized(); }
  }

  // ---- page events
  // Modes that take clicks get them before the app does (the map included)
  const takesClicks = () => active && modes.get(active)?.def.takesClicks;
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick", "contextmenu"]) {
    addEventListener(type, (e) => {
      if (!takesClicks() || e.altKey || inEditor(e)) return;
      e.stopPropagation();
      e.preventDefault();
      if (type === "click") modes.get(active).impl.pick?.(e);
    }, true);
  }
  addEventListener("pointermove", (e) => {
    if (!active || e.altKey || inEditor(e) || (ui.popup.isOpen() && !ui.popup.current().hover)) return ui.highlight.hide();
    modes.get(active).impl.hover?.(e);
  }, true);

  const typing = (e) => {
    const t = e.composedPath()[0];
    return t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  };
  addEventListener("keydown", (e) => {
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (mod && e.shiftKey && key === "e") {
      e.preventDefault();
      setHidden(!hidden);
      return;
    }
    if (hidden) return;
    if (mod && key === "s") {
      e.preventDefault();
      saveAll();
      return;
    }
    if (mod && (key === "z" || key === "y") && !typing(e)) {
      e.preventDefault();
      if (key === "y" || e.shiftKey) redo(); else undo();
      return;
    }
    if (e.key !== "Escape" || !active) return;
    if (inEditor(e) && e.composedPath()[0]?.matches?.("input[type=color]")) return;
    e.preventDefault();   // the app's open <dialog> stays open
    // Inside a list or picker: Escape closes just that (it handles the key itself)
    if (inEditor(e) && e.composedPath()[0]?.closest?.(".ed-rich-link, .ed-val-menu, .ed-prop-search, .ed-font-panel, .ed-ramp-panel, .ed-change-menu, .ed-effect-ai")) return;
    if (ui.popup.isOpen()) ui.popup.cancel();
    else setMode(null);
  }, true);

  // Unsaved edits: ask before the page goes away
  addEventListener("beforeunload", (e) => {
    if (session.count()) e.preventDefault();
  });

  buildModes();

  // Edits kept from before a reload: config values here, copy and CSS in their modes.
  // The app may draw before it registers, so each registration is refreshed once.
  const cfg = createConfigAccess(ui);
  session.addApplier((edit) => (edit.kind === "value" && cfg.sources.some((s) => s.file === edit.file)
    ? (v) => { cfg.set(edit.file, edit.path, v); cfg.refreshApp(); } : null));
  const restored = session.restore();
  if (restored) {
    ui.toast(`Restored ${restored} unsaved edit${restored === 1 ? "" : "s"}`);
    const left = new Set(["settings", "symbology"]);
    const redraw = (key) => {
      const fn = left.has(key) && editor.get(key)?.refresh;
      if (!fn) return;
      left.delete(key);
      try { fn(); } catch (err) { console.error("[dev-editor] refresh failed", err); }
    };
    editor.onChange(redraw);
    left.forEach(redraw);
  }
  refresh();
  raise();
  if (dock) setDock(dock.side);
  else {
    try {
      const p = JSON.parse(localStorage.getItem(`${STORE}toolbar`));
      if (p) requestAnimationFrame(() => placeToolbar(p.x, p.y));
    } catch { /* default place */ }
  }
}
