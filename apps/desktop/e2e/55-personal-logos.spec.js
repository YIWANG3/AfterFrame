// My logos (docs/next-features-plan.md §E step 7): import your own SVG or PNG,
// click it in the frame's panel and it goes into the frame, beside
// what is already there and in a colour that suits the background; save that
// as a template and it travels with the template, onto another photo and
// through apply_frame. Deleting the logo leaves the templates working without it.

const { test, expect } = require("@playwright/test");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const sharp = require("sharp");
const { launchApp, closeApp, openEditorOn, closeEditor, mcpCall, galleryCards } = require("./helpers/app");
const { isCameraLogo, isPersonalLogo, onPhoto } = require("./helpers/document");

// Each test builds on the one before (the imported logo, the saved template).
test.describe.configure({ mode: "serial" });

let app, window, userDataDir, mcpPort;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-personal-logos-"));
const SVG = path.join(tmp, "Studio Mark.svg");
const PNG = path.join(tmp, "two-colour.png");
const BAD = path.join(tmp, "not-an-image.png");
const LANDSCAPE = "0Y1A6707-9";
const PORTRAIT = "B0016108"; // 2064×2400
let svgLogo;

const rowFor = (stem) => window.evaluate(
  (s) => window.mediaWorkspace.browseImages({ status: "all", limit: 100 }).then((rows) => rows.find((r) => r.stem === s)),
  stem,
);
const editorState = () => window.evaluate(() => window.__afterframeTest.getState());
const templates = () => window.evaluate(() => window.mediaWorkspace.listFrameTemplates());
const openFrameOn = async (stem) => openEditorOn(window, await rowFor(stem), "frame");
async function openWatermarkSettings() {
  await window.keyboard.press("ControlOrMeta+,");
  await window.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "Watermark" }).click();
}
const personalLayers = (state) => state.leaves.filter(isPersonalLogo);
// Where the middle of a layer is, in fractions of the photo, once what was done is drawn.
const placeOf = async ({ id }) => {
  await window.evaluate(() => window.__afterframeTest.waitForRender());
  return onPhoto(await editorState(), id);
};
// The portrait (2064×2400, no crop) framed by the template: where the logo
// sits (output px; the bar adds below, so photo px are output px) is black.
let logoAt;
async function darkAt(file, { x, y }) {
  const { data, info } = await sharp(file).raw().toBuffer({ resolveWithObject: true });
  const at = (y * info.width + x) * info.channels;
  return Math.max(data[at], data[at + 1], data[at + 2]) < 60;
}

test.beforeAll(async () => {
  // A one-colour mark (its <script> is never run: the file is rasterized) and a two-colour one.
  fs.writeFileSync(SVG, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 80"><script>alert(1)</script>'
    + '<rect x="10" y="10" width="220" height="60" rx="10" fill="#1d4ed8"/></svg>');
  await sharp({ create: { width: 300, height: 100, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: Buffer.from('<svg width="300" height="100"><rect x="10" y="10" width="120" height="80" fill="red"/><rect x="150" y="10" width="120" height="80" fill="#0a0"/></svg>') }])
    .png().toFile(PNG);
  fs.writeFileSync(BAD, "not an image");
  ({ app, window, userDataDir, mcpPort } = await launchApp({ testName: "personal-logos" }));
  await expect(galleryCards(window).first()).toBeVisible({ timeout: 15_000 });
});

