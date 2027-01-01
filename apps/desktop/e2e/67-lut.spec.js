// The editor's LUTs, end to end (docs/lut-plan.md), a page opened from the rail at the
// right: import into the library (copied, duplicates skipped), the Log
// badge, the graded preview, strength, hold-to-compare, a full-size save graded
// after the crop, and on a RAW the swap to Apple's rendering that keeps the edits.
// On Windows a RAW takes none yet: what that looks like is at the end.
//
// The LUTs are made here: swapping red and blue is affine, so tetrahedral
// interpolation reproduces it exactly and a pixel can be checked by hand.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, closeEditor, expectSoundDocument, importAndWait, lacks, mcpCall, openEditorOn, waitForEditor, galleryCards, openTool, pickTool } = require("./helpers/app");
const { writeSyntheticDng } = require("./helpers/images");
const { registerPhoto } = require("./helpers/slices");
const { addSwapLut } = require("./helpers/swapLut");
const { sqlite } = require("./helpers/sqlite");
const { BUILT_IN_LUTS } = require("../features/lut/builtIn/list.mjs");
const { groups: GROUP_NAMES } = require("../features/lut/renderer/locales/en.json").builtIn;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function cubeText(n, f) {
  const rows = [];
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) {
    rows.push(f(r / (n - 1), g / (n - 1), b / (n - 1)).map((v) => v.toFixed(6)).join(" "));
  }
  return `TITLE "e2e"\nLUT_3D_SIZE ${n}\n${rows.join("\n")}\n`;
}

let ctx;
let work;

// The first of the library's own photos: one saved here (in `work`) opens from the photo it
// was made of, with its edit (218).
async function openEditorOnFirstAsset(window) {
  const photo = galleryCards(window).and(window.locator(":not([data-image-path*='afterframe-lut-'])")).first();
  await photo.waitFor({ timeout: 15_000 });
  await photo.click();
  await window.keyboard.press("e");
  await expect(window.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 15_000 });
  await waitForEditor(window, { preview: true });
}

const lutState = () => ctx.window.evaluate(() => window.__afterframeTest.getLutState());
const displayPixel = (fx, fy) => ctx.window.evaluate(([x, y]) => window.__afterframeTest.sampleDisplayPixel(x, y), [fx, fy]);
const near = (a, b, tolerance) => a.slice(0, 3).every((v, i) => Math.abs(v - b[i]) <= tolerance);
// A LUT also shows in Favorites and Recently used once it's there; its own
// pack's or folder's cell is the one whose group key is "source|root|group".
// The app's own come after them, by `builtin:`.
const ANY_CELL = "[data-lut-cell][data-lut-group-key*='|']";
const PACK_CELL = `${ANY_CELL}:not([data-lut-cell^='builtin:'])`;
const cell = (name) => ctx.window.locator(`${PACK_CELL}[data-lut-name='${name}']`);
// The cells in view: each one's name, and its thumbnail's width over its
// height (null: no thumbnail yet).
const thumbsInView = () => ctx.window.getByTestId("lut-list").evaluate((list) => {
  const box = list.getBoundingClientRect();
  const inView = (el) => {
    const r = el.getBoundingClientRect();
    return r.bottom > box.top && r.top < box.bottom;
  };
  return [...list.querySelectorAll("[data-lut-cell]")].filter(inView).map((el) => {
    const img = el.querySelector("img");
    return { name: el.dataset.lutName, aspect: img?.naturalWidth ? img.naturalWidth / img.naturalHeight : null };
  });
});
// The buttons of the rail, top to bottom.
const railButtons = (window) => window.locator("[data-photo-rail] button").evaluateAll((els) => els.map((el) => el.dataset.testid));
const panel = () => ctx.window.evaluate(() => window.__afterframeTest.getState().panel);
// Escape, by levels: from the LUTs' page to the panel of what was selected before it (`under`,
// if anything was), to nothing selected, and out.
// What the header says is Edited is asked about first, and nothing else is.
async function escapeOut(under = null) {
  await expect.poll(panel).toBe("lut");
  for (const next of under ? [under, null] : [null]) {
    await ctx.window.keyboard.press("Escape");
    await expect.poll(panel).toBe(next);
  }
  expect(await ctx.window.evaluate(() => window.__afterframeTest.getEditorOpen())).toBe(true);
  const isEdited = await ctx.window.getByText("Edited", { exact: true }).count() > 0;
  await ctx.window.keyboard.press("Escape");
  if (isEdited) await ctx.window.locator("[data-layer='confirm']").getByRole("button", { name: "Don’t Save" }).click();
  await expect.poll(() => ctx.window.evaluate(() => window.__afterframeTest.getEditorOpen()), { timeout: 10_000 }).toBe(false);
}
const blankInView = async () => (await thumbsInView()).filter((c) => c.aspect === null).map((c) => c.name);

