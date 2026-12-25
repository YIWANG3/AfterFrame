// Playwright config for AfterFrame Electron E2E smoke tests.
// Tests live in ./e2e/, each launching its own Electron instance against the
// production build (dist/index.html). Renderer must be built before running:
//   npm run build && npm run e2e
//
// One worker and no retries by default. Hosted CI splits whole files by
// estimated runtime per platform. Locally, --workers=3 runs all
// of it in about 9 minutes on an M-series Mac (2026-11-30; one CI runner took
// 29 to 42): every launch has its own user-data directory, catalog and
// MCP port (e2e/helpers/app.js), so specs don't share state, with one
// exception. The system clipboard is the machine's, not the app's: the specs
// that write it and read it back are the "clipboard" project, which runs one
// test at a time while the rest go on beside it. A new spec that touches the
// clipboard goes in that list.

const path = require("node:path");
const { defineConfig } = require("@playwright/test");
const { otherShards } = require("./scripts/lib/e2e-shards.cjs");

// On a computer someone is working at, the specs try another one first: each
// opens the app's window and takes the focus. Its owner sets this for the
// agents there (docs/developer-setup.md, "E2E on another machine"); nothing in
// the repository does. The command below sets E2E_HERE when it falls back.
// Only `playwright test` is stopped: a unit test reads this file too.
if (process.env.AFTERFRAME_E2E_REMOTE_FIRST === "1" && process.env.AFTERFRAME_E2E_HERE !== "1" &&
  process.argv[2] === "test" && !process.argv.includes("--list")) {
  throw new Error(
    "Someone is working at this computer, and the specs' windows would interrupt them.\n" +
    "Start the specs with this, from apps/desktop. It uses another machine, or this one when none is free:\n\n" +
    "  npm run e2e:remote -- <spec>            a Mac\n" +
    "  npm run e2e:remote -- windows <spec>    Windows\n\n" +
    "What it can't run, such as a config of your own: AFTERFRAME_E2E_HERE=1.",
  );
}

const testDir = path.join(__dirname, "e2e");
const excluded = ["**/.artifacts/**", ...otherShards(testDir, process.env.AFTERFRAME_E2E_SHARD)];

const CLIPBOARD_SPECS = [
  "05-catalog.spec.js",
  "10-settings.spec.js",
  "39-context-menu-selection.spec.js",
  "42-drop-and-menu.spec.js",
  "69-flags-tags-shortcuts.spec.js",
  "122-agent-clients.spec.js",
  "224-copy-small-image.spec.js",
].map((file) => `**/${file}`);

module.exports = defineConfig({
  testDir,
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  outputDir: "./e2e/.artifacts",
  projects: [
    { name: "electron", testIgnore: [...CLIPBOARD_SPECS, ...excluded] },
    { name: "clipboard", testMatch: CLIPBOARD_SPECS, testIgnore: excluded, workers: 1 },
  ],
});
