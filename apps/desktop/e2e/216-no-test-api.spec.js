// The test back door, window.__afterframeTest, is there for the launchers of the specs and of
// scripts/bench-editor only (src/testHooks.js): the app started as the user starts it never
// asks for its chunk, and has none of its methods, with the editor open neither.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");
const { launchApp, closeApp, waitForEditor, galleryCards } = require("./helpers/app");

const CHUNK = /\/testApi-[^/]*\.js/;

async function openFirstPhoto(window) {
  await galleryCards(window).first().waitFor({ timeout: 15_000 });
  await galleryCards(window).first().click();
  await window.keyboard.press("e");
  const editor = window.locator("[data-layer='editor']");
  await expect(editor.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 15_000 });
  return editor;
}

// The page's scripts asked for, and the back door as it is.
const seen = (window) => window.evaluate(() => ({
  scripts: performance.getEntriesByType("resource").map(({ name }) => name).filter((name) => /\.js(\?|$)/.test(name)),
  links: [...document.querySelectorAll("link[href], script[src]")].map((el) => el.href || el.src),
  backdoor: window.__afterframeTest ? Object.keys(window.__afterframeTest) : null,
}));

test("started without the flag, there is no back door, and its chunk is not asked for", async () => {
  const { app, window, userDataDir } = await launchApp({ testName: "no-test-api", testApi: false });
  try {
    const before = await seen(window);
    expect(before.backdoor).toBe(null);
    const editor = await openFirstPhoto(window);
    // The stage has drawn the photo: the editor is all there.
    await expect.poll(() => editor.locator("[data-editor-viewport] canvas").evaluateAll(
      (all) => all.some((canvas) => canvas.width > 300 && getComputedStyle(canvas).visibility === "visible"),
    ), { timeout: 20_000 }).toBe(true);
    const { scripts, links, backdoor } = await seen(window);
    expect(backdoor).toBe(null);
    expect(scripts.length).toBeGreaterThan(0);
    expect([...scripts, ...links].filter((name) => CHUNK.test(name))).toEqual([]);
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("started with it, the chunk is loaded, and the editor's methods are there while it is open", async () => {
  const { app, window, userDataDir } = await launchApp({ testName: "test-api" });
  try {
    const before = await seen(window);
    expect(before.scripts.filter((name) => CHUNK.test(name))).toHaveLength(1);
    expect(before.backdoor).toContain("openEditor");
    expect(before.backdoor).not.toContain("getState");
    await openFirstPhoto(window);
    await waitForEditor(window);
    expect((await seen(window)).backdoor).toEqual(expect.arrayContaining(["openEditor", "getState", "saveAs", "getLutState", "getStickerSelection"]));
    await window.evaluate(() => window.__afterframeTest.closeEditor());
    await expect.poll(async () => (await seen(window)).backdoor.sort()).toEqual(before.backdoor.sort());
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("the built app's back door is in that chunk alone", () => {
  test.skip(Boolean(process.env.AFTERFRAME_E2E_EXECUTABLE), "the packaged app's scripts are in its ASAR");
  const assets = path.resolve(__dirname, "..", "dist", "assets");
  const scripts = fs.readdirSync(assets).filter((name) => name.endsWith(".js"));
  for (const name of ["getLayerTree", "traceLayerCanvas", "setCanvasAreaLimit", "getLutState"]) {
    const holding = scripts.filter((script) => fs.readFileSync(path.join(assets, script), "utf8").includes(name));
    expect(holding, name).toEqual([expect.stringMatching(/^testApi-/)]);
  }
});
