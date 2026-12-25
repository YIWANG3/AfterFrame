// Text layers by hand: the on-canvas gestures (drag, resize and rotate
// handles, inline edit), the controls of a text's panel (font dropdown, stroke/shadow
// switches, align bar) and a text's rows in the layers panel. 19-editor-layers drives the
// stack through the backdoor; TextCanvas's pointer handlers and most of
// those controls had never run under e2e (coverage report B5). A shown layer's x/y
// are fractions of outputRect (viewport space), the photo or what a crop leaves
// of it; the viewport's bounding box maps them to page coordinates for
// Playwright's mouse.

const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, waitForEditor, expectSoundDocument, openTool } = require("./helpers/app");
const { ensureFixture } = require("./fixtures/make-fixture");

let ctx;
const state = () => ctx.window.evaluate(() => window.__afterframeTest.getState());
const layerById = async (id) => (await state()).layers.find((l) => l.id === id);
const addLayer = async (text) => {
  const before = (await state()).leaves.length;
  const added = await ctx.window.evaluate((t) => window.__afterframeTest.addTextLayer(t), text);
  await expect.poll(async () => (await state()).leaves.length).toBe(before + 1);
  return added.id;
};
const wrapper = (id) => ctx.window.locator(`[data-editor-layer-wrapper="${id}"]`);
// Every test starts from "one text layer, selected": a failed test restarts
// the worker with a fresh app, so nothing may rely on an earlier test's layer.
async function ensureLayer(text = "Alpha") {
  const existing = (await state()).leaves.find((l) => l.type === "text");
  const id = existing ? existing.id : await addLayer(text);
  await ctx.window.evaluate((x) => window.__afterframeTest.selectLayers([x]), id);
  await expect.poll(async () => (await state()).selectedIds).toEqual([id]);
  return id;
}

async function pageCentre(id) {
  const s = await state();
  const box = await ctx.window.locator("[data-editor-viewport='true']").boundingBox();
  const d = s.displayLayers.find((l) => l.id === id);
  return { x: box.x + s.outputRect.x + d.x * s.outputRect.width, y: box.y + s.outputRect.y + d.y * s.outputRect.height, s, box };
}

// The layers panel open for what is done in its rows, and collapsed again: the rest of
// the spec runs with it collapsed, as the stage was measured, in one app.
const panelRow = (id) => ctx.window.locator(`[data-testid="layers-panel"] [data-layer-row="${id}"]`);
async function withLayersPanel(run) {
  await ctx.window.evaluate(() => window.__afterframeTest.setLayersPanel(true));
  try {
    await expect(ctx.window.locator('[data-testid="layers-panel"] [data-layer-row]').first()).toBeVisible();
    await run();
  } finally {
    await ctx.window.evaluate(() => window.__afterframeTest.setLayersPanel(false));
  }
}

async function drag(from, to, steps = 12) {
  await ctx.window.mouse.move(from.x, from.y);
  await ctx.window.mouse.down();
  await ctx.window.mouse.move(to.x, to.y, { steps });
  await ctx.window.mouse.up();
}

test.beforeAll(async () => {
  const fixturePath = await ensureFixture();
  ctx = await launchApp({ testName: "text-layers" });
  await ctx.window.evaluate((p) => window.__afterframeTest.openEditor(p), fixturePath);
  await expect(ctx.window.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 15_000 });
  await waitForEditor(ctx.window, { preview: true });
  await openTool(ctx.window, "inspect");
});

test.afterEach(() => expectSoundDocument(ctx.window));

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
});

test("dragging a layer moves it and lands as one undo step", async () => {
  const id = await addLayer("Alpha");
  const before = await pageCentre(id);
  // Well clear of the 6 px snap targets at the canvas thirds/edges.
  await drag(before, { x: before.x + 90, y: before.y + 60 });
  const after = await pageCentre(id);
  expect(after.x - before.x).toBeGreaterThan(80);
  expect(after.y - before.y).toBeGreaterThan(50);
  expect(after.s.historyLength).toBe(before.s.historyLength + 1);
  expect(after.s.selectedIds).toEqual([id]);
});

