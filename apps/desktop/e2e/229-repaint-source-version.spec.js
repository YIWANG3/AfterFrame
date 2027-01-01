// What becomes of AI Repaint's answer, from a provider this spec serves (helpers/repaint.js):
// a picture of another shape than the photo's, an error, what is no picture, and an answer
// that comes when another photo is open. Then the photo drawn from it, with the edit it has,
// as one step, and the ways between the pictures a photo has by then: undo and redo, the two
// lists of its versions, and an edit that is opened again on one.

const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const {
  launchApp, closeApp, callTool, openEditorOn, openTool, pickTool, waitForEditor, closeEditor, dismissToasts, expectSoundDocument, importAndWait,
  lacks,
} = require("./helpers/app");
const { REAL_IMAGE_PATHS } = require("./fixtures/make-real-images");
const { fingerprintOf } = require("../electron/editRecipes");
const { standInForDetect } = require("./helpers/detection");
const { turnHeifClockwise, writeSyntheticDng } = require("./helpers/images");
const { DISCS, writeBlocks, discShift } = require("./helpers/parity");
const { readRaw, pixelAt } = require("./helpers/pixels");
const { repaintPicture, fakeRepaintProvider, addRepaintProvider, startRepaint, repaintEnd, repaint } = require("./helpers/repaint");
const { registerPhoto } = require("./helpers/slices");
const { sqlite } = require("./helpers/sqlite");
const { addSwapLut } = require("./helpers/swapLut");

let ctx;
let provider;
let dir;

const call = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const detailOf = (file) => ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), file);
// The repaints the library has of a photo, as its AI Repaint page lists them.
const repaintsOf = (file) => ctx.window.evaluate((p) => window.mediaWorkspace.listRepaintHistory(p), file);
const aiPanel = () => ctx.window.locator("[data-editor-panel='repaint']");

// A 4:3 photo for one test, in the library: what is made of it stays with it as its versions.
async function photoFor(name) {
  const file = path.join(dir, `${name}.jpg`);
  await writeBlocks(file, { width: 1200, height: 900 });
  await registerPhoto(ctx.window, file);
  return file;
}

// The photo in the editor with a text on it, one step, and its AI Repaint page open.
async function openEdited(file) {
  await openEditorOn(ctx.window, file);
  await call("addTextLayer", "kept");
  await expect.poll(async () => (await call("getState")).historyLength).toBe(2);
  await openTool(ctx.window, "repaint");
}

// Until the editor has read another picture of the photo, whether it is to be used at once or waits.
const isRead = (sid) => expect.poll(() => call("getPicturesRead"), { timeout: 15_000 }).toContain(sid);

// All of an edit that a repaint could change: the document, its steps, whether the header
// says Edited, and the photo's pixels.
async function editNow() {
  await call("waitForRender");
  const { historyIndex, historyLength } = await call("getState");
  return {
    doc: await call("getDocument"), historyIndex, historyLength, pixel: await call("sampleSourcePixel"),
    title: await ctx.window.locator(".editor-header-title").innerText(),
  };
}

test.beforeAll(async () => {
  provider = await fakeRepaintProvider();
  ctx = await launchApp({ testName: "repaint-source", catalogFixture: "empty" });
  // The name the library knows it by, with no link in it.
  dir = path.join(fs.realpathSync.native(ctx.userDataDir), "photos");
  fs.mkdirSync(dir);
  await addRepaintProvider(ctx.window, provider);
});

test.afterEach(async () => {
  await provider.settle(ctx.window);
  if (await call("getEditorOpen")) {
    await expectSoundDocument(ctx.window);
    await closeEditor(ctx.window);
  }
});

test.afterAll(async () => {
  await closeApp(ctx?.app, ctx?.userDataDir);
  provider?.close();
});

test("a repaint is a version of the photo with the provider's pixels, and the photo's file is as it was", async () => {
  const photo = await photoFor("quay");
  const before = fs.readFileSync(photo);
  const picture = await repaintPicture({ width: 1536, height: 1024 });
  provider.answer(picture);
  await openEditorOn(ctx.window, photo, "repaint");
  const { status, result } = await repaint(ctx.window, "make it dusk");
  expect(status).toBe("succeeded");

  expect(provider.requests).toHaveLength(1);
  const [sent] = provider.requests;
  expect(sent).toMatchObject({ prompt: "make it dusk", size: "auto" });
  expect(sent.picture.equals(before)).toBe(true);
  expect(fs.readFileSync(photo).equals(before)).toBe(true);

  const versions = await repaintsOf(photo);
  expect(versions).toMatchObject([{ asset_id: result.asset_id, prompt: "make it dusk" }]);
  const [{ output_path: file }] = versions;
  expect(path.dirname(file)).toBe(dir);
  expect(fs.readFileSync(file).equals(picture)).toBe(true);
  // The whole of it, in a shape of its own.
  expect(discShift(await readRaw(photo), await readRaw(file))).toBeLessThan(0.002);
  const { resource_set_id: stack } = await detailOf(photo);
  expect(stack).toBeTruthy();
  expect(await detailOf(file)).toMatchObject({ resource_set_id: stack, image_metadata: { width: 1536, height: 1024 } });
});

test("a provider that fails leaves the edit as it was, and the panel says so", async () => {
  const photo = await photoFor("pier");
  await openEdited(photo);
  const before = await editNow();
  const files = fs.readdirSync(dir);
  provider.answer({ status: 503, message: "the model is overloaded" });
  expect((await repaint(ctx.window, "make it dusk")).status).toBe("failed");
  await expect(aiPanel().getByText(/HTTP 503.*the model is overloaded/)).toBeVisible();
  expect(await editNow()).toEqual(before);
  expect(await repaintsOf(photo)).toEqual([]);
  expect(fs.readdirSync(dir)).toEqual(files);
});

test("an answer cut off halfway is asked for once, and the panel says the picture may have been charged", async () => {
  const photo = await photoFor("groyne");
  await openEdited(photo);
  const before = await editNow();
  const files = fs.readdirSync(dir);
  provider.answer({ cutOff: await repaintPicture() });
  expect((await repaint(ctx.window, "make it dusk")).status).toBe("failed");
  const said = aiPanel().getByRole("alert");
  await expect(said).toHaveText("The picture may have been generated and charged, but it could not be received. "
    + "OpenAI request failed: the connection broke off before the whole answer arrived.");
  // With no pointer on it: the text is cut to two lines, and what is cut from it is there for
  // toHaveText() and toBeVisible() too.
  const seen = await said.evaluate((element) => {
    const { bottom } = element.getBoundingClientRect();
    const range = document.createRange();
    const [text] = element.childNodes;
    return text.data.match(/\S+/g).slice(0, 8).every((word) => {
      range.setStart(text, text.data.indexOf(word));
      range.setEnd(text, text.data.indexOf(word) + word.length);
      return range.getBoundingClientRect().bottom <= bottom;
    });
  });
  expect(seen).toBe(true);
  expect(provider.requests).toHaveLength(1);
  expect(await editNow()).toEqual(before);
  expect(await repaintsOf(photo)).toEqual([]);
  expect(fs.readdirSync(dir)).toEqual(files);
});

test("a picture whose download is cut off is fetched again, and not generated again", async () => {
  const photo = await photoFor("weir");
  const picture = await repaintPicture();
  provider.answer({ link: picture, breaks: 1 });
  await openEditorOn(ctx.window, photo, "repaint");
  const { status, result } = await repaint(ctx.window, "make it dusk");
  expect(status).toBe("succeeded");
  expect(provider.requests).toHaveLength(1);
  expect(provider.fetched).toBe(2);
  expect(await repaintsOf(photo)).toMatchObject([{ asset_id: result.asset_id }]);
  expect(fs.readFileSync(result.output_path).equals(picture)).toBe(true);
});

test("an answer that is no picture leaves the edit as it was", async () => {
  const photo = await photoFor("reef");
  await openEdited(photo);
  const before = await editNow();
  // None in the answer: the job fails, and the panel says so.
  provider.answer(Buffer.alloc(0));
  expect((await repaint(ctx.window, "make it dusk")).status).toBe("failed");
  await expect(aiPanel().getByText(/OpenAI response missing/)).toBeVisible();
  expect(await editNow()).toEqual(before);
  expect(await repaintsOf(photo)).toEqual([]);
  // Bytes nobody can read as one are no version of the photo either, and no file.
  const files = fs.readdirSync(dir);
  provider.answer(Buffer.from("this is no picture"));
  expect((await repaint(ctx.window, "make it noon")).status).toBe("failed");
  await expect(aiPanel().getByText(/not a picture that can be read/)).toBeVisible();
  expect(provider.requests).toHaveLength(2);
  expect(await editNow()).toEqual(before);
  expect(await repaintsOf(photo)).toEqual([]);
  expect(fs.readdirSync(dir)).toEqual(files);
});

test("an answer that comes after another photo was opened leaves that photo as it was", async () => {
  const [photo, other] = [await photoFor("marsh"), await photoFor("dunes")];
  const picture = await repaintPicture({ width: 1024, height: 1536, format: "jpeg" });
  provider.answer(picture);
  provider.hold();
  await openEditorOn(ctx.window, photo, "repaint");
  await startRepaint(ctx.window, "make it dusk");
  await expect.poll(() => provider.requests.length, { timeout: 30_000 }).toBe(1);
  await closeEditor(ctx.window);
  await openEditorOn(ctx.window, other, "repaint");
  const before = await editNow();
  expect(before.title).not.toContain("Edited");

  provider.release();
  const { status, result } = await repaintEnd(ctx.window);
  expect(status).toBe("succeeded");
  expect(await repaintsOf(other)).toEqual([]);
  const versions = await repaintsOf(photo);
  expect(versions).toMatchObject([{ asset_id: result.asset_id }]);
  expect(fs.readFileSync(versions[0].output_path).equals(picture)).toBe(true);
  // The panel hears of an end up to 1.5 s after it. By the time it has of the next one, which is
  // this photo's, that is all the edit has come to have.
  expect(await repainted(await repaintPicture({ ground: RED }))).toBe("s2");
  expect(near(await call("sampleSourcePixel"), RED)).toBe(true);
  expect(await sidsNow()).toEqual(["s1", "s2"]);
  await call("undo");
  expect(await editNow()).toEqual({ ...before, historyLength: before.historyLength + 1 });
});

