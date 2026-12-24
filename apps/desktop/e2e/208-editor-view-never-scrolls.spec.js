// The editor's view never scrolls: only its view transform moves the stage. Zoomed in, a
// text typed or arrowed past the view's edge had the browser scroll the view, an
// overflow: hidden box, to bring the caret into sight. The photo and every layer slid
// aside with it and stayed there until the editor was closed (0.5.30). The view clips
// instead (overflow: clip), which nothing can scroll, as the page's body does (102).

const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, expectSoundDocument } = require("./helpers/app");
const { ensureFixture } = require("./fixtures/make-fixture");

let ctx;

test.beforeAll(async () => {
  const fixturePath = await ensureFixture();
  ctx = await launchApp({ testName: "editor-view-never-scrolls" });
  await openEditorOn(ctx.window, fixturePath, "inspect");
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
});

const frames = (page, n = 3) => page.evaluate((count) => new Promise((resolve) => {
  const step = (left) => (left ? requestAnimationFrame(() => step(left - 1)) : resolve());
  step(count);
}), n);

// Every scroll of the text's box or of a box it is in (those in the view, the view, those
// the view is in, the page), as it happens.
function watchScrolls(page, id) {
  return page.evaluate((layerId) => {
    const seen = [];
    window.__editorViewScrolls = seen;
    document.addEventListener("scroll", (event) => {
      const viewport = document.querySelector("[data-editor-viewport='true']");
      const text = document.querySelector(`[data-editor-layer-wrapper="${layerId}"]`)?.firstElementChild ?? viewport;
      const target = event.target === document ? document.scrollingElement : event.target;
      if (text && target instanceof Element && target.contains(text)) {
        seen.push(`${target.tagName}${target === viewport ? "[data-editor-viewport]" : ""} to ${target.scrollLeft},${target.scrollTop}`);
      }
    }, true);
  }, id);
}

// What is on the stage now, in px of the page: how far the text's box and each box it is
// in are scrolled (those that are), the scrolls seen, the stage's canvas, the text's box
// and its middle as the editor lays it out (getState), and the caret, also as far into the
// view's content as it is (where it would be with nothing scrolled).
function readStage(page, id) {
  return page.evaluate((layerId) => {
    const viewport = document.querySelector("[data-editor-viewport='true']");
    const text = document.querySelector(`[data-editor-layer-wrapper="${layerId}"]`).firstElementChild;
    const scrolled = [];
    for (let el = text; el; el = el.parentElement) {
      if (el.scrollLeft || el.scrollTop) scrolled.push(`${el.tagName}${el === viewport ? "[data-editor-viewport]" : ""} ${el.scrollLeft},${el.scrollTop}`);
    }
    const root = document.scrollingElement;
    if (root.scrollLeft || root.scrollTop) scrolled.push(`scrollingElement ${root.scrollLeft},${root.scrollTop}`);
    const view = viewport.getBoundingClientRect();
    const rectOf = (el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    };
    const canvas = viewport.querySelector("canvas[data-plan-canvas='true']");
    const box = text.getBoundingClientRect();
    const s = window.__afterframeTest.getState();
    const shown = s.displayLayers.find((l) => l.id === layerId);
    let caret = null;
    const selection = window.getSelection();
    if (document.activeElement?.isContentEditable && selection.rangeCount) {
      const range = selection.getRangeAt(0).cloneRange();
      range.collapse(false);
      const r = range.getClientRects()[0] ?? range.getBoundingClientRect();
      caret = {
        x: r.x, y: r.y, bottom: r.bottom,
        inViewX: r.x - view.x + viewport.scrollLeft,
        inViewBottom: r.bottom - view.y + viewport.scrollTop,
      };
    }
    return {
      scrolled,
      scrolls: [...window.__editorViewScrolls],
      view: { x: view.x, y: view.y, width: view.width, height: view.height },
      canvas: canvas ? rectOf(canvas) : null,
      box: { x: box.x, right: box.right, y: box.y, height: box.height, midX: box.x + box.width / 2, midY: box.y + box.height / 2 },
      laidOut: {
        midX: view.x + s.outputRect.x + shown.x * s.outputRect.width,
        midY: view.y + s.outputRect.y + shown.y * s.outputRect.height,
      },
      viewTransform: s.viewTransform,
      caret,
      editing: !!document.querySelector("[contenteditable]"),
    };
  }, id);
}