test("what an undo took back in the middle of a drag stays taken back", async () => {
  const { window } = ctx;
  const rendered = () => window.evaluate(() => window.__afterframeTest.waitForRender());
  const dragged = await addLayer("Dragged");
  await rendered();
  const start = await pageCentre(dragged);
  await drag(start, { x: start.x - 90, y: start.y + 60 });
  const other = await addLayer("Other");
  await rendered();
  const before = await layerById(other);
  const at = await pageCentre(other);
  await drag(at, { x: at.x + 90, y: at.y - 60 });
  await rendered();
  expect((await layerById(other)).x).toBeGreaterThan(before.x + 0.02);

  const from = await pageCentre(dragged);
  await window.mouse.move(from.x, from.y);
  await window.mouse.down();
  await window.mouse.move(from.x + 20, from.y + 15, { steps: 3 });
  await window.keyboard.press("ControlOrMeta+z"); // the other one's drag
  await expect.poll(async () => (await layerById(other)).x).toBe(before.x);
  await window.mouse.move(from.x + 45, from.y + 30, { steps: 3 });
  await window.mouse.up();
  await rendered();
  expect(await layerById(other)).toMatchObject({ x: before.x, y: before.y });
  expect((await pageCentre(dragged)).x - from.x).toBeGreaterThan(25); // and the drag went on

  for (const id of [dragged, other]) {
    await window.evaluate((x) => window.__afterframeTest.deleteLayer(x), id);
    await expect.poll(() => layerById(id)).toBeUndefined();
  }
});

test("resize and rotate handles change font size and rotation", async () => {
  const id = await ensureLayer();
  const box = await wrapper(id).locator("div").first().boundingBox();
  const before = await layerById(id);
  const history0 = (await state()).historyLength;
  // Bottom-right resize handle sits 8 px outside the text box corner; pull
  // it away from the centre → the layer grows. By a share of the box here and below, which
  // is as large as the stage leaves the photo.
  const corner = { x: box.x + box.width + 8, y: box.y + box.height + 8 };
  await drag(corner, { x: corner.x + box.width * 0.5, y: corner.y + box.height * 0.5 });
  const grown = await layerById(id);
  expect(grown.fontSize).toBeGreaterThan(before.fontSize * 1.2);

  // Rotate handle: 36 px above the top edge, centred. A short sideways pull, to 30° about
  // the text's middle, stays away from the 0° / 90° snaps (±3°).
  const box2 = await wrapper(id).locator("div").first().boundingBox();
  const knob = { x: box2.x + box2.width / 2, y: box2.y - 8 - 28 };
  const reach = box2.y + box2.height / 2 - knob.y;
  await drag(knob, { x: knob.x + reach * 0.5, y: knob.y + reach * (1 - Math.cos(Math.PI / 6)) });
  const turned = await layerById(id);
  expect(Math.abs(turned.rotation)).toBeGreaterThan(5);
  expect(Math.abs(turned.rotation)).toBeLessThan(85);
  expect((await state()).historyLength).toBe(history0 + 2); // resize + rotate, one step each
});

test("double-click edits the text inline", async () => {
  const id = await ensureLayer();
  const layer = { id };
  await wrapper(id).locator("div").first().dblclick();
  const editor = ctx.window.locator("[contenteditable]");
  await expect(editor).toBeVisible();
  await ctx.window.keyboard.press("Meta+a");
  await ctx.window.keyboard.type("Edited");
  await ctx.window.keyboard.press("Meta+Enter"); // Escape cancels; Cmd+Enter commits
  await expect.poll(async () => (await layerById(layer.id)).text).toBe("Edited");
  await withLayersPanel(() => expect(panelRow(layer.id)).toContainText("Edited"));
});

