// Copied from carto-dev-editor (src/shared/resolve.js). Symbol hierarchy: how a value is worked out from a chain of config objects
// (layer -> group -> class ...). Used by the editor to show values, and by apps
// to draw with them. Apps copy this file into their own src (it has no
// dependencies), so a production build never depends on the editor.
//
// Each level can, for a property:
//   - set its own value                      { color: "#c43c52" }
//   - derive it from the level above         { lighten: 0.3 }   (with derive: { color: "lighten" })
//   - say nothing, and inherit the level above's value
//
//   effective([CONFIG.tracks, group, cls], "color", { color: "lighten" })
//
// derive maps a property to how it's derived: a string names both the key and
// the operation ("lighten"), or { key, op } for a key of another name.
// Operations:
//   lighten   colours: towards white by t (0–1), or towards black for negative t
//   scale     numbers: multiplied by the factor
//   offset    numbers: plus the amount

export const OPS = {
  lighten(hex, t) {
    const n = parseInt(String(hex).slice(1, 7), 16);
    if (!Number.isFinite(n)) return hex;
    const to = t >= 0 ? 255 : 0, k = Math.min(1, Math.abs(t));
    const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.round(c + (to - c) * k));
    return `#${ch.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
  },
  scale: (v, f) => v * f,
  offset: (v, d) => v + d,
};

/** How `prop` is derived, as { key, op }, or null. */
export function deriveOf(derive, prop) {
  const d = derive?.[prop];
  if (!d) return null;
  return typeof d === "string" ? { key: d, op: d } : { key: d.key, op: d.op ?? d.key };
}

/** The value of `prop` at the end of the chain (outermost object first). */
export function effective(chain, prop, derive = {}) {
  const d = deriveOf(derive, prop);
  let value;
  for (const obj of chain) {
    if (!obj) continue;
    if (obj[prop] !== undefined) value = obj[prop];
    else if (d && obj[d.key] !== undefined && value !== undefined) value = OPS[d.op](value, obj[d.key]);
  }
  return value;
}