test("a repaint that runs is in the dock without a Cancel, never over the editor, and says what the provider said if it fails", async () => {
  const [photo, other] = [await photoFor("cove"), await photoFor("spit")];
  const said = "Rate limit reached for gpt-image-1. Please try again in 12s.";
  const card = ctx.window.getByTestId("job-dock-card").filter({ hasText: "AI Repaint" });
  provider.answer({ status: 429, message: said });
  provider.hold();
  await openEditorOn(ctx.window, photo, "repaint");
  await startRepaint(ctx.window, "make it dusk");
  await expect.poll(() => provider.requests.length, { timeout: 30_000 }).toBe(1);
  await closeEditor(ctx.window);

  // Nothing stops it: neither the card nor the row in Activity offers that, and an agent is told.
  await expect(card).toBeVisible({ timeout: 10_000 });
  await expect(card.getByRole("button")).toHaveCount(0);
  const activity = ctx.window.getByTitle("Background activity", { exact: true });
  await activity.click();
  const row = ctx.window.getByTestId("activity-job").filter({ hasText: "AI Repaint" });
  await expect(row).toBeVisible();
  await expect(row.getByRole("button")).toHaveCount(0);
  await activity.click();
  const { jobId } = await ctx.window.evaluate(() => window.mediaWorkspace.getAiRepaintStatus());
  await expect(callTool(ctx.mcpPort, "cancel_job", { job_id: jobId })).rejects.toThrow(/can't be cancelled/);
  await expect(callTool(ctx.mcpPort, "pause_job", { job_id: jobId })).rejects.toThrow(/can't be paused/);
  const { jobs } = await callTool(ctx.mcpPort, "list_active_jobs");
  expect(jobs).toMatchObject([{ jobId, status: "running", cancel_requested: false }]);

  // With another photo open the card is not over the panel's button, and pressed that says why not.
  await openEditorOn(ctx.window, other, "repaint");
  await expect(card).toHaveCount(0);
  await ctx.window.getByPlaceholder("Enter a one-time prompt...").fill("make it noon");
  await ctx.window.getByRole("button", { name: "Generate", exact: true }).click();
  await expect(aiPanel().getByText("Another photo is being repainted")).toBeVisible();
  expect(provider.requests).toHaveLength(1);
  await closeEditor(ctx.window);
  await expect(card).toBeVisible();

  provider.release();
  const failed = ctx.window.getByTestId("toast-card").filter({ hasText: "AI Repaint failed" });
  await expect(failed).toContainText(`HTTP 429: ${said}`, { timeout: 15_000 });
  await expect(failed).not.toContainText("{");
  await dismissToasts(ctx.window);
});

// ── The photo drawn from its repaint ─────────────────────────────────────────

const PHOTO = { width: 1200, height: 900 }; // photoFor's
const BLUE = [20, 40, 120];
const RED = [110, 20, 30];
const GREEN = [20, 90, 40];
const near = (a, b, tolerance = 3) => !!a && a.slice(0, 3).every((value, i) => Math.abs(value - b[i]) <= tolerance);
// Of a photo of writeBlocks, whose fields are 68 at the least, or of a repaint, which has a
// ground darker than that.
const isPhoto = (rgb) => !!rgb && Math.min(...rgb.slice(0, 3)) >= 60;

const photoNode = (doc) => doc.artboards[0].children.find(({ id }) => id === "photo");
// Which picture the photo is drawn from, by its name in the document, and all there are.
const sidNow = async () => photoNode(await call("getDocument")).source.sid;
const sidsNow = async () => Object.keys((await call("getDocument")).sources);
const stepsNow = async () => {
  const { historyIndex, historyLength } = await call("getState");
  return [historyIndex, historyLength];
};
const sizeOf = async (file) => {
  const { width, height } = await readRaw(file);
  return { width, height };
};
let saves = 0;
async function saved() {
  saves += 1;
  const file = path.join(ctx.userDataDir, `saved-${saves}.png`);
  await call("saveAs", file);
  return file;
}
// A repaint asked for on the photo's AI Repaint page: back once it is what the photo is drawn
// from. → its name in the document
async function repainted(picture, prompt = "make it dusk") {
  const before = await sidNow();
  provider.answer(picture);
  await openTool(ctx.window, "repaint");
  expect((await repaint(ctx.window, prompt)).status).toBe("succeeded");
  await expect.poll(sidNow).not.toBe(before);
  await call("waitForRender");
  return sidNow();
}

// The photo's panel, and over the stage the card of its versions, under its name in the top bar.
// Until closeVersions, or a press elsewhere, the editor's keys do nothing.
const versionsCard = () => ctx.window.locator("[data-header-popover='versions-menu']");
async function openVersions() {
  await openTool(ctx.window, "photo");
  if (!(await versionsCard().count())) await ctx.window.getByTestId("versions-menu").click();
  await expect(versionsCard().locator("[data-version]").first()).toBeVisible();
}
async function closeVersions() {
  await ctx.window.keyboard.press("Escape");
  await expect(versionsCard()).toHaveCount(0);
}
const versionRow = (sid) => versionsCard().locator(`[data-version='${sid}']`);
const versionsListed = () => versionsCard().locator("[data-version]").evaluateAll((rows) => rows.map((row) => row.dataset.version));
const useVersion = (sid) => versionRow(sid).getByTestId("version-use").click();

// The LUT that swaps red and blue, as the photo has it on; null where there are none.
let swap = null;
async function swapLut() {
  if (!lacks("lut")) swap ??= await addSwapLut(ctx.window, ctx.userDataDir);
  return swap;
}
const swapped = ([r, g, b]) => [b, g, r];

// What is seen of an edit in a frame, read in the page once `readyToLook` was there: the middle
// of the photo, the artboard's ground over it, and whether it is the loading look.
const readyToLook = () => ctx.window.evaluate(() => {
  const dot = document.createElement("canvas");
  dot.width = 1;
  dot.height = 1;
  const g = dot.getContext("2d", { willReadFrequently: true });
  window.__look = () => {
    const stage = document.querySelector("canvas[data-plan-canvas]");
    let ground = null;
    if (stage && window.__afterframeTest.getArtboard()) {
      g.clearRect(0, 0, 1, 1);
      g.drawImage(stage, stage.width >> 1, Math.round(stage.height * 0.02), 1, 1, 0, 0, 1, 1);
      ground = [...g.getImageData(0, 0, 1, 1).data];
    }
    return { photo: window.__afterframeTest.sampleVisiblePixel(0.5, 0.5), ground, isLoading: !!document.querySelector("[data-testid='editor-loading-label']") };
  };
});
// At rest: once the sharp raster is there too.
const restNow = () => ctx.window.evaluate(() => new Promise((resolve) => { setTimeout(() => resolve(window.__look()), 400); }));

// Undo or redo by its keys between two frames, and what is seen in each of the next 24.
const framesOf = (redo = false) => ctx.window.evaluate(async ([shiftKey, isMac]) => {
  const frame = () => new Promise((resolve) => { requestAnimationFrame(resolve); });
  await frame();
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", code: "KeyZ", metaKey: isMac, ctrlKey: !isMac, shiftKey, bubbles: true, cancelable: true }));
  const seen = [];
  for (let i = 0; i < 24; i += 1) {
    await frame();
    seen.push(window.__look());
  }
  return Promise.all(seen);
}, [redo, process.platform === "darwin"]);

// The same of every frame until `stopWatching()`.
const watch = () => ctx.window.evaluate(() => {
  const seen = [];
  let isOn = true;
  const tick = () => {
    if (!isOn) return;
    seen.push(window.__look());
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  window.__stopWatching = () => {
    isOn = false;
    return Promise.all(seen);
  };
});
const stopWatching = () => ctx.window.evaluate(() => window.__stopWatching());

// Which of `looks` ({ name: { photo, ground } }) the frames were, in the order they were seen,
// one for as long as it stayed. A frame that is none of them whole (a photo without its LUT, on
// the other picture's ground, the loading look) is told as what it was.
const looksIn = (seen, looks) => seen
  .map((one) => Object.keys(looks).find((name) => !one.isLoading && near(one.photo, looks[name].photo, 6) && near(one.ground, looks[name].ground, 6))
    ?? `none of them: ${JSON.stringify(one)}`)
  .filter((name, i, all) => name !== all[i - 1]);

// A picture that is asked for is not read before `readOn()`.
const holdReads = () => ctx.window.evaluate(() => {
  const { decode } = HTMLImageElement.prototype;
  const held = Promise.withResolvers();
  HTMLImageElement.prototype.decode = async function () {
    await held.promise;
    return decode.call(this);
  };
  window.__readOn = () => {
    HTMLImageElement.prototype.decode = decode;
    held.resolve();
  };
});
const readOn = () => ctx.window.evaluate(() => window.__readOn());

// Five repaints of the photo there is, s2 to s6, one after the other: more than are held.
const GROUNDS = { s2: BLUE, s3: RED, s4: GREEN, s5: [100, 20, 110], s6: [20, 100, 110] };
async function repaintedFive(sizeOfOne) {
  for (const [i, [sid, ground]] of Object.entries(GROUNDS).entries()) {
    expect(await repainted(await repaintPicture({ ...sizeOfOne, ground }), `take ${i + 1}`)).toBe(sid);
  }
  await dismissToasts(ctx.window);
}

test("a repaint is what the photo is drawn from, in one step, with the edit as it was", async () => {
  const photo = await photoFor("gulls");
  const bytes = fs.readFileSync(photo);
  await openEdited(photo);
  const { leaves: [text] } = await call("getState");
  provider.answer(await repaintPicture({ width: 1536, height: 1024, ground: BLUE }));
  provider.hold();
  await startRepaint(ctx.window, "make it dusk");
  // The text selected while it is on its way: it is still, and its panel is there.
  await call("selectLayers", [text.id]);
  provider.release();
  expect((await repaintEnd(ctx.window)).status).toBe("succeeded");
  await expect.poll(sidNow, { timeout: 15_000 }).toBe("s2");
  await call("waitForRender");

  // Its pixels, its size in the header and in a save, and the text on it where it was.
  expect(await stepsNow()).toEqual([2, 3]);
  expect(near(await call("sampleSourcePixel"), BLUE)).toBe(true);
  const { title } = await editNow();
  expect(title).toMatch(/^gulls\.jpg.*Edited.*1536 × 1024/s);
  const state = await call("getState");
  expect(state).toMatchObject({ page: null, panel: "layer", selectedIds: [text.id] });
  expect(state.leaves).toMatchObject([{ id: text.id, text: "kept", anchor: text.anchor }]);
  const file = await saved();
  expect(await sizeOf(file)).toEqual({ width: 1536, height: 1024 });
  // Over the text, which is in the middle, every pixel is the repaint's own.
  const over = async (of) => (await readRaw(of)).data.subarray(0, 1536 * 4 * 380);
  const [{ output_path: made }] = await repaintsOf(photo);
  expect((await over(file)).equals(await over(made))).toBe(true);
  expect(fs.readFileSync(photo).equals(bytes)).toBe(true);

  // One undo is the photo as it was, and a save of that is of the photo.
  await call("undo");
  await call("waitForRender");
  expect([await sidNow(), await stepsNow()]).toEqual(["s1", [1, 3]]);
  expect(isPhoto(await call("sampleSourcePixel"))).toBe(true);
  expect((await editNow()).title).toContain("1200 × 900");
  const undone = await saved();
  expect(await sizeOf(undone)).toEqual(PHOTO);
  await call("redo");
  await call("waitForRender");
  expect(near(await call("sampleSourcePixel"), BLUE)).toBe(true);
});

test("undo and redo show the other picture in the very next frame, under its LUT and on its colours", async () => {
  const photo = await photoFor("lamps");
  await openEdited(photo);
  const lut = await swapLut();
  const graded = (rgb) => (lut ? swapped(rgb) : rgb);
  await openTool(ctx.window, "artboard");
  await call("setPad", { top: 0.15, right: 0.15, bottom: 0.15, left: 0.15 });
  const doc = await call("getDocument");
  doc.artboards[0].fill = { kind: "derived", from: "photo", mode: "palette" };
  if (lut) photoNode(doc).adjustments = lut;
  await call("loadDocument", doc);
  await readyToLook();
  const isSeen = (colour) => expect.poll(async () => near((await restNow()).photo, colour, 6), { timeout: 15_000 }).toBe(true);
  const raw = [...(await call("sampleSourcePixel"))].slice(0, 3);
  await isSeen(graded(raw));
  const looks = { photo: await restNow() };

  // As it comes by itself, with the artboard on the stage: the one, then the other.
  provider.answer(await repaintPicture({ width: 1536, height: 1024, ground: BLUE }));
  provider.hold();
  await openTool(ctx.window, "repaint");
  await startRepaint(ctx.window, "make it dusk");
  await openTool(ctx.window, "artboard");
  await isSeen(graded(raw));
  await watch();
  provider.release();
  await expect.poll(sidNow, { timeout: 15_000 }).toBe("s2");
  await isSeen(graded(BLUE));
  looks.repaint = await restNow();
  expect(near(looks.repaint.ground, looks.photo.ground, 12), "each picture has a ground of its own colours").toBe(false);
  expect(looksIn(await stopWatching(), looks)).toEqual(["photo", "repaint"]);

  // Undone and redone: the first frame after the keys and every one from then on.
  for (const [redo, name] of [[false, "photo"], [true, "repaint"], [false, "photo"], [true, "repaint"]]) {
    expect(looksIn(await framesOf(redo), looks)).toEqual([name]);
    await call("waitForRender");
  }

  // From the list of its versions, where it is pressed.
  await openVersions();
  await watch();
  await useVersion("s1");
  await expect.poll(sidNow).toBe("s1");
  await isSeen(graded(raw));
  await useVersion("s2");
  await expect.poll(sidNow).toBe("s2");
  await isSeen(graded(BLUE));
  expect(looksIn(await stopWatching(), looks)).toEqual(["repaint", "photo", "repaint"]);
  await closeVersions();

  // A LUT taken off on the repaint is a step of its own: back over it, and over the picture.
  if (!lut) return;
  const without = await call("getDocument");
  photoNode(without).adjustments = [];
  await call("loadDocument", without);
  await isSeen(BLUE);
  looks.ungraded = await restNow();
  for (const [redo, name] of [[false, "repaint"], [false, "photo"], [true, "repaint"], [true, "ungraded"]]) {
    expect(looksIn(await framesOf(redo), looks)).toEqual([name]);
    await call("waitForRender");
  }
});

// The photo's own picture, upright as it is seen, whatever its file has and however large it is.
for (const [kind, name, size, write] of [
  ["whose file is stored on its side", "sideways.jpg", { width: 900, height: 1200 }, async (file) => {
    const upright = path.join(dir, "upright.png");
    await writeBlocks(upright, { width: 900, height: 1200, format: "png" });
    await sharp(upright).rotate(270).withMetadata({ orientation: 6 }).jpeg({ quality: 95 }).toFile(file);
  }],
  ["larger than a preview", "large.jpg", { width: 5200, height: 3900 }, (file) => writeBlocks(file, { width: 5200, height: 3900 })],
  ["from an iPhone", "phone.heic", { width: 533, height: 800 }, async (file) => {
    fs.copyFileSync(path.join(__dirname, "fixtures", "heic", "iphone-style.heic"), file);
    turnHeifClockwise(file);
  }],
]) {
  test(`a photo ${kind} is drawn from its repaint and from its file again`, async () => {
    test.skip(name.endsWith(".heic") && process.platform !== "darwin", "Chromium has no HEIC decoder");
    test.setTimeout(90_000);
    const photo = path.join(dir, name);
    await write(photo);
    await registerPhoto(ctx.window, photo);
    await openEditorOn(ctx.window, photo, "artboard");
    await call("setPad", { top: 0.15, right: 0.15, bottom: 0.15, left: 0.15 });
    await readyToLook();
    const looks = { photo: await restNow() };
    const { title } = await editNow();
    await repainted(await repaintPicture({ width: 1536, height: 1024, ground: BLUE }));
    await openTool(ctx.window, "artboard");
    looks.repaint = await restNow();
    expect(near(looks.repaint.photo, BLUE)).toBe(true);
    for (const [redo, look] of [[false, "photo"], [true, "repaint"], [false, "photo"]]) {
      expect(looksIn(await framesOf(redo), looks)).toEqual([look]);
      await call("waitForRender");
    }
    expect((await editNow()).title).toBe(title);
    await call("redo");
    await openVersions();
    await watch();
    await useVersion("s1");
    await expect.poll(sidNow).toBe("s1");
    expect((await restNow()).photo).toEqual(looks.photo.photo);
    expect(looksIn(await stopWatching(), looks)).toEqual(["repaint", "photo"]);
    await expect(versionRow("s1")).toContainText(`${size.width} × ${size.height}`);
    await call("setPad", { top: 0, right: 0, bottom: 0, left: 0 });
    expect(await sizeOf(await saved())).toEqual(size);
  });
}

test("a repaint that is done while Overwrite asks waits, and one in use never goes over the photo's file", async () => {
  test.setTimeout(90_000);
  const overwrite = ctx.window.locator("[data-layer='editor']").getByRole("button", { name: "Overwrite", exact: true });
  const question = ctx.window.locator("[data-layer='confirm']");
  const says = (text) => ctx.window.getByTestId("toast-card").filter({ hasText: text });
  // What the edit makes of a photo like it that is not repainted.
  const twin = await photoFor("dune-twin");
  await openEdited(twin);
  await overwrite.click();
  await question.getByRole("button", { name: "Overwrite" }).click();
  await expect(says("dune-twin.jpg")).toHaveCount(1, { timeout: 30_000 });
  await closeEditor(ctx.window);

  const photo = await photoFor("dune");
  await openEdited(photo);
  provider.answer(await repaintPicture({ width: 1536, height: 1024, ground: BLUE }));
  provider.hold();
  await startRepaint(ctx.window, "make it dusk");
  await overwrite.click();
  await expect(question).toBeVisible();
  provider.release();
  expect((await repaintEnd(ctx.window)).status).toBe("succeeded");
  await isRead("s2");
  expect([await sidNow(), await stepsNow()]).toEqual(["s1", [1, 2]]);
  await question.getByRole("button", { name: "Overwrite" }).click();
  await expect.poll(sidNow, { timeout: 30_000 }).toBe("s2");
  expect(await stepsNow()).toEqual([2, 3]);
  // The file is the photo's own pixels with the text on them, to the last one.
  const over = await readRaw(photo);
  expect({ width: over.width, height: over.height }).toEqual(PHOTO);
  expect(over.data.equals((await readRaw(twin)).data)).toBe(true);
  expect(isPhoto([...over.data.subarray(0, 3)])).toBe(true);

  // On the repaint there is no Overwrite. The Save key is Save As, which writes neither over the
  // photo nor over the repaint, picked by their names.
  await expect(overwrite).toBeDisabled();
  await expect(overwrite).toHaveAttribute("title", "The photo is on another version now. Use Save As.");
  const [{ output_path: made }] = await repaintsOf(photo);
  const [bytes, ofRepaint] = [photo, made].map((file) => fs.readFileSync(file));
  for (const [picked, why] of [[photo, "The photo is on another version now."], [made, "This photo uses that file. Choose another name."]]) {
    await dismissToasts(ctx.window);
    await ctx.app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, picked);
    await ctx.window.keyboard.press("ControlOrMeta+s");
    await expect(says("Save failed")).toContainText(why);
  }
  expect([photo, made].map((file) => fs.readFileSync(file)).every((now, i) => now.equals([bytes, ofRepaint][i]))).toBe(true);
});

test("the photo goes back to its original and on to its repaint again from both lists of its versions", async () => {
  const photo = await photoFor("ferry");
  await openEdited(photo);
  expect(await repainted(await repaintPicture({ width: 1536, height: 1024, ground: BLUE }))).toBe("s2");
  // The AI Repaint page's, which is open still: the original, then its repaint, which is in use.
  const rows = aiPanel().getByTestId("repaint-version");
  await expect(rows).toHaveText(["Original", "Repaint 1"]);
  await expect(rows.nth(1)).toHaveAttribute("aria-pressed", "true");
  await rows.nth(0).click();
  await expect.poll(sidNow).toBe("s1");
  await expect(rows.nth(0)).toHaveAttribute("aria-pressed", "true");
  expect(await stepsNow()).toEqual([3, 4]);
  // What is sent next is what is in use.
  provider.answer({ status: 503, message: "not now" });
  await repaint(ctx.window, "make it noon");
  expect(provider.requests.at(-1).picture.equals(fs.readFileSync(photo))).toBe(true);

  // The one under its name.
  await openVersions();
  await expect(versionRow("s1").getByTestId("version-use")).toHaveAttribute("aria-pressed", "true");
  await expect(versionRow("s1")).toContainText("1200 × 900");
  await expect(versionRow("s2")).toContainText("1536 × 1024");
  await useVersion("s2");
  await expect.poll(sidNow).toBe("s2");
  expect(await stepsNow()).toEqual([4, 5]);
  await useVersion("s2"); // the one in use: no step
  await call("waitForRender");
  expect(await stepsNow()).toEqual([4, 5]);

  // Compared with the photo itself, whichever is in use, over the whole window: the toasts
  // are in its corner again, and not beside a card that is covered, over the comparison's keys.
  const toasts = ctx.window.getByTestId("corner-cards");
  await expect(toasts).toHaveCSS("right", "370px");
  await versionRow("s2").getByTestId("version-compare").click();
  await expect(toasts).toHaveCSS("right", "16px");
  const [before, after] = [0, 1].map((i) => ctx.window.getByTestId("compare-image").nth(i));
  const [{ output_path: made }] = await repaintsOf(photo);
  const named = async (img) => path.basename(decodeURIComponent(await img.getAttribute("src")));
  expect([await named(before), await named(after)].map((name) => name.replace(/\?.*$/, ""))).toEqual(["ferry.jpg", path.basename(made)]);
  await expect(ctx.window.getByText("Repaint 1", { exact: true }).last()).toBeVisible();
  await ctx.window.getByTestId("compare-close").click();
  await expect(toasts).toHaveCSS("right", "370px");
});

test("repaints of the photo that only the library has are put in use from its list, which has the newest first and stays as it is", async () => {
  const photo = await photoFor("wharf");
  await openEdited(await detailOf(photo));
  await repainted(await repaintPicture({ width: 1536, height: 1024, ground: BLUE }), "the first");
  await ctx.window.waitForTimeout(1100); // the library has the time of each to the second
  await repainted(await repaintPicture({ width: 1536, height: 1024, ground: RED }), "the second");
  await closeEditor(ctx.window);
  // The first one made a year ago.
  const [, { job_id: first }] = await repaintsOf(photo);
  sqlite(path.join(ctx.catalogDir, "catalog.sqlite3"), `UPDATE jobs SET updated_at = datetime('now', '-1 year') WHERE job_id = '${first}';`);
  await openEditorOn(ctx.window, await detailOf(photo), "repaint");
  expect(await sidsNow()).toEqual(["s1"]);
  const rows = aiPanel().getByTestId("repaint-version");
  const pressedOnes = () => rows.evaluateAll((all) => all.map((row) => row.getAttribute("aria-pressed")));
  // Called by when they were made, one of another year by its day; in full by its title, with
  // the file's name.
  const made = (await repaintsOf(photo)).map(({ finished_at: at, output_path: file }) => ({ at: new Date(`${at.replace(" ", "T")}Z`), file: path.basename(file) }));
  const day = { month: "short", day: "numeric" };
  const names = [{ ...day, hour: "numeric", minute: "2-digit" }, { ...day, year: "numeric" }].map((format, i) => `Repaint ${made[i].at.toLocaleString("en", format)}`);
  await expect(rows).toHaveText(["Original", ...names]);
  expect(await pressedOnes()).toEqual(["true", "false", "false"]);
  expect(await rows.evaluateAll((all) => all.map((row) => row.title))).toEqual(["Original", ...made.map(({ at, file }) => `${at.toLocaleString("en")}\n${file}`)]);
  // What is compared with the original is the one in use: with that, there is nothing to compare.
  const compares = aiPanel().getByRole("button", { name: /^Compare / });
  await expect(compares).toHaveCount(0);
  await rows.nth(1).click();
  await expect.poll(sidNow).toBe("s2");
  await expect(rows.nth(1)).toHaveAttribute("aria-pressed", "true");
  // The document names it before it is drawn.
  await expect.poll(async () => near(await call("sampleSourcePixel"), RED)).toBe(true);
  expect(await stepsNow()).toEqual([1, 2]);
  await expect(rows).toHaveText(["Original", "Repaint 1", names[1]]);
  await expect(compares).toHaveCount(2);
  await aiPanel().getByRole("button", { name: "Compare Repaint 1 side-by-side", exact: true }).click();
  await expect(ctx.window.getByTestId("compare-header")).toBeVisible();
  for (const name of ["Original", "Repaint 1"]) await expect(ctx.window.getByText(name, { exact: true }).last()).toBeVisible();
  await ctx.window.getByTestId("compare-close").click();

  // The one that was made first is the last also where it is used after the other.
  await rows.nth(2).click();
  await expect.poll(sidNow).toBe("s3");
  await expect.poll(async () => near(await call("sampleSourcePixel"), BLUE)).toBe(true);
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(2)).toHaveAttribute("aria-pressed", "true");
  await openVersions();
  expect(await versionsListed()).toEqual(["s1", "s2", "s3"]);
});

test("one of those whose file is gone says so once it is pressed, and nothing else happens", async () => {
  const photo = await photoFor("jetty");
  await openEdited(await detailOf(photo));
  await repainted(await repaintPicture({ width: 1536, height: 1024, ground: BLUE }));
  await closeEditor(ctx.window);
  const [{ output_path: file }] = await repaintsOf(photo);
  fs.rmSync(file);
  await openEditorOn(ctx.window, await detailOf(photo), "repaint");
  await dismissToasts(ctx.window);
  const row = aiPanel().getByTestId("repaint-version").nth(1);
  await expect(row).not.toHaveAttribute("aria-disabled", "true"); // nobody has looked yet
  await row.click();
  await expect(ctx.window.getByTestId("toast-card").filter({ hasText: "That picture can’t be read. The photo stays as it is." })).toHaveCount(1);
  await expect(row).toContainText("Missing");
  await expect(row).toHaveAttribute("aria-disabled", "true");
  expect([await sidNow(), await stepsNow()]).toEqual(["s1", [0, 1]]);
  await dismissToasts(ctx.window);
});

test("the AI Repaint page lists what was made of this photo, and of a repaint of it; one of a saved copy is the copy's", async () => {
  test.setTimeout(120_000);
  const photo = await photoFor("abbot");
  const listed = async (names) => {
    await openTool(ctx.window, "repaint");
    const rows = aiPanel().getByTestId("repaint-version");
    await expect(rows).toHaveCount(names.length + 1);
    const files = await rows.evaluateAll((all) => all.slice(1).map((row) => row.title.split("\n").at(-1)));
    expect(files.sort()).toEqual(names.map((file) => path.basename(file)).sort());
  };
  // The newest one of all that the library keeps with the photo.
  const newest = async () => (await repaintsOf(photo))[0].output_path;

  await openEdited(await detailOf(photo));
  const copy = path.join(dir, "abbot-post.jpg");
  await call("saveAs", copy);
  await expect.poll(async () => (await detailOf(copy))?.asset_id ?? null).toBeTruthy();
  await repainted(await repaintPicture({ width: 1536, height: 1024, ground: BLUE }));
  await closeEditor(ctx.window);
  const first = await newest();
  // The copy edited as the file it is, and the repaint by itself, as an agent repaints one too.
  await ctx.window.evaluate((item) => window.__afterframeTest.openEditor(item, { from: "file" }), await detailOf(copy));
  await waitForEditor(ctx.window, { preview: true });
  await repainted(await repaintPicture({ width: 1536, height: 1024, ground: RED }));
  await closeEditor(ctx.window);
  const ofCopy = await newest();
  await openEditorOn(ctx.window, await detailOf(first));
  await repainted(await repaintPicture({ width: 1536, height: 1024, ground: GREEN }));
  await closeEditor(ctx.window);
  const again = await newest();
  expect(new Set([first, ofCopy, again]).size).toBe(3);

  await openEditorOn(ctx.window, await detailOf(photo));
  await listed([first, again]);
  await closeEditor(ctx.window);
  await ctx.window.evaluate((item) => window.__afterframeTest.openEditor(item, { from: "file" }), await detailOf(copy));
  await waitForEditor(ctx.window, { preview: true });
  await listed([ofCopy]);
  await closeEditor(ctx.window);

  // Whose it is stays so when the copy has left the library, and what was made of a repaint that has is the photo's.
  for (const { asset_id: id } of [await detailOf(copy), await detailOf(first)]) await callTool(ctx.mcpPort, "delete_assets", { asset_ids: [id] });
  await openEditorOn(ctx.window, await detailOf(photo));
  await listed([again]);
});

test("an agent's repaint of the photo that is open is said on its AI Repaint page, listed at its end and not put in use; its failure is said once", async () => {
  test.setTimeout(120_000);
  const photo = await photoFor("lagoon");
  const { asset_id: id } = await detailOf(photo);
  await openEdited(await detailOf(photo));
  const before = await editNow();
  const rows = aiPanel().getByTestId("repaint-version");
  const running = aiPanel().getByText("This photo is being repainted");
  const failed = ctx.window.getByTestId("toast-card").filter({ hasText: "AI Repaint failed" });
  await expect(rows).toHaveCount(0);
  const asks = async (answer) => {
    provider.answer(answer);
    provider.hold();
    expect(await callTool(ctx.mcpPort, "repaint_asset", { asset_id: id, prompt: "make it dusk" })).toMatchObject({ already_running: false });
  };

  await asks(await repaintPicture({ width: 1536, height: 1024, ground: BLUE }));
  await expect(running).toBeVisible({ timeout: 15_000 });
  await expect(aiPanel().getByRole("button", { name: "Generating…", exact: true })).toHaveAttribute("aria-disabled", "true");
  provider.release();
  await expect(rows).toHaveCount(2, { timeout: 30_000 });
  await expect(rows.nth(0)).toHaveText("Original");
  await expect(rows.nth(0)).toHaveAttribute("aria-pressed", "true");
  await expect(running).toHaveCount(0);
  await expect(ctx.window.getByRole("button", { name: "Generate", exact: true })).toBeVisible();
  expect(await editNow()).toEqual(before);

  // Two more, and what the user is told: on the page where that is open, else in a toast.
  await asks({ status: 503, message: "not today" });
  await expect(running).toBeVisible({ timeout: 15_000 });
  provider.release();
  await expect(aiPanel().getByRole("alert")).toContainText("not today", { timeout: 15_000 });
  await ctx.window.waitForTimeout(2500); // the app asks every 1.2 s
  await expect(failed).toHaveCount(0);

  await asks({ status: 503, message: "nor tomorrow" });
  await expect(running).toBeVisible({ timeout: 15_000 });
  await openTool(ctx.window, "inspect");
  await ctx.window.waitForTimeout(2000); // and the panel every 1.5 s
  provider.release();
  await expect(failed).toContainText("nor tomorrow", { timeout: 15_000 });
  await ctx.window.waitForTimeout(2000);
  await openTool(ctx.window, "repaint");
  await expect(ctx.window.getByRole("button", { name: "Generate", exact: true })).toBeVisible();
  await expect(aiPanel().getByRole("alert")).toHaveCount(0);
  await expect(failed).toHaveCount(1);
  await expect(rows).toHaveCount(2);
  expect(await editNow()).toEqual(before);
  await dismissToasts(ctx.window);
});

test("a crop of a ratio keeps it on a picture of another shape, and is the one it was on the way back", async () => {
  const photo = await photoFor("stairs");
  await openEditorOn(ctx.window, photo, "crop");
  await call("setAspect", "3:2");
  await call("waitForRender");
  const { photo: { geometry: { crop } } } = await call("getState");
  expect((crop.w * 1200) / (crop.h * 900)).toBeCloseTo(1.5, 3);
  await call("addTextLayer", "kept");
  const before = await call("getState");
  await repainted(await repaintPicture({ width: 1024, height: 1024, ground: RED }));

  const { photo: { geometry: { crop: carried } }, leaves: [text] } = await call("getState");
  expect(carried.w / carried.h).toBeCloseTo(1.5, 3);
  // Of the square one, which has more over and under the scene, a smaller part of its height.
  expect(carried.h).toBeLessThan(crop.h - 0.1);
  expect(text.text).toBe("kept");
  const { width, height } = await sizeOf(await saved());
  expect(width / height).toBeCloseTo(1.5, 2);
  // Fitted to the stage as it was, the same place on it.
  await openTool(ctx.window, "inspect");
  await call("waitForRender");
  const { outputRect } = await call("getState");
  expect(outputRect.width / outputRect.height).toBeCloseTo(1.5, 2);

  await call("undo");
  await call("waitForRender");
  const after = await call("getState");
  expect(after.photo.geometry.crop).toEqual(before.photo.geometry.crop);
  expect(after.leaves).toEqual(before.leaves);
});

test("a repaint that is done while a text is dragged waits for it to be let go of, and is a step after it", async () => {
  const photo = await photoFor("kites");
  await openEdited(photo);
  provider.answer(await repaintPicture({ width: 1536, height: 1024, ground: BLUE }));
  provider.hold();
  await startRepaint(ctx.window, "make it dusk");
  await openTool(ctx.window, "inspect");
  const [{ id, anchor: { u } }] = (await call("getState")).leaves;
  const box = await ctx.window.locator(`[data-editor-layer-wrapper="${id}"] > div`).first().boundingBox();
  const { mouse } = ctx.window;
  await mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await mouse.down();
  await mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2, { steps: 4 });
  provider.release();
  expect((await repaintEnd(ctx.window)).status).toBe("succeeded");
  await isRead("s2");
  expect([await sidNow(), (await stepsNow())[0]]).toEqual(["s1", 1]);
  await mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2, { steps: 4 });
  await mouse.up();
  await expect.poll(sidNow).toBe("s2");
  expect(await stepsNow()).toEqual([3, 4]);
  const moved = (await call("getState")).leaves[0].anchor.u;
  expect(moved).toBeGreaterThan(u + 0.03);
  await call("undo");
  await call("waitForRender");
  expect([await sidNow(), (await call("getState")).leaves[0].anchor.u]).toEqual(["s1", moved]);
  await call("undo");
  await call("waitForRender");
  expect((await call("getState")).leaves[0].anchor.u).toBeCloseTo(u, 9);
});

