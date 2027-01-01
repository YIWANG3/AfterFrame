// User frame templates and the watermark profile (docs/next-features-plan.md
// §E): a look made in the editor on one photo is saved as a template, survives
// a restart, and lands on a photo of another camera and another shape with its
// text resolved for THAT photo, through the editor and through apply_frame. A
// glow and a sticker's shadow grow and shrink with the photo, like the text.

const { test, expect } = require("@playwright/test");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const sharp = require("sharp");
const { launchApp, closeApp, collectCoverage, openEditorOn, closeEditor, mcpCall, galleryCards, openTool, insertText, panelOf } = require("./helpers/app");
const { atPhoto, leafOf, putLayers } = require("./helpers/document");
const { readRaw, difference } = require("./helpers/pixels");
const { lockFile } = require("./helpers/lockFile");

let app, window, userDataDir, mcpPort;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-user-frame-"));
const AUTHOR = "Yi Test";
const LANDSCAPE = "0Y1A6707-9"; // Canon EOS R6m2 (frame text: "Canon EOS R6 Mark II"), 2400×1600
const PORTRAIT = "B0016108"; // CFV 100C/907X, 2064×2400

const rowFor = (stem) => window.evaluate(
  (s) => window.mediaWorkspace.browseImages({ status: "all", limit: 100, sort: "name-asc" }).then((rows) => rows.find((r) => r.stem === s)),
  stem,
);
const editorState = () => window.evaluate(() => window.__afterframeTest.getState());
const rendered = async () => {
  await window.evaluate(() => window.__afterframeTest.waitForRender());
  return editorState();
};
const templates = () => window.evaluate(() => window.mediaWorkspace.listFrameTemplates());
// The rows of the layers panel, which lists the whole edit: open for the tests that look
// at them, and collapsed again after, as the rest of the spec has it (one app runs them all).
const panelRow = (id) => window.locator(`[data-testid="layers-panel"] [data-layer-row="${id}"]`);
const instanceRow = () => window.locator('[data-testid="layers-panel"] [data-layer-kind="instance"]');
async function withLayersPanel(run) {
  await window.evaluate(() => window.__afterframeTest.setLayersPanel(true));
  try {
    await run();
  } finally {
    // Closed with the editor, it is collapsed as it is remembered.
    await window.evaluate((key) => {
      if (window.__afterframeTest.setLayersPanel) window.__afterframeTest.setLayersPanel(false);
      else localStorage.setItem(key, JSON.stringify("collapsed"));
    }, "afterframe.pref.editor.layersPanel");
  }
}
// The template's row open, its elements under it.
async function openInstanceRow() {
  await expect(instanceRow()).toHaveCount(1);
  if ((await instanceRow().getAttribute("aria-expanded")) !== "true") {
    await instanceRow().getByRole("button", { name: "Expand", exact: true }).click();
  }
  await expect(instanceRow()).toHaveAttribute("aria-expanded", "true");
  return instanceRow().getAttribute("data-layer-id");
}

// The frame's panel of the photo `stem`; its browse row comes back.
async function openFrameOn(stem) {
  const row = await rowFor(stem);
  await openEditorOn(window, row, "frame");
  return row;
}
// The look kept as a template of this name, by the "⋯" of the frame's panel, which is open.
async function saveAsTemplate(words) {
  await window.getByTestId("frame-more").click();
  await window.locator("[data-save-frame-template]").click();
  const name = window.locator("[data-frame-template-name] input");
  await name.fill(words);
  await name.press("Enter");
}

test.beforeAll(async () => {
  ({ app, window, userDataDir, mcpPort } = await launchApp({ testName: "frame-user-templates" }));
  await expect(galleryCards(window).first()).toBeVisible({ timeout: 15_000 });
});

test.afterAll(async () => {
  if (app) await closeApp(app, userDataDir);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("the author can be typed while my logos can't be read yet", async () => {
  const unlock = await lockFile(app, path.join(userDataDir, "afterframe", "personal-logos.json"));
  try {
    await window.keyboard.press("ControlOrMeta+,");
    await window.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "Watermark" }).click();
    const field = window.locator("[data-watermark-author]");
    await field.pressSequentially("Alice");
    // Asked for after the page asked, and answered after it was.
    expect(await window.evaluate(() => window.mediaWorkspace.listPersonalLogos())).toEqual({ logos: [] });
    await field.pressSequentially(" Chen");
    await expect(field).toHaveValue("Alice Chen");
    await field.fill("");
  } finally {
    await unlock();
  }
  await window.keyboard.press("Escape");
});

