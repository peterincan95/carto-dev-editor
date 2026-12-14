import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createPrefs, PREFS_FILE } from "../server/prefs.js";

test("prefs: empty without a file, then saved, deduped and sorted, other keys kept", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "prefs-"));
  const prefs = createPrefs({ root });
  assert.deepEqual(await prefs["prefs-get"](), {});
  await fs.writeFile(path.join(root, PREFS_FILE), JSON.stringify({ other: 1 }));
  await prefs["prefs-set"]({ settings: { added: ["CONFIG.b", "CONFIG.a", "CONFIG.a", 3], hidden: "nope" } });
  const saved = JSON.parse(await fs.readFile(path.join(root, PREFS_FILE), "utf8"));
  assert.deepEqual(saved, { other: 1, settings: { added: ["CONFIG.a", "CONFIG.b"], hidden: [] } });
  assert.deepEqual(await prefs["prefs-get"](), saved);
});
