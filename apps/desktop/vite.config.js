const { defineConfig, searchForWorkspaceRoot } = require("vite");
const react = require("@vitejs/plugin-react");
const { maplibreClassicWorker } = require("./vite.maplibre-worker.cjs");
const { coverageTables } = require("./scripts/lib/coverage-tables.cjs");
const { resolve } = require("path");

// The annotation system prompt is the sidecar's file, read by src/api/browser/
// llm.js as @sidecar-data/annotation_prompt.json (one text, both sides). Only
// the web build bundles it, but the web e2e suite and vitest run on this
// config, so the alias lives here too.
const SIDECAR_DATA = resolve(__dirname, "../../services/sidecar/src/media_workspace/data");

// AFTERFRAME_COVERAGE=1 (npm run e2e:coverage) builds an istanbul-instrumented
// renderer: every src/ module reports hit counts into window.__coverage__,
// which e2e/helpers/app.js harvests before each app closes. Never on for a
// normal build — the instrumented bundle is slower and much larger. The
// plugin is ESM-only, hence the dynamic import inside an async config.
const coverageBuild = process.env.AFTERFRAME_COVERAGE === "1";
async function coveragePlugins() {
  if (!coverageBuild) return [];
  const { default: istanbul } = await import("vite-plugin-istanbul");
  return [istanbul({
    include: ["src/**/*.{js,jsx}", "features/index.js", "features/**/renderer/**/*.{js,jsx}"],
    exclude: ["node_modules", "**/*.test.{js,jsx}"],
    extension: [".js", ".jsx"],
    requireEnv: false,
    forceBuildInstrument: true,
  }), coverageTables()];
}

module.exports = defineConfig(async () => ({
  base: "./",
  plugins: [react(), maplibreClassicWorker(), ...(await coveragePlugins())],
  resolve: { alias: { "@sidecar-data": SIDECAR_DATA } },
  // The coverage build writes no source maps. The istanbul plugin turns
  // build.sourcemap on, and that stays: it is what makes the transforms
  // before it hand over the map the instrumenter stores in each module's
  // coverage data, which is all the report reads. The maps Rollup would write
  // for the finished chunks are read by nothing, and collapsing them for the
  // instrumented bundle took the build past a 4 GB heap (nightly 2026-11-10;
  // about 2.5 GB without them, the coverage data byte for byte the same).
  ...(coverageBuild ? { build: { rollupOptions: { output: { sourcemap: false } } } } : {}),
  // vitest (npm run test:renderer): the renderer's tests, in src/ and in the
  // feature modules' renderer/ trees. Their electron/ tests are node:test
  // files (npm run test:electron), which vitest must not pick up.
  test: { include: ["src/**/*.test.{js,jsx}", "features/*.test.js", "features/**/renderer/**/*.test.{js,jsx}"] },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    fs: { allow: [searchForWorkspaceRoot(__dirname), SIDECAR_DATA] },
  },
}));
