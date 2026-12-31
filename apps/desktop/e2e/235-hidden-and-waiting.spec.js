// Two things an edit can have that nothing on the stage shows: a layer the user hid, which still
// has its inspector (docs/edit-document.md, 8.11), and what is written there stays; and a change
// that waits to become a step while something else is done.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, closeEditor, dismissToasts, expectSoundDocument, lacks, openEditorOn, openTool } = require("./helpers/app");
const { boardIn, leafOf, photoIn, putLayers, selectLayers } = require("./helpers/document");
const { standInForDetect } = require("./helpers/detection");
const { pixelAt, readRaw } = require("./helpers/pixels");
const { registerPhoto } = require("./helpers/slices");

// libvips keeps a file it has read open: on Windows the app then cannot write that name
// again (e2e/28-mcp-render.spec.js).
sharp.cache(false);

test.describe("a layer that is hidden", () => {
  // A camera, for the template's line.
  const CANON = { IFD0: { Make: "Canon", Model: "Canon EOS R6m2" }, IFD2: { FNumber: "28/10", ExposureTime: "1/250", ISOSpeedRatings: "400" } };

  let ctx;
  let tmp;
  let photo; // its row in the catalog, with its EXIF

  const window = () => ctx.window;
  const call = (name, ...args) => window().evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
  const state = () => call("getState");
  const rowOf = (id) => window().getByTestId("layers-panel").locator(`[data-layer-row="${id}"]`);
  const eye = (id) => rowOf(id).getByTestId("layer-visibility");
  const onStage = (id) => window().locator(`[data-editor-layer-wrapper="${id}"]`);

  // What is attached to the photo of this id, as the edit's document has it.
  async function attached(id) {
    const [board] = (await call("getDocument")).artboards;
    const { children } = board.children.find((node) => node.id === board.driver);
    return children.find((node) => node.id === id) ?? null;
  }

  // `count` steps further than before `edit`.
  async function step(edit, count = 1) {
    const { historyIndex } = await state();
    await edit();
    await expect.poll(async () => (await state()).historyIndex).toBe(historyIndex + count);
  }

  // The photo in the editor with `template` on, and its element `id` selected.
  async function withElement(template, id) {
    await openEditorOn(window(), photo, "frame");
    await step(() => call("applyFramePreset", template));
    await expect(onStage(id)).toHaveCount(1);
    await call("selectLayers", [id]);
  }

  test.beforeAll(async () => {
    tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "af-hidden-")));
    const file = path.join(tmp, "photo.jpg");
    await sharp({ create: { width: 1800, height: 1200, channels: 3, background: { r: 90, g: 96, b: 104 } } })
      .withExif(CANON).jpeg({ quality: 92 }).toFile(file);
    ctx = await launchApp({ testName: "hidden-and-waiting", layersPanel: "open" });
    await window().evaluate((p) => window.mediaWorkspace.quickRegister(p, null), file);
    await expect.poll(async () => {
      photo = await window().evaluate((p) => window.mediaWorkspace.getAssetDetail(p), file);
      return photo?.image_metadata?.camera_model;
    }, { timeout: 20_000 }).toBe("Canon EOS R6m2");
  });

  test.afterEach(async () => {
    if (!(await call("getEditorOpen"))) return;
    await expectSoundDocument(window());
    await closeEditor(window());
  });

  test.afterAll(async () => {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  });

  // Hidden, a text that says what the photo's data are was read as those again, over the words
  // typed for it.
  test("words typed for a hidden text on the photo stay, though it was of the photo's data", async () => {
    // A template's line over the photo, which is one of the photo's own layers once it is
    // detached, and says the exposure still.
    await withElement("overlay-exif", "frame/exif");
    await step(() => window().locator('[data-layer-inspector="frame/exif"]').getByTestId("instance-detach").click());
    const id = "detached-exif";
    await expect(rowOf(id)).toHaveCount(1);
    const words = window().locator(`[data-layer-inspector="${id}"]`).locator('[data-editor-section="Content"] textarea');
    await expect(words).toHaveValue(/ISO \| 400/);
    const exposure = await words.inputValue();
    expect((await attached(id)).bind, "of the photo's data").toBeTruthy();

    await step(() => eye(id).click());
    await expect(onStage(id)).toHaveCount(0);
    await expect(words).toHaveValue(exposure);
    await step(() => words.fill("My own words"));
    await expect(words).toHaveValue("My own words");
    expect(await attached(id)).toMatchObject({ text: "My own words", bind: null, visible: false });
    await expect(onStage(id), "hidden still").toHaveCount(0);

    await step(() => eye(id).click());
    await expect(onStage(id)).toHaveText("My own words");
    await expect(words).toHaveValue("My own words");
    expect(await attached(id)).toMatchObject({ text: "My own words", bind: null, visible: true });

    // Undone, it says the exposure again.
    await step(() => call("undo"), -1);
    await step(() => call("undo"), -1);
    await expect(words).toHaveValue(exposure);
    expect((await attached(id)).bind).toBeTruthy();
  });

  // The template is laid out on an artboard with its camera, and the one there is goes round no
  // hidden one: a width in the pixels of the first is another in those of the second.
  test("the glow of a hidden camera template's text is as wide as any other's", async () => {
    await withElement("camera-screen", "frame/model");
    const instance = window().getByTestId("layers-panel").locator('[data-layer-kind="instance"]').getByTestId("layer-visibility");
    const glow = window().locator('[data-layer-inspector="frame/model"]').locator('[data-editor-section="Glow"]');
    await expect(glow).toHaveCount(1);
    await step(() => instance.click());
    await expect(onStage("frame/model")).toHaveCount(0);

    await step(() => glow.getByRole("switch").click());
    const width = glow.getByRole("spinbutton", { name: "Width" });
    await expect(width).toHaveValue("24");
    await step(() => instance.click());
    await expect(onStage("frame/model")).toHaveCount(1);
    await expect(width).toHaveValue("24");
  });
});

