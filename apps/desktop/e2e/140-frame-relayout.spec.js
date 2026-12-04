// A frame is laid out again from its document whenever what it is made with changes.
//
// A save is of what the edit is drawn with: it waits for a logo, a font or the pixels a
// colour is read from that are on their way, up to 10 seconds, and then writes them. One
// that failed does not hold it up. One that is still not there after 10 seconds is not
// written without it: nothing is written, and the editor says so. Another camera logo
// chosen is drawn once it has come, the one before until then (as it always was), and
// once it is drawn after an overwrite it is something new to overwrite with.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, expectSoundDocument } = require("./helpers/app");

// libvips keeps the files it read open; Windows can't replace an open file.
sharp.cache(false);

test.describe.configure({ mode: "serial" });

const [W, H] = [1800, 1200];
const GREY = [90, 96, 104];
const CANON = { IFD0: { Make: "Canon", Model: "Canon EOS R6m2" }, IFD2: { FNumber: "28/10", ExposureTime: "1/250", ISOSpeedRatings: "400" } };
// What a save waits for at most (useEditorSave.js), and a hold longer than it.
const SETTLE_LIMIT_MS = 10_000;
const TOO_LATE_MS = SETTLE_LIMIT_MS + 3_000;
const NOT_READY = "Not saved: something the photo is shown with hasn’t loaded yet. Try again in a moment.";

let ctx;
let tmp;
let photo;
const logos = {}; // Canon logos of mine, by name

const window = () => ctx.window;
const call = (name, ...args) => window().evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => call("getState");
const overwriteButton = () => window().locator("[data-layer='editor']").getByRole("button", { name: "Overwrite", exact: true });
const question = () => window().locator("[data-layer='confirm']");
const notReady = () => window().getByTestId("toast-card").filter({ hasText: NOT_READY });
const brandRow = () => window().locator('[data-camera-logos] [data-camera-level="brand"]');

// The frame's camera logo where it is drawn: { box } in fractions of the artboard, and
// the layer's picture and aspect. Null while there is none to draw.
async function cameraLogo() {
  const s = await state();
  const drawn = s.artboardLayers.find(({ element }) => element === "logo");
  const layer = s.layers.find((l) => l.type === "sticker" && l.logoRef && l.logoRef.source !== "personal");
  if (!drawn || !layer?.stickerPathKind) return null;
  return { box: drawn.box, aspect: layer.naturalWidth / layer.naturalHeight };
}

// The brand's logo chosen in the Frame tool, as a user picks it.
async function chooseBrandLogo(logoId) {
  await brandRow().locator('[data-change-camera-logo="brand"]').click();
  const picker = window().locator("[data-camera-logos] [data-logo-picker]");
  await expect(picker).toBeVisible();
  await picker.locator(`[data-pick-logo="${logoId}"]`).click();
  await expect(picker).toHaveCount(0);
  // The choice is the profile's, which the frame is laid out with from now on.
  await expect(brandRow()).toHaveAttribute("data-camera-logo-choice", logoId);
}

async function dismissToasts() {
  const toasts = window().getByTestId("toast-card");
  for (let n = await toasts.count(); n > 0; n = await toasts.count()) {
    await toasts.first().getByRole("button", { name: "Dismiss" }).click({ timeout: 2_000 }).catch(() => {});
  }
}

// Whether the file is dark at the middle of `box` (fractions of the artboard).
async function darkAt(file, box) {
  const { data, info } = await sharp(fs.readFileSync(file)).raw().toBuffer({ resolveWithObject: true });
  const x = Math.round((box.x + box.w / 2) * info.width);
  const y = Math.round((box.y + box.h / 2) * info.height);
  const at = (y * info.width + x) * info.channels;
  return Math.max(data[at], data[at + 1], data[at + 2]) < 60;
}

async function svgLogo(name, body) {
  const file = path.join(tmp, `${name}.svg`);
  fs.writeFileSync(file, `<svg xmlns="http://www.w3.org/2000/svg" ${body}</svg>`);
  const { logo } = await window().evaluate((o) => window.mediaWorkspace.importPersonalLogo(o), { filePath: file, kind: "camera", brand: "canon" });
  return logo;
}

test.beforeAll(async () => {
  test.setTimeout(120_000);
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "af-frame-relayout-")));
  ctx = await launchApp({ testName: "frame-relayout" });

  photo = path.join(tmp, "canon.jpg");
  const pixels = Buffer.alloc(W * H * 3);
  for (let i = 0; i < W * H; i++) pixels.set(GREY, i * 3);
  await sharp(pixels, { raw: { width: W, height: H, channels: 3 } })
    .toColourspace("srgb").withExif(CANON).jpeg({ quality: 95 }).toFile(photo);
  await window().evaluate((p) => window.mediaWorkspace.quickRegister(p, null), photo);
  await expect.poll(async () => {
    const row = await window().evaluate((p) => window.mediaWorkspace.getAssetDetail(p), photo);
    return row?.image_metadata?.camera_model;
  }, { timeout: 20_000 }).toBe(CANON.IFD0.Model);

  // Each comes once for the photo: a hold applies to the ones not asked for yet.
  logos.round = await svgLogo("Round", 'viewBox="0 0 100 100"><circle cx="50" cy="50" r="45" fill="#1d4ed8"/>');
  // Not a flat colour all over, which is no logo (personalLogos.js).
  logos.wide = await svgLogo("Wide", 'viewBox="0 0 400 100"><ellipse cx="200" cy="50" rx="200" ry="50" fill="#1d4ed8"/>');
  logos.tall = await svgLogo("Tall", 'viewBox="0 0 100 200"><ellipse cx="50" cy="100" rx="50" ry="100" fill="#1d4ed8"/>');
});

