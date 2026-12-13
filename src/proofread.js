// Copy mode's Proofread review: Claude's corrections to one string as
// tracked changes, like a word processor's. Deleted words are struck through
// in red, inserted words underlined in green; click a change (or focus it
// and press Enter) to accept or reject it, or use Accept all / Reject all.
// The string shows on the page as if every change not rejected were taken.
// Notes are factual problems Claude flagged but didn't change: each quotes
// the words it concerns and suggests a replacement, which Use suggestion
// adds as one more tracked change.
import { h } from "./ui.js";
import { RICH_TAGS } from "./shared/rich.js";
import { diffText, composeText, tokenizeText } from "./diff.js";

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const SAFE_URL = /^(https?:|mailto:|tel:|#|\/|\.{0,2}\/|[^:]*$)/i;

// Only the rich tags, plus del and ins with their change id
function clean(html) {
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  const walk = (node) => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === Node.TEXT_NODE) continue;
      if (child.nodeType !== Node.ELEMENT_NODE) { child.remove(); continue; }
      const tag = child.tagName.toLowerCase();
      walk(child);
      const keep = tag === "del" || tag === "ins" ? ["data-id"] : RICH_TAGS[tag];
      if (!keep) { child.replaceWith(...child.childNodes); continue; }
      for (const a of [...child.attributes]) {
        if (!keep.includes(a.name) || (a.name === "href" && !SAFE_URL.test(a.value.trim()))) child.removeAttribute(a.name);
      }
    }
  };
  walk(tpl.content);
  return tpl.innerHTML;
}

// Tokens of one side of a change as markup: runs of text wrapped in del/ins; tags kept (inserted) or dropped (deleted)
function side(tokens, tag, id, rich) {
  let out = "", run = "";
  const flush = () => { if (run) out += `<${tag} data-id="${id}">${run}</${tag}>`; run = ""; };
  for (const t of tokens) {
    if (rich && t.startsWith("<")) { flush(); if (tag === "ins") out += t; }
    else run += rich ? t : esc(t);
  }
  flush();
  return out;
}

/**
 * The review for one string. onChange(value) after every decision; onDone(value)
 * when nothing is left to review. Returns { el, value(), pending(), finish() }.
 */