// A panel's change is a step once nothing more has come for a third of a second, a LUT the
// arrow keys are on once they have rested. What is put on the photo before then makes it one
// first. With a step the edit lets go of the pixels nothing in it is drawn of: so those of a
// picture put in just then are to come after, or it is there and nothing is drawn of it.
//
// A cut-out and a logo have pixels of the edit's own. A logo is dropped on the editor whatever
// panel is open, so here the panel's own controls are what is changed. No panel that changes
// something is open beside the cut-out's, so there the change is the back door's.
test.describe("a picture put in while a change waits to become a step", () => {
  let ctx;
  let dir;
  const inDir = (name) => path.join(dir, name);
  const page = () => ctx.window;
  const call = (name, ...args) => page().evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
  const GREY = [128, 128, 128];
  const RED = [208, 32, 32];
  const BLUE = [32, 64, 208];
  const hex = (colour) => `#${Buffer.from(colour).toString("hex")}`;
  const LOGO = { width: 240, height: 120, clear: 20 };
  const SUBJECT = { cx: 600, cy: 400, r: 200 };
  const [WIDTH, HEIGHT] = [1200, 800];

  test.beforeAll(async () => {
    ctx = await launchApp({ testName: "waiting-changes", catalogFixture: "empty" });
    dir = path.join(fs.realpathSync.native(ctx.userDataDir), "photos");
    fs.mkdirSync(dir);
    const disc = `<circle cx="${SUBJECT.cx}" cy="${SUBJECT.cy}" r="${SUBJECT.r}" fill="${hex(RED)}"/>`;
    await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}"><rect width="100%" height="100%" fill="${hex(GREY)}"/>${disc}</svg>`))
      .png().toFile(inDir("photo.png"));
    // Of two colours, so that it is drawn in them on whatever it lands; and clear around them:
    // of a picture with nothing clear, what is in its corner's colour is cut away as it becomes a
    // logo of mine (electron/personalLogos.js), which is half of this one.
    const { width, height, clear } = LOGO;
    const half = (x, colour) => `<rect x="${clear + x}" y="${clear}" width="${width / 2}" height="${height}" fill="${hex(colour)}"/>`;
    await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width + 2 * clear}" height="${height + 2 * clear}">${half(0, RED)}${half(width / 2, BLUE)}</svg>`))
      .png().toFile(inDir("two colours.png"));
    await registerPhoto(page(), inDir("photo.png"));
  });

  test.afterEach(async () => {
    if (!(await call("getEditorOpen"))) return;
    await expectSoundDocument(page());
    await closeEditor(page());
  });

  test.afterAll(() => closeApp(ctx?.app, ctx?.userDataDir));

  const idsIn = (doc) => [...boardIn(doc).children, ...photoIn(doc).children].map(({ id }) => id);

  // `put` done, and `change` over and over from then on, sooner after each other than the edit
  // rests on one, until there is another layer in the document: so one of them waits when that is
  // put in. All in the page, which looks and changes in one go: no change comes after it. → its id
  async function putWhileChanging(put, change) {
    const before = await call("getDocument");
    await page().evaluate(async ({ put: [how, given], change: what, count }) => {
      const api = window.__afterframeTest;
      const PUTS = {
        drop(selector) {
          const dataTransfer = new DataTransfer();
          dataTransfer.items.add(document.querySelector(selector).files[0]);
          document.querySelector("[data-layer='editor']").dispatchEvent(new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true }));
        },
        click: (selector) => document.querySelector(selector).click(),
      };
      const CHANGES = {
        size(n) {
          const field = document.querySelector("input[type='number'][max='2000']");
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, String(60 + (n % 9)));
          field.dispatchEvent(new Event("input", { bubbles: true }));
        },
        lut: (n) => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: n % 2 ? "ArrowLeft" : "ArrowRight", bubbles: true, cancelable: true })),
        opacity: (n) => api.commandInRun("setNodeFields", "over", { opacity: 90 + (n % 9) }),
      };
      const layers = () => {
        const [board] = api.getDocument().artboards;
        return board.children.length + board.children.find(({ id }) => id === board.driver).children.length;
      };
      const until = performance.now() + 20_000;
      CHANGES[what](1);
      PUTS[how](given);
      for (let n = 2; layers() === count; n += 1) {
        if (performance.now() > until) throw new Error("nothing was put in");
        CHANGES[what](n);
        await new Promise((resolve) => setTimeout(resolve, 60));
      }
    }, { put, change, count: idsIn(before).length });
    await call("waitForRender");
    const now = await call("getDocument");
    const [id, ...others] = idsIn(now).filter((one) => !idsIn(before).includes(one));
    expect(others).toEqual([]);
    return id;
  }

  // The layer has its picture: said of it, and drawn, `colour` at `at`, in fractions of its box,
  // in the file that is saved. And it is a step of its own over what waited, which is one too: an
  // undo takes the layer alone, and a redo has it back with its picture.
  async function expectItsPicture(id, { at: [u, v], colour }) {
    const file = inDir(`${id}.png`);
    const leaf = leafOf(await call("getState"), id);
    expect(leaf).toMatchObject({ picture: "data" });
    await call("saveAs", file);
    await dismissToasts(page());
    const saved = await readRaw(file);
    const { x, y, w, h } = leaf.box;
    const [red, green, blue] = pixelAt(saved, Math.round((x + u * w) * saved.width), Math.round((y + v * h) * saved.height));
    for (const [i, value] of [red, green, blue].entries()) expect(Math.abs(value - colour[i]), `${[red, green, blue]} is ${colour}`).toBeLessThan(6);

    await call("undo");
    await call("waitForRender");
    expect(leafOf(await call("getState"), id)).toBeUndefined();
    const without = await call("getDocument");
    await call("redo");
    await call("waitForRender");
    expect(leafOf(await call("getState"), id)).toMatchObject({ picture: "data" });
    return without;
  }

  // A file as Finder hands it over: a page can make none that is on the disk, but a field's is.
  async function fileToDrop(name) {
    await page().evaluate(() => {
      document.getElementById("to-drop")?.remove();
      const field = Object.assign(document.createElement("input"), { type: "file", id: "to-drop" });
      field.style.display = "none";
      document.body.append(field);
    });
    await page().locator("#to-drop").setInputFiles(inDir(name));
    return ["drop", "#to-drop"];
  }
  const LOGO_LEFT = { at: [0.25, 0.5], colour: RED };

  test("a logo dropped while a text's size is typed", async () => {
    await openEditorOn(page(), inDir("photo.png"));
    await putLayers(page(), [{ id: "said", type: "text", text: "Said", fontFamily: "Inter", fontSize: 50, anchor: { u: 0.5, v: 0.5 } }]);
    await selectLayers(page(), ["said"]);
    await openTool(page(), "inspect");
    await expect(page().locator("input[type='number'][max='2000']")).toHaveValue("50");
    const id = await putWhileChanging(await fileToDrop("two colours.png"), "size");
    const without = await expectItsPicture(id, LOGO_LEFT);
    expect(photoIn(without).children.find((node) => node.id === "said").fontSize).toBeGreaterThanOrEqual(60);
  });

  test("a logo dropped while the arrow keys go through the LUTs", async () => {
    test.skip(lacks("lut"), "this build has no LUTs");
    const pack = inDir("Two");
    fs.mkdirSync(pack);
    // The photo's red as it is, the rest a little darker, by each as much of its own: no two
    // LUTs of the library are one file.
    for (const [name, to] of [["One", 0.9], ["Other", 0.8]]) {
      const rows = [0, 1].flatMap((b) => [0, 1].flatMap((g) => [0, 1].map((r) => `${r} ${g * to} ${b * to}`)));
      fs.writeFileSync(path.join(pack, `${name}.cube`), `LUT_3D_SIZE 2\n${rows.join("\n")}\n`);
    }
    expect((await page().evaluate((folder) => window.mediaWorkspace.importLuts([folder]), pack)).imported).toHaveLength(2);
    await openEditorOn(page(), inDir("photo.png"), "lut");
    await expect(page().locator("[data-lut-cell]:not([data-lut-cell^='builtin:'])")).toHaveCount(2);
    const id = await putWhileChanging(await fileToDrop("two colours.png"), "lut");
    const without = await expectItsPicture(id, LOGO_LEFT);
    expect(photoIn(without).adjustments.map(({ kind }) => kind)).toEqual(["lut"]);
  });

  test("a cut-out placed", async () => {
    test.skip(lacks("stickerExtract"), "this build cuts nothing out");
    const detection = await standInForDetect(ctx.app);
    await openEditorOn(page(), inDir("photo.png"));
    // All over the photo, the subject too: that is seen again by the cut-out over it alone.
    await putLayers(page(), [{ id: "over", type: "shape", mode: "solid", color: hex(BLUE), opacity: 100, coverage: 1 }]);
    await openTool(page(), "cutout");
    await page().getByRole("button", { name: "Detect subjects", exact: true }).click();

    const picture = sharp(await detection.asked());
    const { width, height } = await picture.metadata();
    const [cx, cy, r] = [SUBJECT.cx, SUBJECT.cy, SUBJECT.r].map((px) => (px * width) / WIDTH);
    const [left, top, side] = [cx - r, cy - r, 2 * r].map(Math.round);
    const scratchDir = fs.mkdtempSync(inDir("afterframe-sticker-"));
    const absolutePath = path.join(scratchDir, "instance_0.png");
    const round = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}"><circle cx="${side / 2}" cy="${side / 2}" r="${side / 2 - 1}"/></svg>`);
    await picture.ensureAlpha().extract({ left, top, width: side, height: side }).composite([{ input: round, blend: "dest-in" }]).png().toFile(absolutePath);
    await detection.answer({
      scratchDir, sourceWidth: width, sourceHeight: height,
      instances: [{ index: 0, absolutePath, filename: "instance_0.png", bbox: { x: left, y: top, w: side, h: side }, width: side, height: side }],
    });
    await expect(page().getByTestId("place-cutout")).toBeEnabled();

    const id = await putWhileChanging(["click", "[data-testid='place-cutout']"], "opacity");
    const without = await expectItsPicture(id, { at: [0.5, 0.5], colour: RED });
    expect(photoIn(without).children.find((node) => node.id === "over").opacity).toBeLessThan(100);
  });
});
