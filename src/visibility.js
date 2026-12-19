// Showing, hiding and soloing layers, groups and classes from Symbology's
// layer list. A way to look at the map while editing: nothing here is staged
// or saved.
//
// Items are what can be switched, parents first:
// [{ key, parent (the item it's in, if any), get(), set(bool) }].
// An item shows when it and everything it's in are on.

/** What a registered layer is switched with: its own visible { get, set }, else its ArcGIS layer. Null: it can't be */
export function switchOf(entry) {
  if (entry.visible?.get && entry.visible?.set) return entry.visible;
  const layer = entry.layer;
  return layer && "visible" in layer ? { get: () => layer.visible, set: (v) => { layer.visible = v; } } : null;
}

export function createVisibility() {
  let solo = null;     // the soloed item's key
  let before = null;   // key -> whether it was on before the solo
  const touched = new Map();   // key -> { was: on before any of this, now: what it was last set to }
  const set = (item, v) => {
    const on = !!item.get();
    if (on === v) return;
    // Switched by the app since: its choice is the one to go back to
    const t = touched.get(item.key);
    touched.set(item.key, { was: t && t.now === on ? t.was : on, now: v });
    item.set(v);
  };
  const find = (items, key) => items.find((i) => i.key === key);
  // An item and everything it's in
  const chain = (items, key) => {
    const out = [];
    for (let i = find(items, key); i; i = i.parent == null ? null : find(items, i.parent)) out.push(i);
    return out;
  };
  const shown = (items, key) => chain(items, key).every((i) => !!i.get());

  return {
    isSolo: (key) => solo !== null && solo === key,
    shown,
    /**
     * Show or hide one item. Showing one inside something hidden opens that
     * up for it alone. During a solo this adds to the view (or takes away),
     * and the item stays that way after.
     */
    toggle(items, key) {
      const item = find(items, key);
      if (!item) return;
      if (shown(items, key)) {
        set(item, false);
        before?.set(key, false);
        return;
      }
      const line = chain(items, key);
      const keep = new Set(line.map((i) => i.key));
      for (const up of line.slice(1)) {
        if (up.get()) continue;
        for (const i of items) if (i.parent === up.key && !keep.has(i.key)) set(i, false);
      }
      for (const i of line) {
        set(i, true);
        before?.set(i.key, true);
      }
    },
    /** Put everything back as it was before any of this, except what the app has switched since */
    reset(items) {
      for (const i of items) {
        const t = touched.get(i.key);
        if (t && !!i.get() === t.now && t.was !== t.now) i.set(t.was);
      }
      touched.clear();
      solo = before = null;
    },
    /** Show one item alone; the same one again brings back what showed before */
    solo(items, key) {
      const was = before ?? new Map(items.map((i) => [i.key, !!i.get()]));
      const end = solo === key;
      const line = new Set(end ? [] : chain(items, key).map((i) => i.key));
      for (const i of items) {
        const beside = !end && !line.has(i.key) && (i.parent == null || (line.has(i.parent) && i.parent !== key));
        set(i, line.has(i.key) || (!beside && (was.get(i.key) ?? !!i.get())));
      }
      solo = end ? null : key;
      before = end ? null : was;
    },
  };
}
