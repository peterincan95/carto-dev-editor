import { defineConfig } from "vite";
import path from "node:path";
import devEditor from "../../server/vite.js";

// In a real project the editor is a linked package:
//   import devEditor from "carto-dev-editor/vite";
// Here it's imported from the package's own folder, and the alias stands in for the link.
export default defineConfig({
  root: import.meta.dirname,
  // Each sample keeps its own dependency cache: the two share node_modules and run at once
  cacheDir: path.resolve(import.meta.dirname, "../node_modules/.vite-arcgis"),
  server: { port: 5181, strictPort: true },
  build: { rollupOptions: { input: { map: path.resolve(import.meta.dirname, "index.html"), scene: path.resolve(import.meta.dirname, "scene.html") } } },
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
