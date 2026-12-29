// Camera logos and custom logos (docs/next-features-plan.md §E).
// A camera logo is one brand's: at the brand level (every model of it: mine
// in place of Canon's own marks, Default gives them back) or the model level
// (this model only; models named the same are one camera, a drone's lenses).
// Templates use the model's, else the brand's. A custom logo (a signature)
// is for every photo and never offered as a camera's. Frame text names the
// camera as the app shows it (Canon's R6m2 as R6 Mark II, a drone's camera
// code by the name table, or the user's name).
// Settings › Watermark lists brands with their models, to rename and choose.

const { test, expect } = require("@playwright/test");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const sharp = require("sharp");
const { launchApp, closeApp, openEditorOn, closeEditor, mcpCall, galleryCards, openTool, panelOf } = require("./helpers/app");
const { isCameraLogo, isPersonalLogo, leafOf, onPhoto } = require("./helpers/document");
const { sqlite } = require("./helpers/sqlite");

test.describe.configure({ mode: "serial" });

let app, window, userDataDir, mcpPort;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-brand-logos-"));
const svgFile = (name, body) => {
  const file = path.join(tmp, name);
  fs.writeFileSync(file, `<svg xmlns="http://www.w3.org/2000/svg" ${body}</svg>`);
  return file;
};
const CANON = "0Y1A6707-9"; // Canon EOS R6m2, 2400×1600
const OTHER_CANON = "IMG_0695-Enhanced-NR-3"; // Canon EOS 6D
const UNKNOWN = "001-red"; // given a maker with no built-in logo below
const AIR_WIDE = "002-orange"; // given the DJI Air 3S's two cameras below:
const AIR_TELE = "004-green"; // FC9113 (24mm) and FC9184 (70mm)
const HASSELBLAD = "B0016108"; // CFV 100C/907X
const UNKNOWN_KEY = "make:acme optics";
const R6_KEY = "canon#canon eos r6m2";
const SIXD_KEY = "canon#canon eos 6d";
let round; // Canon's brand logo of mine (1:1)
let wide; // the R6m2's model logo (4:1)
let drone; // the Acme's (3:1)
let signature; // custom

const rowFor = (stem) => window.evaluate(
  (s) => window.mediaWorkspace.browseImages({ status: "all", limit: 100 }).then((rows) => rows.find((r) => r.stem === s)),
  stem,
);
const editorState = () => window.evaluate(() => window.__afterframeTest.getState());
const profile = () => window.evaluate(() => window.mediaWorkspace.getWatermarkProfile());
const importLogo = (options) => window.evaluate((o) => window.mediaWorkspace.importPersonalLogo(o), options).then((res) => res.logo);
const stubDialog = (files) => app.evaluate(({ dialog }, picked) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: picked }); }, files);
// Camera logo layers (not my custom ones), in the order placed.
const cameraLogoLayers = async () => (await editorState()).leaves.filter(isCameraLogo);
const cameraLogoLayer = async () => (await cameraLogoLayers())[0] || null;
const aspectOf = ({ natural }) => natural.w / natural.h;
// Where the middle of a layer is, in fractions of the photo, once what was done is drawn.
const placeOf = async ({ id }) => {
  await window.evaluate(() => window.__afterframeTest.waitForRender());
  return onPhoto(await editorState(), id);
};
// The camera logos the user put on the artboard, as the document has them, drawn or not.
const ownCameraLogos = () => window.evaluate(() => window.__afterframeTest.getDocument().artboards[0].children
  .filter((node) => node.place && node.source?.kind === "brand-logo"));
