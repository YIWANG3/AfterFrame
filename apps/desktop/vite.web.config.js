// Static web build (npm run build:web) — same source tree as the desktop
// renderer, web.html entry only. Output is a self-contained static site.
const { defineConfig, searchForWorkspaceRoot } = require("vite");
const { maplibreClassicWorker } = require("./vite.maplibre-worker.cjs");
const react = require("@vitejs/plugin-react");
const { resolve } = require("path");

// The annotation system prompt is the sidecar's file, read by src/api/browser/
// llm.js as @sidecar-data/annotation_prompt.json (one text, both sides).
const SIDECAR_DATA = resolve(__dirname, "../../services/sidecar/src/media_workspace/data");

// demo.html asks for the app's chunk up front: web-main imports it only once it
// runs itself, a round trip later.
const preloadApp = {
  name: "preload-app-chunk",
  transformIndexHtml: {
    order: "post",
    handler(html, { bundle, filename }) {
      const app = Object.values(bundle || {}).find((chunk) => chunk.isDynamicEntry && chunk.moduleIds?.some((id) => id.endsWith("/src/App.jsx")));
      if (!app || !filename.endsWith("demo.html")) return html;
      return { html, tags: [app.fileName].map((file) => ({ tag: "link", attrs: { rel: "modulepreload", crossorigin: true, href: `./${file}` }, injectTo: "head" })) };
    },
  },
};

module.exports = defineConfig({
  base: "./",
  plugins: [react(), maplibreClassicWorker(), preloadApp],
  resolve: { alias: { "@sidecar-data": SIDECAR_DATA } },
  server: { fs: { allow: [searchForWorkspaceRoot(__dirname), SIDECAR_DATA] } },
  build: {
    outDir: "dist-web",
    rollupOptions: {
      input: { web: resolve(__dirname, "web.html"), demo: resolve(__dirname, "demo.html") },
    },
  },
});