test("a repaint that is done while a text is typed waits until it is left", async () => {
  const photo = await photoFor("moths");
  await openEdited(photo);
  provider.answer(await repaintPicture({ width: 1536, height: 1024, ground: BLUE }));
  provider.hold();
  await startRepaint(ctx.window, "make it dusk");
  await openTool(ctx.window, "inspect");
  const [{ id }] = (await call("getState")).leaves;
  await ctx.window.locator(`[data-editor-layer-wrapper="${id}"] > div`).first().dblclick();
  const words = ctx.window.locator(`[data-editor-layer-wrapper="${id}"] [contenteditable]`);
  await expect(words).toBeFocused();
  await ctx.window.keyboard.type("typed");
  provider.release();
  expect((await repaintEnd(ctx.window)).status).toBe("succeeded");
  await isRead("s2");
  await expect(words).toBeFocused();
  await ctx.window.keyboard.type(" on");
  expect(await sidNow()).toBe("s1");
  await ctx.window.keyboard.press("ControlOrMeta+Enter"); // done; Escape would take it back
  await expect.poll(sidNow).toBe("s2");
  expect((await call("getState")).leaves[0].text).toContain("typed on");
  await call("undo");
  await call("waitForRender");
  expect([await sidNow(), (await call("getState")).leaves[0].text.includes("typed on")]).toEqual(["s1", true]);
});

