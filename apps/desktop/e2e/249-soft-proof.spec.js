// Soft proofing (docs/soft-proof-design.md): ⌘P shows the photo as it looks on
// a paper, a preset or a printer's own profile, on the GPU and without one.
const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");
const { lightbox } = require("./helpers/lightbox");
const { captureElement } = require("./helpers/screenshot");
const { readRaw, pixelAt } = require("./helpers/pixels");
const { printerProfile } = require("./helpers/printer-profile");

const stage = (w) => lightbox(w).locator("[data-lightbox-viewport]");
const bar = (w) => w.locator("[data-proof-bar]");
const paper = (w) => w.locator("[data-proof-paper]");
const item = (w, name) => w.locator(`[data-proof-item="${name}"]`);

async function openPhoto(w, name) {
  await w.locator("[data-toolbar-search]").fill(name);
  await expect(galleryCards(w)).toHaveCount(1);
  await galleryCards(w).first().dblclick();
  await expect(stage(w).locator("[data-lightbox-layer='preview']")).toBeVisible();
  // The original is up too, where there is one: a <canvas> or an <img>.
  await expect(stage(w).locator("[data-lightbox-layer='gpu'], [data-lightbox-layer='detail']")).toBeVisible({ timeout: 15_000 });
  // Opening fades it in from the gallery.
  await expect(lightbox(w)).not.toHaveAttribute("data-photo-motion", /./);
}

// The colour at a place of the lightbox, as it is on the screen: the mean of
// 21 pixels square, as a photo has grain.
async function colours(app, w) {
  const raw = await readRaw(await captureElement(app, w, lightbox(w)));
  return (x, y) => {
    const left = Math.floor(raw.width * x), top = Math.floor(raw.height * y), sum = [0, 0, 0];
    for (let dy = -10; dy <= 10; dy++) for (let dx = -10; dx <= 10; dx++) pixelAt(raw, left + dx, top + dy).slice(0, 3).forEach((v, i) => { sum[i] += v; });
    return sum.map((v) => Math.round(v / 441));
  };
}
// The photo's middle, which is not the lightbox's and moves as the controls go
// (the samples are gradients), and the paper beside the photo.
async function seen(app, w) {
  const at = await colours(app, w);
  const whole = await lightbox(w).boundingBox(), photo = await stage(w).locator("[data-lightbox-layer='preview']").boundingBox();
  const middle = at((photo.x + photo.width / 2 - whole.x) / whole.width, (photo.y + photo.height / 2 - whole.y) / whole.height);
  return { photo: middle, paper: at(0.02, 0.45) };
}
const far = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
const isWhite = (rgb) => Math.min(...rgb) === 255;

// The bar goes 2.5 s after the pointer's last move, and a click on it then goes
// through it: Playwright looks at what is there before it moves the pointer.
// It comes out for a pointer that moves, wherever that is.
async function clickOnBar(w, control) {
  await w.mouse.move(200, 300);
  await w.mouse.move(210, 310);
  await control.click();
}
async function choose(w, name) {
  await clickOnBar(w, paper(w));
  await item(w, name).first().click();
  await expect(w.locator("[data-proof-menu]")).toHaveCount(0);
}
const pickFile = (app, file) => app.evaluate(({ dialog }, picked) => {
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
}, file);

