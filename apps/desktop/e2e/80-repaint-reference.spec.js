// AI Repaint takes style reference images: photos whose colours and mood the
// result should follow. The panel's picker adds them (thumbnails, a remove
// button, the style list stepping aside), the job carries them to the
// provider after the photo, and the prompt sent grows the sentence that says
// which image is which. The mock provider copies the photo, so the checks are
// on what was sent, not on pixels.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, dismissToasts, pickTool } = require("./helpers/app");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-repaint-ref-"));
const photoPath = path.join(tmp, "harbour.jpg");
const refA = path.join(tmp, "look-a.jpg");
const refB = path.join(tmp, "look-b.jpg");

let ctx;

const stubPicker = (paths) => ctx.app.evaluate(({ dialog }, picked) => {
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: picked });
}, paths);
const pickButton = () => ctx.window.getByTestId("repaint-pick-ref");
const refThumbs = () => ctx.window.getByTestId("repaint-refs").locator("img");
const repaintStatus = () => ctx.window.evaluate(() => window.mediaWorkspace.getAiRepaintStatus());
const generate = () => ctx.window.getByRole("button", { name: "Generate", exact: true }).click();
// The panel hears that the job is done up to 1.5 s after it is, and only then is the
// "Saved" card up, over Generate: wait for the one naming this repaint, and dismiss it.
async function dismissSaved() {
  const name = path.basename((await repaintStatus()).result.output_path);
  await expect(ctx.window.getByTestId("toast-card").filter({ hasText: /^Saved/ }).filter({ hasText: name }))
    .toHaveCount(1, { timeout: 15_000 });
  await dismissToasts(ctx.window);
}

async function solid(file, width, height, background) {
  await sharp({ create: { width, height, channels: 3, background } }).jpeg({ quality: 90 }).toFile(file);
}

test.beforeAll(async () => {
  await solid(photoPath, 1200, 800, { r: 40, g: 110, b: 170 });
  await solid(refA, 600, 400, { r: 240, g: 190, b: 160 });
  await solid(refB, 600, 400, { r: 120, g: 200, b: 170 });
  ctx = await launchApp({ testName: "repaint-reference" });
  // A mock repaint provider: no network, the job copies the photo and
  // records what it was sent.
  await ctx.window.evaluate(async () => {
    await window.mediaWorkspace.updateAiPreferences({
      kind: "add", provider: { id: "p_mock", type: "mock", name: "Mock (local)" },
    });
    await window.mediaWorkspace.setAiProviderToken("p_mock", "mock-token");
  });
  // Registering the photo lets its folder through media:// (the editor loads
  // the preview from there) and gives the repaint a version stack to join.
  await ctx.window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), photoPath);
  await openEditorOn(ctx.window, photoPath, "repaint");
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("references are picked, shown and removed; the style presets step aside", async () => {
  await expect(pickButton()).toHaveText(/Add reference images/);
  await stubPicker([refA, refB]);
  await pickButton().click();
  await expect(refThumbs()).toHaveCount(2);
  await expect(pickButton()).toHaveText(/Add another/);
  await expect(ctx.window.getByText(/style presets are ignored/)).toBeVisible();

  // Picking a file already in the list adds nothing.
  await stubPicker([refA]);
  await pickButton().click();
  await expect(refThumbs()).toHaveCount(2);

  await ctx.window.getByTestId("repaint-ref-remove").last().click();
  await expect(refThumbs()).toHaveCount(1);
});

test("a repaint with a reference and no prompt asks for the reference's look", async () => {
  await generate();
  await expect.poll(async () => (await repaintStatus())?.status, { timeout: 30_000 }).toBe("succeeded");
  const { result } = await repaintStatus();
  // The panel's own prompt, then the sidecar's sentence about the images.
  expect(result.prompt).toMatch(/^Re-grade this photograph/);
  expect(result.prompt).toContain("The second image is a style reference");
  expect((result.notes || []).join(" ")).toContain("look-a.jpg");
  expect(fs.readdirSync(tmp).some((f) => f.startsWith("harbour_ai-repaint_"))).toBe(true);
  // The result and version lists show what each repaint looks like.
  await expect(ctx.window.getByTestId("repaint-version-thumb").first()).toBeVisible({ timeout: 10_000 });
  await dismissSaved();
});

test("a prompt of the user's own goes first; the reference still rides along", async () => {
  await ctx.window.getByPlaceholder("Enter a one-time prompt...").fill("make it dusk");
  await generate();
  await expect.poll(async () => {
    const status = await repaintStatus();
    return status?.running ? "running" : status?.result?.prompt || "";
  }, { timeout: 30_000 }).toMatch(/^make it dusk/);
  expect((await repaintStatus()).result.prompt).toContain("The second image is a style reference");
  await dismissSaved();

  // Without references the prompt is sent as typed.
  await ctx.window.getByTestId("repaint-ref-remove").click();
  await expect(refThumbs()).toHaveCount(0);
  await ctx.window.getByPlaceholder("Enter a one-time prompt...").fill("make it dawn");
  await generate();
  await expect.poll(async () => {
    const status = await repaintStatus();
    return status?.running ? "running" : status?.result?.prompt || "";
  }, { timeout: 30_000 }).toBe("make it dawn");
  await dismissSaved();
});

test("after a crop and Done the repaint is of the photo's own file, whole", async () => {
  const state = () => ctx.window.evaluate(() => window.__afterframeTest.getState());
  const results = () => fs.readdirSync(tmp).filter((f) => f.startsWith("harbour_ai-repaint_"));
  const before = results();
  await pickTool(ctx.window, "crop");
  await ctx.window.evaluate(() => window.__afterframeTest.setAspect("1:1"));
  await expect.poll(async () => {
    const s = await state();
    return s.cropRectRendered.width / s.imageRect.width;
  }).toBeCloseTo(800 / 1200, 2);
  await ctx.window.getByTestId("crop-done").click();
  await expect.poll(async () => (await state()).mode).toBe("properties");
  // On its page it is shown whole as well.
  await pickTool(ctx.window, "repaint");
  const { outputRect, imageRect } = await state();
  expect(outputRect.width / outputRect.height).toBeCloseTo(1200 / 800, 2);
  expect(outputRect.width).toBeCloseTo(imageRect.width, 0);

  await ctx.window.getByPlaceholder("Enter a one-time prompt...").fill("make it noon");
  await generate();
  await expect.poll(async () => {
    const status = await repaintStatus();
    return status?.running ? "running" : status?.result?.prompt || "";
  }, { timeout: 30_000 }).toBe("make it noon");
  // The mock provider copies what it is sent.
  const made = results().filter((f) => !before.includes(f));
  expect(made).toHaveLength(1);
  expect(await sharp(path.join(tmp, made[0])).metadata()).toMatchObject({ width: 1200, height: 800 });
});