test("of five repaints the first is let go of, and is there again for an undo", async () => {
  test.setTimeout(120_000);
  const photo = await photoFor("tower");
  await openEditorOn(ctx.window, photo, "repaint");
  const grounds = [BLUE, RED, GREEN, [100, 20, 110], [20, 100, 110]];
  for (const [i, ground] of grounds.entries()) {
    expect(await repainted(await repaintPicture({ width: 1024 + i * 64, height: 1024, ground }), `take ${i + 1}`)).toBe(`s${i + 2}`);
    expect(near(await call("sampleSourcePixel"), ground)).toBe(true);
  }
  await openVersions();
  expect(await versionsListed()).toEqual(["s1", "s6", "s5", "s4", "s3", "s2"]); // the newest first
  expect(await ctx.window.locator("[data-version]").evaluateAll((rows) => rows.map((row) => row.dataset.versionState))).toEqual(Array(6).fill("ready"));
  for (const ground of [...grounds.slice(0, -1)].reverse()) {
    await call("undo");
    await expect.poll(async () => near(await call("sampleSourcePixel"), ground)).toBe(true);
  }
  expect([await sidNow(), await stepsNow()]).toEqual(["s2", [1, 6]]);
  for (const ground of grounds.slice(1)) {
    await call("redo");
    await expect.poll(async () => near(await call("sampleSourcePixel"), ground)).toBe(true);
  }

  // Pressed one right after the other, the last one is what stays, in one step.
  await ctx.window.evaluate(() => {
    for (const sid of ["s5", "s3"]) document.querySelector(`[data-header-popover] [data-version='${sid}'] [data-testid='version-use']`).click();
  });
  await expect.poll(sidNow).toBe("s3");
  expect(await stepsNow()).toEqual([6, 7]);
  await expect.poll(async () => near(await call("sampleSourcePixel"), RED)).toBe(true);

  // One that was let go of and whose file is gone since: said, and the photo stays.
  fs.rmSync((await call("getDocument")).sources.s2.path);
  await useVersion("s2");
  await expect(ctx.window.getByTestId("toast-card").filter({ hasText: "That picture can’t be read. The photo stays as it is." })).toHaveCount(1);
  await expect(versionRow("s2")).toHaveAttribute("data-version-state", "missing");
  await expect(versionRow("s2").getByTestId("version-use")).toHaveAttribute("aria-disabled", "true");
  expect([await sidNow(), await stepsNow()]).toEqual(["s3", [6, 7]]);
  expect(near(await call("sampleSourcePixel"), RED)).toBe(true);
  await dismissToasts(ctx.window);
});