for (const { how, lightboxGpu, webGpu } of [
  { how: "the original on the GPU where it can be", lightboxGpu: true, webGpu: true },
  { how: "the original as an <img>", lightboxGpu: false, webGpu: true },
  { how: "without WebGPU", lightboxGpu: false, webGpu: false },
]) {
  test(`⌘P puts the photo on paper, and off it again: ${how}`, async () => {
    const { app, window: w, userDataDir } = await launchApp({ testName: "soft-proof", lightboxGpu });
    try {
      if (!webGpu) await w.evaluate(() => Object.defineProperty(navigator, "gpu", { value: undefined }));
      const drawsOnGpu = await w.evaluate(async () => Boolean(await navigator.gpu?.requestAdapter()));
      await openPhoto(w, "002-orange");
      const before = await seen(app, w);
      await w.keyboard.press("ControlOrMeta+p");
      await expect(paper(w)).toHaveText("Glossy");
      await expect(stage(w).locator("[data-lightbox-layer='proof']")).toBeVisible();
      await expect(stage(w).locator("[data-proof-canvas]")).toHaveCount(drawsOnGpu ? 0 : 1);
      // Glossy paper is a little blue and not quite white; the photo is close to what it was.
      await expect.poll(async () => {
        const { photo, paper: white } = await seen(app, w);
        return white[2] > white[0] && white[0] > 235 && !isWhite(white) && far(photo, before.photo) > 1 && far(photo, before.photo) < 40;
      }).toBe(true);
      const glossy = await seen(app, w);

      await choose(w, "fineArt");
      await expect(paper(w)).toHaveText("Fine Art");
      // Warm paper, and paler ink.
      await expect.poll(async () => (({ paper: white }) => white[0] > white[2])(await seen(app, w))).toBe(true);
      expect(Math.min(...(await seen(app, w)).photo)).toBeGreaterThan(Math.min(...glossy.photo));
      // A preset doesn't say what can't be printed.
      await expect(w.locator("[data-proof-warning]")).toHaveAttribute("aria-disabled", "true");
      await expect(w.locator("[data-proof-ink]")).toHaveCount(0);

      // Held, the photo as it is.
      await w.keyboard.down("Backslash");
      await expect.poll(async () => far((await seen(app, w)).photo, before.photo)).toBeLessThanOrEqual(2);
      await w.keyboard.up("Backslash");
      await expect.poll(async () => far((await seen(app, w)).photo, before.photo)).toBeGreaterThan(2);

      // No simulation: on white, in its own colours.
      await choose(w, "none");
      await expect.poll(async () => isWhite((await seen(app, w)).paper)).toBe(true);
      await expect.poll(async () => far((await seen(app, w)).photo, before.photo)).toBeLessThanOrEqual(2);

      await choose(w, "matte");
      await clickOnBar(w, w.locator("[data-proof-exit]"));
      await expect(lightbox(w)).toHaveAttribute("data-lightbox-proof", "false");
      await expect(bar(w)).toHaveCount(0);
      await expect.poll(async () => far((await seen(app, w)).photo, before.photo)).toBeLessThanOrEqual(2);
      // The paper is remembered, for the next photo too.
      await w.keyboard.press("ControlOrMeta+p");
      await expect(paper(w)).toHaveText("Matte");
    } finally {
      await closeApp(app, userDataDir);
    }
  });
}

// Stored on its side, red under blue once it is turned; and a hole in a gray square.
async function writeOddOnes(folder) {
  const turned = path.join(folder, "turned-odd.jpg"), clear = path.join(folder, "clear-odd.png");
  const half = (background, left) => ({ input: { create: { width: 600, height: 800, channels: 3, background } }, left, top: 0 });
  // Orientation 6: the left of what is stored is the top of what is shown.
  await sharp({ create: { width: 1200, height: 800, channels: 3, background: "#000" } })
    .composite([half("#4060b0", 0), half("#b06040", 600)]).withMetadata({ orientation: 6 }).jpeg({ quality: 95 }).toFile(turned);
  await sharp({ create: { width: 900, height: 900, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: { create: { width: 900, height: 300, channels: 4, background: "#808080" } }, left: 0, top: 0 }]).png().toFile(clear);
  return [turned, clear];
}

