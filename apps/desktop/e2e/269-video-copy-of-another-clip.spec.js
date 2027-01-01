// A clip Chromium can't decode gets an H.264 copy, which takes seconds to make, and the lightbox
// plays the copy once it is there. Whoever had stepped on to the next clip by then saw the copy
// of the one before under the next one's name, and rated what they didn't see.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launchApp, closeApp, importThroughToolbar, byImagePath } = require("./helpers/app");

const SAMPLE = path.join(__dirname, "fixtures", "test-videos", "z-sample-video.mp4");

let ctx, dir, first, second, copyOfFirst, copyOfSecond;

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
  [copyOfFirst, copyOfSecond] = ["h264-a", "h264-b"].map((name) => path.join(dir, `${name}.mp4`));
  for (const file of [copyOfFirst, copyOfSecond]) fs.copyFileSync(SAMPLE, file);

  ctx = await launchApp({ testName: "video-copy", catalogFixture: "empty" });
  await importThroughToolbar(ctx.app, ctx.window, [first, second]);
  for (const file of [first, second]) await expect(card(file)).toHaveAttribute("data-asset-type", "video", { timeout: 30_000 });
  // The web player on macOS too, and copies that are done when the test says so.
  await ctx.app.evaluate(({ ipcMain }) => {
    globalThis.copies = [];
    for (const channel of ["app:native-video-open", "app:video-proxy"]) ipcMain.removeHandler(channel);
    ipcMain.handle("app:native-video-open", () => null);
    ipcMain.handle("app:video-proxy", (_event, file) => new Promise((done) => { globalThis.copies.push({ file, done }); }));
  });
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

const card = (file) => ctx.window.locator(`[data-gallery-item='true']${byImagePath(file)}`);
const video = () => ctx.window.locator("[data-video-engine] video");
const preparing = () => ctx.window.getByText("Preparing video…", { exact: true });
// Which file the player has. That a copy really plays is for 14-video.
const hasFile = (file) => expect(video()).toHaveAttribute("src", new RegExp(path.basename(file).replace(".", "\\.")));
const asked = (file) => ctx.app.evaluate((_electron, wanted) => globalThis.copies.filter((one) => one.file === wanted).length, file);
// The last copy asked for of this clip is done, or couldn't be made (null), and the page knows.
async function finish(file, made) {
  await ctx.app.evaluate((_electron, { wanted, result }) => globalThis.copies.findLast((one) => one.file === wanted).done(result), { wanted: file, result: made });
  await ctx.window.evaluate(async () => {
    await window.mediaWorkspace.getSummary(); // answered after the copy was
    for (let i = 0; i < 2; i += 1) await new Promise((drawn) => { requestAnimationFrame(drawn); });
  });
}
// What the player says of a clip it can't decode, on a machine that can too. One that can't
// (GitHub's Windows has no HEVC) says so by itself as the clip loads: after that.
async function cannotDecode() {
  await video().evaluate((v) => v.readyState >= 1 || v.error || new Promise((done) => {
    for (const event of ["loadedmetadata", "error"]) v.addEventListener(event, () => done(), { once: true });
  }));
  await video().dispatchEvent("error");
}
async function step(from, to) {
  const order = await ctx.window.locator("[data-gallery-item='true']").evaluateAll((cards) => cards.map((one) => one.dataset.imagePath));
  await ctx.window.keyboard.press(order.indexOf(to) > order.indexOf(from) ? "ArrowRight" : "ArrowLeft");
  await expect(ctx.window.locator("[data-layer='lightbox'] .lightbox-filmstrip [data-on='true']")).toHaveAttribute("title", path.basename(to));
}
// From the other clip: closed on this one, the lightbox would still have its copy.
async function open(file) {
  const other = file === first ? second : first;
  await card(other).dblclick();
  await expect(video()).toBeVisible();
  await step(other, file);
  await hasFile(file);
  await cannotDecode();
  await expect.poll(() => asked(file)).toBe(1);
  await expect(preparing()).toBeVisible();
}

test.afterEach(async () => {
  await ctx.app.evaluate(() => { for (const one of globalThis.copies.splice(0)) one.done(null); });
  await ctx.window.keyboard.press("Escape");
  await expect(ctx.window.locator("[data-video-engine]")).toHaveCount(0);
});

test("a copy that is done after stepping on doesn't take the next clip's place, and is there on the way back", async () => {
  await open(first);
  await step(first, second);
  await finish(first, copyOfFirst);
  await hasFile(second);

  await step(second, first);
  await hasFile(copyOfFirst);
  await expect(preparing()).toHaveCount(0);
  expect(await asked(first)).toBe(1);
});

test("stepping on and back while the copy is made waits for that one", async () => {
  await open(first);
  await step(first, second);
  await step(second, first);
  await hasFile(first);
  await expect(preparing()).toBeVisible();
  await cannotDecode();
  await finish(first, copyOfFirst);
  await hasFile(copyOfFirst);
  await expect(preparing()).toHaveCount(0);
  expect(await asked(first)).toBe(1);
});

test("two clips whose copies are made at once each get their own", async () => {
  await open(first);
  await step(first, second);
  await hasFile(second);
  await cannotDecode();
  await expect.poll(() => asked(second)).toBe(1);

  await finish(first, copyOfFirst);
  await hasFile(second);
  await expect(preparing()).toBeVisible();

  await finish(second, copyOfSecond);
  await hasFile(copyOfSecond);
  await expect(preparing()).toHaveCount(0);
});

test("a copy that couldn't be made is asked for again the next time", async () => {
  await open(first);
  await finish(first, null);
  await expect(preparing()).toHaveCount(0);
  await hasFile(first);

  await step(first, second);
  await step(second, first);
  await hasFile(first);
  await cannotDecode();
  await expect.poll(() => asked(first)).toBe(2);
  await finish(first, copyOfFirst);
  await hasFile(copyOfFirst);
});