test("the author set in Settings is what the frame's Info › Author writes", async () => {
  await window.keyboard.press("ControlOrMeta+,");
  await window.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "Watermark" }).click();
  const field = window.locator("[data-watermark-author]");
  await field.fill(AUTHOR);
  await field.press("Enter");
  await expect.poll(() => window.evaluate(() => window.mediaWorkspace.getWatermarkProfile())).toEqual({ author: AUTHOR, brandLogos: {}, cameraNames: {} });
  await window.keyboard.press("Escape");

  await openFrameOn(LANDSCAPE);
  await window.evaluate(() => window.__afterframeTest.applyFramePreset("bar-id"));
  await expect.poll(async () => (await editorState()).leaves.map((l) => l.text)).toContain("Canon EOS R6 Mark II");
  await window.locator("[data-token='author']").click();
  await expect.poll(async () => (await editorState()).leaves.map((l) => l.text)).toContain(AUTHOR);
});

test("a preset plus your own text saves as a template that keeps where each part came from", async () => {
  // Written on the photo, not part of the frame: not saved.
  await window.evaluate(() => window.__afterframeTest.addTextLayer("On the photo"));
  await openTool(window, "frame"); // the text is selected

  await saveAsTemplate("My bar");
  await expect.poll(async () => (await templates()).length).toBe(1);
  const [saved] = await templates();
  expect(saved.id).toMatch(/^user:/);
  expect(saved.name).toBe("My bar");
  expect(saved.canvas.pad.bottom).toBeGreaterThan(0.05);
  // The model line is still {camera_model}, the author still {author}; no logo pixels.
  const texts = saved.layers.filter((l) => l.type === "text");
  expect(texts.map((l) => l.tokenSource?.content)).toEqual(expect.arrayContaining(["{camera_model}", "{author}"]));
  expect(JSON.stringify(saved)).not.toContain("data:");
  expect(JSON.stringify(saved)).not.toContain("On the photo");
  // Nor which template they came from: the layers are this one's now.
  expect(JSON.stringify(saved)).not.toMatch(/presetKey|presetId/);
  // It is first in the panel, named.
  await expect(window.locator(`[data-frame-template="${saved.id}"]`).first()).toContainText("My bar");
  await closeEditor(window);
});

test("in the layers panel the photo's text is the photo's and the template's are its own; the frame changes, the photo's text stays", async () => {
  await openFrameOn(LANDSCAPE);
  await window.evaluate(() => window.__afterframeTest.addTextLayer("On the photo"));
  const [tpl] = await templates();
  await window.evaluate((id) => window.__afterframeTest.applyFramePreset(id), tpl.id);
  await expect.poll(async () => (await editorState()).leaves.map((l) => l.text)).toContain("Canon EOS R6 Mark II");
  // Each of its layers knows its place in the template.
  expect((await editorState()).leaves.filter((l) => l.kind !== "attached").map((l) => [l.template, l.element]))
    .toEqual(tpl.layers.map((_, i) => [tpl.id, `l${i}`]));
  // The layers panel lists the photo's text under the photo, and the template's under its
  // row, opened.
  const { leaves: layers } = await editorState();
  const photoText = layers.find((l) => l.text === "On the photo");
  await withLayersPanel(async () => {
    await expect(panelRow(photoText.id)).toHaveAttribute("data-layer-parent", "photo");
    const instance = await openInstanceRow();
    for (const { id } of layers.filter((l) => l.template === tpl.id)) await expect(panelRow(id)).toHaveAttribute("data-layer-parent", instance);
  });
  // Another template, then no frame at all: the photo's text is still there.
  await window.evaluate(() => window.__afterframeTest.applyFramePreset("bar-dark"));
  await expect.poll(async () => (await editorState()).leaves.map((l) => l.text)).toContain("On the photo");
  await window.evaluate(() => window.__afterframeTest.clearFramePreset());
  await expect.poll(async () => (await editorState()).leaves.map((l) => l.text)).toEqual(["On the photo"]);
  await closeEditor(window);
});