// Where a node is drawn on the artboard, in fractions of it; null where it is not.
const boxOf = async (id) => (await editorState()).artboardLayers.find((layer) => layer.id === id)?.box ?? null;
const camera = () => window.locator("[data-camera-logos]");
// Its cells: a mark of the brand's or of the model's each, the one in the frame pressed.
const cells = (level) => camera().locator(`[data-place-camera-logo="${level}"]`);
const scopeTab = (scope) => camera().locator(`[data-camera-logo-scope="${scope}"]`);
const chosenFor = (level, id) => expect(camera()).toHaveAttribute(`data-${level}-choice`, id);
const customRow = () => window.locator("[data-my-logos]");
// The frame's panel of the photo `stem`, with a frame preset applied if given.
async function openFrameOn(stem, preset) {
  await openEditorOn(window, await rowFor(stem), "frame");
  if (preset) await window.evaluate((id) => window.__afterframeTest.applyFramePreset(id), preset);
}
// A chooser (a popover in the editor, inline in Settings): a logo, or null
// for Default; picking closes it.
async function choose(scope, logoId) {
  const picker = scope.locator("[data-logo-picker]");
  await expect(picker).toBeVisible();
  await picker.locator(logoId ? `[data-pick-logo="${logoId}"]` : "[data-pick-default]").click();
  await expect(picker).toHaveCount(0);
}
// The panel's, at the brand's logo, or at this model's by its tab.
async function openChooser(scope = "brand") {
  await camera().locator("[data-change-camera-logo]").click();
  await expect(camera().locator("[data-logo-picker]")).toBeVisible();
  if (scope === "model") await scopeTab("model").click();
  await expect(scopeTab(scope)).toHaveAttribute("aria-pressed", "true");
}
async function openWatermarkSettings() {
  await window.keyboard.press("ControlOrMeta+,");
  await window.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "Watermark" }).click();
}
async function darkAt(file, { x, y }) {
  const { data, info } = await sharp(file).raw().toBuffer({ resolveWithObject: true });
  const at = (Math.round(y) * info.width + Math.round(x)) * info.channels;
  return Math.max(data[at], data[at + 1], data[at + 2]) < 60;
}

test.beforeAll(async () => {
  ({ app, window, userDataDir, mcpPort } = await launchApp({
    testName: "brand-logos",
    prepareCatalog(catalogDir) {
      sqlite(path.join(catalogDir, "catalog.sqlite3"), `
        UPDATE assets SET metadata_json = json_set(COALESCE(metadata_json, '{}'),
          '$.camera_make', 'Acme Optics', '$.camera_model', 'Acme One')
          WHERE stem = '${UNKNOWN}';
        UPDATE assets SET metadata_json = json_set(COALESCE(metadata_json, '{}'), '$.camera_make', 'DJI', '$.camera_model', 'FC9113')
          WHERE stem = '${AIR_WIDE}';
        UPDATE assets SET metadata_json = json_set(COALESCE(metadata_json, '{}'), '$.camera_make', 'DJI', '$.camera_model', 'FC9184')
          WHERE stem = '${AIR_TELE}';
      `);
    },
  }));
  await expect(galleryCards(window).first()).toBeVisible({ timeout: 15_000 });
  // Camera logos, each its brand's (as a chooser's upload makes them).
  round = await importLogo({ filePath: svgFile("Round.svg", 'viewBox="0 0 100 100"><circle cx="50" cy="50" r="45" fill="#1d4ed8"/>'), kind: "camera", brand: "canon" });
  wide = await importLogo({ filePath: svgFile("Wide.svg", 'viewBox="0 0 400 100"><rect width="180" height="100" fill="#fff"/><rect x="220" width="180" height="100" fill="#fff"/>'), kind: "camera", brand: "canon" });
  drone = await importLogo({ filePath: svgFile("Drone.svg", 'viewBox="0 0 300 100"><path d="M10 50 L150 10 L290 50 L150 90 Z" fill="#111"/>'), kind: "camera", brand: UNKNOWN_KEY });
  expect(round).toMatchObject({ kind: "camera", brand: "canon", tintable: true });
  expect(drone).toMatchObject({ kind: "camera", brand: UNKNOWN_KEY });
});