test.afterAll(async () => {
  if (app) await closeApp(app, userDataDir);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("an SVG and a PNG import; one colour can be recoloured, two cannot; junk is refused", async () => {
  const importLogo = (p) => window.evaluate((file) => window.mediaWorkspace.importPersonalLogo(file), p);
  ({ logo: svgLogo } = await importLogo(SVG));
  expect(svgLogo).toMatchObject({ name: "Studio Mark", tintable: true, color: "#1d4ed8" });
  expect(svgLogo.path.endsWith(".png")).toBe(true);
  expect((await importLogo(PNG)).logo.tintable).toBe(false);
  expect(await importLogo(BAD)).toEqual({ error: "invalid_image" });

  await openWatermarkSettings();
  await expect(window.locator("[data-settings-logo]")).toHaveCount(2);
  await expect(window.locator(`[data-settings-logo="${svgLogo.id}"]`)).toContainText("Recolourable");
  await window.keyboard.press("Escape");
});

test("clicked in the frame's panel, it goes into the frame, beside what is there, in a colour that suits it", async () => {
  const tile = () => window.locator(`[data-my-logo="${svgLogo.id}"] > button`).first();
  const placed = async () => personalLayers(await editorState())[0];
  // What is put in stays unselected and the frame's panel open: it is taken away by its cross there.
  const takeAway = async () => {
    expect(await editorState()).toMatchObject({ panel: "frame", selectedIds: ["frame"] });
    await window.locator(`[data-frame-info-remove="${(await placed()).id}"]`).click();
    await expect.poll(async () => personalLayers(await editorState()).length).toBe(0);
  };
  await openFrameOn(LANDSCAPE);
  // My logos are there once their button is pressed.
  await expect(tile()).toHaveCount(0);
  await window.locator("[data-frame-my-logos]").click();

  // No frame: the photo's bottom-right corner, coloured for the photo there.
  await tile().click();
  await expect.poll(async () => personalLayers(await editorState()).length).toBe(1);
  const corner = await placeOf(await placed());
  expect(corner.x).toBeGreaterThan(0.75);
  expect(corner.y).toBeGreaterThan(0.8);
  expect(corner.y).toBeLessThan(1);
  expect(["#ffffff", "#141414"]).toContain((await placed()).tint?.color);
  await takeAway();

  // A dark bar: into the bar, white.
  await window.evaluate(() => window.__afterframeTest.applyFramePreset("bar-dark"));
  await tile().click();
  await expect.poll(async () => (await placed())?.tint?.color).toBe("#ffffff");
  expect((await placeOf(await placed())).y).toBeGreaterThan(1); // below the photo: in the bar
  await takeAway();

  // A white bar whose right end holds the camera's logo: just left of it, black.
  await window.evaluate(() => window.__afterframeTest.applyFramePreset("bar-id"));
  await tile().click();
  await expect.poll(async () => (await placed())?.tint?.color).toBe("#141414");
  const inBar = await placeOf(await placed());
  expect(inBar.y).toBeGreaterThan(1);
  const brand = (await editorState()).leaves.find(isCameraLogo);
  expect(inBar.x).toBeLessThan((await placeOf(brand)).x);
  expect(inBar.x).toBeGreaterThan(0.5);
  expect(await placed()).toMatchObject({ picture: "data", source: { kind: "personal-logo", key: svgLogo.id } });

  await window.getByTestId("frame-more").click();
  await window.locator("[data-save-frame-template]").click();
  await window.locator("[data-frame-template-name] input").fill("With my logo");
  await window.locator("[data-frame-template-name] input").press("Enter");
  await expect.poll(async () => (await templates()).length).toBe(1);
  const [tpl] = await templates();
  expect(tpl.layers.find((l) => l.logoRef?.source === "personal")).toMatchObject({ logoRef: { id: svgLogo.id, color: "#141414" } });
  expect(JSON.stringify(tpl)).not.toContain("data:");
  await closeEditor(window);

  // Another photo, another shape: the logo is in its bar, black, where the
  // template pinned it.
  await openFrameOn(PORTRAIT);
  await window.evaluate((id) => window.__afterframeTest.applyFramePreset(id), tpl.id);
  await expect.poll(async () => personalLayers(await editorState()).length).toBe(1);
  const onPortrait = await placeOf(await placed());
  logoAt = { x: Math.round(onPortrait.x * 2064), y: Math.round(onPortrait.y * 2400) };
  expect(logoAt.y).toBeGreaterThan(2400); // in the bar below the photo
  const out = path.join(tmp, "portrait-with-logo.jpg");
  await window.evaluate(async (p) => { await window.__afterframeTest.saveAs(p); }, out);
  expect(await darkAt(out, logoAt)).toBe(true);
  await closeEditor(window);
});

test("an agent's apply_frame renders the template with the logo", async () => {
  const tool = async (name, args) => JSON.parse((await mcpCall(mcpPort, "tools/call", { name, arguments: args })).content[0].text);
  const [tpl] = await templates();
  const portrait = await rowFor(PORTRAIT);
  const { results: [result] } = await tool("apply_frame", { asset_ids: [portrait.asset_id], template: tpl.id });
  expect(result.error).toBeUndefined();
  // The agent's render places it where the editor did.
  expect(await darkAt(result.path, logoAt)).toBe(true);
});

test("deleting the logo leaves the template working without it", async () => {
  await openWatermarkSettings();
  const row = window.locator(`[data-settings-logo="${svgLogo.id}"]`);
  await row.getByTitle("Delete").click();
  await window.getByRole("button", { name: "Delete", exact: true }).last().click();
  await expect(row).toHaveCount(0);
  await window.keyboard.press("Escape");

  const [tpl] = await templates();
  await openFrameOn(LANDSCAPE);
  await window.evaluate((id) => window.__afterframeTest.applyFramePreset(id), tpl.id);
  await expect.poll(async () => (await editorState()).leaves.map((l) => l.text)).toContain("Canon EOS R6 Mark II");
  expect(personalLayers(await editorState())).toHaveLength(0);
  await closeEditor(window);
});