// What is in the frame is edited where it is: a click selects a frame's text as it does one
// of the photo's, and the layers panel opens the template's row to show its own. Its panel
// leads back to the frame's, and that to its own again.
test("a click on a frame's text selects it; its row is shown, and its panel and the frame's lead to one another", async () => {
  await openFrameOn(LANDSCAPE);
  await openTool(window, "none");
  await window.evaluate(() => window.__afterframeTest.applyFramePreset("bar-id"));
  await expect.poll(async () => (await editorState()).leaves.map((l) => l.text)).toContain("Canon EOS R6 Mark II");
  const before = await editorState();
  expect(before.selectedIds).toEqual([]);
  const model = before.leaves.find((l) => l.text === "Canon EOS R6 Mark II");
  expect([model.kind !== "attached", model.element]).toEqual([true, "model"]);

  await withLayersPanel(async () => {
    await window.locator(`[data-editor-layer-wrapper="${model.id}"]`).locator("div").first().click();
    await expect.poll(async () => (await editorState()).selectedIds).toEqual([model.id]);
    // A click is no edit.
    const after = await editorState();
    expect([after.historyIndex, after.historyLength]).toEqual([before.historyIndex, before.historyLength]);
    await expect(instanceRow()).toHaveAttribute("aria-expanded", "true");
    await expect(panelRow(model.id)).toBeVisible();
    await expect(panelRow(model.id)).toHaveAttribute("aria-selected", "true");
  });

  expect(await panelOf(window)).toBe("layer");
  await window.getByTestId("panel-parent").click();
  await expect.poll(() => panelOf(window)).toBe("frame");
  expect((await editorState()).selectedIds).toEqual(["frame"]);
  await window.locator(`[data-frame-info-row="${model.id}"]`).getByRole("button", { name: "Camera", exact: true }).click();
  await expect.poll(() => panelOf(window)).toBe("layer");
  expect((await editorState()).selectedIds).toEqual([model.id]);

  // Copied and pasted, it is a text of the user's own on the artboard, as what it is a
  // copy of was there: no line of the template's, and nothing on the photo.
  const copied = await rendered();
  await window.keyboard.press("ControlOrMeta+c");
  await window.keyboard.press("ControlOrMeta+v");
  await expect.poll(async () => (await editorState()).leaves.length).toBe(copied.leaves.length + 1);
  await expect.poll(async () => (await editorState()).selectedIds).not.toEqual([model.id]);
  const pasted = await rendered();
  expect(pasted.selectedIds).toHaveLength(1);
  const [id] = pasted.selectedIds;
  expect(id).not.toMatch(/^frame\//);
  expect(pasted.attachedLayers).toEqual(copied.attachedLayers);
  expect(pasted.artboardLayers.find((l) => l.id === id)?.kind).toBe("own");
  expect(leafOf(pasted, id)).toMatchObject({ text: "Canon EOS R6 Mark II", kind: "own", element: null });
  await closeEditor(window);
});

// Nothing is locked by role: with a frame on, a text of the photo's is picked and dragged as
// without one, a step that an undo takes back. It stays the photo's.
test("with a frame on, a text on the photo is picked and dragged, and an undo puts it back", async () => {
  await openFrameOn(LANDSCAPE);
  await window.evaluate(() => window.__afterframeTest.applyFramePreset("bar-id"));
  await expect.poll(async () => (await editorState()).leaves.map((l) => l.text)).toContain("Canon EOS R6 Mark II");
  const { id } = await window.evaluate(() => window.__afterframeTest.addTextLayer("On the photo"));
  await expect.poll(async () => (await editorState()).selectedIds).toEqual([id]);
  await window.evaluate(() => window.__afterframeTest.selectLayers([]));
  await expect.poll(async () => (await editorState()).selectedIds).toEqual([]);
  const box = window.locator(`[data-editor-layer-wrapper="${id}"]`).locator("div").first();
  await box.click();
  await expect.poll(async () => (await editorState()).selectedIds).toEqual([id]);

  const at = (s) => leafOf(s, id).anchor;
  const before = await rendered();
  const { x, y, width, height } = await box.boundingBox();
  await window.mouse.move(x + width / 2, y + height / 2);
  await window.mouse.down();
  await window.mouse.move(x + width / 2 + 40, y + height / 2 + 30, { steps: 8 });
  await window.mouse.up();
  await expect.poll(async () => (await editorState()).historyIndex).toBe(before.historyIndex + 1);
  const moved = await rendered();
  expect(at(moved).u).toBeGreaterThan(at(before).u);
  expect(at(moved).v).toBeGreaterThan(at(before).v);
  expect(moved.attachedLayers).toContain(id);

  await window.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await editorState()).historyIndex).toBe(before.historyIndex);
  const back = await rendered();
  expect(at(back).u).toBeCloseTo(at(before).u, 9);
  expect(at(back).v).toBeCloseTo(at(before).v, 9);
  await closeEditor(window);
});

