// Icon libraries for the symbol editor, and the project's icons module.
//
// Libraries: Calcite Point Symbols (Esri; redistributed unmodified under the
// Esri Master License Agreement) and Pinhead (CC0). Each library's index (every
// icon's id, name, category, keywords and path) is fetched once and kept in
// node_modules/.cache/carto-dev-editor/. It's refreshed only by "Check for
// updates" (icons-check), which says what changed.
//
// Icons a symbol uses are copied into the project's icons module (the plugin's
// `icons` option, default src/icons.js), so the built app never fetches them:
//
//   export const ICONS = {
//     "pinhead/house": { "d": "M...", "box": [0, 0, 15, 15], "from": "pinhead 16.26.0" },
//   };
//
// A library update changes an icon in the project only when you choose to
// (icons-update-used). Uploaded SVGs are kept there too, as "custom/<name>".
import fs from "node:fs";
import path from "node:path";

const CALCITE_URL = "https://raw.githubusercontent.com/Esri/calcite-point-symbols/master/icons.json";
const PINHEAD = "https://pinhead.ink";

const humanize = (id) => id.replace(/[_-]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());

export const LIBRARIES = {
  calcite: {
    label: "Calcite Point Symbols",
    licence: "© Esri. Redistributed unmodified under the Esri Master License Agreement.",
    home: "https://developers.arcgis.com/calcite-design-system/icons/?library=Point%20Symbols",
    async fetch(get) {
      const data = await get(CALCITE_URL);
      const icons = Object.entries(data.icons ?? {}).map(([name, v]) => {
        const size = ["21", "17", "13"].find((s) => v[s]);
        if (!size) return null;
        const paths = Array.isArray(v[size]) ? v[size] : [v[size]];
        const d = paths.map((p) => (typeof p === "string" ? p : p.d)).filter(Boolean).join(" ");
        // alias is a list, or sometimes the text of one ("['2.1.9', 'Public Works', ...]")
        const alias = Array.isArray(v.alias) ? v.alias : String(v.alias ?? "").match(/'([^']*)'|"([^"]*)"/g)?.map((s) => s.slice(1, -1)) ?? [];
        const keywords = alias.filter((a) => !/^\d+(\.\d+)*$/.test(a) && a !== v.category);
        return { id: `calcite/${name}`, name: humanize(name), category: v.category || "Other", keywords, d, box: [0, 0, +size, +size] };
      }).filter(Boolean);
      return { version: String(data.version ?? ""), icons };
    },
  },
  pinhead: {
    label: "Pinhead",
    licence: "CC0 (public domain)",
    home: "https://pinhead.ink/",
    async fetch(get) {
      const [data, meta] = await Promise.all([get(`${PINHEAD}/latest/index.complete.json`), get(`${PINHEAD}/id_metadata.json`).catch(() => ({}))]);
      const cats = meta.categories ?? {};
      // An icon's category: the top of the noun hierarchy above the longest noun in its id
      const top = (k, seen = new Set()) => {
        const sup = cats[k]?.super;
        const s = Array.isArray(sup) ? sup[0] : sup;
        if (!s || seen.has(s)) return k;
        seen.add(k);
        return cats[s] ? top(s, seen) : s;
      };
      const nouns = Object.keys(cats).sort((a, b) => b.length - a.length);
      const categoryOf = (id) => {
        const noun = nouns.find((n) => id === n || id.endsWith(`_${n}`) || id.startsWith(`${n}_`) || id.includes(`_${n}_`));
        return noun ? humanize(top(noun)) : "Other";
      };
      const icons = Object.entries(data.icons ?? {}).map(([id, v]) => {
        const svg = v.svg ?? "";
        const d = [...svg.matchAll(/<path[^>]*\sd="([^"]+)"/g)].map((m) => m[1]).join(" ");
        const vb = svg.match(/viewBox="([^"]+)"/)?.[1]?.split(/[\s,]+/).map(Number) ?? [0, 0, 15, 15];
        if (!d) return null;
        return {
          id: `pinhead/${id}`, name: humanize(id), category: categoryOf(id), keywords: id.split("_"),
          d, box: [vb[0], vb[1], vb[0] + vb[2], vb[1] + vb[3]], ...(v.sensitive ? { sensitive: v.sensitive } : {}),
        };
      }).filter(Boolean);
      // Roots with only a few icons go under Other, so the category list stays short
      const count = {};
      for (const ic of icons) count[ic.category] = (count[ic.category] ?? 0) + 1;
      for (const ic of icons) if (count[ic.category] < 4) ic.category = "Other";
      return { version: String(data.version ?? ""), icons };
    },
  },
};

// The icons module: generated, one icon a line, JSON between the braces
const HEADER = `// Icons this app's symbols use, copied from their libraries by the dev editor
// (carto-dev-editor) so the built app never fetches them. Generated: edit
// symbols in the editor rather than here.
// Calcite Point Symbols © Esri (Esri Master License Agreement). Pinhead: CC0.
`;
export function readIconsModule(text) {
  const m = String(text ?? "").match(/export const ICONS = (\{[\s\S]*\});/);
  if (!m) return {};
  try { return JSON.parse(m[1]); } catch { return {}; }
}
export function writeIconsModule(icons) {
  const ids = Object.keys(icons).sort();
  const body = ids.map((id) => `  ${JSON.stringify(id)}: ${JSON.stringify(icons[id])}`).join(",\n");
  return `${HEADER}export const ICONS = {${ids.length ? `\n${body}\n` : ""}};\n`;
}