for (const webGpu of [true, false]) {
  test(`a turned photo is upright on paper, and a transparent one has the paper in it: ${webGpu ? "on the GPU" : "without WebGPU"}`, async () => {
    const { app, window: w, userDataDir } = await launchApp({ testName: "soft-proof-odd" });
    try {
      if (!webGpu) await w.evaluate(() => Object.defineProperty(navigator, "gpu", { value: undefined }));
      const folder = path.join(userDataDir, "odd");
      fs.mkdirSync(folder);
      for (const file of await writeOddOnes(folder)) await w.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), file);
      const at = async (x, y) => (await colours(app, w))(x, y);

      await openPhoto(w, "turned-odd");
      await w.keyboard.press("ControlOrMeta+p");
      await expect(paper(w)).toHaveText("Glossy");
      await choose(w, "fineArt");
      await expect.poll(async () => (({ paper: white }) => white[0] > white[2])(await seen(app, w))).toBe(true);
      await expect.poll(async () => (([r, , b]) => b - r > 60)(await at(0.5, 0.3))).toBe(true);
      expect((([r, , b]) => r - b > 60)(await at(0.5, 0.6))).toBe(true);

      await w.keyboard.press("Escape");
      await w.keyboard.press("Escape");
      await expect(lightbox(w)).toHaveCount(0);
      await openPhoto(w, "clear-odd");
      await w.keyboard.press("ControlOrMeta+p");
      await expect(paper(w)).toHaveText("Fine Art");
      // The paper through the hole, the same as beside the photo.
      await expect.poll(async () => far(await at(0.5, 0.6), await at(0.02, 0.45))).toBeLessThanOrEqual(2);
      expect(isWhite(await at(0.5, 0.6))).toBe(false);
      expect(far(await at(0.5, 0.2), await at(0.02, 0.45))).toBeGreaterThan(60);
    } finally {
      await closeApp(app, userDataDir);
    }
  });
}

test("a printer's profile: imported, its warning, its paper, and there after a restart", async () => {
  let ctx = await launchApp({ testName: "soft-proof-profile" });
  const source = path.join(ctx.userDataDir, "Warm Rag.icc");
  fs.writeFileSync(source, printerProfile("Warm Rag"));
  const kept = path.join(ctx.userDataDir, "afterframe", "proof-profiles");
  try {
    let { app, window: w } = ctx;
    await openPhoto(w, "002-orange");
    await w.keyboard.press("ControlOrMeta+p");
    await pickFile(app, source);
    await choose(w, "import");
    await expect(paper(w)).toHaveText("Warm Rag");
    expect(fs.readdirSync(kept)).toEqual(["Warm Rag.icc"]);
    // Its own paper: warm, and grayer than any preset's.
    await expect.poll(async () => (({ paper: white }) => white[0] > white[2] && white[1] < 232)(await seen(app, w))).toBe(true);
    const printed = await seen(app, w);

    // The orange is more than this printer has: red over it, not over the paper.
    await w.keyboard.press("Shift+S");
    await expect(w.locator("[data-proof-warning]")).toHaveAttribute("aria-pressed", "true");
    await expect.poll(async () => (([r, g, b]) => r > 230 && g < 80 && b < 80)((await seen(app, w)).photo)).toBe(true);
    expect((await seen(app, w)).paper).toEqual(printed.paper);
    // Held, the photo without it.
    await w.keyboard.down("Backslash");
    await expect.poll(async () => (await seen(app, w)).photo[1]).toBeGreaterThan(80);
    await w.keyboard.up("Backslash");
    await w.keyboard.press("Shift+S");
    await expect.poll(async () => far((await seen(app, w)).photo, printed.photo)).toBeLessThanOrEqual(2);

    // Without the paper and the ink, white is white.
    await clickOnBar(w, w.locator("[data-proof-ink]"));
    await expect.poll(async () => isWhite((await seen(app, w)).paper)).toBe(true);
    await clickOnBar(w, w.locator("[data-proof-ink]"));
    await expect.poll(async () => isWhite((await seen(app, w)).paper)).toBe(false);
    await choose(w, "perceptual");

    await closeApp(app);
    ctx = await launchApp({ testName: "soft-proof-profile", reuseUserDataDir: ctx.userDataDir, keepCatalog: true });
    ({ app, window: w } = ctx);
    await openPhoto(w, "002-orange");
    await w.keyboard.press("ControlOrMeta+p");
    await expect(paper(w)).toHaveText("Warm Rag");
    await expect.poll(async () => (await seen(app, w)).paper).toEqual(printed.paper);
    await clickOnBar(w, paper(w));
    await expect(item(w, "perceptual")).toHaveAttribute("aria-checked", "true");
    await expect(item(w, "profile")).toHaveCount(1);
    await w.keyboard.press("Escape");
    await expect(w.locator("[data-proof-menu]")).toHaveCount(0);
    await expect(lightbox(w)).toHaveAttribute("data-lightbox-proof", "true");

    // Gone from the disk, it says so and shows a preset.
    await closeApp(app);
    fs.rmSync(kept, { recursive: true });
    ctx = await launchApp({ testName: "soft-proof-profile", reuseUserDataDir: ctx.userDataDir, keepCatalog: true });
    ({ app, window: w } = ctx);
    await openPhoto(w, "002-orange");
    await w.keyboard.press("ControlOrMeta+p");
    await expect(w.locator("[data-proof-notice='gone']")).toContainText("Warm Rag");
    await expect(paper(w)).toHaveText("Glossy");
  } finally {
    await closeApp(ctx.app, ctx.userDataDir);
  }
});