test("an undo to a picture that is read again keeps the stage as it is until that is there, and nothing around it moves", async () => {
  test.setTimeout(120_000);
  const photo = await photoFor("beacon");
  await openEditorOn(ctx.window, photo);
  await call("addTextLayer", "kept");
  for (const [i, ground] of [BLUE, RED, GREEN, [100, 20, 110], [20, 100, 110]].entries()) {
    await repainted(await repaintPicture({ width: 1024 + i * 64, height: 1024, ground }), `take ${i + 1}`);
  }
  await openTool(ctx.window, "photo");
  for (let i = 0; i < 3; i += 1) {
    await call("undo");
    await call("waitForRender");
  }
  await dismissToasts(ctx.window);
  await openVersions();

  // The photo on the stage, where it is and what is said over it; the header's words, where
  // all that is in the panel is, and in the versions' card but for what a row of it says.
  const seen = () => ctx.window.evaluate(() => {
    const boxOf = (element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return [x, y, width, height].map(Math.round);
    };
    const stage = document.querySelector("canvas[data-plan-canvas]");
    const dot = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    if (stage) dot.drawImage(stage, stage.width * 0.02, stage.height * 0.02, 1, 1, 0, 0, 1, 1);
    const said = document.querySelector("[data-testid='editor-loading-label']");
    const card = document.querySelector("[data-header-popover]");
    const { x: left, y: top } = card.getBoundingClientRect();
    return {
      ground: [...dot.getImageData(0, 0, 1, 1).data], photo: stage && boxOf(stage),
      says: said?.innerText ?? null, saidAt: said && boxOf(said),
      header: document.querySelector(".editor-header-title").innerText,
      panel: [...document.querySelectorAll("[data-editor-panel] *")].filter((element) => !element.closest("svg")).map(boxOf),
      // From the card's corner: it is opened about the middle of the name, which goes with the header's words.
      versions: [...card.querySelectorAll("*")].filter((element) => !element.closest("svg, [data-testid='version-use'] > *")).map((element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return [x - left, y - top, width, height].map(Math.round);
      }),
    };
  });
  const middleOf = ([x, y, width, height]) => [x + width / 2, y + height / 2];

  const before = await seen();
  expect(near(before.ground, RED)).toBe(true);
  await holdReads();
  await call("undo");
  await expect(versionRow("s2")).toHaveAttribute("data-version-state", "preparing");
  await expect(ctx.window.getByTestId("editor-loading-label")).toHaveText("Loading…");
  const held = await seen();
  const onStage = (one) => ({ ...one, says: null, saidAt: null, header: null, panel: null, versions: null });
  expect(onStage(held)).toEqual(onStage(before));
  middleOf(held.saidAt).forEach((at, i) => expect(Math.abs(at - middleOf(held.photo)[i])).toBeLessThan(2));
  // It is only to be looked at: the text on it is not taken hold of.
  const [{ id }] = (await call("getState")).leaves;
  const box = await ctx.window.locator(`[data-editor-layer-wrapper="${id}"] > div`).first().boundingBox();
  const { mouse } = ctx.window;
  await mouse.move(box.x + box.width / 4, box.y + box.height / 2);
  await mouse.down();
  await mouse.move(box.x + box.width / 4 + 60, box.y + box.height / 2, { steps: 4 });
  await mouse.up();
  // (The press put the card of the versions away.)
  await openVersions();
  await expect(versionRow("s2")).toHaveAttribute("data-version-state", "preparing");
  await readOn();
  await expect.poll(async () => near((await seen()).ground, BLUE)).toBe(true);
  await call("waitForRender");
  const after = await seen();
  expect(after.says).toBe(null);
  expect(after.header).toContain("1024 × 1024");
  expect([held.header, held.panel, held.versions]).toEqual([after.header, after.panel, after.versions]);
  expect([await sidNow(), await stepsNow()]).toEqual(["s2", [2, 7]]);

  // A photo that is opened has nothing on the stage before.
  await closeEditor(ctx.window);
  await holdReads();
  const opened = call("openEditor", photo);
  await expect(ctx.window.getByTestId("editor-loading-label")).toHaveText("Loading editor…");
  await readOn();
  await opened;
  await waitForEditor(ctx.window, { preview: true });
});

