// How softly a layer goes behind something near (the depth section's Soft, in the layer's
// panel) is part of the photo's edit: one drag of the slider is one step, undo brings back
// what it did to the mask, on screen and in the saved file, it outlasts the layers and the
// depth, and another photo begins at the default. And "Edited", beside the photo's name,
// goes by all that Undo takes back, layers and softness included, but for turns and mirrors
// that end where they began.
//
// The depth is a test's own (loadTestDepth), so no model is needed: far on the left, near
// on the right, with a red sticker half way in that covers all of a grey photo. It shows
// on the left, and from which point to which it goes away is the softness.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { launchApp, closeApp, closeEditor, openEditorOn, expectSoundDocument, lacks, openTool } = require("./helpers/app");
const { captureComposed } = require("./helpers/screenshot");
const { clearLayers, putLayers } = require("./helpers/document");

const W = 1600, H = 1000;
const FIELD = 64;
const LAYER = "feather-sticker";
const DEFAULT = "8"; // per cent, as the slider has it

let app, window, userDataDir, tmp, red, ramp;
const photos = {}; // as the catalog has them

const hook = (name, ...args) => window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => hook("getState");
const edited = () => window.getByText("Edited", { exact: true });
const overwrite = () => window.locator("[data-layer='editor']").getByRole("button", { name: "Overwrite", exact: true });
const soft = () => window.getByTestId("depth-feather");
const reset = () => window.getByRole("button", { name: "Reset", exact: true });

const sticker = () => ({
  id: LAYER, type: "image", src: red, natural: { w: 64, h: 64 },
  scale: 1.7, anchor: { u: 0.5, v: 0.5 }, rotation: 0, opacity: 100, occlusion: 0.5,
});

async function rendered() {
  await hook("waitForRender");
  return state();
}

// Whatever was changed last, drawn.
async function drawn() {
  await hook("waitForRender");
  await window.evaluate(() => new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve)));
  }));
}

async function open(photo, key) {
  await openEditorOn(window, photo);
  // With another photo open, the editor was ready before it came to this one.
  await expect.poll(async () => Object.values((await hook("getDocument")).sources).map((source) => source.path)).toEqual([photo.image_path]);
  await openTool(window, key);
  await expect.poll(async () => (await state()).stageBounds.width).toBeGreaterThan(200);
  return rendered();
}

// What `edit` leaves, one step further than before.
async function step(edit) {
  const before = await rendered();
  await edit();
  await expect.poll(async () => (await state()).historyIndex).toBe(before.historyIndex + 1);
  return rendered();
}

// The slider dragged over these, and let go of.
const dragSoft = (...values) => soft().evaluate((el, over) => {
  for (const value of over) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, String(value));
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }
  el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
}, values);

// Of a picture on its way from left to right, at half its height: how much of the
// sticker shows, by the formula, and what there is instead.
const ACROSS = Array.from({ length: 49 }, (_, i) => (i + 1) / 50);
const shows = (u, percent) => 1 - Math.min(1, Math.max(0, (u - 0.5 + percent / 200) / (percent / 100)));

