// Shared pieces of the editor UI: element helper, icons, the edit popup, the
// hover highlight, toasts and requests to the dev server.

export function h(tag, attrs = {}, ...children) {
  const node = tag === "svg" || tag === "path" || tag === "circle"
    ? document.createElementNS("http://www.w3.org/2000/svg", tag)
    : document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") node.setAttribute("class", v);
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
    else if (k in node && typeof v !== "string" && !(node instanceof SVGElement)) node[k] = v;
    else node.setAttribute(k, v === true ? "" : v);
  }
  node.append(...children.flat(Infinity).filter((c) => c != null && c !== false));
  return node;
}

// 24×24 stroke icons
const ICONS = {
  pencil: "M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4",
  text: "M5 6V4h14v2M12 4v16M9 20h6",
  undo: "M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3",
  redo: "M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3",
  save: "M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6",
  list: "M9 6h11M9 12h11M9 18h11M4 6h1M4 12h1M4 18h1",
  x: "M6 6l12 12M18 6L6 18",
  back: "M15 5l-7 7 7 7",
  up: "M6 15l6-6 6 6",
  next: "M9 5l7 7-7 7",
  search: "M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5L20 20",
  grip: "M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01",
  brush: "M20 4l-9 9M14 4l6 6M9 13c-2.5 0-4.5 1.8-4.5 4.3 0 1.2-.8 2.2-2 2.7 3.5 1.2 8.5.4 9.4-3.4L9 13z",
  plus: "M12 5v14M5 12h14",
  layers: "M12 3l9 5-9 5-9-5zM3 13l9 5 9-5",
  eye: "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5",
  eyeOff: "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM4.5 20.5l15-17",
  solo: "M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16M12 10a2 2 0 1 0 0 4a2 2 0 1 0 0-4",
  dot: "M12 11.5a.5.5 0 1 0 0 1 .5.5 0 0 0 0-1",
  sliders: "M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4",
  book: "M5 4h10a4 4 0 0 1 4 4v12H9a4 4 0 0 1-4-4zM5 16a4 4 0 0 1 4-4h10",
  globe: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18",
  camera: "M4 8h3l2-3h6l2 3h3v11H4zM12 10a3 3 0 1 0 0 6a3 3 0 1 0 0-6",
  swap: "M4 8h15l-4-4M20 16H5l4 4",
  code: "M8 7l-5 5 5 5M16 7l5 5-5 5",
  sparkle: "M11 3l1.9 5.1L18 10l-5.1 1.9L11 17l-1.9-5.1L4 10l5.1-1.9zM18.5 14.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z",
  check: "M5 12.5l4.5 4.5L19 7.5",
  alert: "M12 4L2.5 20h19zM12 10v4.5M12 17.5h.01",
  copy: "M8 8h11v11H8zM16 8V5H5v11h3",
  gauge: "M3.5 17a8.5 8.5 0 1 1 17 0M12 17l4.5-5.5M6.2 11.2l1.4 1M12 8.5v1.6M17.8 11.2l-1.4 1",
};

export function icon(name, size = 20) {
  return h("svg", { viewBox: "0 0 24 24", width: size, height: size, class: "ed-icon", "aria-hidden": "true" },
    h("path", { d: ICONS[name] }));
}

