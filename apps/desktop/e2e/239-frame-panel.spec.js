// The frame's panel (inspect/FramePanel.jsx): its templates and the camera's logos in its Info.
//
// The templates are one row that scrolls sideways, what is on in sight; All opens the same ones
// in rows of three. What is under them stays where it is, whatever ratio the artboard is given.
//
// The camera's logos are side by side: another one pressed takes the place of the one in the
// frame, in the colour chosen for that. A colour chosen is the logo's in the file as well. One
// chosen for a template's logo goes with that template; a logo the user put in keeps its own under
// the next.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");
const {
  launchApp, closeApp, closeEditor, dismissToasts, expectSoundDocument, galleryCards, openEditorOn, openTool, panelOf,
} = require("./helpers/app");
const { isCameraLogo, leafOf, nodeIn } = require("./helpers/document");
const { crop, markCentroid, readRaw } = require("./helpers/pixels");

// libvips keeps a file it has read open: on Windows the app then cannot write that name
// again (e2e/28-mcp-render.spec.js).
sharp.cache(false);

const HASSELBLAD = "B0016108"; // CFV 100C/907X: a symbol, a wordmark, and one with a hat
const INK = "#f55b5b"; // one of the picker's
const RED = [245, 91, 91];
const DARK = [20, 20, 20]; // a logo's on white by itself

let ctx;
let dir;
const page = () => ctx.window;
const call = (name, ...args) => page().evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => call("getState");
const panel = () => page().locator('[data-editor-panel="frame"]');
const templates = () => panel().locator("[data-frame-templates]");
const strip = () => panel().locator("[data-frame-strip]");
const all = () => panel().getByTestId("frame-all-templates");
const logos = () => panel().locator("[data-camera-logo-row]");
const mark = (name) => logos().locator(`[data-place-camera-logo="brand"][data-mark="${name}"]`);
const colour = (name) => logos().locator(`[data-logo-color="${name}"]`);

async function rendered() {
  await call("waitForRender");
  return state();
}
// `count` steps further than before `edit`: a template and a logo wait for what they are drawn of.
async function step(edit, count = 1) {
  const { historyIndex } = await rendered();
  await edit();
  await expect.poll(async () => (await state()).historyIndex, { timeout: 15_000 }).toBe(historyIndex + count);
  return rendered();
}
async function open() {
  const photo = await page().evaluate((stem) => window.mediaWorkspace.browseImages({ status: "all", limit: 100 }).then((rows) => rows.find((row) => row.stem === stem)), HASSELBLAD);
  await openEditorOn(page(), photo, "frame");
  await dismissToasts(page());
  await expect(logos()).toHaveCount(1); // read from the photo's camera, a moment later
  await expect(mark("symbol")).toBeVisible();
  return rendered();
}
// As its cell in the row does.
const putOn = (id) => step(() => strip().locator(`[data-frame-template="${id}"] button`).first().click());

test.beforeAll(async () => {
  test.setTimeout(120_000);
  ctx = await launchApp({ testName: "frame-panel" });
  dir = path.join(fs.realpathSync.native(ctx.userDataDir), "saved");
  fs.mkdirSync(dir);
  await expect(galleryCards(page()).first()).toBeVisible({ timeout: 15_000 });
});
test.afterEach(async () => {
  if (await call("getEditorOpen")) {
    await expectSoundDocument(page());
    await closeEditor(page());
  }
});
test.afterAll(() => closeApp(ctx?.app, ctx?.userDataDir));

// ── What the frame says of the photo ─────────────────────────────────────────

const infoRows = () => panel().locator("[data-frame-info-row]").evaluateAll((rows) => rows.map((row) => row.querySelector("input, textarea")?.value ?? "a logo"));

test("a text of two lines is typed over in one field to its end, and the frame stays", async () => {
  await open();
  await step(() => putOn("bar-id"));
  await step(() => panel().locator("[data-frame-text]").click());
  const field = panel().locator("[data-frame-info-row] :is(input, textarea):focus");
  await expect(field).toHaveCount(1);
  const id = await field.evaluate((el) => el.closest("[data-frame-info-row]").dataset.frameInfoRow);
  await step(() => call("command", "setNodeFields", id, { text: "Kyoto\n2" }));
  const words = panel().locator(`[data-frame-info-row="${id}"] textarea`);
  await words.click();
  await words.press("ControlOrMeta+End");
  for (const left of ["Kyoto\n", "Kyoto", "Kyot"]) {
    await page().keyboard.press("Backspace");
    await expect(words).toHaveValue(left);
    await expect(words).toBeFocused();
  }
  expect((await rendered()).leaves.some(({ template }) => template)).toBe(true);
});