test("a size scrubbed while the text is being edited inline stays when the edit ends", async () => {
  const id = await ensureLayer();
  await wrapper(id).locator("div").first().dblclick();
  const editor = ctx.window.locator("[contenteditable]");
  await expect(editor).toBeVisible();
  await editor.selectText();
  await ctx.window.keyboard.type("Typed");
  await expect(editor).toHaveText("Typed");

  const { fontSize } = await layerById(id);
  const size = numberField("Font"); // a drag on it leaves the focus where it is
  // Scrolls it clear of the panel's foot, which lies over the end of the list in a low window.
  await size.hover();
  const box = await size.boundingBox();
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await drag(from, { x: from.x - 20, y: from.y });
  await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());
  const scrubbed = (await layerById(id)).fontSize;
  expect(scrubbed).toBeLessThan(fontSize - 10);
  await expect(editor).toBeFocused();

  await ctx.window.keyboard.press("Meta+Enter");
  await expect(editor).toHaveCount(0);
  await expect.poll(async () => (await layerById(id)).text).toBe("Typed");
  expect((await layerById(id)).fontSize).toBe(scrubbed);
});

test("words typed in one text are kept, a step of their own, as another is double-clicked, dragged or clicked, what an IME composes too", async () => {
  const { window } = ctx;
  const rendered = () => window.evaluate(() => window.__afterframeTest.waitForRender());
  const editor = (id) => wrapper(id).locator("[contenteditable]");
  const said = async () => { await rendered(); const { leaves: layers } = await state(); return layers.map(({ text }) => text); };
  // All of its words are selected as it is double-clicked: what is typed takes their place.
  const typeIn = async (id) => {
    await rendered();
    await wrapper(id).locator("div").first().dblclick();
    await expect(editor(id)).toBeFocused();
  };
  const steps = async () => (await state()).historyIndex;
  await setLayers([textLayer("one", { x: 0.3 }), textLayer("two", { x: 0.7 })]);
  const at = await steps();

  await typeIn("one");
  await window.keyboard.type("Typed");
  await typeIn("two");
  await expect(window.locator("[contenteditable]")).toHaveCount(1);
  expect([await said(), await steps()]).toEqual([["Typed", "two"], at + 1]);
  // Escape leaves the second one's words, and has nothing of the first's to take back.
  await window.keyboard.type("Not this");
  await window.keyboard.press("Escape");
  await expect(window.locator("[contenteditable]")).toHaveCount(0);
  expect([await said(), await steps()]).toEqual([["Typed", "two"], at + 1]);

  await typeIn("one");
  const cdp = await window.context().newCDPSession(window);
  try {
    await cdp.send("Input.imeSetComposition", { text: "nihao", selectionStart: 5, selectionEnd: 5 });
  } finally {
    await cdp.detach();
  }
  await expect(editor("one")).toHaveText("nihao");
  const from = await pageCentre("two");
  await drag(from, { x: from.x - 40, y: from.y + 50 });
  expect([await said(), await steps()]).toEqual([["nihao", "two"], at + 3]);
  expect((await pageCentre("two")).y).toBeGreaterThan(from.y + 40);
  await window.keyboard.press("ControlOrMeta+z");
  await window.keyboard.press("ControlOrMeta+z");
  expect([await said(), await steps()]).toEqual([["Typed", "two"], at + 1]);

  // All of them taken out, as by a click beside it; the keys are the one's clicked from then on.
  await typeIn("one");
  await window.keyboard.press("Backspace");
  await wrapper("two").locator("div").first().click();
  expect([await said(), (await state()).selectedIds]).toEqual([["", "two"], ["two"]]);
  await window.keyboard.press("Backspace");
  await expect.poll(said).toEqual([""]);
});

test("a text's rows in the layers panel select, reorder by drag and delete", async () => {
  const first = await ensureLayer();
  const second = await addLayer("Bravo");
  await withLayersPanel(async () => {
    await panelRow(second).click();
    await expect.poll(async () => (await state()).selectedIds).toEqual([second]);
    await panelRow(first).click();
    await expect.poll(async () => (await state()).selectedIds).toEqual([first]);

    // HTML5 drag, dispatched by hand: the panel decides the insertion side from
    // the dragover position it saw last (state), so a single synthetic drop
    // would land before that state exists. The rows are in reverse stack order:
    // dropping on the LOWER half of the row that is displayed below moves the
    // dragged layer under it in the stack (index 0).
    const src = panelRow(second);
    const dst = panelRow(first);
    const dstBox = await dst.boundingBox();
    const dt = await ctx.window.evaluateHandle(() => new DataTransfer());
    await src.dispatchEvent("dragstart", { dataTransfer: dt });
    for (let i = 0; i < 2; i += 1) {
      await dst.dispatchEvent("dragover", { dataTransfer: dt, clientX: dstBox.x + 30, clientY: dstBox.y + dstBox.height - 3 });
      // The drop target's state from this dragover is rendered before the next one.
      await ctx.window.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
    }
    await dst.dispatchEvent("drop", { dataTransfer: dt, clientX: dstBox.x + 30, clientY: dstBox.y + dstBox.height - 3 });
    await src.dispatchEvent("dragend", { dataTransfer: dt });
    await expect.poll(async () => (await state()).leaves.map((l) => l.id)).toEqual([second, first]);

    // Its row clicked, and Delete: a row has no delete button of its own.
    await panelRow(second).click();
    await expect.poll(async () => (await state()).selectedIds).toEqual([second]);
    await ctx.window.keyboard.press("Delete");
    await expect.poll(async () => (await state()).leaves.map((l) => l.id)).toEqual([first]);
  });
});

