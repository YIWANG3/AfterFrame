// The Mac's Dock on the first run of a new version (electron/dockIcon.js, docs/auto-update.md).
// The Dock keeps the icon of the version before when an update opens the app again, so that run
// sets the new one itself, and later runs leave it to the system. A dev app does neither unless
// AFTERFRAME_DOCK_ICON names an icon. What the Dock then draws is not read back here: that is a
// step of the check by hand in docs/auto-update.md.

const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp } = require("./helpers/app");

test.skip(Boolean(process.env.AFTERFRAME_E2E_EXECUTABLE), "a packaged app runs nothing before its own code");

const { version } = require("../package.json");
const ICON = path.join(__dirname, "..", "build", "icon.icns");
const onMac = process.platform === "darwin";

let userDataDir;
test.beforeAll(() => { userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-dock-icon-")); });
test.afterAll(() => fs.rmSync(userDataDir, { recursive: true, force: true }));

// The app opened and quit: the icons it gave the Dock, and the version it left on record.
async function run({ icon = ICON } = {}) {
  const { app } = await launchApp({
    noCatalog: true, reuseUserDataDir: userDataDir,
    mainPreload: path.join(__dirname, "helpers", "record-dock-icon.cjs"),
    env: icon ? { AFTERFRAME_DOCK_ICON: icon } : {},
  });
  const icons = await app.evaluate(() => globalThis.dockIcons).finally(() => closeApp(app));
  return { icons, recorded: fs.existsSync(recordFile()) ? JSON.parse(fs.readFileSync(recordFile(), "utf8")).version : null };
}
const recordFile = () => path.join(userDataDir, "afterframe", "dock-icon.json");
// From the app's .icns: 1024 px, so sharp at any size the Dock has.
const SET = { icons: [{ width: 1024, height: 1024 }], recorded: version };

test("the first run of a new version gives the Dock its icon, and the next one doesn't", async () => {
  test.setTimeout(180_000);
  expect(await run({ icon: null }), "a dev app").toEqual({ icons: [], recorded: null });
  if (!onMac) {
    expect(await run(), "no Dock here").toEqual({ icons: [], recorded: null });
    return;
  }
  // 0.6.3 and before left no record.
  expect(await run(), "updated from a version without a record").toEqual(SET);
  expect(await run(), "opened again").toEqual({ icons: [], recorded: version });

  fs.writeFileSync(recordFile(), JSON.stringify({ version: "0.0.1" }));
  expect(await run(), "updated from a version with one").toEqual(SET);
  expect(await run({ icon: path.join(userDataDir, "none.icns") }), "opened again").toEqual({ icons: [], recorded: version });
});

test("an icon that can't be read is no reason not to start, and is tried again", async () => {
  test.skip(!onMac, "no Dock here");
  fs.rmSync(recordFile(), { force: true });
  expect(await run({ icon: path.join(userDataDir, "none.icns") })).toEqual({ icons: [], recorded: null });
  expect(await run()).toEqual(SET);
});
