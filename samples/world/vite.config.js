import { defineConfig } from "vite";
import path from "node:path";
import devEditor from "../../server/vite.js";

// In a real project the editor is a linked package:
//   import devEditor from "carto-dev-editor/vite";
// Here it's imported from the package's own folder, and the alias stands in for the link.
// The data in public/data is built by scripts/build-world-data.py (not in git).
export default defineConfig({
  root: import.meta.dirname,
  cacheDir: path.resolve(import.meta.dirname, "../node_modules/.vite-world"),
  server: { port: 5184, strictPort: true },
  resolve: { alias: { "carto-dev-editor": path.resolve(import.meta.dirname, "../../src/index.js") } },
  plugins: [
    devEditor({
      copy: ["src/strings.js"],
      css: ["src/style.css"],
      config: ["src/config.js"],
      icons: "src/icons.js",
      effects: "src/symbol-effects.js",
    }),
  ],
});