const ID = /^(calcite|pinhead|custom)\/[\w.-]{1,80}$/;
const D = /^[\sMmLlHhVvCcSsQqTtAaZz0-9.,eE+-]{1,200000}$/;

export function createIcons({ root, file = "src/icons.js", onWrite = () => {}, fetch: fetchImpl = globalThis.fetch }) {
  const cacheDir = path.resolve(root, "node_modules/.cache/carto-dev-editor");
  const moduleFile = path.resolve(root, file);
  const memo = {};
  const get = async (url) => {
    const res = await fetchImpl(url);
    if (!res.ok) throw new Error(`${url} answered ${res.status}.`);
    return res.json();
  };
  const cachePath = (lib) => path.join(cacheDir, `icons-${lib}.json`);
  const libOf = (lib) => {
    if (!LIBRARIES[lib]) throw new Error(`Unknown icon library "${lib}".`);
    return LIBRARIES[lib];
  };

  async function fetchLib(lib) {
    const data = await libOf(lib).fetch(get);
    const out = { ...data, checked: new Date().toISOString() };
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(cachePath(lib), JSON.stringify(out));
    return (memo[lib] = out);
  }
  function cached(lib) {
    if (memo[lib]) return memo[lib];
    try { return (memo[lib] = JSON.parse(fs.readFileSync(cachePath(lib), "utf8"))); } catch { return null; }
  }
  const readModule = () => { try { return readIconsModule(fs.readFileSync(moduleFile, "utf8")); } catch { return {}; } };
  function writeModule(icons) {
    const text = writeIconsModule(icons);
    fs.mkdirSync(path.dirname(moduleFile), { recursive: true });
    onWrite(moduleFile, text);
    fs.writeFileSync(moduleFile, text);
  }
  // Icons in the project whose library path has changed since they were copied
  const stale = (lib, data) => {
    const now = new Map(data.icons.map((i) => [i.id, i]));
    return Object.entries(readModule()).filter(([id, ic]) => id.startsWith(`${lib}/`) && now.has(id) && now.get(id).d !== ic.d).map(([id]) => id);
  };

  return {
    /** Create an empty icons module if there isn't one, so the app can import it */
    ensureModule() {
      if (!fs.existsSync(moduleFile)) writeModule({});
    },
    "icons-libraries": () => Object.entries(LIBRARIES).map(([id, l]) => {
      const c = cached(id);
      return { id, label: l.label, licence: l.licence, home: l.home, version: c?.version ?? null, checked: c?.checked ?? null, count: c?.icons.length ?? null };
    }),
    // Every icon of a library: fetched the first time, then from the cache
    "icons-list": async ({ lib }) => {
      const data = cached(lib) ?? (await fetchLib(lib));
      return { version: data.version, checked: data.checked, icons: data.icons, stale: stale(lib, data) };
    },
    // Fetch the library again and say what changed
    "icons-check": async ({ lib }) => {
      const before = cached(lib);
      const after = await fetchLib(lib);
      const old = new Map((before?.icons ?? []).map((i) => [i.id, i]));
      const ids = new Set(after.icons.map((i) => i.id));
      return {
        from: before?.version ?? null, to: after.version, checked: after.checked,
        added: after.icons.filter((i) => !old.has(i.id)).map((i) => i.id),
        removed: [...old.keys()].filter((id) => !ids.has(id)),
        changed: after.icons.filter((i) => old.has(i.id) && old.get(i.id).d !== i.d).map((i) => i.id),
        stale: stale(lib, after),
      };
    },
    // Copy icons into the project: [{ id, d, box, rule?, from? }]
    "icons-install": ({ icons = [] }) => {
      const mod = readModule();
      for (const ic of icons) {
        if (!ID.test(ic.id ?? "") || !D.test(ic.d ?? "")) throw new Error(`"${ic.id}" isn't an icon the editor can copy.`);
        const box = Array.isArray(ic.box) && ic.box.length === 4 && ic.box.every(Number.isFinite) ? ic.box : [0, 0, 16, 16];
        mod[ic.id] = { d: ic.d, box, ...(ic.rule === "evenodd" ? { rule: "evenodd" } : {}), ...(ic.from ? { from: String(ic.from).slice(0, 60) } : {}) };
      }
      writeModule(mod);
      return { icons: mod };
    },
    // Bring a library's icons in the project up to its cached version
    "icons-update-used": ({ lib }) => {
      const data = cached(lib);
      if (!data) throw new Error("Check the library for updates first.");
      const now = new Map(data.icons.map((i) => [i.id, i]));
      const mod = readModule();
      const ids = stale(lib, data);
      for (const id of ids) mod[id] = { ...mod[id], d: now.get(id).d, box: now.get(id).box, from: `${lib} ${data.version}` };
      if (ids.length) writeModule(mod);
      return { updated: ids, icons: mod };
    },
    "icons-module": () => readModule(),
  };
}