// In the layers panel a template's elements keep the order it has them in (not dragged,
// nothing dropped on them); the user's own on the artboard are dragged among themselves,
// and the template's row among them.
test("in the layers panel a template's elements are not dragged; the user's own and the template are", async () => {
  await openFrameOn(LANDSCAPE);
  await window.evaluate(() => window.__afterframeTest.applyFramePreset("bar-id"));
  await expect.poll(async () => (await editorState()).leaves.map((l) => l.text)).toContain("Canon EOS R6 Mark II");
  const ownIds = async () => (await editorState()).artboardLayers.filter((l) => l.kind === "own").map((l) => l.id);
  for (const count of [1, 2]) {
    await window.locator("[data-frame-text]").click();
    await expect.poll(ownIds).toHaveLength(count);
    expect(await panelOf(window), "the frame's panel is still there").toBe("frame");
  }
  const [first, second] = await ownIds();

  await withLayersPanel(async () => {
    const instance = await openInstanceRow();
    await expect(panelRow("frame/model")).toHaveAttribute("draggable", "false");
    for (const id of [first, second, instance]) await expect(panelRow(id)).toHaveAttribute("draggable", "true");

    // HTML5 drag, dispatched by hand as in 41-text-layer-panel: over the upper or the lower
    // half of the target's row, twice, so that the panel has seen it before the drop.
    async function dragRow(source, target, half = "below") {
      const box = await panelRow(target).boundingBox();
      const at = { clientX: box.x + 30, clientY: half === "below" ? box.y + box.height - 3 : box.y + 3 };
      const dataTransfer = await window.evaluateHandle(() => new DataTransfer());
      await panelRow(source).dispatchEvent("dragstart", { dataTransfer });
      for (let i = 0; i < 2; i += 1) {
        await panelRow(target).dispatchEvent("dragover", { dataTransfer, ...at });
        await window.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
      }
      await panelRow(target).dispatchEvent("drop", { dataTransfer, ...at });
      await panelRow(source).dispatchEvent("dragend", { dataTransfer });
    }
    const before = await rendered();
    const ids = (s) => s.leaves.map((l) => l.id);
    const ownOrder = (s) => ids(s).filter((id) => id === first || id === second);
    const templateOrder = (s) => ids(s).filter((id) => id.startsWith("frame/"));
    const [under, over] = ownOrder(before); // the panel shows the one over the other above it
    // Onto an element's row: nothing.
    await dragRow(over, "frame/model");
    const refused = await rendered();
    expect(ids(refused)).toEqual(ids(before));
    expect(refused.historyLength).toBe(before.historyLength);
    // Onto the lower half of the other of the user's own: it goes under that one. The
    // template's stay in their order.
    await dragRow(over, under);
    await expect.poll(async () => ownOrder(await editorState())).toEqual([over, under]);
    expect(templateOrder(await editorState())).toEqual(templateOrder(before));

    // The template's row onto the upper half of the top one of the user's own: the
    // template is drawn over them, its elements in their order.
    const board = async () => (await window.evaluate(() => window.__afterframeTest.getDocument())).artboards[0].children.map(({ id }) => id);
    const onBoard = await board();
    const moved = await rendered();
    await dragRow(instance, under, "above");
    await expect.poll(board).toEqual([...onBoard.filter((id) => id !== instance), instance]);
    const after = await rendered();
    expect(after.historyIndex).toBe(moved.historyIndex + 1);
    expect(ownOrder(after)).toEqual([over, under]);
    expect(templateOrder(after)).toEqual(templateOrder(before));
  });
  await closeEditor(window);
});

// The insert bar's Text starts from the look of the text on the photo the user styled last.
test("a text styled on the photo is the look the next one starts from", async () => {
  await openFrameOn(LANDSCAPE);
  const { id } = await window.evaluate(() => window.__afterframeTest.addTextLayer("Styled"));
  await expect.poll(async () => (await editorState()).selectedIds).toEqual([id]);
  await window.getByTestId("font-select").click();
  const search = window.getByPlaceholder("Search fonts…");
  await search.fill("Space Mono");
  await search.press("ArrowDown");
  await search.press("Enter");
  await expect.poll(async () => (await editorState()).leaves.find((l) => l.id === id).fontFamily).toBe("Space Mono");

  const had = new Set((await editorState()).leaves.map((l) => l.id));
  await insertText(window);
  await expect.poll(async () => (await editorState()).leaves.length).toBe(had.size + 1);
  const added = (await editorState()).leaves.find((l) => !had.has(l.id));
  expect([added.text, added.fontFamily]).toEqual(["Text", "Space Mono"]);
  await closeEditor(window);
});