test.describe("LUTs", () => {
  test.skip(lacks("lut"), "this build has no LUTs");
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async () => {
    ctx = await launchApp({ testName: "lut" });
    work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-lut-")));
    const pack = path.join(work, "Test Pack", "STANDARD");
    fs.mkdirSync(pack, { recursive: true });
    fs.writeFileSync(path.join(pack, "Swap RB.cube"), cubeText(17, (r, g, b) => [b, g, r]));
    fs.writeFileSync(path.join(pack, "Invert.cube"), cubeText(5, (r, g, b) => [1 - r, 1 - g, 1 - b]));
    const log = path.join(work, "Test Pack", "SLog3");
    fs.mkdirSync(log, { recursive: true });
    fs.writeFileSync(path.join(log, "Phntm_Test_Slog3.cube"), cubeText(9, (r, g, b) => [r, g, b]));
  });
  test.afterAll(async () => {
    await closeApp(ctx?.app, ctx?.userDataDir);
    if (work) fs.rmSync(work, { recursive: true, force: true });
  });

  test("the rail has a button for the LUTs, and a new user's list has the app's own, by style", async () => {
    await openEditorOnFirstAsset(ctx.window);
    // The untouched save, for the graded one to be checked against.
    await ctx.window.evaluate((p) => window.__afterframeTest.saveAs(p), path.join(work, "plain.jpg"));
    // The third, after Crop and Frame. It is lit while the page is open, with no LUT on yet.
    expect((await railButtons(ctx.window)).slice(0, 3)).toEqual(["tool-crop", "tool-frame", "tool-lut"]);
    await expect(ctx.window.getByTestId("tool-lut")).toHaveText("LUT");
    await expect(ctx.window.getByTestId("tool-lut")).toHaveAttribute("aria-pressed", "false");
    await pickTool(ctx.window, "lut");
    await expect(ctx.window.getByTestId("tool-lut")).toHaveAttribute("aria-pressed", "true");
    await expect(ctx.window.getByTestId("lut-panel")).toBeVisible();
    await expect(ctx.window.getByTestId("lut-selected")).toHaveCount(0);

    await expect(ctx.window.locator(ANY_CELL)).toHaveCount(BUILT_IN_LUTS.length, { timeout: 10_000 });
    const listed = await ctx.window.locator(ANY_CELL).evaluateAll((els) => els.map((el) => [el.dataset.lutCell, el.textContent]));
    expect(listed).toEqual(BUILT_IN_LUTS.map(({ id, name }) => [id, name]));
    const groups = await ctx.window.locator("[data-lut-group]").evaluateAll((els) => els.map((el) => el.dataset.lutGroup));
    expect(groups).toEqual([...new Set(BUILT_IN_LUTS.map(({ group }) => GROUP_NAMES[group]))]);
    // The photo through each of those in view.
    expect((await thumbsInView()).length).toBeGreaterThan(0);
    await expect.poll(blankInView, { timeout: 15_000 }).toEqual([]);
    // Nothing of the user's yet: no library folder at the foot.
    await expect(ctx.window.getByTestId("lut-library-footer")).toHaveCount(0);
    await ctx.window.getByTestId("lut-search").fill("cinem");
    const cinematic = BUILT_IN_LUTS.filter(({ name, group }) => /cinem/i.test(`${name} ${GROUP_NAMES[group]}`));
    await expect.poll(() => ctx.window.locator(ANY_CELL).evaluateAll((els) => els.map((el) => el.dataset.lutCell))).toEqual(cinematic.map(({ id }) => id));
    await ctx.window.getByTestId("lut-search").fill("");
  });

  test("a built-in LUT goes on with a click, saves and comes back with the edit; there is no file of it to delete", async () => {
    const at = [0.3, 0.4];
    const isGray = ([r, g, b]) => Math.max(r, g, b) - Math.min(r, g, b) <= 2;
    expect(isGray(await displayPixel(...at))).toBe(false);
    const mono = ctx.window.locator("[data-lut-cell='builtin:mono']").last();
    await mono.click();
    await expect.poll(async () => (await lutState()).gradedReady, { timeout: 15_000 }).toBe(true);
    await expect.poll(async () => isGray(await displayPixel(...at)), { timeout: 5_000 }).toBe(true);
    await expect(ctx.window.getByTestId("lut-info")).toHaveText("33³ · Built-in");
    await expect(ctx.window.getByTestId("lut-info-reveal")).toHaveCount(0);

    // Its menu is a favourite's alone, and the bridge refuses what the menu leaves out.
    await mono.click({ button: "right" });
    const menu = ctx.window.locator("[data-menu-item]");
    await expect(menu.first()).toBeVisible();
    expect(await menu.evaluateAll((els) => els.map((el) => el.dataset.menuItem))).toEqual(["fav"]);
    await ctx.window.keyboard.press("Escape");
    expect(await ctx.window.evaluate(() => window.mediaWorkspace.trashLut("builtin:mono"))).toEqual({ error: "not_in_library" });
    expect(await ctx.window.evaluate(() => window.mediaWorkspace.revealLut("builtin:mono"))).toBe(false);

    const out = path.join(work, "mono.jpg");
    await ctx.window.evaluate((p) => window.__afterframeTest.saveAs(p), out);
    await expect.poll(() => fs.existsSync(out), { timeout: 30_000 }).toBe(true);
    const { data, info } = await sharp(out).raw().toBuffer({ resolveWithObject: true });
    let widest = 0;
    for (let p = 0; p < data.length; p += info.channels * 7) widest = Math.max(widest, Math.abs(data[p] - data[p + 1]), Math.abs(data[p + 1] - data[p + 2]));
    expect(widest, "the saved file is black and white").toBeLessThanOrEqual(3);
    await closeEditor(ctx.window);

    // Emptying the user's library takes nothing of the app's.
    expect(await ctx.window.evaluate(() => window.mediaWorkspace.clearLutLibrary())).toEqual({ ok: true });
    // Opened as the app's own actions open a file that has an edit: on its photo, with that edit.
    const rows = await ctx.window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 200 }));
    await ctx.window.evaluate((row) => window.__afterframeTest.openEditor(row, {}), rows.find(({ image_path: file }) => file === out));
    await waitForEditor(ctx.window, { preview: true });
    await openTool(ctx.window, "lut");
    expect((await lutState()).lut).toMatchObject({ id: "builtin:mono", name: "Mono", strength: 1 });
    await expect.poll(async () => (await lutState()).gradedReady, { timeout: 15_000 }).toBe(true);
    await expect(ctx.window.getByTestId("lut-selected-name")).toHaveText("Mono");
    await expect(ctx.window.getByTestId("lut-selected-error")).toHaveCount(0);
    await closeEditor(ctx.window);
    await openEditorOnFirstAsset(ctx.window);
    await pickTool(ctx.window, "lut");
  });

  test("importing a folder copies its LUTs into the library, keeps the pack's name, and skips duplicates", async () => {
    const first = await ctx.window.evaluate((p) => window.mediaWorkspace.importLuts([p]), path.join(work, "Test Pack"));
    expect(first.imported).toHaveLength(3);
    expect(first.failed).toEqual([]);
    const again = await ctx.window.evaluate((p) => window.mediaWorkspace.importLuts([p]), path.join(work, "Test Pack"));
    expect(again.imported).toHaveLength(0);
    expect(again.duplicates).toHaveLength(3);
    const lib = path.join(ctx.userDataDir, "afterframe", "luts", "Test Pack");
    expect(fs.existsSync(path.join(lib, "STANDARD", "Swap RB.cube"))).toBe(true);
    expect(fs.existsSync(path.join(lib, "SLog3", "Phntm_Test_Slog3.cube"))).toBe(true);

    await ctx.window.evaluate(() => window.__afterframeTest.refreshLuts());
    // Each once: none of them is a favorite or was used lately.
    await expect(ctx.window.locator("[data-lut-cell]:not([data-lut-cell^='builtin:'])")).toHaveCount(3);
    await expect(ctx.window.locator(PACK_CELL)).toHaveCount(3);
    await expect(ctx.window.getByTestId("lut-library-footer")).toContainText("3");
    // The user's own first, then the app's.
    const inOrder = await ctx.window.locator(ANY_CELL).evaluateAll((els) => els.map((el) => el.dataset.lutCell.startsWith("builtin:")));
    expect(inOrder).toEqual([...Array(3).fill(false), ...Array(BUILT_IN_LUTS.length).fill(true)]);
  });

  test("a LUT named for Log footage carries the Log badge; a Rec709 one doesn't", async () => {
    await expect(cell("Phntm_Test_Slog3").getByTestId("lut-log-badge")).toBeVisible();
    await expect(cell("Swap RB").getByTestId("lut-log-badge")).toHaveCount(0);
  });

  test("choosing a LUT grades the preview; strength mixes it; holding Compare shows the original", async () => {
    const at = [0.3, 0.4];
    const before = await displayPixel(...at);
    await cell("Swap RB").click();
    await expect.poll(async () => (await lutState()).gradedReady, { timeout: 15_000 }).toBe(true);
    await expect.poll(async () => near(await displayPixel(...at), [before[2], before[1], before[0]], 2), { timeout: 5_000 }).toBe(true);

    await ctx.window.getByTestId("lut-strength").fill("50");
    expect((await lutState()).lut.strength).toBe(0.5);
    const half = [0, 1, 2].map((i) => (before[i] + [before[2], before[1], before[0]][i]) / 2);
    await expect.poll(async () => near(await displayPixel(...at), half, 2), { timeout: 5_000 }).toBe(true);

    const compare = ctx.window.getByTestId("lut-compare");
    await compare.hover();
    await ctx.window.mouse.down();
    await expect.poll(async () => near(await displayPixel(...at), before, 1), { timeout: 5_000 }).toBe(true);
    await ctx.window.mouse.up();
    await expect.poll(async () => near(await displayPixel(...at), half, 2), { timeout: 5_000 }).toBe(true);
  });

  test("switching to another LUT never flashes the ungraded photo in between", async () => {
    const at = [0.3, 0.4];
    await ctx.window.getByTestId("lut-strength").fill("100");
    await expect.poll(async () => (await lutState()).gradedReady, { timeout: 15_000 }).toBe(true);
    const swapped = await displayPixel(...at);
    // Sample every frame from the click until the new grade has landed.
    const samples = await ctx.window.evaluate(async ([x, y, packCell]) => {
      const t = window.__afterframeTest;
      const seen = [];
      const done = new Promise((resolve) => {
        const tick = () => {
          seen.push(t.sampleDisplayPixel(x, y));
          const s = t.getLutState();
          if (s.lut?.name === "Invert" && s.gradedReady) resolve();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      document.querySelector(`${packCell}[data-lut-name='Invert']`).click();
      await done;
      seen.push(t.sampleDisplayPixel(x, y));
      return seen;
    }, [...at, PACK_CELL]);
    const original = [swapped[2], swapped[1], swapped[0]];
    const inverted = original.map((v) => 255 - v);
    expect(samples.length).toBeGreaterThan(1);
    // Every frame shows either the previous LUT or the new one, never the photo itself.
    for (const px of samples) expect(near(px, swapped, 2) || near(px, inverted, 2), JSON.stringify(px)).toBe(true);
    // The canvas is redrawn in an effect after the grade lands: give it its frame.
    await expect.poll(async () => near(await displayPixel(...at), inverted, 2), { timeout: 5_000 }).toBe(true);
    // Back to the half-strength Swap RB the save test expects.
    await cell("Swap RB").click();
    await ctx.window.getByTestId("lut-strength").fill("50");
    await expect.poll(async () => (await lutState()).gradedReady, { timeout: 15_000 }).toBe(true);
  });

  test("the save is graded at full size, at the chosen strength", async () => {
    const out = path.join(work, "graded.jpg");
    await ctx.window.evaluate((p) => window.__afterframeTest.saveAs(p), out);
    await expect.poll(() => fs.existsSync(out), { timeout: 30_000 }).toBe(true);
    // Graded in workers (several for the full-size save), even from file://.
    const pool = (await lutState()).pool;
    expect(pool.broken).toBe(false);
    expect(pool.workers).toBeGreaterThan(0);
    const plain = await sharp(path.join(work, "plain.jpg")).raw().toBuffer({ resolveWithObject: true });
    const graded = await sharp(out).raw().toBuffer({ resolveWithObject: true });
    expect([graded.info.width, graded.info.height]).toEqual([plain.info.width, plain.info.height]);
    // Half the photo, half the photo with red and blue swapped; two JPEG
    // encodings apart, so a mean within a couple of levels.
    const c = plain.info.channels;
    let sum = 0;
    let n = 0;
    for (let p = 0; p < plain.data.length; p += c * 7) {
      const expected = [
        (plain.data[p] + plain.data[p + 2]) / 2,
        plain.data[p + 1],
        (plain.data[p + 2] + plain.data[p]) / 2,
      ];
      for (let i = 0; i < 3; i++) sum += Math.abs(graded.data[p + i] - expected[i]);
      n += 3;
    }
    expect(sum / n).toBeLessThan(3);
  });

  test("undo steps back through the LUTs chosen, to none", async () => {
    // Chosen in order: Swap RB, Invert, Swap RB (strength changes are live).
    await ctx.window.evaluate(() => window.__afterframeTest.undo());
    await expect.poll(async () => (await lutState()).lut?.name, { timeout: 5_000 }).toBe("Invert");
    await ctx.window.evaluate(() => window.__afterframeTest.undo());
    await expect.poll(async () => (await lutState()).lut?.name, { timeout: 5_000 }).toBe("Swap RB");
    await ctx.window.evaluate(() => window.__afterframeTest.undo());
    await expect.poll(async () => (await lutState()).lut, { timeout: 5_000 }).toBe(null);
    // Closed from the LUTs' page, which the RAW test below opens after — with
    // a LUT back (redo) and its strength slider focused: a slider takes no
    // text, so Esc still reaches the editor (bug 6 of the 2026-10-14 review).
    await ctx.window.evaluate(() => window.__afterframeTest.redo());
    await expect.poll(async () => (await lutState()).lut?.name, { timeout: 5_000 }).toBe("Swap RB");
    const strength = ctx.window.getByTestId("lut-strength");
    await strength.focus();
    await expect(strength).toBeFocused();
    await escapeOut();
  });

  test("on a RAW, a LUT grades Apple's rendering of it, keeping the edits made before", async () => {
    test.skip(lacks("lutRaw"), "a RAW takes no LUT here");
    test.setTimeout(150_000);
    const dir = path.join(work, "raw");
    fs.mkdirSync(dir);
    // The embedded preview is the RAW's full size, so the editor opens on it.
    await writeSyntheticDng(path.join(dir, "full-preview.dng"), { previewWidth: 2048, previewHeight: 1152 });
    const tool = async (name, args) => {
      const response = await mcpCall(ctx.mcpPort, "tools/call", { name, arguments: args });
      expect(response.isError, `${name}: ${JSON.stringify(response.content)}`).toBeFalsy();
      return JSON.parse(response.content[0].text);
    };
    let status = await tool("import_directory", { image_dirs: [dir] });
    const deadline = Date.now() + 90_000;
    while (!status.done && Date.now() < deadline) {
      await sleep(1500);
      const job = await tool("get_job_status", { job_id: status.job_id });
      status = { ...status, done: !job.running, status: job.status };
    }
    expect(status.status).toBe("succeeded");
    const rows = await ctx.window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 200 }));
    const raw = (rows.items || rows).find((r) => (r.image_path || "").endsWith("full-preview.dng"));
    expect(raw).toBeTruthy();

    await tool("show_in_app", { asset_ids: [raw.asset_id] });
    await ctx.window.locator(`[data-gallery-item='true'][data-asset-id="${raw.asset_id}"]`).click();
    await ctx.window.keyboard.press("e");
    await expect(ctx.window.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 30_000 });
    await waitForEditor(ctx.window, { preview: true, previewTimeout: 90_000 });
    // The last test closed the editor from the LUTs' page: this one opens on Crop
    // and asks nothing of Apple's engine until that page is opened.
    expect(await panel()).toBe("crop");
    expect(await lutState()).toMatchObject({ base: "embedded" });
    expect((await lutState()).sourcePath).not.toMatch(/raw-edit-cache/);

    // An edit made before that.
    await ctx.window.evaluate(() => window.__afterframeTest.setAspect("1:1"));
    await expect.poll(async () => (await ctx.window.evaluate(() => window.__afterframeTest.getState())).photo.geometry.aspect).toBe("1:1");
    // Nor is it asked for the photo selected.
    await openTool(ctx.window, "photo");
    await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());
    expect(await lutState()).toMatchObject({ base: "embedded" });

    // Every frame until Apple's render is in: while it's on its way the photo
    // says so, and no LUT thumbnail is made of the camera's JPEG.
    const frames = ctx.window.evaluate(() => new Promise((resolve) => {
      const seen = [];
      const tick = () => {
        const s = window.__afterframeTest.getLutState?.();
        seen.push({
          base: s?.base || null,
          thumbs: document.querySelectorAll("[data-lut-cell] img").length,
          loading: document.querySelector("[data-testid='editor-loading-label']")?.textContent || null,
        });
        if (s?.base === "apple" || s?.base === "libraw" || seen.length > 3000) resolve(seen);
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }));
    await pickTool(ctx.window, "lut");
    const rendering = (await frames).filter((f) => f.base === "rendering");
    expect(rendering.length).toBeGreaterThan(0); // sips takes a few frames even for this small DNG
    for (const f of rendering) {
      expect(f.thumbs, JSON.stringify(f)).toBe(0);
      expect(f.loading, JSON.stringify(f)).toContain("Rendering the RAW with Apple's engine");
    }
    await expect.poll(async () => (await lutState()).sourcePath, { timeout: 60_000 }).toMatch(/raw-edit-cache/);
    await expect.poll(async () => ["apple", "libraw"].includes((await lutState()).base), { timeout: 10_000 }).toBe(true);
    await expect(ctx.window.getByTestId("lut-base")).toBeVisible();
    await waitForEditor(ctx.window, { preview: true, previewTimeout: 60_000 });
    const state = await ctx.window.evaluate(() => window.__afterframeTest.getState());
    expect(state.panel).toBe("lut");
    expect(state.photo.geometry.aspect).toBe("1:1");
    // The cells asked for their thumbnails while the render was on its way:
    // they get them now, without being scrolled out of view and back.
    expect((await thumbsInView()).length).toBeGreaterThan(0);
    await expect.poll(blankInView, { timeout: 15_000 }).toEqual([]);

    await cell("Swap RB").click();
    await expect.poll(async () => (await lutState()).gradedReady, { timeout: 15_000 }).toBe(true);
    const out = path.join(work, "raw-graded.jpg");
    await ctx.window.evaluate((p) => window.__afterframeTest.saveAs(p), out);
    await expect.poll(() => fs.existsSync(out), { timeout: 30_000 }).toBe(true);
    // The 1:1 crop of the RAW's full 2048×1152.
    expect(await sharp(out).metadata()).toMatchObject({ width: 1152, height: 1152 });

    // Out to the crop, and by Done to the photo's panel: still the same render of the RAW,
    // graded, and with the LUTs opened again.
    const { base, sourcePath } = await lutState();
    const history = () => ctx.window.evaluate(() => {
      const { historyIndex, historyLength } = window.__afterframeTest.getState();
      return [historyIndex, historyLength];
    });
    const before = await history();
    await pickTool(ctx.window, "crop");
    await ctx.window.getByTestId("crop-done").click();
    await expect.poll(panel).toBe("photo");
    expect(await lutState()).toMatchObject({ base, sourcePath, gradedReady: true });
    expect(["apple", "libraw"]).toContain(base);
    await pickTool(ctx.window, "lut");
    await expect(ctx.window.getByTestId("lut-base")).toBeVisible();
    expect(await lutState()).toMatchObject({ base, sourcePath, gradedReady: true });
    expect(await history()).toEqual(before);

    await escapeOut("photo");
  });

  test("Add LUTs says what each way does to the files; the groups expand and collapse together", async () => {
    await openEditorOnFirstAsset(ctx.window);
    await pickTool(ctx.window, "lut");
    await ctx.window.getByTestId("lut-add").click();
    await expect(ctx.window.getByTestId("lut-import")).toHaveAttribute("title", /Copied into the LUT library/);
    await expect(ctx.window.getByTestId("lut-add-folder")).toHaveAttribute("title", /nothing copied/);
    await ctx.window.keyboard.press("Escape");
    await expect(ctx.window.getByTestId("lut-add-menu")).toHaveCount(0);
    // Its dialog is for files, and for folders too on macOS: asked for both, Windows has one for folders.
    await ctx.app.evaluate(({ dialog }) => { dialog.showOpenDialog = async (...args) => { globalThis.askedFor = args.at(-1).properties; return { canceled: true, filePaths: [] }; }; });
    await ctx.window.getByTestId("lut-add").click();
    await ctx.window.getByTestId("lut-import").click();
    await expect.poll(() => ctx.app.evaluate(() => globalThis.askedFor ?? null))
      .toEqual(process.platform === "darwin" ? ["openFile", "openDirectory", "multiSelections"] : ["openFile", "multiSelections"]);

    // Recently used, Test Pack / STANDARD, Test Pack / SLog3 and the app's own.
    const toggle = ctx.window.getByTestId("lut-toggle-all");
    await expect(toggle).toHaveText("Collapse all");
    await toggle.click();
    await expect(ctx.window.locator("[data-lut-cell]")).toHaveCount(0);
    await expect(toggle).toHaveText("Expand all");
    await toggle.click();
    await expect(ctx.window.locator(PACK_CELL)).toHaveCount(3);
    await expect(ctx.window.locator("[data-lut-group='recent'] [data-lut-cell]")).not.toHaveCount(0);
  });

  test("a LUT dropped into the library folder in Finder shows up when the window comes back", async () => {
    const byHand = path.join(ctx.userDataDir, "afterframe", "luts", "By hand");
    fs.mkdirSync(byHand, { recursive: true });
    fs.writeFileSync(path.join(byHand, "Warm Hand.cube"), cubeText(5, (r, g, b) => [Math.min(1, r * 1.1), g, b * 0.9]));
    await ctx.window.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(cell("Warm Hand")).toHaveCount(1, { timeout: 10_000 });
    fs.rmSync(path.join(byHand, "Warm Hand.cube"));
    await ctx.window.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(cell("Warm Hand")).toHaveCount(0, { timeout: 10_000 });
  });

  test("an added folder that moved is called out with Locate and Stop reading; a chosen LUT from it says it's gone", async () => {
    const drive = path.join(work, "Drive");
    fs.mkdirSync(path.join(drive, "Kodak"), { recursive: true });
    fs.writeFileSync(path.join(drive, "Kodak", "Portra.cube"), cubeText(5, (r, g, b) => [r, g * 0.95, b * 0.9]));
    const added = await ctx.window.evaluate((p) => window.mediaWorkspace.addLutFolder(p), drive);
    expect(added.ok).toBe(true);
    await ctx.window.evaluate(() => window.dispatchEvent(new Event("focus")));
    await cell("Portra").click();
    await expect.poll(async () => (await lutState()).gradedReady, { timeout: 15_000 }).toBe(true);

    fs.renameSync(drive, path.join(work, "Drive (moved)"));
    await ctx.window.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(ctx.window.getByTestId("lut-folder-missing")).toContainText("Drive", { timeout: 10_000 });
    await expect(ctx.window.getByTestId("lut-selected-error")).toContainText("is gone");

    await ctx.window.getByTestId("lut-folder-missing").getByRole("button", { name: "Stop reading it" }).click();
    await expect(ctx.window.getByTestId("lut-folder-missing")).toHaveCount(0, { timeout: 10_000 });
    await ctx.window.getByTestId("lut-clear").click();
    await escapeOut();
  });

  test("a folder that can't be added says why, in the panel and in Settings, where one that moved is located too", async () => {
    const picks = (folder) => ctx.app.evaluate(({ dialog }, picked) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
    }, folder);
    const reason = "That folder is already part of the LUT library";
    const inLibrary = path.join(ctx.userDataDir, "afterframe", "luts", "Test Pack");
    await picks(inLibrary);
    await openEditorOnFirstAsset(ctx.window);
    await pickTool(ctx.window, "lut");
    await ctx.window.getByTestId("lut-add").click();
    await ctx.window.getByTestId("lut-add-folder").click();
    await expect(ctx.window.getByTestId("toast-card").filter({ hasText: reason })).toBeVisible();
    await escapeOut();

    const film = path.join(work, "Film");
    fs.mkdirSync(film);
    fs.writeFileSync(path.join(film, "Ektar.cube"), cubeText(5, (r, g, b) => [r, g, b * 0.9]));
    await ctx.window.evaluate((p) => window.mediaWorkspace.addLutFolder(p), film);
    fs.renameSync(film, path.join(work, "Film (moved)"));
    await ctx.window.keyboard.press("ControlOrMeta+,");
    await ctx.window.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "Library", exact: true }).click();
    const settings = ctx.window.locator("[data-layer='settings']");
    const locate = settings.getByRole("button", { name: "Locate…", exact: true });
    await expect(locate).toBeVisible();
    await locate.click();
    await expect(settings.getByRole("alert")).toHaveText(reason);
    await expect(locate).toBeVisible();

    await picks(path.join(work, "Film (moved)"));
    await locate.click();
    await expect(settings.getByText(/Film \(moved\) · 1 LUTs/)).toBeVisible();
    await expect(settings.getByRole("alert")).toHaveCount(0);
    await expect(locate).toHaveCount(0);
    await settings.getByRole("button", { name: "Stop reading this folder (no file is deleted)" }).click();
    await expect(settings.getByText(/Film \(moved\)/)).toHaveCount(0);
    await ctx.window.keyboard.press("Escape");
    await expect(settings).toHaveCount(0);
  });

  test("a change to the folders that can't be saved says so, in the panel and in Settings", async () => {
    test.skip(process.platform === "win32", "a folder's mode does not keep files from being written in it there");
    const reason = "Couldn’t save that change. Please try again.";
    const slides = path.join(work, "Slides");
    fs.mkdirSync(slides);
    fs.writeFileSync(path.join(slides, "Velvia.cube"), cubeText(5, (r, g, b) => [r, g * 0.9, b]));
    await ctx.app.evaluate(({ dialog }, picked) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
    }, slides);
    // The settings are written next to their file, then put in its place: neither can be here.
    const settingsDir = path.join(ctx.userDataDir, "afterframe");
    const writable = (yes) => fs.chmodSync(settingsDir, yes ? 0o755 : 0o555);
    try {
      await openEditorOnFirstAsset(ctx.window);
      await pickTool(ctx.window, "lut");
      writable(false);
      await ctx.window.getByTestId("lut-add").click();
      await ctx.window.getByTestId("lut-add-folder").click();
      await expect(ctx.window.getByTestId("toast-card").filter({ hasText: reason })).toBeVisible();
      await expect(cell("Velvia")).toHaveCount(0);
      await escapeOut();

      await ctx.window.keyboard.press("ControlOrMeta+,");
      await ctx.window.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "Library", exact: true }).click();
      const settings = ctx.window.locator("[data-layer='settings']");
      const alert = settings.getByRole("alert");
      const row = settings.getByText(/Slides · 1 LUTs/);
      const add = settings.getByText("LUT folders (no copy)", { exact: true }).locator("xpath=ancestor::*[.//button][1]").getByRole("button", { name: "Add a folder…" });
      await add.click();
      await expect(alert).toHaveText(reason);
      await expect(row).toHaveCount(0);
      writable(true);
      await add.click();
      await expect(row).toBeVisible();
      await expect(alert).toHaveCount(0);

      const remove = settings.getByRole("button", { name: "Stop reading this folder (no file is deleted)" });
      writable(false);
      await remove.click();
      await expect(alert).toHaveText(reason);
      await expect(row).toBeVisible();
      writable(true);
      await remove.click();
      await expect(row).toHaveCount(0);
      await expect(alert).toHaveCount(0);
      await ctx.window.keyboard.press("Escape");
      await expect(settings).toHaveCount(0);
    } finally {
      writable(true);
    }
  });

  test("the arrow keys step through the LUTs on screen; only the one they stop on is an undo step", async () => {
    await openEditorOnFirstAsset(ctx.window);
    await pickTool(ctx.window, "lut");
    await expect(ctx.window.locator(PACK_CELL)).toHaveCount(3, { timeout: 10_000 });
    // The pack cells in the order shown: the arrows walk them like text.
    const order = await ctx.window.locator(ANY_CELL).evaluateAll((els) => els.map((el) => el.dataset.lutName));
    const currentCell = ctx.window.locator("[data-lut-cell][data-current='true']");
    const expectAt = async (name) => {
      await expect.poll(async () => (await lutState()).lut?.name, { timeout: 5_000 }).toBe(name);
      await expect(currentCell).toHaveCount(1);
      await expect(currentCell).toHaveAttribute("data-lut-name", name);
      await expect(currentCell).toHaveAttribute("data-lut-group-key", /\|/);
    };

    // Clicked: an undo step of its own.
    await cell(order[0]).click();
    await expectAt(order[0]);
    await ctx.window.keyboard.press("ArrowRight");
    await expectAt(order[1]);
    await ctx.window.keyboard.press("ArrowRight");
    await expectAt(order[2]);
    // Past the last of the user's own: the app's first.
    await ctx.window.keyboard.press("ArrowRight");
    await expectAt(order[3]);
    // Past the last one: stays.
    await ctx.window.locator(ANY_CELL).last().click();
    await expectAt(order.at(-1));
    await ctx.window.keyboard.press("ArrowRight");
    await expectAt(order.at(-1));
    await cell(order[2]).click();
    await expectAt(order[2]);
    await ctx.window.keyboard.press("ArrowLeft");
    await expectAt(order[1]);
    await expect.poll(async () => (await lutState()).gradedReady, { timeout: 15_000 }).toBe(true);

    // Typing in the search box keeps its arrows.
    await ctx.window.getByTestId("lut-search").focus();
    await ctx.window.keyboard.press("ArrowRight");
    await ctx.window.keyboard.press("ArrowLeft");
    await sleep(200);
    expect((await lutState()).lut.name).toBe(order[1]);
    await ctx.window.getByTestId("lut-search").blur();

    // The stop is recorded once the keys rest (700 ms): one undo goes back to
    // the clicked LUT, not through every one passed on the way. The keys go
    // in one after another: a check between them takes longer than that on
    // an Intel Mac under Rosetta, and every cell checked would be a stop.
    await cell(order[0]).click();
    await expectAt(order[0]);
    for (const key of ["ArrowRight", "ArrowRight", "ArrowLeft"]) await ctx.window.keyboard.press(key);
    await expectAt(order[1]);
    await sleep(1_000);
    await ctx.window.evaluate(() => window.__afterframeTest.undo());
    await expect.poll(async () => (await lutState()).lut?.name, { timeout: 5_000 }).toBe(order[0]);
    await ctx.window.evaluate(() => window.__afterframeTest.redo());
    await expect.poll(async () => (await lutState()).lut?.name, { timeout: 5_000 }).toBe(order[1]);

    // The LUT stopped on leads Recently used.
    await expect(ctx.window.locator("[data-lut-group='recent'] [data-lut-cell]").first()).toHaveAttribute("data-lut-name", order[1]);

    // ↑ ↓ go to the cell drawn above or below (the last of a shorter row),
    // across group headers; read off the screen before each press.
    const below = (dir) => ctx.window.evaluate((d) => {
      const cells = [...document.querySelectorAll("[data-lut-cell]")].map((el) => {
        const r = el.getBoundingClientRect();
        return { el, top: Math.round(r.top), left: Math.round(r.left) };
      });
      const cur = cells.find((c) => c.el.dataset.current === "true");
      const tops = [...new Set(cells.map((c) => c.top))].sort((a, b) => a - b);
      const rowTop = tops[tops.indexOf(cur.top) + d];
      const row = cells.filter((c) => c.top === rowTop).sort((a, b) => a.left - b.left);
      const pick = rowTop === undefined ? cur : row.filter((c) => c.left <= cur.left + 1).pop() || row[0];
      return { name: pick.el.dataset.lutName, group: pick.el.dataset.lutGroupKey };
    }, dir);
    for (const [key, dir] of [["ArrowUp", -1], ["ArrowUp", -1], ["ArrowDown", 1], ["ArrowDown", 1]]) {
      // The last stop rests first: it re-sorts Recently used, which on a slow
      // Mac otherwise lands between reading the screen and the key press.
      await sleep(1_000);
      const want = await below(dir);
      await ctx.window.keyboard.press(key);
      await expect(currentCell).toHaveAttribute("data-lut-name", want.name);
      await expect(currentCell).toHaveAttribute("data-lut-group-key", want.group);
      await expect.poll(async () => (await lutState()).lut?.name, { timeout: 5_000 }).toBe(want.name);
    }
    await ctx.window.getByTestId("lut-clear").click();
    await expect.poll(async () => (await lutState()).lut, { timeout: 5_000 }).toBe(null);
  });

  test("a favourite is starred, listed first, and the Favorites filter shows only those", async () => {
    // From the cell's menu.
    await cell("Invert").click({ button: "right" });
    await ctx.window.locator("button", { hasText: "Add to Favorites" }).click();
    await expect(ctx.window.locator("[data-lut-group='favorites'] [data-lut-cell]")).toHaveCount(1);
    await expect(ctx.window.locator("[data-lut-group='favorites'] [data-lut-name='Invert']")).toBeVisible();
    // Favorites come before Recently used, which comes before the packs.
    const order = await ctx.window.locator("[data-lut-group]").evaluateAll((els) => els.map((el) => el.dataset.lutGroup));
    expect(order.slice(0, 2)).toEqual(["favorites", "recent"]);
    await expect(cell("Invert").getByTestId("lut-favorite-badge")).toBeVisible();
    await expect(cell("Swap RB").getByTestId("lut-favorite-badge")).toHaveCount(0);

    // Filtered down to one, the card keeps its height, and the page all of the card.
    const heights = () => ctx.window.locator("[data-editor-wheel-scope='panel'], [data-testid='lut-panel']").evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
    const full = await heights();
    expect(full).toHaveLength(2);
    await ctx.window.getByTestId("lut-filter-favorites").click();
    await expect(ctx.window.locator("[data-lut-cell]")).toHaveCount(1);
    expect(await heights()).toEqual(full);
    await expect(ctx.window.locator("[data-lut-group='favorites'], [data-lut-group='recent']")).toHaveCount(0);

    // And from the star on the chosen LUT: unstarred, the filter is empty and says how to star one.
    await cell("Invert").click();
    await expect(ctx.window.getByTestId("lut-favorite-toggle")).toHaveAttribute("aria-pressed", "true");
    await ctx.window.getByTestId("lut-favorite-toggle").click();
    await expect(ctx.window.locator("[data-lut-cell]")).toHaveCount(0);
    await expect(ctx.window.getByTestId("lut-no-match")).toContainText("No favorites yet");
    await ctx.window.getByTestId("lut-favorite-toggle").click();
    await expect(ctx.window.locator("[data-lut-cell]")).toHaveCount(1);
    await ctx.window.getByTestId("lut-filter-all").click();
    await expect(ctx.window.locator(PACK_CELL)).toHaveCount(3);
  });

  test("Hide Log LUTs leaves out the Log-tagged; previews come two or three to a row, remembered", async () => {
    await ctx.window.getByTestId("lut-hide-log").click();
    await expect(ctx.window.locator("[data-lut-name='Phntm_Test_Slog3']")).toHaveCount(0);
    await expect(cell("Swap RB")).toHaveCount(1);
    await ctx.window.getByTestId("lut-hide-log").click();
    await expect(cell("Phntm_Test_Slog3")).toHaveCount(1);

    const tracks = () => cell("Swap RB").evaluate((el) => getComputedStyle(el.parentElement).gridTemplateColumns.split(" ").length);
    expect(await tracks()).toBe(3);
    await ctx.window.getByTestId("lut-columns-2").click();
    await expect.poll(tracks).toBe(2);
    // Still two after the editor is closed and opened again.
    await ctx.window.getByTestId("lut-clear").click();
    await escapeOut();
    await openEditorOnFirstAsset(ctx.window);
    await pickTool(ctx.window, "lut");
    await expect(ctx.window.getByTestId("lut-columns-2")).toHaveAttribute("aria-pressed", "true");
    await expect.poll(tracks).toBe(2);
    await ctx.window.getByTestId("lut-columns-3").click();
    await expect.poll(tracks).toBe(3);
  });

  test("the chosen LUT shows its whole name, its size and where it's kept; the file's path on hover", async () => {
    await cell("Swap RB").click();
    await expect(ctx.window.getByTestId("lut-selected-name")).toHaveText("Swap RB");
    const info = ctx.window.getByTestId("lut-info");
    await expect(info).toContainText("17³");
    await expect(info).toContainText("In the LUT library");
    await expect(info).toHaveAttribute("title", /Test Pack[/\\]STANDARD[/\\]Swap RB\.cube$/);
    await ctx.window.getByTestId("lut-clear").click();
    await escapeOut();
  });

  test("a crop of the camera's JPEG is over the same of Apple's rendering, of another shape: no step, undo and Reset with it", async () => {
    test.skip(lacks("lutRaw"), "a RAW takes no LUT here");
    test.setTimeout(150_000);
    await expect.poll(() => ctx.window.evaluate(() => window.__afterframeTest.getEditorOpen()), { timeout: 10_000 }).toBe(false);
    // 16:9 out of the camera, 3:2 on the sensor: as wide, so the editor opens on the
    // JPEG, and the rendering has more above and below.
    const [width, height, jpegHeight] = [2048, 1366, 1152];
    const black = { x: 600, y: 240, width: 160, height: 120 };
    const dir = path.join(work, "raw-shape");
    fs.mkdirSync(dir);
    await writeSyntheticDng(path.join(dir, "wide-preview.dng"), { width, height, previewWidth: width, previewHeight: jpegHeight, black });
    expect(await importAndWait(ctx.mcpPort, { image_dirs: [dir] })).toMatchObject({ status: "succeeded" });
    const rows = await ctx.window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 200 }));
    const raw = (rows.items || rows).find((r) => (r.image_path || "").endsWith("wide-preview.dng"));
    expect(raw).toBeTruthy();
    await ctx.window.evaluate((it) => window.__afterframeTest.openEditor(it), raw);
    await waitForEditor(ctx.window, { preview: true, previewTimeout: 90_000 });
    expect(await lutState()).toMatchObject({ base: "embedded" });

    const rendered = async () => {
      await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());
      return ctx.window.evaluate(() => window.__afterframeTest.getState());
    };
    const call = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
    const steps = ({ historyIndex, historyLength }) => [historyIndex, historyLength];
    const expectCrop = (crop, expected) => {
      for (const key of ["cx", "cy", "w", "h"]) expect(crop[key], key).toBeCloseTo(expected[key], 6);
    };
    // The document is of the RAW itself, whichever picture of it is shown, in that one's shape.
    const expectPhoto = async (aspect) => expect(Object.values((await call("getDocument")).sources)).toMatchObject([
      { assetId: raw.asset_id, path: raw.image_path, s1Aspect: expect.closeTo(aspect, 2) },
    ]);
    // The same of the picture, as fractions of the rendering.
    const carried = ({ cx, cy, w, h }) => ({ cx, cy: 0.5 + ((cy - 0.5) * jpegHeight) / height, w, h: (h * jpegHeight) / height });

    const whole = await rendered();
    expectCrop(whole.photo.geometry.crop, { cx: 0.5, cy: 0.5, w: 1, h: 1 });
    await expectPhoto(width / jpegHeight);
    await call("setAspect", "1:1");
    const square = await rendered();
    expectCrop(square.photo.geometry.crop, { cx: 0.5, cy: 0.5, w: jpegHeight / width, h: 1 });
    // Its lower right corner half way in: off centre, over the black box.
    const handle = await ctx.window.locator('[data-crop-handle="se"]').boundingBox();
    const at = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
    const by = square.cropRectRendered.height * 0.24;
    await ctx.window.mouse.move(at.x, at.y);
    await ctx.window.mouse.down();
    await ctx.window.mouse.move(at.x - by, at.y - by, { steps: 10 });
    await ctx.window.mouse.up();
    await expect.poll(async () => (await rendered()).historyLength).toBe(square.historyLength + 1);
    const cropped = await rendered();
    expect(cropped.photo.geometry.crop.h).toBeLessThan(0.6);
    expect(cropped.photo.geometry.crop.cy).toBeLessThan(0.4);
    await expectPhoto(width / jpegHeight);

    await pickTool(ctx.window, "lut");
    await expect.poll(async () => (await lutState()).sourcePath, { timeout: 60_000 }).toMatch(/raw-edit-cache/);
    await expect.poll(async () => ["apple", "libraw"].includes((await lutState()).base), { timeout: 10_000 }).toBe(true);
    // Once the rendering is decoded too.
    await expect.poll(async () => (await rendered()).photo.geometry.crop.h, { timeout: 60_000 }).toBeCloseTo(carried(cropped.photo.geometry.crop).h, 6);
    const swapped = await rendered();
    expectCrop(swapped.photo.geometry.crop, carried(cropped.photo.geometry.crop));
    expect(steps(swapped)).toEqual(steps(cropped));
    expect(swapped.photo.geometry.aspect).toBe("1:1");
    await expectPhoto(width / height);

    // The saved file is that part of the rendering, square: the black box is where it
    // is in the RAW.
    const out = path.join(work, "raw-shape.png");
    await call("saveAs", out);
    await expect.poll(() => fs.existsSync(out), { timeout: 30_000 }).toBe(true);
    const { data, info } = await sharp(out).removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
    const { cx, cy, w, h } = swapped.photo.geometry.crop;
    expect(Math.abs(info.width - w * width)).toBeLessThan(2);
    expect(Math.abs(info.width - info.height)).toBeLessThan(2);
    const found = { left: Infinity, top: Infinity, right: -1, bottom: -1 };
    for (let y = 0; y < info.height; y++) {
      for (let x = 0; x < info.width; x++) {
        const i = (y * info.width + x) * info.channels;
        if (Math.max(data[i], data[i + 1], data[i + 2]) > 60) continue;
        found.left = Math.min(found.left, x);
        found.top = Math.min(found.top, y);
        found.right = Math.max(found.right, x + 1);
        found.bottom = Math.max(found.bottom, y + 1);
      }
    }
    const [left, top] = [(cx - w / 2) * width, (cy - h / 2) * height];
    const expected = { left: black.x - left, top: black.y - top, right: black.x + black.width - left, bottom: black.y + black.height - top };
    for (const side of Object.keys(found)) expect(Math.abs(found[side] - expected[side]), `${side}: ${found[side]} for ${expected[side]}`).toBeLessThan(5);

    // Every step of the JPEG's is the rendering's now, and Reset's whole photo.
    await call("undo");
    expectCrop((await rendered()).photo.geometry.crop, carried(square.photo.geometry.crop));
    await expectPhoto(width / height);
    await call("undo");
    const first = await rendered();
    expectCrop(first.photo.geometry.crop, carried(whole.photo.geometry.crop));
    await expectPhoto(width / height);
    expect(first.historyIndex).toBe(whole.historyIndex);
    await call("redo");
    await call("redo");
    const redone = await rendered();
    expect(redone.photo.geometry.crop).toEqual(swapped.photo.geometry.crop);
    expect(steps(redone)).toEqual(steps(cropped));
    await expectPhoto(width / height);
    await pickTool(ctx.window, "crop");
    await ctx.window.getByRole("button", { name: "Reset", exact: true }).click();
    await expect.poll(async () => (await rendered()).photo.geometry.crop.w).toBeCloseTo(1, 6);
    expectCrop((await rendered()).photo.geometry.crop, carried(whole.photo.geometry.crop));
    await expect(ctx.window.getByText("Edited", { exact: true })).toHaveCount(0);
    await expectSoundDocument(ctx.window);
    await closeEditor(ctx.window);
  });

  // Last: it answers for the LUT library from here on.
  test("the picture turned while the thumbnails are still being made: every cell in view gets one, of the turned picture", async () => {
    await expect.poll(() => ctx.window.evaluate(() => window.__afterframeTest.getEditorOpen()), { timeout: 10_000 }).toBe(false);
    // Enough LUTs that most wait behind the workers; no two alike (a copy of
    // one already there is skipped). Every one is a favourite, so each is in
    // the list twice: in Favorites, which fills the view, and in its pack
    // below, whose cells out of view mustn't give up what those in view want.
    const pack = path.join(work, "Queue Pack");
    fs.mkdirSync(pack);
    const count = 30;
    for (let i = 1; i <= count; i++) {
      fs.writeFileSync(path.join(pack, `Queue ${i}.cube`), cubeText(5, (r, g, b) => [r * (1 - i / 50), g, b]));
    }
    const imported = await ctx.window.evaluate((p) => window.mediaWorkspace.importLuts([p]), pack);
    expect(imported.imported).toHaveLength(count);
    await ctx.window.evaluate(async (ids) => {
      for (const id of ids) await window.mediaWorkspace.setLutFavorite(id, true);
    }, imported.imported);
    // The LUTs' text is held back until the spec lets it go (main process
    // only): no thumbnail can be finished before that.
    await ctx.app.evaluate(({ ipcMain }, text) => {
      const gate = { reads: 0 };
      globalThis.__lutGate = gate;
      const opened = new Promise((resolve) => { gate.open = resolve; });
      ipcMain.removeHandler("app:read-lut");
      ipcMain.handle("app:read-lut", async () => {
        gate.reads += 1;
        await opened;
        return { text };
      });
    }, cubeText(5, (r, g, b) => [b, g, r]));

    // A 4:3 photo, turned upright, then the LUTs on it. A copy, in the library: the packaged
    // app shows no file of the repository's that is not.
    const photo = path.join(work, "test-image.jpg");
    fs.copyFileSync(path.join(__dirname, "fixtures", "test-image.jpg"), photo);
    await registerPhoto(ctx.window, photo);
    await openEditorOn(ctx.window, photo, "crop");
    const quarterTurns = () => ctx.window.evaluate(() => window.__afterframeTest.getState().photo.geometry.orient.q);
    await ctx.window.getByRole("button", { name: /90° L/ }).click();
    await expect.poll(quarterTurns).not.toBe(0);
    await pickTool(ctx.window, "lut");
    await ctx.window.getByTestId("lut-search").fill("Queue");
    await expect(ctx.window.locator("[data-lut-cell]")).toHaveCount(2 * count, { timeout: 10_000 });
    await expect.poll(() => ctx.app.evaluate(() => globalThis.__lutGate.reads)).toBeGreaterThan(0);
    // Every cell in view has asked (its observer reports after a frame) and
    // still waits; none of the pack's has (they ask from 200 px away).
    const allBlank = async () => {
      const cells = await thumbsInView();
      expect(cells.length).toBeGreaterThan(0);
      for (const c of cells) expect(c.aspect, c.name).toBe(null);
      const list = await ctx.window.getByTestId("lut-list").boundingBox();
      const twin = await cell("Queue 1").boundingBox();
      expect(twin.y - (list.y + list.height)).toBeGreaterThan(200);
    };
    await ctx.window.evaluate(() => new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve)));
    }));
    await allBlank();

    // The turn undone, with the LUTs still open: another picture.
    await ctx.window.evaluate(() => window.__afterframeTest.undo());
    await expect.poll(quarterTurns).toBe(0);
    await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());
    expect(await panel()).toBe("lut");
    await allBlank();

    await ctx.app.evaluate(() => globalThis.__lutGate.open());
    await expect.poll(blankInView, { timeout: 15_000 }).toEqual([]);
    for (const c of await thumbsInView()) expect(c.aspect, c.name).toBeCloseTo(4 / 3, 1);
    await ctx.window.evaluate(() => window.__afterframeTest.closeEditor());
    await expect.poll(() => ctx.window.evaluate(() => window.__afterframeTest.getEditorOpen()), { timeout: 10_000 }).toBe(false);
  });
});