test("shift-click builds a multi-selection and the align bar centres it", async () => {
  const first = await ensureLayer();
  const second = await addLayer("Charlie");
  // Apart, or the second click would land on what the first one picked.
  await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());
  const added = await pageCentre(second);
  await drag(added, { x: added.x - 90, y: added.y - 60 });
  const a = await pageCentre(first);
  await ctx.window.mouse.click(a.x, a.y);
  // page.mouse.click has no modifiers option — hold Shift on the keyboard.
  const b = await pageCentre(second);
  await ctx.window.keyboard.down("Shift");
  await ctx.window.mouse.click(b.x, b.y);
  await ctx.window.keyboard.up("Shift");
  await expect.poll(async () => (await state()).selectedIds.length).toBe(2);
  await expect(ctx.window.getByTitle("Center H", { exact: true })).toBeVisible();
  await ctx.window.getByTitle("Center H", { exact: true }).click();
  await expect.poll(async () => {
    const s = await state();
    const xs = s.layers.filter((l) => [first, second].includes(l.id)).map((l) => l.x);
    return Math.abs(xs[0] - xs[1]);
  }).toBeLessThan(0.001);
  await ctx.window.evaluate((id) => window.__afterframeTest.deleteLayer(id), second);
  await expect.poll(async () => (await state()).leaves.length).toBe(1);
});

test("the font dropdown filters and applies with Enter", async () => {
  const layer = { id: await ensureLayer() };
  await ctx.window.getByTestId("font-select").click();
  const search = ctx.window.getByPlaceholder("Search fonts…");
  await expect(search).toBeVisible();
  // Bundled families are always listed; the query must match exactly one
  // (system fonts join the list — "Space" alone also hits "…Monospace"),
  // because ArrowDown steps to the entry AFTER the current one.
  await search.fill("Space Mono");
  await search.press("ArrowDown"); // arrow keys preview the highlighted family live
  await search.press("Enter"); // Enter commits the highlighted one and closes
  await expect.poll(async () => (await layerById(layer.id)).fontFamily).toBe("Space Mono");
  await expect(search).toHaveCount(0);
});