test("profiles on the computer are listed, others refused, and the controls keep out of the way", async () => {
  const folder = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "af-profiles-"));
  fs.mkdirSync(path.join(folder, "maker"));
  fs.writeFileSync(path.join(folder, "maker", "luster.icm"), printerProfile("Luster 260"));
  fs.writeFileSync(path.join(folder, "screen.icc"), printerProfile("My Screen", { device: "mntr" }));
  const { app, window: w, userDataDir } = await launchApp({ testName: "soft-proof-list", env: { AFTERFRAME_PROOF_FOLDERS: folder } });
  try {
    await openPhoto(w, "004-green");
    await w.keyboard.press("ControlOrMeta+p");
    // By the keys: the button, down the menu, and back on the button.
    await paper(w).focus();
    await w.keyboard.press("Enter");
    await expect(item(w, "glossy")).toBeFocused();
    await expect(item(w, "profile")).toHaveText(["Luster 260"]);
    await w.keyboard.press("ArrowDown");
    await expect(item(w, "matte")).toBeFocused();
    await w.keyboard.press("Escape");
    await expect(paper(w)).toBeFocused();
    await paper(w).evaluate((el) => el.blur());

    // A click beside the menu puts it away, and nothing else.
    await clickOnBar(w, paper(w));
    await w.mouse.click(12, 60);
    await expect(w.locator("[data-proof-menu]")).toHaveCount(0);
    await expect(lightbox(w)).toHaveAttribute("data-lightbox-proof", "true");

    await pickFile(app, path.join(folder, "screen.icc"));
    await choose(w, "import");
    await expect(w.locator("[data-proof-notice='not_printer']")).toBeVisible();
    await expect(paper(w)).toHaveText("Glossy");
    await choose(w, "profile");
    await expect(paper(w)).toHaveText("Luster 260");
    await expect(w.locator("[data-proof-notice]")).toHaveCount(0);

    // With the pointer at rest on the photo they go; it moves, and they are back.
    await w.mouse.move(300, 300);
    await expect(bar(w)).toHaveAttribute("data-proof-bar", "hidden", { timeout: 6_000 });
    await expect(bar(w)).toHaveCSS("opacity", "0");
    await w.mouse.move(320, 320);
    await expect(bar(w)).toHaveAttribute("data-proof-bar", "shown");

    await w.keyboard.press("Escape");
    await expect(lightbox(w)).toHaveAttribute("data-lightbox-proof", "false");
    await expect(lightbox(w)).toBeVisible();
  } finally {
    await closeApp(app, userDataDir);
    fs.rmSync(folder, { recursive: true, force: true });
  }
});