test("a picture put in with the frame's panel open is what is selected: Backspace takes it, not the frame", async () => {
  await open();
  await step(() => putOn("bar-id"));
  const file = path.join(dir, "added.png");
  await sharp({ create: { width: 60, height: 40, channels: 3, background: INK } }).png().toFile(file);
  await ctx.app.evaluate(({ dialog }, added) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [added] }); }, file);
  const { selectedIds, leaves } = await step(() => page().getByTestId("insert-image").click());
  expect(leaves.filter(({ id }) => selectedIds.includes(id))).toMatchObject([{ type: "image", template: null }]);
  await step(() => page().keyboard.press("Backspace"));
  const now = await rendered();
  expect([now.leaves.some(({ id }) => id === selectedIds[0]), now.leaves.some(({ template }) => template)]).toEqual([false, true]);
});

test("the photo's info lists the same once the frame is detached, its things in a group", async () => {
  await open();
  await step(() => putOn("bar-id"));
  const rows = await infoRows();
  expect(rows.length).toBeGreaterThan(1);
  await step(() => call("detachFrame"));
  await openTool(page(), "frame");
  await expect.poll(infoRows).toEqual(rows);
});

// ── The templates ────────────────────────────────────────────────────────────

// Each cell, in order: the template's id ("none" for none), its box in the window and its
// picture's shape.
const cellsNow = () => templates().locator("[data-frame-none], [data-frame-template]").evaluateAll((cells) => cells.map((cell) => {
  const { x, y, width } = cell.getBoundingClientRect();
  const picture = cell.querySelector("button").getBoundingClientRect();
  return { id: cell.dataset.frameTemplate ?? "none", x: Math.round(x), y: Math.round(y), right: Math.round(x + width), aspect: picture.width / picture.height };
}));
const distinct = (values) => [...new Set(values)];

test("the templates are one row that scrolls sideways, and All opens the same ones in rows of three", async () => {
  await open();
  const inRow = await cellsNow();
  expect(inRow.slice(0, 4).map(({ id }) => id)).toEqual(["none", "border-stack", "bar-dark", "blur-card"]);
  expect(inRow.length).toBeGreaterThan(20);
  expect(distinct(inRow.map(({ y }) => y))).toHaveLength(1);
  for (const [i, { x }] of inRow.slice(1).entries()) expect(x).toBeGreaterThanOrEqual(inRow[i].right);
  for (const { id, aspect } of inRow) expect(aspect, id).toBeCloseTo(1, 1);

  // Under a wheel turned sideways the row moves, and the panel does not.
  const scrolled = () => strip().evaluate((el) => ({ left: el.scrollLeft, panel: el.closest(".overflow-y-auto").scrollTop, more: el.scrollWidth - el.clientWidth }));
  expect(await scrolled()).toMatchObject({ left: 0, panel: 0 });
  expect((await scrolled()).more).toBeGreaterThan(500);
  await strip().hover();
  await page().mouse.wheel(300, 0);
  await expect.poll(async () => (await scrolled()).left).toBeGreaterThan(200);
  expect((await scrolled()).panel).toBe(0);

  await expect(all()).toHaveText("All");
  await expect(all()).toHaveAttribute("aria-expanded", "false");
  await all().click();
  await expect(all()).toHaveText("Collapse");
  await expect(all()).toHaveAttribute("aria-expanded", "true");
  await expect(strip()).toHaveCount(0);
  const inRows = await cellsNow();
  expect(inRows.map(({ id }) => id)).toEqual(inRow.map(({ id }) => id));
  const columns = distinct(inRows.map(({ x }) => x));
  expect(columns).toHaveLength(3);
  for (const [i, { x, y, aspect }] of inRows.entries()) {
    expect(x, `the column of ${i}`).toBe(columns[i % 3]);
    if (i % 3) expect(y, `the row of ${i}`).toBe(inRows[i - 1].y);
    else if (i) expect(y, `the row of ${i}`).toBeGreaterThan(inRows[i - 1].y);
    expect(aspect).toBeCloseTo(1, 1);
  }

  // One put on from there, far down the row, is in sight in it as well once it is there again.
  const cell = templates().locator('[data-frame-template="text-margin"]');
  expect(inRow.find(({ id }) => id === "text-margin").x).toBeGreaterThan((await panel().boundingBox()).x + 300);
  await step(() => cell.locator("button").first().click());
  await expect(cell.locator("button").first()).toHaveAttribute("aria-current", "true");
  await expect(strip()).toHaveCount(0);
  await all().click();
  await expect(strip()).toHaveCount(1);
  const [row, at] = [await strip().boundingBox(), await cell.boundingBox()];
  expect(at.x).toBeGreaterThanOrEqual(row.x - 1);
  expect(at.x + at.width).toBeLessThanOrEqual(row.x + row.width + 1);
  // None, the first of them, takes it off again.
  await step(() => strip().locator("[data-frame-none] button").click());
  await expect(strip().locator("[data-frame-none] button")).toHaveAttribute("aria-pressed", "true");
  await expect(strip().locator('[aria-current="true"]')).toHaveCount(0);
});

