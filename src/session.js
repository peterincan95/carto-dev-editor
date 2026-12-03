// The edits of this session. Modes show each change live and commit it here;
// nothing is written until save() (the toolbar's Save button, or Ctrl+S).
// Reloading or closing the page drops unsaved edits.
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

const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

export function createSession(onChange = () => {}) {
  const pending = new Map();   // key -> { edit, value, label }
  const saved = new Map();     // key -> value in the file
  const history = [];          // commits, oldest first
  const future = [];           // undone commits, most recent last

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
        ...(p.base !== undefined && (p.base === null || typeof p.base !== "object") ? { expect: p.base } : {}),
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