test("a press on another text closes the font dropdown: the font looked at stays with the first, Escape is the canvas's", async () => {
  const first = await ensureLayer();
  const other = await addLayer("Other");
  await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());
  const at = await pageCentre(other);
  await drag(at, { x: at.x + 90, y: at.y + 120 });
  await ctx.window.evaluate((x) => window.__afterframeTest.selectLayers([x]), first);
  const { fontFamily } = await layerById(other);
  const search = ctx.window.getByPlaceholder("Search fonts…");
  await ctx.window.getByTestId("font-select").click();
  await search.fill("Playfair");
  await search.press("ArrowDown");
  await expect.poll(async () => (await layerById(first)).fontFamily).toContain("Playfair");
  const looked = (await layerById(first)).fontFamily;
  await wrapper(other).locator("div").first().click();
  await expect(search).toHaveCount(0);
  await expect.poll(async () => (await state()).selectedIds).toEqual([other]);
  await ctx.window.keyboard.press("Escape");
  await expect.poll(async () => (await state()).selectedIds).toEqual([]);
  expect(await Promise.all([first, other].map(async (id) => (await layerById(id)).fontFamily))).toEqual([looked, fontFamily]);
  expect(await ctx.window.evaluate(() => window.__afterframeTest.getEditorOpen())).toBe(true);

  // Escape in the list goes back to the font there was.
  await ctx.window.evaluate((x) => window.__afterframeTest.selectLayers([x]), other);
  await ctx.window.getByTestId("font-select").click();
  await search.fill("Playfair");
  await search.press("ArrowDown");
  await expect.poll(async () => (await layerById(other)).fontFamily).toContain("Playfair");
  await search.press("Escape");
  await expect(search).toHaveCount(0);
  await expect.poll(async () => (await layerById(other)).fontFamily).toBe(fontFamily);
  expect((await state()).selectedIds).toEqual([other]);

  // And it is of that text alone: closed once another is selected with no press, from the keyboard.
  await ctx.window.getByTestId("font-select").click();
  await search.fill("Playfair");
  await search.press("ArrowDown");
  await expect.poll(async () => (await layerById(other)).fontFamily).toContain("Playfair");
  await ctx.window.evaluate((x) => window.__afterframeTest.selectLayers([x]), first);
  await expect(search).toHaveCount(0);
  await ctx.window.keyboard.press("Escape");
  await expect.poll(async () => (await state()).selectedIds).toEqual([]);
  expect((await layerById(first)).fontFamily).toBe(looked);

  await ctx.window.evaluate((x) => window.__afterframeTest.deleteLayer(x), other);
  await expect.poll(() => layerById(other)).toBeUndefined();
});

test("stroke and shadow switches enable their fields; typed values apply", async () => {
  const layer = { id: await ensureLayer() };
  const stroke = ctx.window.locator('[data-editor-section="Stroke"]');
  await stroke.locator("button").first().click(); // the Switch
  await expect.poll(async () => (await layerById(layer.id)).strokeEnabled).toBe(true);
  const width = stroke.locator('input[type="number"]').first();
  await width.fill("6");
  await width.press("Enter");
  await expect.poll(async () => (await layerById(layer.id)).strokeWidth).toBe(6);

  const shadow = ctx.window.locator('[data-editor-section="Shadow"]');
  await shadow.locator("button").first().click();
  await expect.poll(async () => (await layerById(layer.id)).shadow).toBe(true);
  const x = shadow.locator('input[type="number"]').first();
  await x.fill("12");
  await x.press("Enter");
  await expect.poll(async () => (await layerById(layer.id)).shadowX).toBe(12);
});

// In a crop with margins the panel shows every size and place against the
// output, not as it is stored, and the conversion there and back is off in the
// last bit. Looking at a value (a click into its field, a double click into
// the text) used to write that back, the two decimals shown included: the
// value drifted, the undo history grew a step and the redo was cut off.
// Each test makes its own crop (see ensureLayer above).

const SQUARE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

async function cropWithMargins(width, margin) {
  await ctx.window.evaluate(() => window.__afterframeTest.setPad({}));
  await openTool(ctx.window, "crop");
  await ctx.window.evaluate(() => window.__afterframeTest.setAspect("free")); // the whole photo again
  await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());
  // The box stays centred, its right edge where the pointer is.
  const box = await ctx.window.locator("[data-editor-viewport='true']").boundingBox();
  const { cropRectRendered: r, imageRect } = await state();
  const y = box.y + r.y + r.height / 2;
  await drag({ x: box.x + r.x + r.width - 12, y }, { x: box.x + r.x + r.width / 2 + (imageRect.width * width) / 2, y });
  await expect.poll(async () => {
    const s = await state();
    return Math.abs(s.cropRectRendered.width / s.imageRect.width - width);
  }, { timeout: 5_000 }).toBeLessThan(0.01);
  await ctx.window.evaluate((m) => window.__afterframeTest.setPad({ top: m, right: m, bottom: m, left: m }), margin);
  await expect.poll(async () => (await state()).board.size.pad.left).toBe(margin);
  await openTool(ctx.window, "inspect");
  await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());
}