test.describe("a RAW where it takes no LUT (Windows)", () => {
  test.skip(lacks("lut") || !lacks("lutRaw"), "a RAW takes a LUT here: covered above");

  const GREY = "LUT · Not for RAW photos on Windows yet";

  test.beforeAll(async () => {
    ctx = await launchApp({ testName: "lut-no-raw", catalogFixture: "empty" });
    work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-lut-")));
  });
  test.afterAll(async () => {
    await closeApp(ctx?.app, ctx?.userDataDir);
    if (work) fs.rmSync(work, { recursive: true, force: true });
  });

  test("the button is greyed and says why, for the RAW alone: a picture put on it takes one; an agent is refused", async () => {
    test.setTimeout(120_000);
    const call = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
    const lutButton = ctx.window.getByTestId("tool-lut");
    const dir = path.join(work, "raw");
    fs.mkdirSync(dir);
    await writeSyntheticDng(path.join(dir, "plain.dng"), { previewWidth: 2048, previewHeight: 1152 });
    const added = path.join(work, "added.png");
    await sharp({ create: { width: 600, height: 400, channels: 3, background: [200, 80, 40] } }).png().toFile(added);
    expect(await importAndWait(ctx.mcpPort, { image_dirs: [dir] })).toMatchObject({ status: "succeeded" });
    const [raw] = await ctx.window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 50 }));
    const lut = await addSwapLut(ctx.window, work);

    await openEditorOn(ctx.window, raw, "none");
    await waitForEditor(ctx.window, { preview: true, previewTimeout: 90_000 });
    await expect(lutButton).toHaveAttribute("aria-disabled", "true");
    await expect(lutButton).toHaveAttribute("title", GREY);
    await lutButton.click({ force: true }); // a click waits for a button that is not greyed
    await openTool(ctx.window, "photo");
    await lutButton.click({ force: true });
    expect(await panel()).toBe("photo");
    expect(await lutState()).toMatchObject({ lut: null, base: null });
    const plain = await call("getDocument");

    // One put on it is a picture like any other: its LUT is of its own pixels.
    await ctx.app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, added);
    await ctx.window.getByTestId("insert-image").click();
    await expect.poll(panel, { timeout: 15_000 }).toBe("layer");
    await expect(lutButton).not.toHaveAttribute("aria-disabled");
    await lutButton.click();
    await expect.poll(panel).toBe("lut");
    await cell("Swap").click();
    const { selectedIds: [id] } = await call("getState");
    const photoOf = async () => (await call("getDocument")).artboards[0].children.find((node) => node.id === "photo");
    const gradedOf = async () => {
      const photo = await photoOf();
      const nodes = (await call("getDocument")).artboards[0].children.flatMap((node) => [node, ...(node.children ?? [])]);
      return [photo.adjustments.length, nodes.find((node) => node.id === id).adjustments?.[0]?.lut.name];
    };
    await expect.poll(gradedOf).toEqual([0, "Swap"]);
    expect((await lutState()).sourcePath).not.toMatch(/raw-edit-cache/);
    // One that is imported for it is in the library only once the RAW is selected again: it goes
    // on neither.
    const late = path.join(work, "Late.cube");
    fs.writeFileSync(late, cubeText(3, (r, g, b) => [g, r, b]));
    await ctx.app.evaluate(({ dialog }) => {
      dialog.showOpenDialog = () => new Promise((resolve) => { globalThis.pick = (file) => resolve({ canceled: false, filePaths: [file] }); });
    });
    await ctx.window.getByTestId("lut-add").click();
    await ctx.window.getByTestId("lut-import").click();
    await expect.poll(() => ctx.app.evaluate(() => typeof globalThis.pick)).toBe("function");
    await openTool(ctx.window, "photo");
    await ctx.app.evaluate((_electron, file) => globalThis.pick(file), late);
    await expect(ctx.window.getByTestId("toast-card").filter({ hasText: "LUTs imported" })).toBeVisible();
    expect(await gradedOf()).toEqual([0, "Swap"]);
    // With the RAW selected the page is gone, and the button greyed.
    await expect(lutButton).toHaveAttribute("title", GREY);
    await expectSoundDocument(ctx.window);

    // Saved, it is opened again with its edit. Not where it was made on macOS's rendering of the
    // RAW, which there is as soon as the LUTs are opened there: its crop would be over another
    // picture here.
    const saved = path.join(work, "with-picture.jpg");
    await call("saveAs", saved);
    const all = () => ctx.window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 50 }));
    const savedRow = async () => (await all()).find((item) => path.basename(item.image_path) === "with-picture.jpg") ?? null;
    await expect.poll(savedRow).toBeTruthy();
    await closeEditor(ctx.window);
    const row = await savedRow();
    const openAgain = async () => {
      const opened = await call("openEditor", row, { from: "original" });
      await waitForEditor(ctx.window, { preview: true, previewTimeout: 90_000 });
      return opened;
    };
    expect(await openAgain()).toEqual({ opened: true, editing: "original", reason: null, via: null });
    await expect.poll(gradedOf).toEqual([0, "Swap"]);
    await closeEditor(ctx.window);
    sqlite(path.join(ctx.catalogDir, "catalog.sqlite3"),
      `UPDATE asset_links SET recipe_json = json_set(recipe_json, '$.doc.sources.s1.rendition', 'raw-neutral') WHERE relation_type = 'edit_source' AND parent_asset_id = '${row.asset_id}';`);
    expect(await openAgain()).toEqual({ opened: true, editing: "file", reason: "unsupported", via: null });
    await closeEditor(ctx.window);

    const before = (await all()).length;
    plain.artboards[0].children[0].adjustments = lut;
    const answer = await mcpCall(ctx.mcpPort, "tools/call", { name: "edit_asset", arguments: { asset_id: raw.asset_id, recipe: plain } });
    expect(answer.isError).toBe(true);
    expect(answer.content[0].text).toContain("on Windows a LUT does not go on a RAW yet");
    expect(await all()).toHaveLength(before);
  });
});