async function pixelsOf(input) {
  const { data, info } = await sharp(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (u) => {
    const i = (Math.floor(info.height / 2) * info.width + Math.floor(u * info.width)) * 4;
    return [...data.subarray(i, i + 4)];
  };
  return { data, info, at };
}

const furthest = (a, b) => {
  expect(a.length).toBe(b.length);
  let most = 0;
  for (let i = 0; i < a.length; i++) most = Math.max(most, Math.abs(a[i] - b[i]));
  return most;
};

// The layer's mask, out of the DOM: how much of the sticker it lets through.
async function maskOf() {
  const mask = await hook("getLayerMask", LAYER);
  expect(mask, "the layer has a mask").toBeTruthy();
  return pixelsOf(Buffer.from(mask.url.split(",")[1], "base64"));
}
const through = (mask) => ACROSS.map((u) => mask.at(u)[3] / 255);
const wrongBy = (seen, percent) => Math.max(...ACROSS.map((u, i) => Math.abs(seen[i] - shows(u, percent))));

async function onScreen() {
  const shown = await captureComposed(app, window);
  return ACROSS.map((u) => shown(u, 0.5));
}

// The screenshot can be of a frame before: it is taken once it shows this softness. Two of
// them, 8 and 30 per cent, are 0.37 apart.
async function onScreenAt(percent) {
  let seen;
  await expect.poll(async () => {
    seen = await onScreen();
    const [red, grey] = [seen[0][0], seen.at(-1)[0]];
    return wrongBy(seen.map(([r]) => (r - grey) / (red - grey)), percent);
  }, { message: `${percent} per cent, on screen`, timeout: 15_000 }).toBeLessThan(0.2);
  return seen;
}

// They are over the corner the next screenshot is of.
async function dismissToasts() {
  const toasts = window.getByTestId("toast-card");
  await expect.poll(async () => {
    if (await toasts.count()) await toasts.first().getByRole("button", { name: "Dismiss" }).click({ timeout: 1000 }).catch(() => {});
    return toasts.count();
  }, { timeout: 15_000 }).toBe(0);
}

async function save(name) {
  const file = path.join(tmp, name);
  await hook("saveAs", file);
  await expect.poll(() => fs.existsSync(file), { timeout: 20_000 }).toBe(true);
  await expect(window.getByTestId("toast-card")).not.toHaveCount(0); // once the library was read again
  await dismissToasts(); // that it is saved
  return pixelsOf(fs.readFileSync(file));
}

test.beforeAll(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "af-feather-undo-")));
  const png = (image) => image.png().toBuffer().then((data) => `data:image/png;base64,${data.toString("base64")}`);
  red = await png(sharp({ create: { width: 64, height: 64, channels: 4, background: "#ff0000" } }));
  const depth = Buffer.alloc(FIELD * FIELD);
  for (let i = 0; i < depth.length; i++) depth[i] = Math.round((255 * ((i % FIELD) + 0.5)) / FIELD);
  ramp = await png(sharp(depth, { raw: { width: FIELD, height: FIELD, channels: 1 } }).toColourspace("srgb"));
  ({ app, window, userDataDir } = await launchApp({ testName: "feather-undo" }));
  for (const name of ["a", "b"]) {
    const file = path.join(tmp, `${name}.jpg`);
    await sharp({ create: { width: W, height: H, channels: 3, background: "#808080" } }).jpeg({ quality: 95 }).toFile(file);
    // In the catalog, so the editor may read it.
    await window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), file);
    await expect.poll(async () => {
      photos[name] = await window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), file);
      return !!photos[name]?.asset_id;
    }, { timeout: 20_000 }).toBe(true);
  }
});

