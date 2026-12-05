// Which config values does this page use? Before the app starts, every plain
// object in the config modules gets an accessor for each key, and a read by
// the app's own code is recorded (reads by the editor's code aren't). Global settings
// then shows the values the page has read, and puts the rest in a closed
// group: a setting for another page (a 3D scene's lighting on the 2D map) or
// for a feature that's gone stays out of the way.
//
// The plugin loads this module first (head-prepend), so the app's start-up
// reads count too. A value read only in a code path that hasn't run yet (one
// weather type, a paused animation) moves up once it has: Global settings checks
// again each time it draws.
//
// Arrays aren't instrumented inside: reading CONFIG.center counts as a read
// of that whole value.

// As in config.js (not imported: this module loads before the app, so it stays small)
const pathText = (path) => path.map((p, i) => (i === 0 ? p : typeof p === "number" ? `[${p}]` : `.${p}`)).join("");

const reads = new Map();      // "file|CONFIG.scene.date" -> where the first read was ("src/main.js:93")
let tracking = false;

// The editor's own files: a read whose nearest caller is one of these doesn't count
const SELF = decodeURIComponent(new URL(import.meta.url).pathname);
// (not new URL(".", import.meta.url): Vite rewrites that to the folder's index.js)
const EDITOR = SELF.slice(0, SELF.lastIndexOf("/") + 1);
const FRAME = /((?:https?|file):\/\/[^\s)]+?):(\d+)(?::\d+)?\)?\s*$/;

// The code that read a value: its file and line, or null for the editor's own code
function reader() {
  const stack = new Error().stack ?? "";
  for (const line of stack.split("\n")) {
    const m = line.match(FRAME);
    if (!m) continue;   // native frames (Object.entries ...) and the message line
    const where = decodeURIComponent(new URL(m[1]).pathname);
    if (where === SELF) continue;
    if (where.startsWith(EDITOR)) return null;
    return `${where.replace(/^\//, "")}:${m[2]}`;
  }
  return "unknown";
}

const isPlain = (v) => v !== null && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype;

function instrument(file, obj, path, seen) {
  if (seen.has(obj)) return;
  seen.add(obj);
  for (const key of Object.keys(obj)) {
    const d = Object.getOwnPropertyDescriptor(obj, key);
    if (!d.configurable || !("value" in d)) continue;
    const p = [...path, key];
    const id = `${file}|${pathText(p)}`;
    let value = d.value;
    if (isPlain(value)) instrument(file, value, p, seen);
    Object.defineProperty(obj, key, {
      enumerable: d.enumerable,
      configurable: true,
      get() {
        if (!reads.has(id)) {
          const where = reader();
          if (where) reads.set(id, where);
        }
        return value;
      },
      set(v) {
        value = v;
        if (isPlain(v)) instrument(file, v, p, new Set());
      },
    });
  }
}

/** Start recording reads of these config modules: [{ file, module }] */
export function trackConfig(sources) {
  for (const { file, module } of sources) {
    for (const [name, value] of Object.entries(module)) {
      if (isPlain(value)) instrument(file, value, [name], new Set());
    }
  }
  tracking = true;
}

/** Has the app read this value (or something inside it)? true when nothing is tracked. */
export function used(file, path) {
  if (!tracking) return true;
  return reads.has(`${file}|${pathText(path)}`);
}

/** Where the app first read a value ("src/main.js:93"), if it has */
export function readBy(file, path) {
  return reads.get(`${file}|${pathText(path)}`);
}
