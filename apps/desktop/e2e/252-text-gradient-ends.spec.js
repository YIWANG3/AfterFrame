// A text's Background, or its Stroke, made Linear, and nothing more: the gradient's
// second end is one nobody has chosen, white in the panel. It was written as three digits
// where it is drawn, which read as no colour: drawing it threw, and the window went black.
// So did a stroke whose own colour was saved in three digits, as an agent may give it.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, closeEditor, expectSoundDocument, insertText } = require("./helpers/app");
const { readRaw } = require("./helpers/pixels");

const W = 1600;
const H = 1000;
let ctx, tmp, photo;
let errors = [];

const page = () => ctx.window;
const call = (name, ...args) => page().evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const text = async () => (await call("getState")).leaves.find(({ type }) => type === "text");
const section = (label) => page().locator(`[data-editor-section="${label}"]`);

let saves = 0;
async function saved() {
  const file = path.join(tmp, `saved-${++saves}.png`);
  await call("saveAs", file);
  return readRaw(file);
}

// The grey px of a saved picture (the photo is blue all over): how many are dark and how many
// light in its left half, and in its right.
function greys({ data, width }) {
  const seen = { left: { dark: 0, light: 0 }, right: { dark: 0, light: 0 } };
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    if (Math.max(r, g, b) - Math.min(r, g, b) > 60) continue;
    const half = (i / 4) % width < width / 2 ? seen.left : seen.right;
    if (r < 90) half.dark++;
    if (r > 165) half.light++;
  }
  return seen;
}

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-gradient-"));
  photo = path.join(tmp, "photo.png");
  await sharp({ create: { width: W, height: H, channels: 3, background: "#1040c0" } }).png().toFile(photo);
  ctx = await launchApp({ testName: "text-gradient-ends" });
  page().on("pageerror", (error) => errors.push(error.message));
  await page().evaluate((p) => window.mediaWorkspace.quickRegister(p, null), photo);
  await expect.poll(
    () => page().evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((d) => d?.asset_id || null), photo),
    { timeout: 10_000 },
  ).toBeTruthy();
});

test.beforeEach(async () => {
  errors = [];
  // A new text looks as the last one styled did, and here it is to have chosen nothing.
  await page().evaluate(() => localStorage.removeItem("afterframe.pref.text.style"));
  await openEditorOn(page(), photo, "none");
  await insertText(page(), "FADE");
});

test.afterEach(async () => {
  await expectSoundDocument(page());
  await closeEditor(page());
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

// The text's Background or Stroke switched on and made Linear, in the panel, with `fields` first,
// and its fill off, so that this is all there is to see.
async function makeLinear(label, fields) {
  await section(label).getByRole("switch").click();
  await call("command", "setNodeFields", (await text()).id, { fillEnabled: false, ...fields });
  await section(label).getByRole("combobox", { name: label }).selectOption("gradient");
  await page().evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); }));
  expect(errors).toEqual([]);
}

for (const [label, fields, ends] of [
  ["Background", { bgColor: "#000000" }, ["bgGradFrom", "bgGradTo"]],
  ["Stroke", { strokeColor: "#000000", strokeWidth: 12 }, ["strokeGradFrom", "strokeGradTo"]],
]) {
  test(`${label}, made Linear, goes from black to the white the panel shows`, async () => {
    await makeLinear(label, fields);
    await expect(section(label).getByTitle("Edit gradient").locator("span")).toHaveCSS("background-image", /rgba?\(0, 0, 0.*rgba?\(255, 255, 255/);

    const picture = await saved();
    const { left, right } = greys(picture);
    expect(left.dark).toBeGreaterThan(200);
    expect(right.light).toBeGreaterThan(200);
    expect(right.dark).toBe(0);
    // The same as with both ends chosen.
    const { id } = await text();
    await call("command", "setNodeFields", id, { [ends[0]]: "#000000", [ends[1]]: "#ffffff" });
    expect(Buffer.compare(picture.data, (await saved()).data)).toBe(0);
    expect(errors).toEqual([]);
  });
}

test("a Stroke saved as #fff, made Linear, is white from end to end", async () => {
  await makeLinear("Stroke", { strokeColor: "#fff", strokeWidth: 12 });
  const picture = await saved();
  const { left, right } = greys(picture);
  expect(left.light).toBeGreaterThan(200);
  expect(right.light).toBeGreaterThan(200);
  expect(left.dark + right.dark).toBe(0);
  expect(errors).toEqual([]);
});