test("an undo or a redo to a picture that is read again is the one there was, then the other under its LUT and on its colours", async () => {
  test.setTimeout(120_000);
  const photo = await photoFor("harbour");
  await openEditorOn(ctx.window, photo);
  const lut = await swapLut();
  await repaintedFive({ width: 1536, height: 1024 });
  await openTool(ctx.window, "artboard");
  await call("setPad", { top: 0.15, right: 0.15, bottom: 0.15, left: 0.15 });
  const doc = await call("getDocument");
  doc.artboards[0].fill = { kind: "derived", from: "photo", mode: "palette" };
  if (lut) photoNode(doc).adjustments = lut;
  // The same edit on each of them, so that a step is from one picture to another and no more.
  await readyToLook();
  const looks = {};
  const isSeen = (sid) => expect.poll(async () => near((await restNow()).photo, lut ? swapped(GROUNDS[sid]) : GROUNDS[sid], 6), { timeout: 15_000 }).toBe(true);
  await call("loadDocument", doc);
  await openVersions();
  for (const sid of ["s2", "s3", "s4", "s5", "s6"]) {
    await useVersion(sid);
    await expect.poll(sidNow).toBe(sid);
    await isSeen(sid);
    looks[sid] = await restNow();
  }
  await closeVersions();
  await openTool(ctx.window, "artboard");
  await isSeen("s6");

  // The two that are held are there in the first frame. The two that are not come later, and
  // until then every frame is the one there was, whatever is said over it; so is it on the way back.
  const key = process.platform === "darwin" ? "Meta" : "Control";
  for (const [redo, there, [first, second]] of [[false, ["s5", "s4"], ["s3", "s2"]], [true, ["s3", "s4"], ["s5", "s6"]]]) {
    for (const sid of there) {
      expect(looksIn(await framesOf(redo), looks), `${redo ? "redo" : "undo"} to ${sid}`).toEqual([sid]);
      await call("waitForRender");
    }
    for (const [from, to] of [[there[1], first], [first, second]]) {
      await watch();
      await ctx.window.keyboard.press(`${key}+${redo ? "Shift+" : ""}z`);
      await isSeen(to);
      const seen = (await stopWatching()).map((one) => ({ ...one, isLoading: false }));
      expect(looksIn(seen, looks), `${redo ? "redo" : "undo"} from ${from} to ${to}`).toEqual([from, to]);
    }
  }
});

test("a picture that is read again is seen where the one there was is, zoomed and moved, and one whose file is gone is said to be", async () => {
  test.setTimeout(120_000);
  const photo = await photoFor("lagoon");
  await openEditorOn(ctx.window, photo);
  await repaintedFive({ width: 1200, height: 900 });
  await openTool(ctx.window, "inspect");
  await call("waitForRender");
  const { mouse, keyboard } = ctx.window;
  const stage = await ctx.window.locator("[data-editor-viewport]").boundingBox();
  const middle = [stage.x + stage.width * 0.4, stage.y + stage.height / 2];
  const pan = async (dx, dy) => {
    await keyboard.down("Space");
    await mouse.move(...middle);
    await mouse.down();
    await mouse.move(middle[0] + dx, middle[1] + dy, { steps: 4 });
    await mouse.up();
    await keyboard.up("Space");
  };
  // Where the photo is on the stage.
  const seenAt = async () => {
    await call("waitForRender");
    const { outputRect } = await call("getState");
    return outputRect && ["x", "y", "width", "height"].map((side) => Math.round(outputRect[side] * 10) / 10);
  };
  const fitted = await seenAt();
  await mouse.move(...middle);
  for (let i = 0; i < 4; i += 1) await mouse.wheel(0, -120);
  await expect.poll(async () => (await seenAt())[2]).toBeGreaterThan(fitted[2] * 2);
  await pan(70, -40);
  const moved = await seenAt();

  const isOn = (sid) => expect.poll(async () => near(await call("sampleSourcePixel"), GROUNDS[sid])).toBe(true);
  for (const sid of ["s5", "s4", "s3"]) {
    await call("undo");
    await isOn(sid);
    expect(await seenAt(), `undo to ${sid}`).toEqual(moved);
  }
  // Nor does the hand move the one that is held, whether it had hold of it already or not.
  const viewport = ctx.window.locator("[data-editor-viewport]");
  await holdReads();
  await keyboard.down("Space");
  await mouse.move(...middle);
  await mouse.down();
  await call("undo");
  await expect(ctx.window.getByTestId("editor-loading-label")).toHaveText("Loading…");
  await mouse.move(middle[0] + 90, middle[1] + 30, { steps: 4 });
  await mouse.up();
  await expect(viewport).toHaveCSS("cursor", "default");
  await keyboard.up("Space");
  await pan(-120, 60);
  await readOn();
  await isOn("s2");
  expect(await seenAt(), "undo to s2, and a hand on the stage meanwhile").toEqual(moved);

  // In Crop nothing of the photo can be changed before it is there.
  for (const sid of ["s3", "s4"]) {
    await call("redo");
    await isOn(sid);
  }
  await openTool(ctx.window, "crop");
  const crop = ctx.window.locator("[data-editor-panel='crop']");
  const buttons = ["1:1", "90° L", "Flip H", "Reset"].map((name) => crop.getByRole("button", { name, exact: true }));
  const done = crop.getByRole("button", { name: "Done", exact: true });
  for (const button of [...buttons, done]) await expect(button).toBeEnabled();
  await holdReads();
  await call("redo");
  await expect(ctx.window.getByTestId("editor-loading-label")).toHaveText("Loading…");
  for (const button of buttons) await expect(button).toBeDisabled();
  await expect(done, "the way out of Crop").toBeEnabled();
  await expect(crop.getByRole("slider")).toBeDisabled();
  await readOn();
  await isOn("s5");
  for (const button of [...buttons, done]) await expect(button).toBeEnabled();
  await openTool(ctx.window, "inspect");

  // One whose file is gone since it was let go of: a redo is the one before again, where it was.
  await call("redo");
  await isOn("s6");
  for (const sid of ["s5", "s4", "s3"]) {
    await call("undo");
    await isOn(sid);
  }
  await mouse.move(...middle);
  await mouse.wheel(0, -120);
  const there = await seenAt();
  fs.rmSync((await call("getDocument")).sources.s2.path);
  await call("undo");
  await expect(viewport.getByText("This picture’s file is missing.", { exact: true })).toBeVisible();
  await expect(viewport).not.toContainText("Failed to fetch");
  for (const sid of ["s3", "s4", "s5"]) {
    await call("redo");
    await isOn(sid);
    expect(await seenAt(), `redo to ${sid}`).toEqual(there);
  }
  // Nor is it lost to what fits the view, with no picture to fit: margins, and none again.
  await holdReads();
  await call("redo");
  await expect(ctx.window.getByTestId("editor-loading-label")).toHaveText("Loading…");
  for (const side of [0.1, 0]) await call("setPad", { top: side, right: side, bottom: side, left: side });
  await readOn();
  await isOn("s6");
  expect(await seenAt(), "redo to s6, and margins that came and went meanwhile").toEqual(there);
});