test("after a restart the template is still there, and renaming keeps its id", async () => {
  const [before] = await templates();
  await collectCoverage(app); // the restart path bypasses closeApp
  await app.close();
  ({ app, window, mcpPort } = await launchApp({ testName: "frame-user-templates", reuseUserDataDir: userDataDir, keepCatalog: true }));
  await expect(galleryCards(window).first()).toBeVisible({ timeout: 15_000 });
  expect((await templates()).map((t) => t.id)).toEqual([before.id]);

  await openFrameOn(PORTRAIT);
  // Rename is in the template's "⋯" menu, always shown under it.
  await window.locator(`[data-frame-template-more="${before.id}"]`).first().click();
  await window.getByRole("menuitem", { name: "Rename", exact: true }).click();
  const name = window.locator("[data-frame-template-name] input");
  await name.fill("Bar, renamed");
  await name.press("Enter");
  await expect.poll(async () => (await templates()).map((t) => [t.id, t.name])).toEqual([[before.id, "Bar, renamed"]]);
});

test("on a portrait photo from another camera the template is re-resolved and saved at full size", async () => {
  const [tpl] = await templates();
  await window.evaluate((id) => window.__afterframeTest.applyFramePreset(id), tpl.id);
  await expect.poll(async () => (await editorState()).leaves.map((l) => l.text)).toContain("CFV 100C/907X");
  const state = await editorState();
  expect(state.leaves.map((l) => l.text)).toContain(AUTHOR);
  expect(state.leaves.map((l) => l.text)).not.toContain("Canon EOS R6 Mark II");
  expect(state.board.size.pad.bottom).toBeCloseTo(tpl.canvas.pad.bottom, 6);

  // Saved at the photo's own size, the bar added below it.
  const outPath = path.join(tmp, "portrait-framed.jpg");
  await window.evaluate(async (p) => { await window.__afterframeTest.saveAs(p); }, outPath);
  const meta = await sharp(outPath).metadata();
  expect(meta.width).toBe(2064);
  expect(meta.height).toBe(Math.round(2400 + tpl.canvas.pad.bottom * 2064));
  // The band below the photo is the template's white.
  const { data, info } = await sharp(outPath).raw().toBuffer({ resolveWithObject: true });
  const idx = ((info.height - 6) * info.width + Math.floor(info.width / 2)) * info.channels;
  expect(data[idx]).toBeGreaterThan(230);
  await closeEditor(window);
});

test("an agent sees the user template and can apply it", async () => {
  const tool = async (name, args) => JSON.parse((await mcpCall(mcpPort, "tools/call", { name, arguments: args })).content[0].text);
  const [tpl] = await templates();
  const caps = await tool("get_editor_capabilities", {});
  expect(caps.frame_templates[0]).toMatchObject({ id: tpl.id, name: tpl.name, user: true });

  const portrait = await rowFor(PORTRAIT);
  const out = await tool("apply_frame", { asset_ids: [portrait.asset_id], template: tpl.id });
  const [result] = out.results;
  expect(result.error).toBeUndefined();
  expect(result.width).toBe(2064);
  expect(result.height).toBe(Math.round(2400 + tpl.canvas.pad.bottom * 2064));
});

test("deleting it in Settings removes it everywhere", async () => {
  const [tpl] = await templates();
  await window.keyboard.press("ControlOrMeta+,");
  await window.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "Watermark" }).click();
  const row = window.locator(`[data-settings-frame-template="${tpl.id}"]`);
  await expect(row).toContainText("Bar, renamed");
  await row.getByTitle("Delete").click();
  await window.getByRole("button", { name: "Delete", exact: true }).last().click();
  await expect.poll(async () => (await templates()).length).toBe(0);
  await expect(row).toHaveCount(0);
});