const textLayer = (id, patch) => ({
  id, type: "text", text: id, fontFamily: "Inter", fontSize: 70, fontWeight: 400, tracking: 0, lineHeight: 1.2, textCase: "none", align: "center",
  fillMode: "solid", fillColor: "#ffffff", fillOpacity: 100, opacity: 100, rotation: 0, zPosition: 1, bgMode: "none",
  strokeEnabled: false, strokeColor: "#000000", strokeWidth: 0,
  shadow: false, shadowColor: "#000000", shadowX: 0, shadowY: 2, shadowBlur: 8, shadowOpacity: 60,
  x: 0.3, y: 0.5, ...patch,
});

async function setLayers(layers) {
  await ctx.window.evaluate((ls) => window.__afterframeTest.setTestLayers(ls), layers);
  await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());
}

const numberField = (section) => ctx.window.locator(`[data-editor-section="${section}"] input[type="number"]`).first();
const sectionLabel = (section) => ctx.window.locator(`[data-editor-section="${section}"]`).getByText(section, { exact: true }).first();

// A click into the section's first number field, and one out of it again.
async function clickInAndOut(section) {
  const field = numberField(section);
  await field.click();
  await expect(field).toBeFocused();
  await sectionLabel(section).click();
  await expect(field).not.toBeFocused();
  await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());
}

// What looking at a value must leave alone, every decimal of the layers too.
async function editsSoFar() {
  const { layers, historyLength, historyIndex } = await state();
  return { layers, historyLength, historyIndex };
}

test("clicking into a text or a number field and out again changes nothing and keeps the redo", async () => {
  await cropWithMargins(0.6, 0.07);
  const layers = [
    { id: "wash", type: "overlay", mode: "solid", color: "#000000", opacity: 10, edge: "bottom", coverage: 1 },
    textLayer("one", { x: 0.21, y: 0.08, fontSize: 31 }),
    textLayer("two", { x: 0.37, y: 0.17, fontSize: 44, shadow: true, shadowX: 3, shadowY: 7 }),
    textLayer("three", { x: 0.19, y: 0.27, fontSize: 23, strokeEnabled: true, strokeWidth: 3 }),
    textLayer("four", { x: 0.41, y: 0.35, fontSize: 57, glow: true, glowBlur: 11 }),
    { id: "mark", type: "sticker", stickerPath: SQUARE, naturalWidth: 1, naturalHeight: 1, scale: 0.03, x: 0.11, y: 0.83, rotation: 0, opacity: 100, zPosition: 1, shadowX: 1, shadowY: 8, shadowBlur: 13 },
    textLayer("five", { x: 0.39, y: 0.8, fontSize: 37 }),
    // The one that is looked at. Its last line break is kept, too.
    textLayer("six", { text: "Harbour\n", x: 0.3, y: 0.55, fontSize: 70 }),
  ];
  expect(layers).toHaveLength(8);
  await setLayers(layers);
  await setLayers(layers.map((l) => (l.id === "one" ? { ...l, text: "later" } : l)));
  await ctx.window.evaluate(() => window.__afterframeTest.undo());
  await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());
  await ctx.window.evaluate(() => window.__afterframeTest.selectLayers(["six"]));
  await expect.poll(async () => (await state()).selectedIds).toEqual(["six"]);
  const before = await editsSoFar();
  expect(before.historyIndex).toBe(before.historyLength - 2); // one step to redo
  expect(before.layers.find((l) => l.id === "six").fontSize).toBe(70);

  // Into the text with a double click, out of it with a click on the photo.
  await wrapper("six").locator("div").first().dblclick();
  await expect(ctx.window.locator("[contenteditable]")).toBeVisible();
  const photo = ctx.window.locator("[data-editor-photo-pan-hotspot='true']");
  const photoBox = await photo.boundingBox();
  await photo.click({ position: { x: photoBox.width * 0.95, y: photoBox.height * 0.97 } });
  await expect(ctx.window.locator("[contenteditable]")).toHaveCount(0);
  await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());
  expect(await editsSoFar()).toEqual(before);

  await ctx.window.evaluate(() => window.__afterframeTest.selectLayers(["six"]));
  await expect.poll(async () => (await state()).selectedIds).toEqual(["six"]);
  await clickInAndOut("Font"); // its first number is the size
  expect(await editsSoFar()).toEqual(before);

  // A panel edit lands in the history a moment later; redo would land it first
  // and find nothing to redo.
  await ctx.window.evaluate(() => window.__afterframeTest.redo());
  await expect.poll(async () => (await layerById("one")).text).toBe("later");
  const after = await editsSoFar();
  expect(after.historyLength).toBe(before.historyLength);
  expect(after.historyIndex).toBe(before.historyLength - 1);
  expect(after.layers).toEqual(before.layers.map((l) => (l.id === "one" ? { ...l, text: "later" } : l)));

  // A real edit goes through the conversion: the field that was edited is the
  // only one that moves, every other field and layer keeps all its decimals.
  const size = numberField("Font");
  await size.fill("90");
  await size.press("Enter");
  await expect.poll(async () => (await layerById("six")).fontSize).not.toBe(70);
  const { layers: edited } = await state();
  const { fontSize } = edited.find((l) => l.id === "six");
  expect(edited).toEqual(after.layers.map((l) => (l.id === "six" ? { ...l, fontSize } : l)));
});

