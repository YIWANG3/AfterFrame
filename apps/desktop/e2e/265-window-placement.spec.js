// The window opens as large as it was left, and where (electron/windowPlacement.js).
// Larger than the screen there is now, it fills it; on a screen that is gone,
// it is on the one there is. Full screen is not remembered: it opens as it was
// before. Who never touched the window gets the size of every version.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");
const { launchApp, closeApp, collectCoverage } = require("./helpers/app");

test.skip(!!process.env.AFTERFRAME_E2E_WINDOW, "this run sets the window's size itself");
test.describe.configure({ mode: "serial" });

const mac = process.platform === "darwin";
let ctx;
let screen;
let left;

const evaluate = (fn, arg) => ctx.app.evaluate(fn, arg);
const bounds = () => evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds());
const setBounds = (to) => evaluate(({ BrowserWindow }, next) => BrowserWindow.getAllWindows()[0].setBounds(next), to);
const record = () => path.join(ctx.userDataDir, "afterframe", "window.json");
function writeRecord(text) {
  fs.mkdirSync(path.dirname(record()), { recursive: true });
  fs.writeFileSync(record(), text);
}
const close = async () => {
  await collectCoverage(ctx.app);
  await ctx.app.close();
};
const open = async () => { ctx = await launchApp({ reuseUserDataDir: ctx.userDataDir, keepCatalog: true }); };
const restart = async () => { await close(); await open(); };
// A screen whose pixels are no whole points (Windows at 125% or 150%, a
// scaled Mac display) puts a window on the nearest one.
function expectAt(now, then) {
  for (const side of ["x", "y", "width", "height"]) {
    expect(Math.abs(now[side] - then[side]), `${side}: ${JSON.stringify(now)}, not ${JSON.stringify(then)}`).toBeLessThanOrEqual(1);
  }
}

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "window-placement", catalogFixture: "empty" });
  screen = await evaluate(({ screen: s }) => s.getPrimaryDisplay().workArea);
  // Smaller than it opens, and off the corner, as far as this screen has room.
  left = {
    width: Math.max(Math.min(1080, screen.width), Math.min(1440, screen.width) - 110),
    height: Math.max(Math.min(720, screen.height), Math.min(920, screen.height) - 70),
  };
  left.x = screen.x + Math.min(30, screen.width - left.width);
  left.y = screen.y + Math.min(20, screen.height - left.height);
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
});

test("untouched, it opens as it always did, and nothing is kept", async () => {
  const first = await bounds();
  expect(first.width).toBe(Math.min(1440, screen.width));
  await restart();
  expectAt(await bounds(), first);
  expect(fs.existsSync(record())).toBe(false);
});

test("resized and moved, it opens there the next time", async () => {
  await setBounds(left);
  await expect.poll(async () => Math.abs((await bounds()).height - left.height)).toBeLessThanOrEqual(1);
  const was = await bounds();
  await restart();
  expectAt(await bounds(), was);
  // And once more, now untouched.
  await restart();
  expectAt(await bounds(), was);
});

test("full screen is not kept: it opens as it was before", async () => {
  const was = await bounds();
  await evaluate(({ BrowserWindow }) => new Promise((resolve) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.once("enter-full-screen", resolve);
    win.setFullScreen(true);
    setTimeout(resolve, 5_000);
  }));
  await expect.poll(() => evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFullScreen())).toBe(true);
  await restart();
  expect(await evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFullScreen())).toBe(false);
  expectAt(await bounds(), was);
});

test("maximized on Windows, it opens maximized, and goes back to its size", async () => {
  test.skip(mac, "on the Mac a zoomed window is a large one");
  const was = await bounds();
  await evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].maximize());
  await expect.poll(() => evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMaximized())).toBe(true);
  await restart();
  expect(await evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMaximized())).toBe(true);
  await evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].unmaximize());
  await expect.poll(async () => Math.abs((await bounds()).width - was.width)).toBeLessThanOrEqual(1);
  expectAt(await bounds(), was);
});

test("larger than the screen there is now, it fills it", async () => {
  await close();
  writeRecord(JSON.stringify({ x: screen.x + 40, y: screen.y + 40, width: screen.width + 900, height: screen.height + 500 }));
  await open();
  expectAt(await bounds(), screen);
});

test("on a screen that is gone, it is on the one there is, as large as it was", async () => {
  await close();
  writeRecord(JSON.stringify({ x: screen.x + 50_000, y: screen.y, width: left.width, height: left.height }));
  await open();
  const now = await bounds();
  expectAt({ ...now, x: 0, y: 0 }, { ...left, x: 0, y: 0 });
  expect(now.x).toBeGreaterThanOrEqual(screen.x);
  expect(now.y).toBeGreaterThanOrEqual(screen.y);
  expect(now.x + now.width).toBeLessThanOrEqual(screen.x + screen.width);
  expect(now.y + now.height).toBeLessThanOrEqual(screen.y + screen.height);
});

test("a file that says nothing useful is no record", async () => {
  await close();
  writeRecord("{\"x\": 12, \"width\": ");
  await open();
  expect((await bounds()).width).toBe(Math.min(1440, screen.width));
});