test.afterAll(async () => {
  await closeApp(app, userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test.afterEach(async () => {
  await expectSoundDocument(window);
  await closeEditor(window);
});

test.describe("the softness", () => {
  test.skip(process.platform !== "darwin" || lacks("depth"), "the panel has no depth section here (electron/capabilities.js)");

  // The depth's section is in the panel of what can go behind something: the sticker's.
  async function toDepth() {
    await hook("selectLayers", [LAYER]);
    await openTool(window, "inspect");
  }

  // The sticker, and its panel. It is larger than the photo, and so its handles are beside it.
  async function putBehind() {
    await step(() => putLayers(window, [sticker()]));
    await toDepth();
    await drawn();
  }

  // The photo as it is, which is no edit yet, and the sticker on it: the first step.
  async function openWithDepth(photo = photos.a) {
    await open(photo, "none");
    await expect(edited()).toHaveCount(0);
    await hook("loadTestDepth", ramp);
    await putBehind();
    await expect(soft()).toBeVisible();
    return rendered();
  }

  // Everything on the photo, selected and deleted.
  async function deleteLayers() {
    await hook("selectLayers", (await rendered()).leaves.map(({ id }) => id));
    await window.keyboard.press("Delete");
  }

  test("a drag of Soft is one step, and undo brings the mask back, on screen and in the file", async () => {
    await openWithDepth();
    await expect(soft()).toHaveValue(DEFAULT);
    const at = async () => {
      const { historyIndex, historyLength } = await rendered();
      return [historyIndex, historyLength];
    };
    expect(await at()).toEqual([1, 2]);
    const before = { mask: await maskOf(), screen: await onScreenAt(8), file: await save("before.png") };
    expect(wrongBy(through(before.mask), 8)).toBeLessThan(0.12);

    await step(() => dragSoft(12, 18, 25, 30));
    expect(await at()).toEqual([2, 3]);
    await expect(soft()).toHaveValue("30");
    await drawn();
    const after = { mask: await maskOf(), screen: await onScreenAt(30), file: await save("after.png") };
    expect(wrongBy(through(after.mask), 30)).toBeLessThan(0.12);
    // A part of the sticker on its way out, where all of it was or none.
    const redAt = (u) => [after, before].map(({ screen, file }) => [screen[ACROSS.indexOf(u)][0], file.at(u)[0]]);
    for (const [u, sign] of [[0.42, -1], [0.58, 1]]) {
      const [soft30, soft8] = redAt(u);
      for (const i of [0, 1]) expect(sign * (soft30[i] - soft8[i]), `${["on screen", "in the file"][i]} at ${u}`).toBeGreaterThan(15);
    }

    // What there was and is again, after every one of these.
    const is = async (was, name) => {
      await drawn();
      expect(furthest((await maskOf()).data, was.mask.data), `${name}: the mask`).toBeLessThanOrEqual(1);
      await expect.poll(async () => furthest((await onScreen()).flat(), was.screen.flat()), { message: `${name}: on screen`, timeout: 15_000 })
        .toBeLessThanOrEqual(3);
      const file = await save(`${name}.png`);
      expect(file.info).toMatchObject({ width: W, height: H });
      expect(furthest(file.data, was.file.data), `${name}: in the file`).toBeLessThanOrEqual(1);
    };
    await window.keyboard.press("ControlOrMeta+z");
    await expect(soft()).toHaveValue(DEFAULT);
    expect(await at()).toEqual([1, 3]);
    await is(before, "undone");
    await hook("redo");
    await expect(soft()).toHaveValue("30");
    await is(after, "done again");
  });

  test("a drag that rests on its way and ends beside the slider is one step", async () => {
    await openWithDepth();
    await soft().scrollIntoViewIfNeeded();
    const { x, y, width, height } = await soft().boundingBox();
    const middle = y + height / 2;
    const { historyLength } = await step(async () => {
      await window.mouse.move(x + width / 2, middle);
      await window.mouse.down();
      await window.mouse.move(x + width * 0.75, middle, { steps: 5 });
      await expect(soft()).not.toHaveValue(DEFAULT);
      await window.waitForTimeout(600); // longer than a run of a layer's edits is waited for
      expect(await rendered()).toMatchObject({ historyIndex: 1, historyLength: 2 });
      await window.mouse.move(x + width + 20, middle + 20, { steps: 5 });
      await window.mouse.up();
    });
    expect(historyLength).toBe(3);
    await expect(soft()).toHaveValue("30");
    await hook("undo");
    await expect(soft()).toHaveValue(DEFAULT);
  });

  test("is an edit by itself, and dragged there and back it is none", async () => {
    await openWithDepth();
    await step(() => dragSoft(20, 30));
    const { historyLength } = await step(() => clearLayers(window));
    await expect(edited()).toBeVisible();
    // With nothing behind the subject the file would be the same.
    await expect(overwrite()).toBeDisabled();

    await hook("undo");
    await hook("undo");
    await toDepth();
    await expect(soft()).toHaveValue(DEFAULT);
    // No step is cut off by it, as none is made.
    await dragSoft(20, 30, 8);
    expect(await rendered()).toMatchObject({ historyIndex: 1, historyLength });
    await hook("undo");
    await expect(edited()).toHaveCount(0);

    await hook("redo");
    await toDepth();
    await step(() => dragSoft(20));
    await step(() => dragSoft(30, 8));
    await step(() => clearLayers(window));
    await expect(edited()).toHaveCount(0);
    await expect(overwrite()).toBeDisabled();
  });

  test("another photo begins at the default", async () => {
    await openWithDepth();
    await step(() => dragSoft(20, 30));
    await expect(edited()).toBeVisible();
    await openWithDepth(photos.b); // straight from one to the other
    await expect(soft()).toHaveValue(DEFAULT);
    await step(() => dragSoft(0));
    await expectSoundDocument(window);
    await closeEditor(window);

    await openWithDepth();
    await expect(soft()).toHaveValue(DEFAULT);
  });

  // The slider goes with the last layer, which is what it is of.
  test("stays when the layers are deleted, which come back as soft, and one put on after is as soft", async () => {
    await openWithDepth();
    await step(() => dragSoft(30));
    await expect(overwrite()).toBeEnabled();
    const { leaves: layers } = await step(deleteLayers);
    expect(layers).toEqual([]);
    await expect(soft()).toHaveCount(0);
    await expect(edited()).toBeVisible();
    // With nothing behind the subject the file would be the same.
    await expect(overwrite()).toBeDisabled();
    // Pressed again, with the photo selected, it is no step.
    await openTool(window, "photo");
    const { historyIndex, historyLength } = await rendered();
    await window.keyboard.press("Delete");
    expect(await rendered()).toMatchObject({ historyIndex, historyLength });

    await hook("undo");
    expect((await rendered()).leaves.map(({ id }) => id)).toEqual([LAYER]);
    await toDepth();
    await expect(soft()).toHaveValue("30");
    await expect(overwrite()).toBeEnabled();
    await drawn();
    expect(wrongBy(through(await maskOf()), 30)).toBeLessThan(0.12);

    await step(deleteLayers);
    await putBehind();
    await expect(soft()).toHaveValue("30");
    expect(wrongBy(through(await maskOf()), 30)).toBeLessThan(0.12);
  });

  // With the depth, the slider has gone: nothing is left to see of the softness.
  test("stays in the edit with the depth cleared and the layers deleted, and is there with the depth again", async () => {
    await openWithDepth();
    await step(() => dragSoft(30));
    await window.locator('[data-editor-section="Scene Depth"]').getByRole("button", { name: "Clear", exact: true }).click();
    await expect(soft()).toHaveCount(0);
    await expect(edited()).toBeVisible();
    const { leaves: layers } = await step(deleteLayers);
    expect(layers).toEqual([]);
    await expect(edited()).toBeVisible();
    // It is of nothing in the file.
    await expect(overwrite()).toBeDisabled();

    await hook("undo");
    await expect(edited()).toBeVisible();
    await expect(overwrite()).toBeEnabled();
    expect((await rendered()).leaves.map(({ id }) => id)).toEqual([LAYER]);
    // The depth is none of the edit's.
    await hook("loadTestDepth", ramp);
    await toDepth();
    await expect(soft()).toHaveValue("30");
  });

  test("stays at the frame panel's Reset, with the layer and the depth", async () => {
    await openWithDepth();
    const before = await step(() => dragSoft(30));
    await openTool(window, "frame");
    const framed = await step(() => hook("applyFramePreset", "bar-id"));
    expect(framed.panel).toBe("frame");
    expect(framed.board.size.pad.bottom).toBeGreaterThan(0.05);
    const after = await step(() => reset().click());
    expect([after.leaves, after.board.size.pad]).toEqual([before.leaves, before.board.size.pad]);
    await toDepth();
    await expect(soft()).toHaveValue("30");
    await drawn();
    expect(wrongBy(through(await maskOf()), 30)).toBeLessThan(0.12);
  });

  // Last, as it changes the photo's file.
  test("another one, of a layer the file has already, can be written over it again", async () => {
    test.setTimeout(90_000);
    await openWithDepth(photos.b);
    await overwrite().click();
    await window.locator("[data-layer='confirm']").getByRole("button", { name: "Overwrite", exact: true }).click();
    await expect(overwrite()).toBeDisabled({ timeout: 30_000 });
    await step(() => dragSoft(30));
    await expect(overwrite()).toBeEnabled();
    await hook("undo");
    await expect(overwrite()).toBeDisabled();
    await dismissToasts();
  });
});

test.describe("Edited", () => {
  const says = async (is) => {
    await expect(edited()).toHaveCount(is ? 1 : 0);
    await (is ? expect(overwrite()).toBeEnabled() : expect(overwrite()).toBeDisabled());
  };

  test("is for a layer too, until it is undone or deleted", async () => {
    await open(photos.a, "none");
    await says(false);
    await step(() => hook("addTextLayer", "Hello"));
    await says(true);
    await hook("undo");
    await says(false);
    await hook("redo");
    await says(true);
    const { leaves: layers } = await rendered();
    expect(layers).toHaveLength(1);
    await step(() => hook("deleteLayer", layers[0].id));
    await says(false);
  });

  test("is for a frame, until it is undone", async () => {
    await open(photos.a, "frame");
    await step(() => hook("applyFramePreset", "bar-id"));
    await says(true);
    await hook("undo");
    await says(false);
  });

  test("is not for turns and mirrors that end where they began, which are steps all the same", async () => {
    await open(photos.a, "crop");
    for (const [name, is] of [[/Flip H/, true], [/Flip V/, true], [/90° R/, true], [/90° R/, false]]) {
      await step(() => window.getByRole("button", { name }).click());
      await says(is);
    }
    expect(await rendered()).toMatchObject({ historyIndex: 4, historyLength: 5, photo: { geometry: { orient: { q: 0, flop: false } } } });
    await hook("undo");
    await says(true);
    await hook("redo");
    await says(false);
  });

  // Last, as the picture never comes.
  test("is not the photo before's while a RAW waits for its picture", async () => {
    await open(photos.a, "none");
    await step(() => hook("addTextLayer", "Hello"));
    await says(true);
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler("workspace:raw-edit-source");
      ipcMain.handle("workspace:raw-edit-source", () => new Promise(() => {}));
    });
    await hook("openEditor", {
      asset_id: "held", asset_type: "raw", exists_on_disk: true,
      image_path: path.join(tmp, "held.dng"), preview_hd_path: photos.b.image_path,
    });
    await expect(window.locator(".editor-header-title")).toContainText("held.dng");
    await expect(edited()).toHaveCount(0);
    // The edit there is, is the photo before's still.
    expect((await state()).leaves.length).toBe(1);
    expect(await hook("getEditReady")).toBe(false);
  });
});