test("a stroke shown past its field's usual limit stays as it is until it is dragged", async () => {
  // A narrow crop: the output is about an eighth of the photo, so a stroke of
  // 8 is shown as about 64, over the field's usual limit of 50.
  await cropWithMargins(0.12, 0.02);
  await setLayers([textLayer("outlined", { x: 0.06, strokeEnabled: true, strokeWidth: 8 })]);
  await ctx.window.evaluate(() => window.__afterframeTest.selectLayers(["outlined"]));
  await expect.poll(async () => (await state()).selectedIds).toEqual(["outlined"]);
  const before = await editsSoFar();
  const width = numberField("Stroke");
  const shown = Number(await width.inputValue());
  expect(shown).toBeGreaterThan(57);

  await clickInAndOut("Stroke");
  expect(await editsSoFar()).toEqual(before);
  expect(Number(await width.inputValue())).toBe(shown);

  // 6 px to the left: six less, from where it was and not from 50.
  const box = await width.boundingBox();
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await drag(from, { x: from.x - 6, y: from.y });
  await expect.poll(async () => Math.abs(Number(await width.inputValue()) - (shown - 6))).toBeLessThanOrEqual(1);
  const { strokeWidth } = await layerById("outlined");
  expect(strokeWidth).toBeLessThan(8);
  expect(strokeWidth).toBeGreaterThan((8 * 50) / shown);
  // How many steps the drag makes is 19-editor-layers' business: on a slow
  // runner two moves can be further apart than the history waits.
  await expect.poll(async () => (await state()).historyLength).toBeGreaterThan(before.historyLength);
});

test("the slider takes a sticker shown past its usual range from where it is", async () => {
  // 0.4 of the photo's width is about 320 % of this output, over the usual 200.
  await cropWithMargins(0.12, 0.02);
  await setLayers([{ id: "mark", type: "sticker", stickerPath: SQUARE, naturalWidth: 1, naturalHeight: 1, scale: 0.4, x: 0.06, y: 0.5, rotation: 0, opacity: 100, zPosition: 1 }]);
  await ctx.window.evaluate(() => window.__afterframeTest.selectLayers(["mark"]));
  await expect.poll(async () => (await state()).selectedIds).toEqual(["mark"]);
  const slider = ctx.window.locator('[data-editor-section="Transform"] input[type="range"]').first();
  await slider.scrollIntoViewIfNeeded();
  const shown = Number(await slider.inputValue());
  expect(shown).toBeGreaterThan(260);

  // A quarter of the track to the left, in small moves: a quarter less. A
  // range that ends at 200 would start from there, one whose end came in with
  // the value would lose the pointer on the way.
  const box = await slider.boundingBox();
  const from = { x: box.x + box.width - 6, y: box.y + box.height / 2 }; // the thumb is 12 px
  const dx = (box.width - 12) / 4;
  await drag(from, { x: from.x - dx, y: from.y });
  await expect.poll(async () => Math.abs((await layerById("mark")).scale / 0.4 - 0.75)).toBeLessThan(0.05);
  expect(Number(await slider.inputValue()) / shown).toBeCloseTo((await layerById("mark")).scale / 0.4, 2);
});