test.afterEach(async () => {
  if (await call("getEditorOpen")) await expectSoundDocument(window());
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

// ── 5. What a save waits for ─────────────────────────────────────────────────

test("an overwrite pressed while the camera logo is on its way writes it once it comes", async () => {
  test.setTimeout(90_000);
  const row = await window().evaluate((p) => window.mediaWorkspace.getAssetDetail(p), photo);
  await openEditorOn(window(), row, "frame");
  await call("applyFramePreset", "bar-id");
  await expect.poll(cameraLogo).not.toBeNull(); // Canon's own
  await call("waitForRender");

  await call("holdResource", "logos", 2000);
  try {
    await chooseBrandLogo(logos.round.id);
    // Canon's is drawn until the round one is there, not no logo.
    const shown = await cameraLogo();
    expect(shown, "the logo before, while the round one is on its way").not.toBeNull();
    expect(Math.abs(shown.aspect - 1)).toBeGreaterThan(0.2);
    // The frame is not written yet.
    await expect(overwriteButton()).toBeEnabled();
    const pressed = Date.now();
    await overwriteButton().click();
    await question().getByRole("button", { name: "Overwrite" }).click({ timeout: 15_000 });
    await expect(overwriteButton()).toBeDisabled({ timeout: 30_000 });
    expect(Date.now() - pressed).toBeGreaterThanOrEqual(1000);
  } finally {
    await call("holdResource", "logos", null);
  }

  const round = await cameraLogo();
  expect(round.aspect).toBeCloseTo(1, 1);
  expect(await darkAt(photo, round.box), "the round logo, dark on the white bar").toBe(true);
  await expect(notReady()).toHaveCount(0);
});

test("one still not there after 10 seconds is not written without it: nothing is, and the editor says so", async () => {
  test.setTimeout(90_000);
  const before = fs.readFileSync(photo);
  let pad;
  await call("holdResource", "logos", TOO_LATE_MS);
  try {
    await chooseBrandLogo(logos.wide.id);
    // The round one, as written, is drawn while the wide one is on its way: nothing new.
    expect((await cameraLogo())?.aspect).toBeCloseTo(1, 1);
    await expect(overwriteButton()).toBeDisabled();
    // A margin is.
    pad = (await state()).canvasPad;
    await call("setPad", { bottom: pad.bottom * 0.8 });
    await expect(overwriteButton()).toBeEnabled();
    const pressed = Date.now();
    await overwriteButton().click();
    await expect(notReady()).toBeVisible({ timeout: SETTLE_LIMIT_MS + 5_000 });
    expect(Date.now() - pressed).toBeGreaterThanOrEqual(SETTLE_LIMIT_MS - 1000);
    await expect(question()).toHaveCount(0);
    expect(fs.readFileSync(photo).equals(before), "the file as it was").toBe(true);
    await expect(overwriteButton()).toBeEnabled();
  } finally {
    await call("holdResource", "logos", null);
  }
  // It comes after all, and is drawn.
  await expect.poll(async () => (await cameraLogo())?.aspect ?? 0, { timeout: 20_000 }).toBeCloseTo(4, 0);
  await call("undo"); // the margin: the round logo is where it was written, for what follows
  await expect.poll(async () => (await state()).canvasPad).toEqual(pad);
  await dismissToasts();
});

test("one that fails does not hold a save up: it is written without it", async () => {
  test.setTimeout(90_000);
  const roundBox = await (async () => {
    // Where the round logo was written: the file has it there until this save.
    await chooseBrandLogo(logos.round.id);
    await expect.poll(async () => (await cameraLogo())?.aspect ?? 0).toBeCloseTo(1, 1);
    return (await cameraLogo()).box;
  })();
  await call("waitForRender");
  expect(await darkAt(photo, roundBox)).toBe(true);
  const before = fs.readFileSync(photo);

  await call("holdResource", "logos", "fail");
  try {
    await chooseBrandLogo(logos.tall.id);
    await expect(overwriteButton()).toBeEnabled();
    const pressed = Date.now();
    await overwriteButton().click();
    await expect(overwriteButton()).toBeDisabled({ timeout: 30_000 });
    expect(Date.now() - pressed).toBeLessThan(SETTLE_LIMIT_MS);
  } finally {
    await call("holdResource", "logos", null);
  }
  await expect(notReady()).toHaveCount(0);
  expect(await cameraLogo(), "no camera logo is drawn").toBeNull();
  expect(fs.readFileSync(photo).equals(before), "written").toBe(false);
  expect(await darkAt(photo, roundBox), "and without the round logo").toBe(false);
});
