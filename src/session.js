// The edits of this session. Modes show each change live and commit it here;
// nothing is written until save() (the toolbar's Save button, or Ctrl+S).
//
// The session survives reloads (Vite reloads the page when a source file
// changes, e.g. when Claude edits code): pending edits and the undo history
// are kept in sessionStorage, per page, and restore() shows them again on
// load. An apply function can't be stored, so on restore each change gets one
// from the appliers the modes add: addApplier(fn), fn(edit) -> apply or null.
// Closing the tab still drops them.
//
// A commit is one undo step: a label and a list of changes, each
//   { key, edit, from, to, apply(value, previous) }
//   key     what the change is to (one per value: same key, same pending edit)
//   edit    where it's saved, without the value: e.g. { kind: "value", file, path }
//   from    the value before this change, to: the value after (undefined: key removed)
//   apply   shows a value live in the app (undo and redo call it)
//
// For each key the session remembers the value in the file (the first `from`
// it saw, then whatever was last saved), so an edit set back to that value is
// dropped instead of saved. Undo and redo work across saves: undoing a saved
// change makes a new pending edit back to the old value.
import { request } from "./ui.js";

// Values the server can compare with the file before saving over it
const comparable = (v) => v !== undefined && (v === null || typeof v !== "object" || (Array.isArray(v) && v.every((s) => typeof s === "string")));

const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

const KEEP = 100;   // undo steps kept across a reload

export function createSession(changed = () => {}, { store = null } = {}) {
  const pending = new Map();   // key -> { edit, value, label }
  const saved = new Map();     // key -> value in the file
  const history = [];          // commits, oldest first
  const future = [];           // undone commits, most recent last
  const appliers = [];

  // Everything but the apply functions, as JSON (undefined values drop out and come back as undefined)
  function persist() {
    if (!store) return;
    try {
      if (!pending.size && !history.length && !future.length) { sessionStorage.removeItem(store); return; }
      const step = ({ label, changes }) => ({ label, changes: changes.map(({ key, edit, from, to }) => ({ key, edit, from, to })) });
      sessionStorage.setItem(store, JSON.stringify({
        pending: [...pending].map(([k, p]) => ({ k, ...p })),
        saved: [...saved].map(([k, v]) => ({ k, v })),
        history: history.slice(-KEEP).map(step),
        future: future.slice(-KEEP).map(step),
      }));
    } catch { /* storage full or blocked: reloads drop the session, as before */ }
  }
  const onChange = () => { persist(); changed(); };

  const applierFor = (edit) => {
    for (const fn of appliers) { const a = fn(edit); if (a) return a; }
    return () => {};
  };

  function setPending(change, value, label) {
    const base = saved.get(change.key);
    if (same(value, base)) pending.delete(change.key);
    else pending.set(change.key, { edit: change.edit, value, base, label });
  }

  return {
    commit(label, changes) {
      changes = changes.filter((c) => !same(c.from, c.to));
      if (!changes.length) return;
      for (const c of changes) {
        if (!saved.has(c.key)) saved.set(c.key, c.from);
        setPending(c, c.to, label);
      }
      history.push({ label, changes });
      future.length = 0;
      onChange();
    },

    undo() {
      const step = history.pop();
      if (!step) return null;
      for (const c of [...step.changes].reverse()) {
        c.apply(c.from, c.to);
        setPending(c, c.from, step.label);
      }
      future.push(step);
      onChange();
      return step.label;
    },
    redo() {
      const step = future.pop();
      if (!step) return null;
      for (const c of step.changes) {
        c.apply(c.to, c.from);
        setPending(c, c.to, step.label);
      }
      history.push(step);
      onChange();
      return step.label;
    },
    /** fn(edit) -> apply(value, previous), or null when the edit isn't this applier's */
    addApplier(fn) { appliers.push(fn); },

    /** Bring back the session kept before a reload and show its pending values; returns how many */
    restore() {
      if (!store) return 0;
      let data;
      try { data = JSON.parse(sessionStorage.getItem(store) ?? "null"); } catch { data = null; }
      if (!data) return 0;
      const applies = new Map();
      const applyOf = (key, edit) => {
        if (!applies.has(key)) applies.set(key, applierFor(edit));
        return applies.get(key);
      };
      const step = ({ label, changes }) => ({ label, changes: changes.map((c) => ({ ...c, apply: applyOf(c.key, c.edit) })) });
      for (const { k, v } of data.saved ?? []) saved.set(k, v);
      for (const { k, ...p } of data.pending ?? []) pending.set(k, p);
      history.push(...(data.history ?? []).map(step));
      future.push(...(data.future ?? []).map(step));
      for (const [key, p] of pending) {
        try { applyOf(key, p.edit)(p.value, p.base); } catch (err) { console.error("[dev-editor] restore failed", key, err); }
      }
      changed();
      return pending.size;
    },

    /** Drop every pending edit: each goes back to its value in the file. One undo step. */
    discardAll() {
      const changes = [...pending].map(([key, p]) => {
        const step = [...history].reverse().flatMap((h) => h.changes).find((c) => c.key === key);
        return { key, edit: p.edit, from: p.value, to: saved.get(key), apply: step?.apply ?? applierFor(p.edit) };
      });
      if (!changes.length) return 0;
      for (const c of changes) c.apply(c.to, c.from);
      this.commit("discard all edits", changes);
      return changes.length;
    },

    canUndo: () => history.length > 0,
    canRedo: () => future.length > 0,
    undoLabel: () => history.at(-1)?.label,
    redoLabel: () => future.at(-1)?.label,

    count: () => pending.size,
    // Pending edits, for the changes list: [{ key, label, edit, value, base }]
    list: () => [...pending].map(([key, p]) => ({ key, ...p })),
    // The value as last applied this session for a key, if it has one pending
    valueOf(key) { return pending.get(key)?.value; },

    // Write every pending edit in one request. Edits that fail stay pending,
    // so Save can be tried again after fixing the cause.
    async save() {
      const entries = [...pending];
      if (!entries.length) return { files: [], errors: [] };
      const edits = entries.map(([, p]) => ({
        ...p.edit,
        ...(p.value === undefined ? { remove: true } : { value: p.value }),
        ...(comparable(p.base) ? { expect: p.base } : {}),
      }));
      const { results, files } = await request("save", { edits });
      const errors = [];
      results.forEach((r, i) => {
        const [key, p] = entries[i];
        if (r.ok) {
          saved.set(key, p.value);
          if (pending.get(key) === p) pending.delete(key);
        } else {
          errors.push({ label: p.label, error: r.error });
        }
      });
      onChange();
      return { files, errors };
    },
  };
}