test("what is under the templates stays where it is as the artboard's ratio changes, with the row and with all of them open", async () => {
  await open();
  // Where the parts of the panel begin in it, and how long it is.
  const laidOut = () => panel().locator(".overflow-y-auto").first().evaluate((body) => {
    const from = body.getBoundingClientRect().top - body.scrollTop;
    const topOf = (selector) => body.querySelector(selector).getBoundingClientRect().top - from;
    return { info: topOf("[data-frame-info]"), canvas: topOf("[data-frame-canvas]"), whole: body.scrollHeight };
  });
  const ratio = (key) => panel().locator(`[data-frame-aspect] [data-aspect="${key}"]`);
  await expect(ratio("photo")).toHaveAttribute("aria-pressed", "true");
  const tops = [];
  for (const isOpen of [false, true]) {
    if (isOpen) await all().click();
    const before = await laidOut();
    tops.push(before.info);
    const same = Object.fromEntries(Object.entries(before).map(([part, px]) => [part, expect.closeTo(px, 0)]));
    for (const key of ["9:16", "16:9", "1:1", "photo"]) {
      await step(() => ratio(key).click());
      await expect(ratio(key)).toHaveAttribute("aria-pressed", "true");
      expect(await laidOut(), `${key}, ${isOpen ? "all of them" : "the row"}`).toEqual(same);
    }
  }
  expect(tops[1]).toBeGreaterThan(tops[0]);
});

// ── The camera's logos ───────────────────────────────────────────────────────

// The camera's logo in the frame, the one there is.
async function logoNow() {
  const found = (await rendered()).leaves.filter(isCameraLogo);
  expect(found).toHaveLength(1);
  await expect(logos()).toHaveAttribute("data-frame-info-row", found[0].id);
  return found[0];
}
// Any colour, from the picker beside white and black.
async function pickInk() {
  await colour("custom").click();
  const picker = page().getByTestId("color-picker-popover");
  await step(() => picker.getByTitle(INK, { exact: true }).click());
  await page().keyboard.press("Escape"); // the picker, not the editor
  await expect(picker).toHaveCount(0);
  expect(await panelOf(page())).toBe("frame");
  await expect(colour("custom")).toHaveAttribute("aria-pressed", "true");
  await expect(colour("auto")).toHaveAttribute("aria-pressed", "false");
}
const near = (rgb, wanted, off) => !!rgb && rgb.every((v, c) => Math.abs(v - wanted[c]) <= off);
// What it is drawn in on the stage.
const expectInk = (id, rgb) => expect.poll(async () => near((await call("inksOf", [id]))[id], rgb, 12), { timeout: 10_000, message: `the stage draws it in ${rgb}` }).toBe(true);
// How much of the logo's box is red and how much is dark, 0..1, in what the edit is saved as.
let saves = 0;
async function inFile(id) {
  const { box } = leafOf(await rendered(), id);
  const file = path.join(dir, `logo-${saves += 1}.png`);
  await call("saveAs", file);
  await dismissToasts(page());
  const saved = await readRaw(file);
  const [x, y] = [Math.floor(box.x * saved.width), Math.floor(box.y * saved.height)];
  const w = Math.min(saved.width - x, Math.ceil(box.w * saved.width));
  const h = Math.min(saved.height - y, Math.ceil(box.h * saved.height));
  const logo = crop(saved, { x, y, w, h });
  const partOf = (rgb) => (markCentroid(logo, rgb, 40)?.count ?? 0) / (w * h);
  return { red: partOf(RED), dark: partOf(DARK) };
}
// At least this much of a logo's box is its ink, and none of it another's.
const MUCH = 0.05;
const expectRed = ({ red, dark }) => {
  expect(red).toBeGreaterThan(MUCH);
  expect(dark).toBe(0);
};