// A hard shadow, no blur, straight down from a square sticker in the margin:
// how tall it is against the sticker is read off the saved file. It and the
// text's glow are the sizes the layers have in the editor, on either photo.
test("a glow and a sticker's shadow keep their proportions on a photo of another size", async () => {
  // One of the sticker library's: a template keeps no other picture that is not a logo.
  const png = await sharp({ create: { width: 64, height: 64, channels: 4, background: "#ff0000" } }).png().toBuffer();
  const { path: stickerPath } = await window.evaluate((bytes) => window.mediaWorkspace.stickerSave({ bytes: new Uint8Array(bytes), name: "Red square" }), [...png]);
  // Settings is still open.
  await window.keyboard.press("Escape");
  await expect(window.locator("[data-settings-overlay]")).toHaveCount(0);
  // 2400×1600: the sticker 0.15 of the short side, 240 px, its shadow 144/1920 of it, 120 px.
  await openFrameOn(LANDSCAPE);
  await window.evaluate(() => window.__afterframeTest.setPad({ top: 0.1, right: 0.1, bottom: 0.6, left: 0.1 }));
  const shared = { opacity: 100, rotation: 0 };
  await putLayers(window, [
    { ...shared, id: "glow-text", type: "text", text: "Glow", fontFamily: "Inter", fontSize: 150, fontWeight: 600, align: "center", fillMode: "solid", fillColor: "#202020", fillOpacity: 100, bgMode: "none", strokeEnabled: false, strokeWidth: 0, shadow: false, shadowX: 0, shadowY: 0, shadowBlur: 0, glow: true, glowColor: "#00a000", glowOpacity: 100, glowBlur: 72, glowIntensity: 1, at: await atPhoto(window, 0.25, 1.3) },
    { ...shared, id: "shadow-sticker", type: "image", src: stickerPath, natural: { w: 64, h: 64 }, height: 0.15, shadow: true, shadowColor: "#0000ff", shadowOpacity: 100, shadowX: 0, shadowY: 144, shadowBlur: 0, glow: false, glowBlur: 36, outlineWidth: 0, at: await atPhoto(window, 0.5, 1.3) },
  ]);
  // Its hit box, and the layer canvas has drawn it (R5's C4).
  await expect(window.locator('[data-editor-layer-wrapper="shadow-sticker"] > div').first()).toBeVisible();
  await expect.poll(() => window.evaluate(() => window.__afterframeTest.getLayerCanvas()?.nodes.some((node) => node.id === "shadow-sticker" && node.drawn) ?? false)).toBe(true);

  // The red and the blue down the sticker's middle column, in px.
  const column = async (file) => {
    const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    let red = 0, blue = 0;
    for (let y = 0; y < info.height; y++) {
      const i = (y * info.width + Math.floor(info.width / 2)) * info.channels;
      if (data[i] > 200 && data[i + 1] < 60 && data[i + 2] < 60) red++;
      if (data[i] < 60 && data[i + 1] < 60 && data[i + 2] > 200) blue++;
    }
    return { red, blue };
  };
  const savedColumn = async (name) => {
    const file = path.join(tmp, name);
    await window.evaluate((p) => window.__afterframeTest.saveAs(p), file);
    return column(file);
  };
  const here = await savedColumn("shadow-landscape.png");
  expect(here.red).toBeGreaterThan(236);
  expect(here.red).toBeLessThan(244);
  expect(here.blue / here.red).toBeCloseTo(0.5, 1);

  await saveAsTemplate("Glowing");
  await expect.poll(async () => (await templates()).map((t) => t.name)).toEqual(["Glowing"]);
  const [tpl] = await templates();
  await closeEditor(window);

  // 2064×2400: the short side is 2064 px, not 1600.
  await openFrameOn(PORTRAIT);
  await window.evaluate((id) => window.__afterframeTest.applyFramePreset(id), tpl.id);
  const layerOf = async (type) => (await editorState()).leaves.find((l) => l.type === type);
  await expect.poll(async () => (await layerOf("text"))?.text).toBe("Glow");
  const text = await layerOf("text");
  expect(text.glow).toBe(true);
  // 150/1920 of a short side of 1600 px is 125 px; here, of 2064 px, that is
  // 161.25 px, 150/1920 of the photo's width, which is the short side here.
  const { size, photo } = await window.evaluate(() => window.__afterframeTest.getLayout());
  expect(Math.abs(text.fontSize / photo.w - 150)).toBeLessThan(0.5);
  expect(text.glowBlur / text.fontSize).toBeCloseTo(72 / 150, 6);
  const sticker = await layerOf("image");
  // Against the width it is laid out at: its height is only what the template says.
  expect(sticker.shadowY / (sticker.box.w * size.w * 1920)).toBeCloseTo(0.5, 6);
  const there = await savedColumn("shadow-portrait.png");
  expect(there.red).toBeGreaterThan(here.red * (2064 / 1600) - 4);
  expect(there.red).toBeLessThan(here.red * (2064 / 1600) + 4);
  expect(there.blue / there.red).toBeCloseTo(0.5, 1);

  // The agent's apply_frame draws it as the editor does.
  const portrait = await rowFor(PORTRAIT);
  const out = JSON.parse((await mcpCall(mcpPort, "tools/call", { name: "apply_frame", arguments: { asset_ids: [portrait.asset_id], template: tpl.id } })).content[0].text);
  expect(out.results[0].error).toBeUndefined();
  const drawn = await column(out.results[0].path);
  expect(drawn.red).toBeGreaterThan(there.red - 4);
  expect(drawn.red).toBeLessThan(there.red + 4);
  expect(drawn.blue / drawn.red).toBeCloseTo(0.5, 1);
});