/** POST to the dev server; resolves with its JSON or throws its error message. signal: to cancel it. */
export async function request(name, body, { signal } = {}) {
  let res;
  try {
    res = await fetch(`/__dev-editor/${name}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal,
    });
  } catch {
    if (signal?.aborted) throw new Error("Cancelled.");
    throw new Error("The dev server didn't answer. Is it still running?");
  }
  const data = await res.json().catch(() => ({ error: "The dev server didn't answer." }));
  if (!res.ok || data.error) throw new Error(data.error || "Couldn't save.");
  return data;
}

export function iconButton(name, label, onClick, extra = {}) {
  return h("button", { type: "button", class: "ed-icon-btn", "aria-label": label, title: label, onclick: onClick, ...extra }, icon(name, 16));
}

// One popup at a time: title, optional subtitle and header actions, a body,
// and Apply / Cancel. Opened next to a point on screen; drag it by its header.
// Drag any edge or corner to resize it; each kind of popup (sizeKey)
// remembers its size, and double-clicking an edge resets it.
// Apply keeps the change and stages it in the session; nothing is written to
// a file until the toolbar's Save.
const SIZE_STORE = "carto-dev-editor:popup-size:";
const MIN_W = 280, MIN_H = 160;
const savedSize = (key) => { try { return JSON.parse(localStorage.getItem(SIZE_STORE + key)) ?? {}; } catch { return {}; } };

// Docked (slot() returns the dock's panel area), the popup fills that area
// instead: no placing, dragging or resizing.
export function createPopup(root, { slot = () => null } = {}) {
  let current = null;

  function close() {
    current?.el.remove();
    current = null;
  }

  // footer: buttons on the left of the footer (Copy mode's Proofread)
  // back: a Back button in the header, for a popup opened from a list
  // hover: the page's elements still highlight under the pointer while it's open (Style mode's Find)
  // isDirty: a popup that holds changes until Apply (Copy, Style). Its footer
  // reads Discard / Apply, Apply is on only with changes, and closing it any
  // other way (×, Esc, picking something else, another mode) is refused while
  // it has changes: see leave().
  function open({ title, subtitle, actions = [], footer = [], body, at, onApply, onCancel, isDirty = null, applyLabel = "Apply", cancelLabel = null, wide = false, sizeKey = wide ? "wide" : "narrow", back = null, hover = false }) {
    cancel(true);
    const status = h("div", { class: "ed-status", role: "status" });
    const apply = h("button", { type: "button", class: "ed-btn ed-btn-primary" }, applyLabel);
    const cancelBtn = h("button", { type: "button", class: "ed-btn" }, cancelLabel ?? (isDirty ? "Discard" : onApply ? "Cancel" : "Close"));
    const backBtn = iconButton("back", "Back", () => onBack?.(), { hidden: true });
    const titleEl = h("div", { class: "ed-popup-title" }, title);
    const subtitleEl = h("div", { class: "ed-popup-subtitle", hidden: !subtitle }, subtitle ?? "");
    const actionsEl = h("span", { class: "ed-popup-actions" }, actions);
    const header = h("header", { class: "ed-popup-header" },
      backBtn, h("div", { class: "ed-popup-heading" }, titleEl, subtitleEl),
      actionsEl, iconButton("x", "Close", () => { if (leave()) cancel(true); }));
    const bodyEl = h("div", { class: "ed-popup-body" }, body);
    const el = h("div", { class: `ed-popup${wide ? " ed-popup-wide" : ""}`, role: "dialog", "aria-label": title },
      header, bodyEl,
      h("footer", { class: "ed-popup-footer" }, footer, status, cancelBtn, onApply ? apply : null));
    const home = slot();
    el.classList.toggle("ed-popup-docked", !!home);
    (home ?? root).append(el);
    let onBack = back;
    backBtn.hidden = !back;

    // Size: the remembered one, if any (each side kept apart, so a popup that
    // was only made wider still fits its content's height)
    const applySize = ({ w, h: ht } = {}) => {
      el.style.width = w ? `${w}px` : "";
      el.style.height = ht ? `${ht}px` : "";
      el.classList.toggle("ed-popup-sized", !!ht);
    };
    applySize(savedSize(sizeKey));
    // Left and top edges move the popup too, so its other sides stay put
    for (const edge of ["n", "e", "s", "w", "ne", "nw", "se", "sw"]) {
      const handle = h("div", { class: `ed-popup-resize ed-popup-resize-${edge}`, "aria-hidden": "true", title: "Drag to resize, double-click to reset" });
      handle.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        const r = el.getBoundingClientRect();
        const start = { x: e.clientX, y: e.clientY };
        const size = savedSize(sizeKey);
        const move = (ev) => {
          const dx = ev.clientX - start.x, dy = ev.clientY - start.y;
          if (edge.includes("e")) size.w = Math.round(Math.min(Math.max(MIN_W, r.width + dx), innerWidth - r.left - 8));
          if (edge.includes("s")) size.h = Math.round(Math.min(Math.max(MIN_H, r.height + dy), innerHeight - r.top - 8));
          if (edge.includes("w")) {
            size.w = Math.round(Math.min(Math.max(MIN_W, r.width - dx), r.right - 8));
            el.style.left = `${r.right - size.w}px`;
          }
          if (edge.includes("n")) {
            size.h = Math.round(Math.min(Math.max(MIN_H, r.height - dy), r.bottom - 8));
            el.style.top = `${r.bottom - size.h}px`;
          }
          applySize(size);
        };
        const up = () => {
          removeEventListener("pointermove", move);
          removeEventListener("pointerup", up);
          localStorage.setItem(SIZE_STORE + sizeKey, JSON.stringify(size));
        };
        addEventListener("pointermove", move);
        addEventListener("pointerup", up);
      });
      handle.addEventListener("dblclick", () => {
        const size = savedSize(sizeKey);
        if (/[ew]/.test(edge)) delete size.w;
        if (/[ns]/.test(edge)) delete size.h;
        localStorage.setItem(SIZE_STORE + sizeKey, JSON.stringify(size));
        applySize(size);
        const r = el.getBoundingClientRect();
        place(r.left, r.top);
      });
      el.append(handle);
    }

    // actions: new header buttons (left as they are when not given)
    // keepScroll: the same view redrawn (after an edit), so stay where the reader is
    function update({ title: t, subtitle: st, body: b, back = null, actions: acts, keepScroll = false }) {
      const scroll = bodyEl.scrollTop;
      if (acts !== undefined) actionsEl.replaceChildren(...[acts].flat(Infinity).filter(Boolean));
      titleEl.textContent = t;
      el.setAttribute("aria-label", t);
      subtitleEl.textContent = st ?? "";
      subtitleEl.hidden = !st;
      bodyEl.replaceChildren(...[b].flat(Infinity).filter(Boolean));
      bodyEl.scrollTop = keepScroll ? scroll : 0;
      onBack = back;
      backBtn.hidden = !back;
      const r = el.getBoundingClientRect();
      place(r.left, r.top);
    }
    function setStatus(message, kind = "") {
      status.textContent = message || "";
      status.dataset.kind = kind;
    }
    // editing: it holds a change that isn't applied yet (Apply / Cancel), not a panel whose changes apply as made
    const me = { el, onCancel, setStatus, update, apply: () => apply.click(), editing: !!onApply, isDirty, warn: null, hover };
    current = me;

    // Apply only with something to apply; re-checked after anything happens in the popup
    if (isDirty) {
      const check = () => {
        const dirty = !!isDirty();
        if (apply.dataset.busy === undefined) apply.disabled = !dirty;
        el.classList.toggle("ed-popup-dirty", dirty);
        if (!dirty && status.dataset.kind === "warn") setStatus("");
      };
      me.check = check;
      for (const t of ["input", "change", "click", "keyup", "pointerup"]) el.addEventListener(t, () => setTimeout(check), true);
      me.warn = () => {
        setStatus("Not applied", "warn");
        el.classList.remove("ed-popup-shake");
        void el.offsetWidth;
        el.classList.add("ed-popup-shake");
        apply.focus();
      };
      requestAnimationFrame(check);
    }

    apply.addEventListener("click", async () => {
      apply.disabled = true;
      apply.dataset.busy = "";
      try {
        await onApply();
        if (current === me) close();
      } catch (err) {
        setStatus(err.message, "error");
        apply.disabled = false;
      } finally {
        delete apply.dataset.busy;
      }
    });
    cancelBtn.addEventListener("click", () => cancel(true));

    const place = (x, y) => {
      if (el.classList.contains("ed-popup-docked")) return;
      const r = el.getBoundingClientRect();
      el.style.left = `${Math.min(Math.max(8, x), innerWidth - r.width - 8)}px`;
      el.style.top = `${Math.min(Math.max(8, y), innerHeight - r.height - 8)}px`;
    };
    place((at?.x ?? innerWidth / 2 - 190) + (at ? 16 : 0), (at?.y ?? 90) - (at ? 20 : 0));
    me.rehome = () => {
      const to = slot();
      el.classList.toggle("ed-popup-docked", !!to);
      (to ?? root).append(el);
      if (!to) place((at?.x ?? innerWidth / 2 - 190) + (at ? 16 : 0), (at?.y ?? 90) - (at ? 20 : 0));
    };
    header.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button") || el.classList.contains("ed-popup-docked")) return;
      const r = el.getBoundingClientRect();
      const dx = e.clientX - r.left, dy = e.clientY - r.top;
      const move = (ev) => place(ev.clientX - dx, ev.clientY - dy);
      const up = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); };
      addEventListener("pointermove", move);
      addEventListener("pointerup", up);
    });
    requestAnimationFrame(() => el.querySelector("textarea, input:not([type=color])")?.focus());
    return me;
  }

  // OK to close the popup: true unless it holds changes not applied yet (then it says so instead)
  function leave() {
    if (!current?.isDirty?.()) return true;
    current.warn();
    return false;
  }

  // Close and throw away what isn't applied. Without force, a popup with changes stays (leave()).
  function cancel(force = false) {
    if (!current) return true;
    if (!force && !leave()) return false;
    const { onCancel } = current;
    close();
    onCancel?.();
    return true;
  }

  // The dock came or went: move the open popup to its new home
  const rehome = () => current?.rehome?.();

  return { open, cancel, close, leave, rehome, isOpen: () => current != null, current: () => current };
}

/**
 * An AI request to the dev server, cancellable, with a status line that
 * counts the seconds: { promise, cancel, el }. Claude takes a while.
 */
export function aiRequest(name, body, label = "Asking Claude") {
  const aborter = new AbortController();
  const started = Date.now();
  const text = h("span", {}, `${label}…`);
  const el = h("span", { class: "ed-ai-busy", role: "status" }, h("span", { class: "ed-spinner", "aria-hidden": "true" }), text);
  const tick = setInterval(() => { text.textContent = `${label}… ${Math.round((Date.now() - started) / 1000)} s`; }, 1000);
  const promise = request(name, body, { signal: aborter.signal }).finally(() => { clearInterval(tick); el.remove(); });
  return { promise, el, cancel: () => aborter.abort(), signal: aborter.signal };
}

// An Ask Claude answer that was out of scope: what's outside, and where to ask instead
// (askIn: another part of the editor, or "chat")
export const outOfScopeNote = (res) => h("div", { class: "ed-ai-scope", role: "status" },
  h("p", { class: "ed-ai-summary" }, `Out of scope: ${res.outOfScope}.`),
  res.summary ? h("p", { class: "ed-note" }, res.summary) : null,
  h("p", { class: "ed-note" }, res.askIn && res.askIn !== "chat"
    ? `Nothing was changed. Ask for this in ${res.askIn}.`
    : "Nothing was changed. Ask for this in the project's Claude Code chat."));

// Outline over whatever would be picked, with an optional label
export function createHighlight(root) {
  const label = h("span", { class: "ed-highlight-label" });
  const box = h("div", { class: "ed-highlight", hidden: true }, label);
  root.append(box);
  return {
    show(rect, text = "", kind = "") {
      box.dataset.kind = kind;
      Object.assign(box.style, {
        left: `${rect.left - 2}px`, top: `${rect.top - 2}px`, width: `${rect.width + 4}px`, height: `${rect.height + 4}px`,
      });
      label.textContent = text;
      label.hidden = !text;
      box.hidden = false;
    },
    hide() { box.hidden = true; },
  };
}

// Toasts stack at the bottom; at most three show at once
export function toast(root, message, kind = "") {
  let stack = root.querySelector(".ed-toasts");
  if (!stack) root.append(stack = h("div", { class: "ed-toasts" }));
  const t = h("div", { class: "ed-toast", "data-kind": kind, role: kind === "error" ? "alert" : "status" }, message);
  stack.append(t);
  while (stack.children.length > 3) stack.firstChild.remove();
  setTimeout(() => t.remove(), kind === "error" ? 6000 : 3500);
}