test("a colour chosen for the camera's logo is its in the file; another mark takes its place in that colour, and another template has its own", async () => {
  test.setTimeout(120_000);
  await open();
  await putOn("bar-id");
  const symbol = await logoNow();
  await expect(mark("symbol")).toHaveAttribute("aria-pressed", "true");
  await expect(colour("auto")).toHaveAttribute("aria-pressed", "true");
  await expectInk(symbol.id, DARK);
  const plain = await inFile(symbol.id);
  expect(plain.dark).toBeGreaterThan(MUCH);
  expect(plain.red).toBe(0);

  await pickInk();
  expect((await call("getDocument")).artboards[0].children.find(({ type }) => type === "instance").overrides).toMatchObject({ logo: { tint: { color: INK, own: true } } });
  await expectInk(symbol.id, RED);
  expectRed(await inFile(symbol.id));

  // The wordmark in its place: one logo as before, at the bar's right end as that was, one step.
  await step(() => mark("wordmark").click());
  const word = await logoNow();
  expect(word.id).toBe(symbol.id);
  await expect(mark("wordmark")).toHaveAttribute("aria-pressed", "true");
  await expect(mark("symbol")).toHaveAttribute("aria-pressed", "false");
  const aspectOf = ({ natural }) => natural.w / natural.h;
  expect(aspectOf(symbol)).toBeLessThan(2);
  expect(aspectOf(word)).toBeGreaterThan(5);
  expect(word.box.x + word.box.w).toBeCloseTo(symbol.box.x + symbol.box.w, 2);
  await expect(colour("custom")).toHaveAttribute("aria-pressed", "true");
  await expectInk(word.id, RED);
  expectRed(await inFile(word.id));
  // Pressed again it stays.
  const { historyIndex } = await rendered();
  await mark("wordmark").click();
  await rendered();
  expect((await state()).historyIndex).toBe(historyIndex);
  // The template's own mark again.
  await step(() => mark("symbol").click());
  expect(aspectOf(await logoNow())).toBeCloseTo(aspectOf(symbol), 2);
  await expectInk(symbol.id, RED);

  // What is chosen for a template's logo is of that template, and undone it is there again.
  await putOn("margin-logo");
  const next = await logoNow();
  await expect(colour("auto")).toHaveAttribute("aria-pressed", "true");
  await expectInk(next.id, DARK);
  await step(() => call("undo"), -1);
  await expect(colour("custom")).toHaveAttribute("aria-pressed", "true");
  await expectInk(symbol.id, RED);
  // By itself again.
  await step(() => colour("auto").click());
  await expectInk(symbol.id, DARK);
});

test("a camera's logo the user put in keeps the colour chosen for it under another template", async () => {
  test.setTimeout(120_000);
  await open();
  await expect(logos()).not.toHaveAttribute("data-frame-info-row"); // none in the frame
  await expect(logos().locator('[data-mark][aria-pressed="true"]')).toHaveCount(0);
  await step(() => call("setPad", { top: 0, right: 0, bottom: 0.15, left: 0 }));
  await step(() => mark("symbol").click());
  const own = await logoNow();
  await expect(mark("symbol")).toHaveAttribute("aria-pressed", "true");
  await expectInk(own.id, DARK);
  await pickInk();
  await expectInk(own.id, RED);

  await putOn("text-margin"); // which has no logo
  expect((await logoNow()).id).toBe(own.id);
  expect(nodeIn(await call("getDocument"), own.id).tint).toMatchObject({ color: INK, own: true });
  await expect(colour("custom")).toHaveAttribute("aria-pressed", "true");
  await expectInk(own.id, RED);
  expect((await inFile(own.id)).red).toBeGreaterThan(MUCH);
});