// A template keeps what is seen: bar-id made black has light words, and so does the
// template saved of it, wherever it is put on, by the panel and by an agent alike.
// `lightWords`: of a framed portrait (B0016108, 2064×2400, a bar under it), the light and
// the dark pixels in the bar's left part, where bar-id has its words (its logo is at the
// right end).
async function lightWords(file) {
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let light = 0, dark = 0;
  for (let y = 2400 + 4; y < info.height - 4; y++) {
    for (let x = 0; x < Math.floor(info.width * 0.45); x++) {
      const i = (y * info.width + x) * info.channels;
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      if (Math.min(r, g, b) > 200) light++;
      if (Math.max(r, g, b) < 40) dark++;
    }
  }
  return { light, dark };
}

test("a template saved on a black ground gives light text where it is put on, in the editor and by apply_frame", async () => {
  await closeEditor(window);
  await openFrameOn(LANDSCAPE);
  await window.evaluate(() => window.__afterframeTest.applyFramePreset("bar-id"));
  const modelColor = async () => (await editorState()).leaves.find((l) => l.text === "Canon EOS R6 Mark II")?.fillColor ?? null;
  await expect.poll(modelColor).toBe("#1a1a1a");
  await window.locator('[data-bg-color="#000000"]').click();
  await expect.poll(async () => (await editorState()).board.fill?.color).toBe("#000000");
  await expect.poll(modelColor).toBe("#f4f4f4");

  await saveAsTemplate("On black");
  await expect.poll(async () => (await templates()).map((t) => t.name)).toContain("On black");
  const tpl = (await templates()).find((t) => t.name === "On black");
  // Kept as it is drawn: on black, the model's line in the light it has there.
  expect(tpl.canvas.bg).toMatchObject({ color: "#000000" });
  expect(tpl.layers.find((l) => l.tokenSource?.content === "{camera_model}").fillColor).toBe("#f4f4f4");
  await closeEditor(window);

  // From the frame's panel, on another photo, the words read on black, on the stage and in
  // the file. The editor colours a user template's words by what is behind them, so this
  // would pass with dark ones saved too: what was saved is checked in the template above.
  await openFrameOn(PORTRAIT);
  const cell = window.locator(`[data-frame-template="${tpl.id}"] > button`).first();
  await expect(cell).toBeVisible();
  await cell.click();
  await expect.poll(async () => (await editorState()).leaves.find((l) => l.text === "CFV 100C/907X")?.fillColor ?? null).toBe("#f4f4f4");
  // A JPEG at the editor's quality, as apply_frame saves.
  const framed = path.join(tmp, "on-black.jpg");
  await window.evaluate((p) => window.__afterframeTest.saveAs(p), framed);
  const saved = await lightWords(framed);
  expect(saved.light).toBeGreaterThan(200);
  expect(saved.dark).toBeGreaterThan(saved.light);

  // Drawn by an agent's apply_frame as the editor draws it: the same file.
  const portrait = await rowFor(PORTRAIT);
  const out = JSON.parse((await mcpCall(mcpPort, "tools/call", { name: "apply_frame", arguments: { asset_ids: [portrait.asset_id], template: tpl.id } })).content[0].text);
  expect(out.results[0].error).toBeUndefined();
  const drawn = await lightWords(out.results[0].path);
  expect(drawn.light).toBeGreaterThan(200);
  expect(drawn.dark).toBeGreaterThan(drawn.light);
  const [editor, agent] = [await readRaw(framed), await readRaw(out.results[0].path)];
  expect([agent.width, agent.height]).toEqual([editor.width, editor.height]);
  expect(difference(editor, agent).mean, "the mean difference, in levels").toBeLessThan(1);
  await closeEditor(window);
});

// Windows refuses to rename a new file over one that something has open, if only for a moment:
// an antivirus, or the app itself reading the list. The template was not saved then, and the
// app said so. Refused here on every system, twice.
test("a template is saved also where the file of them is held open for a moment", async () => {
  if (!(await window.evaluate(() => window.__afterframeTest.getEditorOpen()))) await openFrameOn(LANDSCAPE);
  await window.evaluate(() => window.__afterframeTest.applyFramePreset("bar-id"));
  await expect.poll(async () => (await editorState()).leaves.map((l) => l.text)).toContain("Canon EOS R6 Mark II");
  await app.evaluate(() => {
    const files = process.getBuiltinModule("node:fs").promises;
    const { rename } = files;
    globalThis.refused = 0;
    files.rename = async (from, to) => {
      if (/frame-templates\.json$/.test(String(to)) && globalThis.refused < 2) {
        globalThis.refused += 1;
        throw Object.assign(new Error("EPERM: operation not permitted, rename"), { code: "EPERM" });
      }
      return rename(from, to);
    };
    globalThis.renameAsBefore = () => { files.rename = rename; };
  });
  try {
    await saveAsTemplate("Held open");
    const file = path.join(userDataDir, "afterframe", "frame-templates.json");
    const written = () => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf-8")).templates.map((t) => t.name) : []);
    await expect.poll(written).toContain("Held open");
    expect(await app.evaluate(() => globalThis.refused)).toBe(2);
    expect((await templates()).map((t) => t.name)).toContain("Held open");
  } finally {
    await app.evaluate(() => globalThis.renameAsBefore());
  }
  await closeEditor(window);
});

