import test from "node:test";
import assert from "node:assert/strict";
import { trackConfig, used, readBy } from "../src/track.js";
import { createConfigAccess } from "../src/config.js";

test("records the app's reads of config values, not the editor's", () => {
  const module = { CONFIG: { zoom: 10, scene: { weather: "sunny", shadows: true }, list: [1, 2] } };
  trackConfig([{ file: "src/config.js", module }]);
  const { CONFIG } = module;

  // Nothing read yet
  assert.equal(used("src/config.js", ["CONFIG", "zoom"]), false);

  // The editor's own reads (src/) don't count
  const cfg = createConfigAccess({ options: { config: [{ file: "src/config.js", module }] }, registry: { get: () => null } });
  assert.equal(cfg.get("src/config.js", ["CONFIG", "scene", "weather"]), "sunny");
  assert.equal(used("src/config.js", ["CONFIG", "scene", "weather"]), false);

  // The app's do (this file stands in for the app)
  assert.equal(CONFIG.scene.weather, "sunny");
  assert.equal(used("src/config.js", ["CONFIG", "scene", "weather"]), true);
  assert.equal(used("src/config.js", ["CONFIG", "scene"]), true);
  assert.equal(used("src/config.js", ["CONFIG", "scene", "shadows"]), false);
  assert.match(readBy("src/config.js", ["CONFIG", "scene", "weather"]), /track\.test\.js:\d+$/);

  // Values still behave like plain data
  CONFIG.zoom = 12;
  assert.equal(CONFIG.zoom, 12);
  assert.deepEqual(JSON.parse(JSON.stringify(CONFIG)), { zoom: 12, scene: { weather: "sunny", shadows: true }, list: [1, 2] });
  delete CONFIG.scene.shadows;
  assert.equal("shadows" in CONFIG.scene, false);
});