test("a caret typed or arrowed past the view's edge, zoomed in, scrolls nothing: the layers stay where they are", async () => {
  const { window } = ctx;
  const viewport = window.locator("[data-editor-viewport='true']");
  const { id } = await window.evaluate(() => window.__afterframeTest.addTextLayer("Past the edge"));
  const box = window.locator(`[data-editor-layer-wrapper="${id}"] > div`).first();
  await expect(box).toBeVisible();
  await window.evaluate(() => document.fonts.ready);
  await window.evaluate(() => window.__afterframeTest.waitForRender());

  // Zoomed in about the middle, where the text is, by pinches on the view, until its box
  // runs a quarter of the view's width past its right edge.
  const view = await viewport.boundingBox();
  const middle = { x: view.x + view.width / 2, y: view.y + view.height / 2 };
  const pastRight = () => box.evaluate((el, edge) => el.getBoundingClientRect().right - edge, view.x + view.width);
  for (let i = 0; i < 30 && (await pastRight()) < view.width / 4; i++) {
    await window.evaluate(async (p) => {
      const target = document.querySelector("[data-editor-viewport='true']");
      for (let k = 0; k < 8; k++) {
        target.dispatchEvent(new WheelEvent("wheel", {
          deltaY: -3, ctrlKey: true, clientX: p.x, clientY: p.y, bubbles: true, cancelable: true, composed: true,
        }));
        await new Promise((r) => requestAnimationFrame(r));
      }
    }, middle);
  }
  expect(await pastRight()).toBeGreaterThanOrEqual(view.width / 4);
  await window.evaluate(() => window.__afterframeTest.waitForRender());
  // The sharp picture of what the zoom shows has come, so the stage's canvas is where it
  // stays.
  await expect.poll(
    () => window.evaluate(() => window.__afterframeTest.getPlanCanvas().settled), { timeout: 10_000 },
  ).toBe(true);
  await frames(window);
  await watchScrolls(window, id);
  const before = await readStage(window, id);
  expect(before.scrolled).toEqual([]);
  expect(before.canvas).not.toBeNull();
  expect(before.viewTransform.scale).toBeGreaterThan(1.5);

  // Nothing has moved: no scroll, the stage's canvas where it was, the text's box about
  // the middle the editor lays it out at.
  async function expectInPlace(step) {
    await frames(window);
    const now = await readStage(window, id);
    expect(now.scrolled, `${step}: scrolled`).toEqual([]);
    expect(now.scrolls, `${step}: scroll events`).toEqual([]);
    expect(now.viewTransform, `${step}: the view`).toEqual(before.viewTransform);
    expect(now.canvas, `${step}: the stage's canvas`).toEqual(before.canvas);
    expect(Math.abs(now.box.midX - now.laidOut.midX), `${step}: the text's middle across (${now.box.midX} drawn, ${now.laidOut.midX} laid out)`).toBeLessThan(2);
    expect(Math.abs(now.box.midY - now.laidOut.midY), `${step}: the text's middle down (${now.box.midY} drawn, ${now.laidOut.midY} laid out)`).toBeLessThan(2);
    expect(Math.abs(now.laidOut.midX - before.laidOut.midX), `${step}: where the text is laid out`).toBeLessThan(1);
    return now;
  }

  // Into the text, by a double-click on a part of its box in the view that no panel lies
  // over (the mouse, not a locator, which would scroll to it first).
  const at = await box.evaluate((el, v) => {
    const r = el.getBoundingClientRect();
    const y = r.y + r.height / 2;
    for (let x = Math.max(r.x, v.x) + 20; x < Math.min(r.right, v.x + v.width) - 20; x += 10) {
      if (el.contains(document.elementFromPoint(x, y))) return { x, y };
    }
    return null;
  }, view);
  expect(at, "a point of the text's box in the view").not.toBeNull();
  await window.mouse.dblclick(at.x, at.y);
  await expect(window.locator("[contenteditable]")).toBeVisible();
  await expectInPlace("editing begins");

  // End: the caret to the end of the line, past the right edge.
  await window.keyboard.press("End");
  let now = await expectInPlace("End");
  expect(now.caret.inViewX, "the caret past the right edge").toBeGreaterThan(now.view.width);

  // Typed on past it.
  await window.keyboard.type(" and on", { delay: 20 });
  now = await expectInPlace("typing at the end");
  expect(now.caret.inViewX).toBeGreaterThan(now.view.width);

  // Back to the start, and arrowed right until the caret is past the edge again.
  await window.keyboard.press("Home");
  await expectInPlace("Home");
  const text = "Past the edge and on";
  for (let i = 0; i < text.length; i++) {
    await window.keyboard.press("ArrowRight");
    now = await readStage(window, id);
    if (now.caret.inViewX > now.view.width + 20) break;
  }
  await window.keyboard.press("ArrowRight");
  now = await expectInPlace("ArrowRight");
  expect(now.caret.inViewX, "arrowed past the right edge").toBeGreaterThan(now.view.width);

  // Down: new lines at the end until the caret is below the bottom edge.
  await window.keyboard.press("End");
  for (let i = 0; i < 12; i++) {
    await window.keyboard.press("Enter");
    await window.keyboard.type("x");
    now = await readStage(window, id);
    if (now.caret.inViewBottom > now.view.height + 20) break;
  }
  now = await expectInPlace("lines past the bottom");
  expect(now.caret.inViewBottom, "the caret below the bottom edge").toBeGreaterThan(now.view.height);

  // Done: the text is what was typed, and nothing has moved since.
  await window.keyboard.press("ControlOrMeta+Enter");
  await expect(window.locator("[contenteditable]")).toHaveCount(0);
  await window.evaluate(() => window.__afterframeTest.waitForRender());
  await expectInPlace("after the edit");
  const layer = (await window.evaluate(() => window.__afterframeTest.getState())).layers.find((l) => l.id === id);
  expect(layer.text.startsWith("Past the edge and on\nx")).toBe(true);
  await expectSoundDocument(window);
});