test.afterAll(async () => {
  if (app) await closeApp(app, userDataDir);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("Canon's brand logo becomes mine, holding its end of the bar; Default brings Canon's back", async () => {
  await openFrameOn(CANON, "bar-id");
  await expect.poll(cameraLogoLayer).not.toBeNull();
  const canon = await cameraLogoLayer();
  expect(aspectOf(canon)).toBeGreaterThan(3); // the wordmark
  // bar-id has no margins at the sides: the artboard is as wide as the photo.
  const rightEdge = canon.box.x + canon.box.w;
  // Frame text names the camera as the app does: Canon's R6m2 is the R6 Mark II.
  expect((await editorState()).leaves.map((l) => l.text)).toContain("Canon EOS R6 Mark II");

  await expect(camera()).toHaveAttribute("data-camera-logo", "canon");
  await expect(cells("brand")).toHaveCount(1);
  await expect(cells("brand").locator("[data-logo-shape]")).toBeVisible(); // the built-in mark
  await expect(cells("brand")).toHaveAttribute("aria-pressed", "true"); // the one in the frame
  await expect(cells("model")).toHaveCount(0); // no model logo yet
  // Camera logos are not custom ones.
  await window.locator("[data-frame-my-logos]").click();
  await expect(customRow().locator("[data-import-my-logo]")).toBeVisible();
  await expect(customRow().locator(`[data-my-logo="${round.id}"]`)).toHaveCount(0);

  // Esc closes a chooser, not the editor.
  await openChooser();
  await expect(scopeTab("brand")).toHaveText("Canon");
  await expect(scopeTab("model")).toHaveText("Canon EOS R6 Mark II");
  await window.keyboard.press("Escape");
  await expect(camera().locator("[data-logo-picker]")).toHaveCount(0);
  await expect(window.getByRole("button", { name: /^Save As…$/ })).toBeVisible();
  expect(await panelOf(window)).toBe("frame");

  await openChooser();
  await expect(camera().locator("[data-logo-picker] [data-picker-import]")).toBeVisible();
  await choose(camera(), round.id);
  await chosenFor("brand", round.id);
  await expect(cells("brand")).toHaveAttribute("data-mark", "mine");
  await expect(cells("brand")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => aspectOf(await cameraLogoLayer())).toBeCloseTo(1, 1);
  const mine = await cameraLogoLayer();
  expect(mine.box.x + mine.box.w).toBeCloseTo(rightEdge, 3); // same right end
  const middle = await placeOf(mine);
  expect((await profile()).brandLogos).toEqual({ canon: round.id });

  const out = path.join(tmp, "canon-mine.jpg");
  await window.evaluate(async (p) => { await window.__afterframeTest.saveAs(p); }, out);
  expect(await darkAt(out, { x: middle.x * 2400, y: middle.y * 1600 })).toBe(true); // dark on the white bar

  await openChooser();
  await choose(camera(), null);
  await chosenFor("brand", "");
  await expect.poll(async () => aspectOf(await cameraLogoLayer())).toBeGreaterThan(3);
  expect((await profile()).brandLogos).toEqual({});

  await openChooser();
  await choose(camera(), round.id); // mine again, for what follows
  await closeEditor(window);
});

test("every Canon photo gets the brand's logo, in the editor and through an agent's apply_frame", async () => {
  await openFrameOn(OTHER_CANON, "bar-id");
  await expect.poll(async () => (await cameraLogoLayer()) && aspectOf(await cameraLogoLayer())).toBeCloseTo(1, 1);
  const placed = await placeOf(await cameraLogoLayer());
  await closeEditor(window);

  const row = await rowFor(OTHER_CANON);
  const tool = async (name, args) => JSON.parse((await mcpCall(mcpPort, "tools/call", { name, arguments: args })).content[0].text);
  const { results: [result] } = await tool("apply_frame", { asset_ids: [row.asset_id], template: "bar-id" });
  expect(result.error).toBeUndefined();
  const { width } = await sharp(result.path).metadata();
  const photoH = width * (row.image_metadata.height / row.image_metadata.width);
  expect(await darkAt(result.path, { x: placed.x * width, y: placed.y * photoH })).toBe(true);
});

test("a model logo is that model's alone; the brand's in its place stays the brand's", async () => {
  await openFrameOn(CANON, "bar-id"); // the R6m2
  await expect.poll(cameraLogoLayer).not.toBeNull();
  await openChooser("model");
  // A model's Default is the brand's.
  await expect(camera().locator("[data-logo-picker] [data-pick-default]")).toBeVisible();
  await choose(camera(), wide.id);
  await chosenFor("model", wide.id);
  await expect.poll(async () => aspectOf(await cameraLogoLayer())).toBeCloseTo(4, 0); // templates use the model's
  expect((await profile()).brandLogos).toEqual({ canon: round.id, [R6_KEY]: wide.id });
  const isPressed = async (brand, model) => {
    await expect(cells("brand")).toHaveAttribute("aria-pressed", String(brand));
    await expect(cells("model")).toHaveAttribute("aria-pressed", String(model));
  };
  await isPressed(false, true);

  // Pressed, the other takes its place, in the frame it was in.
  await cells("brand").click();
  await isPressed(true, false);
  const [fromBrand, ...others] = await cameraLogoLayers();
  expect(others).toEqual([]);
  expect(fromBrand).toMatchObject({ element: "logo", source: { logoRef: { scope: "brand" } } });
  expect(aspectOf(fromBrand)).toBeCloseTo(1, 1); // the brand's (round), not the model's
  await cells("model").click();
  await isPressed(false, true);
  expect(await cameraLogoLayers()).toHaveLength(1);
  expect(aspectOf(await cameraLogoLayer())).toBeCloseTo(4, 0);
  await closeEditor(window);

  await openFrameOn(OTHER_CANON, "bar-id"); // the 6D: no model logo, the brand's
  await expect.poll(async () => (await cameraLogoLayer()) && aspectOf(await cameraLogoLayer())).toBeCloseTo(1, 1);
  await chosenFor("model", "");
  await expect(cells("model")).toHaveCount(0);
  await closeEditor(window);
});

test("models named the same are one camera: they share a model logo, and frame text uses the name", async () => {
  await window.evaluate(([a, b]) => Promise.all([
    window.mediaWorkspace.setCameraName(a, "Twin"), window.mediaWorkspace.setCameraName(b, "Twin"),
  ]), [R6_KEY, SIXD_KEY]);
  await openFrameOn(OTHER_CANON, "bar-id"); // the 6D, now named like the R6m2
  await expect.poll(async () => (await cameraLogoLayer()) && aspectOf(await cameraLogoLayer())).toBeCloseTo(4, 0); // the R6m2's
  await chosenFor("model", wide.id);
  await expect.poll(async () => (await editorState()).leaves.map((l) => l.text)).toContain("Twin");
  // Default on one takes it off both.
  await openChooser("model");
  await expect(scopeTab("model")).toHaveText("Twin");
  await choose(camera(), null);
  await expect.poll(async () => (await profile()).brandLogos).toEqual({ canon: round.id });
  await closeEditor(window);
  await window.evaluate(([a, b]) => Promise.all([
    window.mediaWorkspace.setCameraName(a, null), window.mediaWorkspace.setCameraName(b, null),
  ]), [R6_KEY, SIXD_KEY]);
  await window.evaluate(([key, id]) => window.mediaWorkspace.setBrandLogo(key, id), [R6_KEY, wide.id]);
});

test("a drone's two cameras, one to the name table: frame text names the drone, one model logo serves both", async () => {
  const lens = await importLogo({ filePath: svgFile("Air.svg", 'viewBox="0 0 200 100"><rect width="90" height="100" fill="#fff"/><rect x="110" width="90" height="100" fill="#fff"/>'), kind: "camera", brand: "dji" });
  await openFrameOn(AIR_WIDE, "bar-id");
  await expect.poll(async () => (await editorState()).leaves.map((l) => l.text)).toContain("DJI Air 3S");
  await openChooser("model");
  await expect(scopeTab("model")).toHaveText("DJI Air 3S");
  await choose(camera(), lens.id);
  await expect.poll(async () => aspectOf(await cameraLogoLayer())).toBeCloseTo(2, 0);
  expect((await profile()).brandLogos).toMatchObject({ "dji#fc9113": lens.id }); // kept on the one it was chosen on
  await closeEditor(window);

  await openFrameOn(AIR_TELE, "bar-id"); // the other camera
  await chosenFor("model", lens.id);
  await expect.poll(async () => (await cameraLogoLayer()) && aspectOf(await cameraLogoLayer())).toBeCloseTo(2, 0);
  // Default here takes it off the drone.
  await openChooser("model");
  await choose(camera(), null);
  await expect.poll(async () => Object.keys((await profile()).brandLogos).filter((key) => key.startsWith("dji"))).toEqual([]);
  await closeEditor(window);
});

test("a camera with no built-in logo is given one of its own; Canon's are not offered", async () => {
  await openFrameOn(UNKNOWN, "bar-id");
  await expect.poll(async () => (await editorState()).leaves.length).toBeGreaterThan(0);
  expect(await cameraLogoLayer()).toBeNull();
  await expect(cells("brand")).toHaveCount(0);
  await openChooser();
  await expect(scopeTab("brand")).toHaveText("Acme Optics"); // its make, as written
  await expect(camera().locator(`[data-logo-picker] [data-pick-logo="${round.id}"]`)).toHaveCount(0);
  await choose(camera(), drone.id);
  await chosenFor("brand", drone.id);
  await expect.poll(cameraLogoLayer).not.toBeNull(); // the template's, which has a picture now
  expect(aspectOf(await cameraLogoLayer())).toBeCloseTo(drone.width / drone.height, 1);
  // Default (none) takes it out of the frame.
  await openChooser();
  await choose(camera(), null);
  await expect.poll(cameraLogoLayer).toBeNull();
  // The template's logo, not drawn but still the frame's: the next choice shows it again,
  // and puts no other in.
  await window.evaluate(() => window.__afterframeTest.waitForRender());
  expect(await cameraLogoLayer()).toBeNull();
  await openChooser();
  await choose(camera(), drone.id);
  await expect.poll(async () => (await cameraLogoLayers()).length).toBe(1);
  expect(await ownCameraLogos()).toEqual([]);
  await closeEditor(window);
});

test("custom logos: uploaded from the frame's panel, several at once, for every photo, never a camera's", async () => {
  const sig = svgFile("Signature.svg", 'viewBox="0 0 300 100"><path d="M20 70 C60 10 90 90 130 40 S200 80 280 30" stroke="#111" stroke-width="8" fill="none"/>');
  await stubDialog([sig]);
  const before = (await profile()).brandLogos;
  await openFrameOn(CANON);
  await window.locator("[data-frame-my-logos]").click();
  await customRow().locator("[data-import-my-logo]").click();
  await expect.poll(async () => (await editorState()).leaves.filter(isPersonalLogo).length).toBe(1); // placed
  signature = (await window.evaluate(() => window.mediaWorkspace.listPersonalLogos())).logos.find((l) => l.name === "Signature");
  expect(signature).toMatchObject({ kind: "custom" });
  await expect(customRow().locator(`[data-my-logo="${signature.id}"]`)).toBeVisible();
  await openChooser();
  await expect(camera().locator(`[data-logo-picker] [data-pick-logo="${signature.id}"]`)).toHaveCount(0);
  await window.keyboard.press("Escape");
  expect((await profile()).brandLogos).toEqual(before);

  // Two at once: both kept, neither placed.
  await stubDialog([svgFile("Studio A.svg", 'viewBox="0 0 200 60"><rect x="5" y="5" width="190" height="50" rx="8" fill="#222"/>'),
    svgFile("Studio B.svg", 'viewBox="0 0 60 60"><circle cx="30" cy="30" r="25" fill="#222"/>')]);
  await customRow().locator("[data-import-my-logo]").click();
  // Two SVGs through sharp: 4 s on a quick runner, past 15 s on a slow one.
  await expect(customRow().locator("[data-my-logo]")).toHaveCount(3, { timeout: 30_000 });
  expect((await editorState()).leaves.filter(isPersonalLogo)).toHaveLength(1);
  await closeEditor(window);
});

test("Hasselblad's H, wordmark and transparent Christmas lockup all go into the frame, one in the place of the other", async () => {
  await openFrameOn(HASSELBLAD);
  await expect(cells("brand")).toHaveCount(3);
  const mark = (id) => camera().locator(`[data-place-camera-logo][data-mark="${id}"]`);
  await mark("symbol").click();
  await expect.poll(async () => (await cameraLogoLayer())?.source.logoRef.variant).toBe("symbol");
  expect(aspectOf(await cameraLogoLayer())).toBeLessThan(2); // the H
  const { id } = await cameraLogoLayer();
  // It is there once, whichever of them it is.
  const isNow = async (variant) => {
    await expect.poll(async () => (await cameraLogoLayers()).map((l) => [l.id, l.source.logoRef.variant])).toEqual([[id, variant]]);
    for (const one of ["symbol", "wordmark", "christmas"]) await expect(mark(one), one).toHaveAttribute("aria-pressed", String(one === variant));
  };
  await isNow("symbol");
  await mark("wordmark").click();
  await isNow("wordmark");
  expect(aspectOf(await cameraLogoLayer())).toBeGreaterThan(5); // HASSELBLAD
  const christmas = camera().getByRole("button", { name: "Hasselblad Christmas watermark" });
  await expect(christmas).toHaveAttribute("data-mark", "christmas");
  await christmas.click();
  await isNow("christmas");
  expect(aspectOf(await cameraLogoLayer())).toBeCloseTo(1.718, 2);
  const pixels = await christmas.locator("img").evaluate(async (img) => {
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = 550;
    canvas.height = 320;
    const context = canvas.getContext("2d");
    context.drawImage(img, 0, 0, canvas.width, canvas.height);
    const at = (x, y) => Array.from(context.getImageData(x, y, 1, 1).data);
    return { corner: at(0, 0), gap: at(90, 100), star: at(270, 16) };
  });
  expect(pixels.corner[3]).toBe(0);
  expect(pixels.gap[3]).toBe(0);
  expect(pixels.star).toEqual([236, 161, 70, 255]);
  // The saved picture also keeps the gold star, even though this photo
  // would normally tint a camera mark white.
  const placed = await cameraLogoLayer();
  const out = path.join(tmp, "christmas.jpg");
  await window.evaluate((p) => window.__afterframeTest.saveAs(p), out);
  const { data, info } = await sharp(out).raw().toBuffer({ resolveWithObject: true });
  // No margins: the artboard, which its box is in fractions of, is the photo and the file.
  const w = placed.box.w * info.width;
  const x = Math.round((placed.box.x + placed.box.w / 2) * info.width + (270 / 550 - 0.5) * w);
  const y = Math.round((placed.box.y + placed.box.h / 2) * info.height + (16 / 320 - 0.5) * w / aspectOf(placed));
  const at = (y * info.width + x) * info.channels;
  expect(data[at]).toBeGreaterThan(150);
  expect(data[at] - data[at + 2]).toBeGreaterThan(55);
  await openChooser();
  await expect(camera().locator("[data-pick-default] [data-logo-shape]")).toHaveCount(2);
  await expect(camera().locator('[data-pick-default] [data-more-marks="1"]')).toBeVisible();
  await window.keyboard.press("Escape");
  await closeEditor(window);
});

test("a choice changed where nothing announced it (a settings import) shows once the panel is opened again after Crop", async () => {
  await openFrameOn(OTHER_CANON);
  await chosenFor("brand", round.id);
  await window.evaluate(() => window.mediaWorkspace.setBrandLogo("canon", null));
  // The logos are kept from one panel to the next, and read again after Crop. The
  // two switches are separate renders only once the first has shown, which openTool
  // waits for: back to back on a slow machine React folds them into one, and Crop
  // was never there.
  await openTool(window, "crop");
  await openTool(window, "frame");
  await chosenFor("brand", "");
  await window.evaluate((id) => window.mediaWorkspace.setBrandLogo("canon", id), round.id);
  await closeEditor(window);
});

test("Settings › Watermark: brands with their models, renamed and reset there; custom logos apart", async () => {
  await openWatermarkSettings();
  // Custom logos only in the custom group.
  await expect(window.locator(`[data-settings-logo="${signature.id}"]`)).toBeVisible();
  await expect(window.locator(`[data-settings-logo="${round.id}"]`)).toHaveCount(0);

  const canon = window.locator('[data-brand-logo-row="canon"]');
  const r6 = window.locator(`[data-brand-logo-row="${R6_KEY}"]`);
  const cfv = window.locator('[data-brand-logo-row="hasselblad#cfv 100c/907x"]');
  const unknown = window.locator(`[data-brand-logo-row="${UNKNOWN_KEY}"]`);
  // Every Canon photo, the frames saved above included (they keep the EXIF).
  const makes = await window.evaluate(() => window.mediaWorkspace.listCameraMakes());
  const canonCount = makes.filter((m) => m.make === "Canon").reduce((n, m) => n + m.count, 0);
  await expect(canon).toContainText(`${canonCount} photos`);
  await expect(canon).toHaveAttribute("data-brand-logo-choice", round.id);
  await expect(r6).toContainText("Canon EOS R6 Mark II"); // shown as the app names it
  await expect(r6).toContainText("Canon EOS R6m2"); // with what EXIF says beside it
  await expect(r6).toHaveAttribute("data-brand-logo-choice", wide.id);
  await expect(unknown).toHaveAttribute("data-brand-logo-choice", drone.id);
  await expect(unknown.locator("[data-rename-camera]").first()).toContainText("Acme Optics");

  // Rename a model: Hasselblad's back as the body it is on.
  await cfv.locator("[data-rename-camera]").click();
  await cfv.locator("input").fill("907X");
  await cfv.locator("input").press("Enter");
  // "CFV 100C/907X" already contains 907X: wait for the save, not the text.
  await expect.poll(async () => (await profile()).cameraNames).toEqual({ "hasselblad#cfv 100c/907x": "907X" });
  await expect(cfv.locator("[data-rename-camera]")).toHaveText(/^907X/);

  // An upload from a chooser is that brand's camera logo, chosen at once.
  const uploaded = svgFile("Uploaded.svg", 'viewBox="0 0 320 80"><rect x="10" y="10" width="300" height="60" fill="#333"/>');
  await stubDialog([uploaded]);
  await unknown.locator("[data-brand-change]").click();
  await unknown.locator("[data-picker-import]").click();
  await expect(unknown).not.toHaveAttribute("data-brand-logo-choice", drone.id);
  await expect(unknown).toHaveAttribute("data-brand-logo-choice", /^logo_/);
  await expect(unknown.locator("[data-logo-shape], img").first()).toBeVisible();
  const made = (await window.evaluate(() => window.mediaWorkspace.listPersonalLogos())).logos.find((l) => l.name === "Uploaded");
  expect(made).toMatchObject({ kind: "camera", brand: UNKNOWN_KEY });

  // Default everywhere.
  for (const row of [canon, r6, unknown]) {
    await row.locator("[data-brand-change]").first().click();
    await choose(row, null);
    await expect(row).toHaveAttribute("data-brand-logo-choice", "");
  }
  expect((await profile()).brandLogos).toEqual({});
  await expect(r6).toBeVisible(); // a model stays listed, following its brand
  await window.keyboard.press("Escape");
});

test("a brand with four marks: every one gets a cell, wrapping; previews show two and +2", async () => {
  // A manifest where Hasselblad has four marks, served in place of the real
  // one (main process only: nothing on disk changes).
  const dir = path.join(__dirname, "..", "frame-logos");
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "logos.json"), "utf8"));
  manifest.logos.find((b) => b.id === "hasselblad").variants.push(
    { id: "extra-b", kind: "badge", h: 0.45, file: "nikon/wordmark.svg" },
  );
  const svgs = {};
  for (const brand of manifest.logos) for (const v of brand.variants) svgs[v.file] = fs.readFileSync(path.join(dir, v.file), "utf8");
  await app.evaluate(({ ipcMain }, served) => {
    ipcMain.removeHandler("app:frame-logos");
    ipcMain.handle("app:frame-logos", () => served);
  }, { manifest, svgs });
  // The registry is read once per session: start a fresh one.
  await window.reload();
  await expect(galleryCards(window).first()).toBeVisible({ timeout: 15_000 });
  await window.waitForFunction(() => !!window.__afterframeTest, null, { timeout: 10_000 });

  await openFrameOn(HASSELBLAD);
  await expect(cells("brand")).toHaveCount(4);
  const boxes = await Promise.all([0, 1, 2, 3].map((i) => cells("brand").nth(i).boundingBox()));
  expect(boxes[3].y).toBeGreaterThan(boxes[0].y + boxes[0].height / 2); // the fourth wraps
  for (const box of boxes) expect(box.width).toBeCloseTo(boxes[0].width, 0); // all one size
  await openChooser();
  await expect(camera().locator('[data-pick-default] [data-more-marks="2"]')).toBeVisible();
  await window.keyboard.press("Escape");
  await closeEditor(window);

  await openWatermarkSettings();
  await expect(window.locator('[data-brand-logo-row="hasselblad"] [data-more-marks="2"]')).toBeVisible();
  await window.keyboard.press("Escape");
});