// The inner border is part of the look: in a user template, on another photo, and in a preset
// under the corners and the shadow an agent asks for.
test("a template saved with an inner border has it on another photo, in the editor and by apply_frame", async () => {
  if (await window.evaluate(() => window.__afterframeTest.getEditorOpen())) await closeEditor(window);
  await openFrameOn(LANDSCAPE);
  await window.evaluate(() => window.__afterframeTest.applyFramePreset("bar-inner-gold"));
  await expect.poll(async () => (await editorState()).photo.style?.innerBorderWidth).toBe(18);
  await openTool(window, "photo"); // its widths are the photo's, a side each
  const width = (side) => window.locator(`[data-frame-inner-border] [title="${side}"] input`);
  for (const [side, value] of [["Top", "0"], ["Right", "0"], ["Bottom", "18"], ["Left", "0"]]) await expect(width(side)).toHaveValue(value);
  await width("Bottom").fill("60");
  await width("Bottom").press("Enter");
  const line = { innerBorderWidths: { top: 0, right: 0, bottom: 60, left: 0 }, innerBorderColor: "#f5d45b" };
  await expect.poll(async () => (await editorState()).photo.style).toEqual({ radius: 0, shadow: 0, ...line });

  await openTool(window, "frame");
  await saveAsTemplate("Gold line");
  await expect.poll(async () => (await templates()).map((t) => t.name)).toContain("Gold line");
  const tpl = (await templates()).find((t) => t.name === "Gold line");
  expect(tpl.canvas.photo).toEqual({ radius: 0, shadow: 0, ...line });
  // Its name is under its thumbnail, as every user template's is.
  await expect(window.locator(`[data-frame-template="${tpl.id}"]`).first()).toContainText("Gold line");
  await closeEditor(window);

  // 3% of a short edge of 2064 px, under a photo 2400 px tall: 62 px of gold, down the middle.
  const gold = async (file) => {
    const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const at = (x, y) => [0, 1, 2].map((c) => data[(y * info.width + x) * info.channels + c]);
    // Yellow, not the gold itself: the agent's file is a JPEG, whose colours run over an edge.
    const isGold = (x, y) => { const [r, , b] = at(x, y); return r > 120 && r - b > 80; };
    let rows = 0;
    for (let y = 2400; y < info.height; y++) if (isGold(Math.floor(info.width / 2), y)) rows++;
    return { rows, width: info.width, corner: isGold(1, 2402) };
  };
  await openFrameOn(PORTRAIT);
  await window.evaluate((id) => window.__afterframeTest.applyFramePreset(id), tpl.id);
  await expect.poll(async () => (await editorState()).photo.style).toEqual({ radius: 0, shadow: 0, ...line });
  const saved = path.join(tmp, "gold-line.png");
  await window.evaluate((p) => window.__afterframeTest.saveAs(p), saved);
  const inEditor = await gold(saved);
  expect(inEditor).toMatchObject({ width: 2064, corner: true });
  expect(Math.abs(inEditor.rows - 62)).toBeLessThanOrEqual(1);
  await closeEditor(window);

  const portrait = await rowFor(PORTRAIT);
  const applied = async (args) => {
    const { results: [result] } = JSON.parse((await mcpCall(mcpPort, "tools/call", { name: "apply_frame", arguments: { asset_ids: [portrait.asset_id], ...args } })).content[0].text);
    expect(result.error).toBeUndefined();
    return gold(result.path);
  };
  const byAgent = await applied({ template: tpl.id });
  expect(byAgent.corner).toBe(true);
  expect(Math.abs(byAgent.rows - 62)).toBeLessThanOrEqual(1);
  // The preset's own is 0.9% of the short edge, and stays under round corners and a shadow:
  // it then no longer reaches the corner. (One of the user's templates takes no options.)
  const rounded = await applied({ template: "bar-inner-gold", photo_corner: 50, photo_shadow: 30 });
  expect(rounded.corner).toBe(false);
  expect(Math.abs(rounded.rows - 18.6)).toBeLessThanOrEqual(1);
});
