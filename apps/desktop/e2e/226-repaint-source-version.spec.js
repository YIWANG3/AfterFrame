// What becomes of AI Repaint's answer, from a provider this spec serves (helpers/repaint.js):
// a picture of another shape than the photo's, an error, what is no picture, and an answer
// that comes when another photo is open.

const fs = require("node:fs");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, openTool, closeEditor, expectSoundDocument } = require("./helpers/app");
const { writeBlocks, discShift } = require("./helpers/parity");
const { readRaw } = require("./helpers/pixels");
const { repaintPicture, fakeRepaintProvider, addRepaintProvider, startRepaint, repaintEnd, repaint } = require("./helpers/repaint");
const { registerPhoto } = require("./helpers/slices");

let ctx;
let provider;
let dir;

const call = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const detailOf = (file) => ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), file);
// The repaints the library has of a photo, as the AI panel lists them.
const repaintsOf = (file) => ctx.window.evaluate((p) => window.mediaWorkspace.listRepaintHistory(p), file);
const aiPanel = () => ctx.window.locator("[data-editor-panel='ai']");

// A 4:3 photo for one test, in the library: what is made of it stays with it as its versions.
async function photoFor(name) {
  const file = path.join(dir, `${name}.jpg`);
  await writeBlocks(file, { width: 1200, height: 900 });
  await registerPhoto(ctx.window, file);
  return file;
}

// The photo in the editor with a text on it, one step, and the AI panel open.
async function openEdited(file) {
  await openEditorOn(ctx.window, file);
  await call("addTextLayer", "kept");
  await expect.poll(async () => (await call("getState")).historyLength).toBe(2);
  await openTool(ctx.window, "ai");
}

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
  await openEditorOn(ctx.window, photo, "ai");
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
  // Bytes nobody can read as one. Only the edit is asked about: the job looks at no answer,
  // so it says these are a repaint and the library takes them for a version.
  provider.answer(Buffer.from("this is no picture"));
  await repaint(ctx.window, "make it noon");
  expect(provider.requests).toHaveLength(2);
  expect(await editNow()).toEqual(before);
});

test("an answer that comes after another photo was opened leaves that photo as it was", async () => {
  const [photo, other] = [await photoFor("marsh"), await photoFor("dunes")];
  const picture = await repaintPicture({ width: 1024, height: 1536, format: "jpeg" });
  provider.answer(picture);
  provider.hold();
  await openEditorOn(ctx.window, photo, "ai");
  await startRepaint(ctx.window, "make it dusk");
  await expect.poll(() => provider.requests.length, { timeout: 30_000 }).toBe(1);
  await closeEditor(ctx.window);
  await openEditorOn(ctx.window, other, "ai");
  const before = await editNow();
  expect(before.title).not.toContain("Edited");

  provider.release();
  const { status, result } = await repaintEnd(ctx.window);
  expect(status).toBe("succeeded");
  // A panel hears of the end up to 1.5 s after it.
  await ctx.window.waitForTimeout(2000);
  expect(await editNow()).toEqual(before);
  expect(await repaintsOf(other)).toEqual([]);
  const versions = await repaintsOf(photo);
  expect(versions).toMatchObject([{ asset_id: result.asset_id }]);
  expect(fs.readFileSync(versions[0].output_path).equals(picture)).toBe(true);
});