test("a camera named with an α keeps to the frame font: its own a, not an α from another face", async () => {
  await window.evaluate((key) => window.mediaWorkspace.setCameraName(key, "α7C II"), R6_KEY);
  await openFrameOn(CANON, "bar-id");
  await expect.poll(async () => (await editorState()).leaves.map((l) => l.text)).toContain("a7C II");
  expect((await editorState()).leaves.some((l) => String(l.text || "").includes("α"))).toBe(false);
  await closeEditor(window);
  await window.evaluate((key) => window.mediaWorkspace.setCameraName(key, null), R6_KEY);
});

test("a camera logo of mine from the panel follows the camera's choice, as heavy, from the edge it is pinned to", async () => {
  const squat = await importLogo({ filePath: svgFile("Squat.svg", 'viewBox="0 0 120 100"><ellipse cx="60" cy="50" rx="60" ry="50" fill="#111"/>'), kind: "camera", brand: UNKNOWN_KEY });
  const long = await importLogo({ filePath: svgFile("Long.svg", 'viewBox="0 0 600 100"><ellipse cx="300" cy="50" rx="300" ry="50" fill="#111"/>'), kind: "camera", brand: UNKNOWN_KEY });
  // A margin and no template: chosen for the brand, the logo is put in, the user's own.
  await openFrameOn(UNKNOWN);
  await window.evaluate(() => window.__afterframeTest.setPad({ bottom: 0.122 }));
  await openChooser();
  await choose(camera(), squat.id);
  await chosenFor("brand", squat.id);
  await expect.poll(async () => (await ownCameraLogos()).length).toBe(1);
  const [mine] = await ownCameraLogos();
  const layerOf = async () => leafOf(await editorState(), mine.id) ?? null;
  await expect.poll(async () => (await layerOf()) && aspectOf(await layerOf())).toBeCloseTo(1.2, 1);
  const before = await boxOf(mine.id);

  await openChooser();
  await choose(camera(), long.id);
  await expect.poll(async () => (await layerOf()) && aspectOf(await layerOf())).toBeCloseTo(6, 0);
  const after = await boxOf(mine.id);
  // As heavy: longer and lower.
  expect(after.w).toBeGreaterThan(before.w);
  expect(after.h).toBeLessThan(before.h);
  // From the edge it is pinned to along the artboard, about its middle up and down.
  const edge = mine.place.h?.edge ?? "center";
  const along = (box) => (edge === "left" ? box.x : edge === "right" ? box.x + box.w : box.x + box.w / 2);
  expect(along(after), edge).toBeCloseTo(along(before), 4);
  expect(after.y + after.h / 2).toBeCloseTo(before.y + before.h / 2, 4);

  // With no logo for the camera it is not drawn, and is still there for the next one.
  await openChooser();
  await choose(camera(), null);
  await expect.poll(cameraLogoLayers).toEqual([]);
  expect(await boxOf(mine.id)).toBeNull();
  expect(await ownCameraLogos()).toHaveLength(1);
  await openChooser();
  await choose(camera(), long.id);
  await expect.poll(async () => (await cameraLogoLayers()).map(({ id }) => id)).toEqual([mine.id]);
  const back = await boxOf(mine.id);
  for (const key of ["x", "y", "w", "h"]) expect(back[key], key).toBeCloseTo(after[key], 6);
  await closeEditor(window);
});
