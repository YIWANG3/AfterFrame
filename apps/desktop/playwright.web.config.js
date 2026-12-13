// Web-build smoke suite: drives web.html in a real Chromium against the vite
// dev server (dev mode on purpose — StrictMode double-invocation is part of
// what we want covered). Separate from playwright.config.js, which launches
// the Electron app.
//
// The built page evaluates its modules in another order than the dev server
// does (whatever two chunks share runs before either), so the phone's specs run
// on the build too: what they check hangs on a switch read before the app. So
// does the map's: only the build shows whether the worker file is shipped.
// The capture sort runs against the same four photos as the desktop test.
// testMatch takes file names: a regular expression is matched against the
// whole absolute path.
const { defineConfig } = require("@playwright/test");

module.exports = defineConfig({
  testDir: "./e2e-web",
  timeout: 60_000,
  workers: 1,
  outputDir: "e2e-web/.artifacts",
  use: { trace: "retain-on-failure" },
  projects: [
    { name: "dev", use: { baseURL: "http://127.0.0.1:5190" } },
    { name: "built", testMatch: ["08-try-phone.spec.js", "09-web-map.spec.js", "10-capture-sort.spec.js"], use: { baseURL: "http://127.0.0.1:5192" } },
  ],
  webServer: [
    {
      command: "npx vite --port 5190 --strictPort",
      url: "http://127.0.0.1:5190/web.html",
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
    {
      // Never a server already there: it would serve an older build.
      command: "npx vite build --config vite.web.config.js && npx vite preview --config vite.web.config.js --host 127.0.0.1 --port 5192 --strictPort",
      url: "http://127.0.0.1:5192/web.html",
      reuseExistingServer: false,
      timeout: 180_000,
    },
  ],
});
