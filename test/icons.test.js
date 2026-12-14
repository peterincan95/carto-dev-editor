import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createIcons, readIconsModule, writeIconsModule } from "../server/icons.js";

const CALCITE = {
  version: "2.3.3",
  icons: {
    "access-valve": { 17: "M0 0H17V17Z", alias: "['2.1.9', 'Public Works', 'water and sewer', 'access valve']", category: "Public Works" },
    4: { 21: [{ d: "M0 0H1V1Z" }, { d: "M2 2H3V3Z" }], alias: ["2.1.0", "Numbers", "team 4"], category: "Numbers", multiPath: true },
  },
};
const PIN = {
  "https://pinhead.ink/latest/index.complete.json": { version: "16.26.0", icons: Object.fromEntries(["a_frame_tent", "tent", "dome_tent", "tent_with_flag", "at_sign"].map((id) => [id, { svg: '<svg viewBox="0 0 15 15"><path d="M1 1H14V14Z"/></svg>' }])) },
  "https://pinhead.ink/id_metadata.json": { categories: { a_frame_tent: { super: "tent" }, tent: { super: "shelter" } } },
};

function fakeFetch(extra = {}) {
  const urls = [];
  const data = { "https://raw.githubusercontent.com/Esri/calcite-point-symbols/master/icons.json": CALCITE, ...PIN, ...extra };
  const fn = async (url) => { urls.push(url); return { ok: !!data[url], status: data[url] ? 200 : 404, json: async () => data[url] }; };
  fn.urls = urls;
  return fn;
}

test("icons: libraries are fetched once, normalised and cached", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "icons-"));
  const fetch = fakeFetch();
  const icons = createIcons({ root, fetch });
  const cal = await icons["icons-list"]({ lib: "calcite" });
  assert.equal(cal.version, "2.3.3");
  const valve = cal.icons.find((i) => i.id === "calcite/access-valve");
  assert.deepEqual(valve.box, [0, 0, 17, 17]);
  assert.deepEqual(valve.keywords, ["water and sewer", "access valve"]);
  assert.equal(cal.icons.find((i) => i.id === "calcite/4").d, "M0 0H1V1Z M2 2H3V3Z");
  const pin = await icons["icons-list"]({ lib: "pinhead" });
  assert.equal(pin.icons[0].category, "Shelter");   // a_frame_tent -> tent -> shelter
  assert.equal(pin.icons.at(-1).category, "Other");  // a category of one
  assert.deepEqual(pin.icons[0].box, [0, 0, 15, 15]);
  const n = fetch.urls.length;
  await createIcons({ root, fetch })["icons-list"]({ lib: "calcite" });   // a new server: from the cache
  assert.equal(fetch.urls.length, n);
  const libs = icons["icons-libraries"]();
  assert.equal(libs.find((l) => l.id === "pinhead").version, "16.26.0");
});

test("icons: install into the module, check for updates, update the icons in use", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "icons-"));
  let fetch = fakeFetch();
  let icons = createIcons({ root, fetch });
  icons.ensureModule();
  assert.deepEqual(readIconsModule(await fs.readFile(path.join(root, "src/icons.js"), "utf8")), {});
  await icons["icons-list"]({ lib: "pinhead" });
  icons["icons-install"]({ icons: [{ id: "pinhead/a_frame_tent", d: "M1 1H14V14Z", box: [0, 0, 15, 15], from: "pinhead 16.26.0" }, { id: "custom/logo", d: "M0 0L4 0L4 4Z", box: [0, 0, 4, 4], rule: "evenodd" }] });
  assert.throws(() => icons["icons-install"]({ icons: [{ id: "../evil", d: "M0 0" }] }));
  const mod = readIconsModule(await fs.readFile(path.join(root, "src/icons.js"), "utf8"));
  assert.equal(mod["custom/logo"].rule, "evenodd");
  // A new Pinhead: one icon changed, one added
  const next = { version: "16.27.0", icons: { a_frame_tent: { svg: '<svg viewBox="0 0 15 15"><path d="M2 2H13V13Z"/></svg>' }, yurt: { svg: '<svg viewBox="0 0 15 15"><path d="M0 0H1V1Z"/></svg>' } } };
  fetch = fakeFetch({ "https://pinhead.ink/latest/index.complete.json": next });
  icons = createIcons({ root, fetch });
  const check = await icons["icons-check"]({ lib: "pinhead" });
  assert.deepEqual([check.from, check.to], ["16.26.0", "16.27.0"]);
  assert.deepEqual(check.added, ["pinhead/yurt"]);
  assert.deepEqual(check.changed, ["pinhead/a_frame_tent"]);
  assert.deepEqual(check.stale, ["pinhead/a_frame_tent"]);
  const up = icons["icons-update-used"]({ lib: "pinhead" });
  assert.deepEqual(up.updated, ["pinhead/a_frame_tent"]);
  assert.equal(up.icons["pinhead/a_frame_tent"].d, "M2 2H13V13Z");
  assert.equal(up.icons["custom/logo"].d, "M0 0L4 0L4 4Z");
});

test("icons module round trip", () => {
  const icons = { "b/x": { d: "M0 0Z", box: [0, 0, 1, 1] }, "a/y": { d: "M1 1Z", box: [0, 0, 2, 2] } };
  const text = writeIconsModule(icons);
  assert.ok(text.indexOf('"a/y"') < text.indexOf('"b/x"'));
  assert.deepEqual(readIconsModule(text), icons);
  const m = {}; new Function("m", text.replace("export const ICONS", "m.ICONS"))(m);
  assert.deepEqual(m.ICONS, icons);
});