export function trackedReview({ original, corrected, notes = [], rich = false, onChange = () => {}, onDone = () => {} }) {
  let target = corrected;
  let parts = diffText(original, target, { html: rich });
  const decisions = new Map(parts.filter((p) => "id" in p).map((p) => [p.id, "pending"]));
  let open = notes.slice();

  const text = h("div", { class: `ed-track${rich ? " ed-track-rich" : ""}` });
  const bar = h("div", { class: "ed-track-bar" });
  const noteList = h("div", { class: "ed-pnotes" });
  const menuEl = h("div", { class: "ed-change-menu", role: "menu", hidden: true });
  const el = h("div", { class: "ed-track-wrap" }, text, bar, noteList, menuEl);

  const value = () => composeText(parts, (id) => decisions.get(id) !== "rejected");
  const pending = () => [...decisions.values()].filter((d) => d === "pending").length;
  const change = (id) => parts.find((p) => p.id === id);

  function decide(id, d) {
    decisions.set(id, d);
    closeMenu();
    render();
    onChange(value());
  }

  function render() {
    const html = parts.map((p) => ("text" in p ? (rich ? p.text : esc(p.text))
      : side(p.delTokens, "del", p.id, rich) + side(p.insTokens, "ins", p.id, rich))).join("");
    text.innerHTML = clean(html);
    for (const m of text.querySelectorAll("[data-id]")) {
      const p = change(+m.dataset.id);
      const state = decisions.get(p.id);
      m.dataset.state = state;
      if (state === "pending") {
        m.tabIndex = 0;
        m.setAttribute("role", "button");
        m.setAttribute("aria-label", p.del && p.ins ? `Change “${p.del.trim()}” to “${p.ins.trim()}”` : p.del ? `Delete “${p.del.trim()}”` : `Insert “${p.ins.trim()}”`);
      }
    }
    const n = pending();
    bar.replaceChildren(...[
      h("span", { class: "ed-note" }, n ? `${n} change${n === 1 ? "" : "s"} to review` : decisions.size ? "All changes reviewed" : "No corrections"),
      n ? h("button", { type: "button", class: "ed-btn", onclick: () => all("accepted") }, "Accept all") : null,
      n ? h("button", { type: "button", class: "ed-btn", onclick: () => all("rejected") }, "Reject all") : null,
      h("button", { type: "button", class: "ed-btn", onclick: finish }, "Done"),
    ].filter(Boolean));
    noteList.replaceChildren(...open.map(noteEl));
    if (!n && !open.length) finish();
  }

  function all(d) {
    for (const [id, now] of decisions) if (now === "pending") decisions.set(id, d);
    render();
    onChange(value());
  }

  // A flagged fact: the words, what's wrong, a suggested replacement
  function noteEl(note) {
    const msg = h("p", { class: "ed-note", hidden: true });
    return h("div", { class: "ed-pnote" },
      h("div", { class: "ed-pnote-quote" }, `“${note.quote}”`),
      h("p", { class: "ed-pnote-issue" }, note.issue),
      note.suggestion ? h("p", { class: "ed-pnote-fix" }, h("span", { class: "ed-note" }, "Suggested: "), note.suggestion) : null,
      h("div", { class: "ed-pnote-btns" },
        note.suggestion ? h("button", { type: "button", class: "ed-btn", onclick: () => use(note, msg) }, "Use suggestion") : null,
        h("button", { type: "button", class: "ed-btn", onclick: () => dismiss(note) }, "Dismiss")),
      msg);
  }
  function dismiss(note) {
    open = open.filter((n) => n !== note);
    render();
  }
  // Add the note's replacement as a tracked change of its own (accepted), keeping the decisions made so far
  function use(note, msg) {
    // Most often the quoted words are unchanged text: split them out of it
    const at = parts.findIndex((p) => "text" in p && p.text.includes(note.quote));
    if (at >= 0) {
      const p = parts[at], k = p.text.indexOf(note.quote);
      const id = Math.max(-1, ...decisions.keys()) + 1;
      parts.splice(at, 1, ...[
        { text: p.text.slice(0, k) },
        { id, del: note.quote, ins: note.suggestion, delTokens: tokenizeText(note.quote, rich), insTokens: tokenizeText(note.suggestion, rich) },
        { text: p.text.slice(k + note.quote.length) },
      ].filter((x) => !("text" in x) || x.text));
      decisions.set(id, "accepted");
      target = composeText(parts, () => true);
      open = open.filter((n) => n !== note);
      render();
      onChange(value());
      return;
    }
    const i = target.indexOf(note.quote);
    if (i < 0) { msg.textContent = "Couldn't find these words in the text."; msg.hidden = false; return; }
    target = target.slice(0, i) + note.suggestion + target.slice(i + note.quote.length);
    const before = new Map();
    for (const p of parts) {
      if (!("id" in p)) continue;
      const k = `${p.del}\u0000${p.ins}`;
      if (!before.has(k)) before.set(k, []);
      before.get(k).push(decisions.get(p.id));
    }
    parts = diffText(original, target, { html: rich });
    decisions.clear();
    for (const p of parts) {
      if (!("id" in p)) continue;
      decisions.set(p.id, before.get(`${p.del}\u0000${p.ins}`)?.shift() ?? "accepted");
    }
    open = open.filter((n) => n !== note);
    render();
    onChange(value());
  }

  // ---- the accept / reject menu for one change
  function openMenu(m) {
    const id = +m.dataset.id;
    if (decisions.get(id) !== "pending") return;
    const p = change(id);
    menuEl.replaceChildren(
      h("div", { class: "ed-change-what" },
        p.del ? h("del", {}, p.del.replace(/<[^>]*>/g, "")) : null, p.del && p.ins ? " → " : null,
        p.ins ? h("ins", {}, p.ins.replace(/<[^>]*>/g, "")) : null),
      h("button", { type: "button", class: "ed-btn", role: "menuitem", onclick: () => decide(id, "accepted") }, "Accept"),
      h("button", { type: "button", class: "ed-btn", role: "menuitem", onclick: () => decide(id, "rejected") }, "Reject"));
    menuEl.hidden = false;
    const wr = el.getBoundingClientRect(), r = m.getBoundingClientRect();
    menuEl.style.left = `${Math.max(0, Math.min(r.left - wr.left, wr.width - menuEl.offsetWidth))}px`;
    menuEl.style.top = `${r.bottom - wr.top + 4}px`;
    menuEl.querySelector("button").focus();
    menuEl.dataset.for = id;
  }
  function closeMenu() { menuEl.hidden = true; }

  text.addEventListener("click", (e) => {
    const m = e.target.closest("[data-id]");
    if (m) openMenu(m); else closeMenu();
  });
  text.addEventListener("keydown", (e) => {
    const m = e.target.closest?.("[data-id]");
    if (m && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openMenu(m); }
  });
  menuEl.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      closeMenu();
      text.querySelector(`[data-id="${menuEl.dataset.for}"]`)?.focus();
    }
  });
  // Both halves of a change light up together
  text.addEventListener("pointerover", (e) => {
    const id = e.target.closest?.("[data-id]")?.dataset.id;
    for (const m of text.querySelectorAll("[data-hover]")) m.removeAttribute("data-hover");
    if (id != null) for (const m of text.querySelectorAll(`[data-id="${id}"]`)) m.dataset.hover = "";
  });

  let finished = false;
  function finish() {
    if (finished) return;
    finished = true;
    closeMenu();
    onDone(value());
  }

  render();
  if (!finished) onChange(value());
  return { el, value, pending, finish };
}
