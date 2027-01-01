// A clip Chromium can't decode gets an H.264 copy, which takes seconds to make, and the lightbox
// plays the copy once it is there. Whoever had stepped on to the next clip by then saw the copy
// of the one before under the next one's name, and rated what they didn't see.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launchApp, closeApp, importThroughToolbar, byImagePath } = require("./helpers/app");

const SAMPLE = path.join(__dirname, "fixtures", "test-videos", "z-sample-video.mp4");

let ctx, dir, first, second, copy;

test.beforeAll(async () => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-video-copy-")));
  [first, second] = ["first", "second"].map((name) => path.join(dir, `${name}.mp4`));
  // The same picture, in files that differ: an empty box named after each at the end.
  for (const file of [first, second]) {
    const name = Buffer.from(path.basename(file));
    const box = Buffer.alloc(8);
    box.writeUInt32BE(8 + name.length);
    box.write("free", 4, "latin1");
    fs.writeFileSync(file, Buffer.concat([fs.readFileSync(SAMPLE), box, name]));
  }
  copy = path.join(dir, "h264.mp4");
  fs.copyFileSync(SAMPLE, copy);

  ctx = await launchApp({ testName: "video-copy", catalogFixture: "empty" });
  await importThroughToolbar(ctx.app, ctx.window, [first, second]);
  for (const file of [first, second]) await expect(card(file)).toHaveAttribute("data-asset-type", "video", { timeout: 30_000 });
  // The web player on macOS too, and copies that are done when the test says so.
  await ctx.app.evaluate(({ ipcMain }) => {
    globalThis.copies = { asked: [], made: {} };
    for (const channel of ["app:native-video-open", "app:video-proxy"]) ipcMain.removeHandler(channel);
    ipcMain.handle("app:native-video-open", () => null);
    ipcMain.handle("app:video-proxy", (_event, file) => globalThis.copies.made[file]
      || new Promise((done) => { globalThis.copies.asked.push({ file, done }); }));
  });
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

const card = (file) => ctx.window.locator(`[data-gallery-item='true']${byImagePath(file)}`);
const preparing = () => ctx.window.getByText("Preparing video…", { exact: true });
const plays = (file) => expect(ctx.window.locator("[data-video-engine] video")).toHaveAttribute("src", new RegExp(path.basename(file).replace(".", "\\.")));
// What the player says of a clip it can't decode. This machine may be able to.
const cannotDecode = () => ctx.window.locator("[data-video-engine] video").dispatchEvent("error");
const asked = (file) => ctx.app.evaluate((_electron, wanted) => globalThis.copies.asked.some((one) => one.file === wanted), file);
// The first that was asked for is done; one asked for meanwhile is still being made.
const finish = (file, result) => ctx.app.evaluate((_electron, { wanted, made }) => {
  globalThis.copies.made[wanted] = made;
  globalThis.copies.asked.find((one) => one.file === wanted).done(made);
}, { wanted: file, made: result });
// Which clip is up is what the filmstrip says: a machine that can't decode HEVC (GitHub's Windows)
// asks for the copy by itself, and may be playing it already.
const step = async (from, to) => {
  const order = await ctx.window.locator("[data-gallery-item='true']").evaluateAll((cards) => cards.map((one) => one.dataset.imagePath));
  await ctx.window.keyboard.press(order.indexOf(to) > order.indexOf(from) ? "ArrowRight" : "ArrowLeft");
  await expect(ctx.window.locator("[data-layer='lightbox'] .lightbox-filmstrip [data-on='true']")).toHaveAttribute("title", path.basename(to));
};

test.afterEach(async () => {
  await ctx.window.keyboard.press("Escape");
  await expect(ctx.window.locator("[data-video-engine]")).toHaveCount(0);
});

test("a copy that is done after stepping on doesn't take the next clip's place, and is there on the way back", async () => {
  await card(first).dblclick();
  await plays(first);
  await cannotDecode();
  await expect(preparing()).toBeVisible();
  await expect.poll(() => asked(first)).toBe(true);

  await step(first, second);
  await plays(second);
  await finish(first, copy);
  await ctx.window.waitForTimeout(1_000); // a fixed window: the copy must NOT come up during it
  await plays(second);

  // Back on the clip it was made for, the copy is what plays.
  await step(second, first);
  await cannotDecode();
  await plays(copy);
  await expect(preparing()).toHaveCount(0);
});

test("stepping on and back while the copy is made: it plays as soon as the first one is done", async () => {
  await card(second).dblclick();
  await plays(second);
  await cannotDecode();
  await expect.poll(() => asked(second)).toBe(true);
  await step(second, first);
  await step(first, second);
  await cannotDecode();
  await expect(preparing()).toBeVisible();
  await finish(second, copy);
  await plays(copy);
  await expect(preparing()).toHaveCount(0);
});