test("a subject found in the repaint in use is placed on the photo, over itself and over what covers it", async () => {
  test.skip(lacks("stickerExtract"), "this build has no cut-out");
  const photo = await photoFor("cliff");
  await openEditorOn(ctx.window, photo, "repaint");
  await repainted(await repaintPicture({ width: 1536, height: 1024, ground: BLUE }));
  await call("putLayers", [{ id: "wash", type: "shape", mode: "solid", color: "#000000", opacity: 100, coverage: 1 }]);
  await call("waitForRender");
  const steps = await stepsNow();

  // The detection answers with the first disc: a PNG of it, with a pixel of room on each side,
  // where the app may read it.
  const [{ at: [fx, fy], rgb }] = DISCS;
  const [cx, cy, r] = [Math.round(fx * 1536), Math.round(fy * 1024), 50];
  const file = path.join(dir, "cliff-disc.png");
  const size = 2 * r + 2;
  await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><circle cx="${r + 1}" cy="${r + 1}" r="${r}" fill="rgb(${rgb})"/></svg>`)).png().toFile(file);
  await standInForDetect(ctx.app, { scratchDir: null, instances: [{ index: 1, absolutePath: file, width: size, height: size, bbox: { x: cx - r, y: cy - r, w: 2 * r, h: 2 * r } }] });

  await pickTool(ctx.window, "cutout");
  await ctx.window.getByRole("button", { name: "Detect subjects", exact: true }).click();
  await ctx.window.getByTestId("place-cutout").click();
  await expect.poll(async () => (await call("getState")).leaves.length, { timeout: 15_000 }).toBe(2);

  // One step: a layer over the wash, picked, with its panel; and nothing in the library.
  await call("waitForRender");
  expect(await stepsNow()).toEqual([steps[0] + 1, steps[1] + 1]);
  const { leaves: layers, selectedIds, page, panel } = await call("getState");
  const cut = layers.find(({ id }) => id !== "wash");
  expect([cut.type, selectedIds, page, panel]).toEqual(["image", [cut.id], null, "layer"]);
  expect(await ctx.window.evaluate(() => window.mediaWorkspace.stickerList())).toEqual([]);
  // The repaint's own pixels, inside the rim and nowhere out of it.
  const out = await readRaw(await saved());
  for (const [dx, dy] of [[0, 0], [r - 2, 0], [1 - r, 0], [0, r - 2], [0, 1 - r]]) expect(pixelAt(out, cx + dx, cy + dy).slice(0, 3), `${dx},${dy}`).toEqual(rgb);
  for (const [dx, dy] of [[r + 1, 0], [-r - 2, 0], [0, r + 1], [0, -r - 2]]) expect(pixelAt(out, cx + dx, cy + dy).slice(0, 3), `${dx},${dy}`).toEqual([0, 0, 0]);
  await call("undo");
  await call("waitForRender");
  expect((await call("getState")).leaves.map(({ id }) => id)).toEqual(["wash"]);
});

test("a layer behind the subject is behind the repaint's from the frame that shows it", async () => {
  test.skip(lacks("depth"), "this build has no scene depth");
  test.setTimeout(240_000);
  // One with something near and something far in it, and its mirror image as the repaint.
  const scene = sharp(REAL_IMAGE_PATHS.find((file) => path.basename(file) === "0Y1A6707-9.jpg"));
  const photo = path.join(dir, "skyline.jpg");
  await scene.clone().resize(1200, 900, { fit: "cover" }).jpeg({ quality: 95 }).toFile(photo);
  await registerPhoto(ctx.window, photo);
  const picture = await scene.clone().resize(1536, 1024, { fit: "cover" }).flop().removeAlpha().png().toBuffer();
  const red = await sharp({ create: { width: 64, height: 64, channels: 4, background: "#ff0000" } }).png().toBuffer();

  await openEditorOn(ctx.window, photo);
  await call("putLayers", [{
    id: "behind", type: "image", src: `data:image/png;base64,${red.toString("base64")}`, natural: { w: 64, h: 64 },
    scale: 1, anchor: { u: 0.5, v: 0.5 }, rotation: 0, opacity: 100, occlusion: 0.5,
  }]);
  await openTool(ctx.window, "none");
  await call("selectLayers", ["behind"]);
  await ctx.window.getByTestId("depth-make").click();
  await expect(ctx.window.getByTestId("depth-position")).toBeVisible({ timeout: 90_000 });
  // The repaint is asked for, and is back while the photo's panel is open: the AI Repaint page's
  // stage has no layers. Then what is hidden of the layer, instead of the photo's and the ground's pixels.
  provider.answer(picture);
  provider.hold();
  await openTool(ctx.window, "repaint");
  await startRepaint(ctx.window, "the other way round");
  await openTool(ctx.window, "photo");
  await ctx.window.evaluate(() => { window.__look = () => window.__afterframeTest.getLayerMask("behind").then((mask) => mask?.url ?? null); });
  await expect.poll(restNow).not.toBe(null);
  const ofPhoto = await restNow();

  await watch();
  provider.release();
  await expect.poll(sidNow, { timeout: 60_000 }).toBe("s2");
  const ofRepaint = await restNow();
  expect([ofRepaint, ofPhoto]).not.toContain(null);
  expect(ofRepaint).not.toBe(ofPhoto);
  const named = async (seen) => (await seen)
    .map((mask) => ({ [ofPhoto]: "photo", [ofRepaint]: "repaint" })[mask] ?? (mask ? "another" : "none"))
    .filter((name, i, all) => name !== all[i - 1]);
  expect(await named(stopWatching())).toEqual(["photo", "repaint"]);
  for (const [redo, name] of [[false, "photo"], [true, "repaint"]]) {
    expect(await named(framesOf(redo))).toEqual([name]);
    await call("waitForRender");
  }
});

test("a RAW and its repaint: back on the picture of it there was, and under a LUT on its own render", async () => {
  test.setTimeout(180_000);
  const folder = path.join(dir, "raw");
  fs.mkdirSync(folder);
  const photo = path.join(folder, "fells.dng");
  await writeSyntheticDng(photo, { width: 2048, height: 1152, previewWidth: 2048, previewHeight: 1152 });
  expect((await importAndWait(ctx.mcpPort, { image_dirs: [folder] })).status).toBe("succeeded");
  const pictureNow = async () => (await call("getLutState")).sourcePath;
  const pixelNow = async () => [...(await call("sampleSourcePixel"))].slice(0, 3);
  const isSeen = (rgb) => expect.poll(async () => near((await restNow()).photo, rgb, 6), { timeout: 15_000 }).toBe(true);

  // On an artboard, so that the same canvas is the stage whichever panel is open.
  await openEditorOn(ctx.window, await detailOf(photo), "artboard");
  await call("setPad", { top: 0.15, right: 0.15, bottom: 0.15, left: 0.15 });
  const embedded = await pictureNow();
  expect(embedded).toMatch(/previews-hd/);
  const camera = await pixelNow();
  await readyToLook();
  await isSeen(camera);
  const looks = { camera: await restNow() };
  await repainted(await repaintPicture({ width: 1536, height: 1024, ground: BLUE }));
  expect(provider.requests.at(-1).picture.equals(fs.readFileSync(embedded))).toBe(true); // what was seen was sent
  await openTool(ctx.window, "artboard");
  await isSeen(BLUE);
  looks.repaint = await restNow();
  for (const [redo, name] of [[false, "camera"], [true, "repaint"]]) {
    expect(looksIn(await framesOf(redo), looks)).toEqual([name]);
    await call("waitForRender");
  }

  // A LUT on the repaint is of its pixels: the RAW's render is not asked for.
  const lut = await swapLut();
  if (!lut) return;
  const doc = await call("getDocument");
  photoNode(doc).adjustments = lut;
  await call("loadDocument", doc);
  await isSeen(swapped(BLUE));
  looks.gradedRepaint = await restNow();
  expect(await pictureNow()).toMatch(/fells_ai-repaint/);

  // A RAW that takes no LUT is gone back to once that is off. Its page closes as an undo leads
  // back to the RAW.
  if (lacks("lutRaw")) {
    await openVersions();
    await expect(versionRow("s1")).toHaveAttribute("data-version-state", "lut");
    await expect(versionRow("s1").getByTestId("version-use")).toContainText("Remove the LUT first");
    await expect(versionRow("s1").getByTestId("version-use")).toHaveAttribute("title", /On Windows a LUT can’t go on a RAW yet/);
    await versionRow("s1").getByTestId("version-use").click({ force: true }); // greyed: nothing comes of it
    await closeVersions();
    expect([await sidNow(), await stepsNow()]).toEqual(["s2", [3, 4]]);

    // Saved and opened again, the repaint slow to be read: until the edit is there, what there is
    // is the RAW with nothing on it.
    const file = path.join(folder, "fells-graded.jpg");
    await call("saveAs", file);
    await expect.poll(async () => (await detailOf(file))?.asset_id ?? null).toBeTruthy();
    await closeEditor(ctx.window);
    await dismissToasts(ctx.window);
    const [lutButton, cropButton] = ["tool-lut", "tool-crop"].map((id) => ctx.window.getByTestId(id));
    await ctx.window.evaluate(() => {
      const { decode } = HTMLImageElement.prototype;
      const held = new Promise((resolve) => {
        window.__letGo = () => {
          HTMLImageElement.prototype.decode = decode;
          resolve();
        };
      });
      HTMLImageElement.prototype.decode = async function decodeLater(...args) {
        if (decodeURIComponent(this.src).includes("fells_ai-repaint")) await held;
        return decode.apply(this, args);
      };
    });
    const opening = call("openEditor", await detailOf(file), { from: "original" });
    await expect(cropButton).toBeVisible({ timeout: 15_000 });
    await expect(cropButton).not.toHaveAttribute("aria-disabled");
    await expect(lutButton).toHaveAttribute("aria-disabled", "true");
    await ctx.window.evaluate(() => window.__letGo());
    expect(await opening).toMatchObject({ opened: true, editing: "original" });
    await waitForEditor(ctx.window, { preview: true });
    await expect(lutButton).not.toHaveAttribute("aria-disabled");
    await expect.poll(async () => [await sidNow(), photoNode(await call("getDocument")).adjustments[0]?.lut.name, await stepsNow()]).toEqual(["s2", "Swap", [0, 1]]);
    await isSeen(swapped(BLUE));

    await openTool(ctx.window, "lut");
    await ctx.window.getByRole("button", { name: "Remove the LUT" }).click();
    await openVersions();
    await useVersion("s1");
    await expect.poll(sidNow, { timeout: 60_000 }).toBe("s1");
    await closeVersions();
    await isSeen(camera);
    await openVersions();
    await useVersion("s2");
    await expect.poll(sidNow).toBe("s2");
    await closeVersions();
    await openTool(ctx.window, "lut");
    await call("undo");
    await expect.poll(sidNow).toBe("s1");
    await expect.poll(async () => (await call("getState")).panel).not.toBe("lut");
    await expect(lutButton).toHaveAttribute("aria-disabled", "true");
    await closeEditor(ctx.window);
    return;
  }

  // Gone back to under the LUT, it is there in one step, on its render and graded, and nothing
  // is seen of the camera's picture on the way.
  await openVersions();
  await watch();
  await useVersion("s1");
  await expect.poll(sidNow, { timeout: 60_000 }).toBe("s1");
  expect(await pictureNow()).toMatch(/raw-edit-cache/);
  expect(await stepsNow()).toEqual([4, 5]);
  const render = await pixelNow();
  expect(near(render, camera, 6)).toBe(false);
  await isSeen(swapped(render));
  looks.gradedRender = await restNow();
  expect(looksIn(await stopWatching(), looks)).toEqual(["gradedRepaint", "gradedRender"]);
  await closeVersions();
  for (const [redo, name] of [[false, "gradedRepaint"], [true, "gradedRender"]]) {
    expect(looksIn(await framesOf(redo), looks)).toEqual([name]);
    await call("waitForRender");
  }

  // Opened again it has the repaint from the library, though it is in no stack with it.
  await closeEditor(ctx.window);
  await openEditorOn(ctx.window, await detailOf(photo), "repaint");
  await expect(aiPanel().getByTestId("repaint-version")).toHaveText(["Original", /^Repaint \w+ \d+, /]);
});

// The camera's picture is 16:9, and so is its repaint; the RAW's own render, which a LUT asks
// for, is 3:2. Whole they are each other's whole, until a ratio is chosen on one of them.
test("a ratio chosen on the repaint of a RAW is kept on its render of another shape, and the text stays where it is in it", async () => {
  test.skip(lacks("lutRaw"), "without a LUT on it there is the camera's picture alone");
  test.setTimeout(120_000);
  const folder = path.join(dir, "raw-wide");
  fs.mkdirSync(folder);
  const photo = path.join(folder, "moor.dng");
  await writeSyntheticDng(photo, { width: 2048, height: 1366, previewWidth: 2048, previewHeight: 1152 });
  expect((await importAndWait(ctx.mcpPort, { image_dirs: [folder] })).status).toBe("succeeded");
  await openEdited(await detailOf(photo));
  const sid = await repainted(await repaintPicture({ width: 1536, height: 864, ground: GREEN }));
  const doc = await call("getDocument");
  photoNode(doc).adjustments = await swapLut();
  photoNode(doc).children[0].anchor.v = 0.2;
  await call("loadDocument", doc);

  const title = ctx.window.locator(".editor-header-title");
  const switchTo = async (to) => {
    await openVersions();
    await useVersion(to);
    await expect.poll(sidNow, { timeout: 60_000 }).toBe(to);
    await call("waitForRender");
  };
  const press = async (ratio, size) => {
    await openTool(ctx.window, "crop");
    await ctx.window.locator("[data-editor-panel='crop']").getByRole("button", { name: ratio, exact: true }).click();
    await expect(title).toContainText(`Crop ${size}`);
  };
  // How far down in what is seen the text is.
  const placeNow = async () => {
    const { geometry: { crop }, children: [{ anchor }] } = photoNode(await call("getDocument"));
    return (anchor.v - crop.cy) / crop.h;
  };
  await switchTo("s1");
  for (const [ratio, onRepaint, onRender] of [["1:1", "864 × 864", "1152 × 1152"], ["16:9", "1536 × 864", "2048 × 1152"]]) {
    await press("Original", "2048 × 1366");
    await switchTo(sid);
    await press(ratio, onRepaint);
    const place = await placeNow();
    await switchTo("s1");
    await expect(title).toContainText(onRender);
    expect(await placeNow()).toBeCloseTo(place, 6);
  }
});

for (const [how, closes] of [["over one on its repaint", false], ["after one on its repaint was closed", true]]) {
  test(`a photo opened ${how} begins with its own picture`, async () => {
    const [photo, other] = [await photoFor(closes ? "heron" : "stork"), await photoFor(closes ? "crane" : "ibis")];
    await openEditorOn(ctx.window, photo, "repaint");
    await repainted(await repaintPicture({ width: 1536, height: 1024, ground: BLUE }));
    if (closes) await closeEditor(ctx.window);
    // Every picture the editor has of it from the first frame on, not only the one it settles on.
    await ctx.window.evaluate(([file, isOpen]) => {
      const t = window.__afterframeTest;
      window.__opening = [];
      // Over an open one the last photo is there until this one's name is in the header.
      const isThis = () => !isOpen || document.querySelector(".editor-header-title")?.innerText.startsWith(file.split(/[\\/]/).at(-1));
      const tick = () => {
        if (!window.__opening) return;
        if (isThis() && t.getPreviewReady?.()) window.__opening.push(t.sampleSourcePixel());
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      t.openEditor(file);
    }, [other, !closes]);
    await expect(ctx.window.locator(".editor-header-title")).toContainText(path.basename(other));
    await waitForEditor(ctx.window, { preview: true });
    // The editor can be ready before the next frame has looked at it.
    await expect.poll(() => ctx.window.evaluate(() => window.__opening.length)).toBeGreaterThan(0);
    const seen = await ctx.window.evaluate(() => {
      const all = window.__opening;
      window.__opening = null;
      return all;
    });
    for (const rgb of seen) expect(isPhoto(rgb), `${rgb}`).toBe(true);
    expect([await sidsNow(), await stepsNow()]).toEqual([["s1"], [0, 1]]);
    await openTool(ctx.window, "repaint");
    await expect(aiPanel().getByPlaceholder("Enter a one-time prompt...")).toBeVisible();
    await expect(aiPanel().getByTestId("repaint-version")).toHaveCount(0); // none of it, and none of the last one's
  });
}

test("an edit on a repaint is opened again on it, also where its original is gone", async () => {
  const photo = await photoFor("abbey");
  const original = await detailOf(photo);
  await openEdited(original);
  await repainted(await repaintPicture({ width: 1536, height: 1024, ground: BLUE }));
  const [{ asset_id: assetId, output_path: made }] = await repaintsOf(photo);
  const file = path.join(dir, "abbey-post.jpg");
  await call("saveAs", file);
  await expect.poll(async () => (await detailOf(file))?.asset_id ?? null).toBeTruthy();
  await closeEditor(ctx.window);
  const { asset_id: id } = await detailOf(file);
  const catalog = path.join(ctx.catalogDir, "catalog.sqlite3");
  const ofFile = `relation_type = 'edit_source' AND parent_asset_id = '${id}'`;
  const recipe = JSON.parse(sqlite(catalog, `SELECT recipe_json FROM asset_links WHERE ${ofFile};`));
  expect(photoNode(recipe.doc).source).toEqual({ kind: "source", sid: "s2" });
  // Which photos of the library the two are, and of which version of its file each of them.
  const { sources } = recipe.doc;
  expect(sources).toMatchObject({
    s1: { assetId: original.asset_id, path: photo, fingerprint: await fingerprintOf(photo) },
    s2: { assetId, path: made, fingerprint: await fingerprintOf(made) },
  });

  const openAgain = async () => {
    await dismissToasts(ctx.window);
    expect(await call("openEditor", await detailOf(file), { from: "original" })).toEqual({ opened: true, editing: "original", reason: null, via: null });
    await waitForEditor(ctx.window, { preview: true });
    await call("waitForRender");
    expect(await sidNow()).toBe("s2");
    expect(near(await call("sampleSourcePixel"), BLUE)).toBe(true);
    expect((await call("getState")).leaves).toMatchObject([{ text: "kept" }]);
    expect(await stepsNow()).toEqual([0, 1]);
    // The photo itself was not read for this: all that was saved of it goes on being said of it.
    expect((await call("getDocument")).sources.s1).toEqual(sources.s1);
  };
  await openAgain();
  await openVersions();
  await useVersion("s1");
  await expect.poll(sidNow).toBe("s1");
  await expect.poll(async () => isPhoto(await call("sampleSourcePixel"))).toBe(true);
  await call("undo");
  await expect.poll(async () => near(await call("sampleSourcePixel"), BLUE)).toBe(true);
  await closeEditor(ctx.window);

  const away = `${photo}.away`;
  fs.renameSync(photo, away);
  try {
    await openAgain();
    await openVersions();
    await expect(versionRow("s1")).toHaveAttribute("data-version-state", "missing");
    await expect(versionRow("s1").getByTestId("version-use")).toHaveAttribute("aria-disabled", "true");
    await expect(versionRow("s2").getByTestId("version-compare")).toHaveAttribute("aria-disabled", "true");
  } finally {
    fs.renameSync(away, photo);
  }
});
