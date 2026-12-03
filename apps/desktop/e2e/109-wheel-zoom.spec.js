// The wheel zooms compare, collage and the editor by one rule, the lightbox's
// (utils/wheelZoom.js; 22-lightbox-zoom covers the lightbox). Each used to zoom
// a fixed step per event, so a trackpad's stream of small events zoomed by how
// many arrived: one light swipe went 16-20x, or to the limit.

const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards, waitForEditor } = require("./helpers/app");
const { ensureFixture } = require("./fixtures/make-fixture");

const NOTCH = [{ deltaY: -100 }]; // one Windows mouse notch
const TRACKPAD = Array.from({ length: 40 }, () => ({ deltaY: -1 })); // 40 px in 40 events
const PINCH = Array.from({ length: 20 }, () => ({ deltaY: -3, ctrlKey: true }));
const EXPECTED = {
  notch: 1.35,
  trackpad: Math.exp(40 * 0.003),
  pinch: Math.exp(60 * 0.014),
};

// One event per frame, as a wheel or trackpad sends them.
async function feed(page, point, events) {
  await page.evaluate(async ({ point: p, events: list }) => {
    const target = document.elementFromPoint(p.x, p.y);
    for (const e of list) {
      target.dispatchEvent(new WheelEvent("wheel", {
        deltaY: e.deltaY, ctrlKey: !!e.ctrlKey, clientX: p.x, clientY: p.y,
        bubbles: true, cancelable: true, composed: true,
      }));
      await new Promise((r) => requestAnimationFrame(r));
    }
  }, { point, events });
}

const frames = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

// A view paints a zoom on the next frame, and a slow machine can be a frame
// behind: read once two reads a couple of frames apart agree.
async function stable(page, read) {
  let last = await read();
  await expect.poll(async () => {
    await frames(page);
    const now = await read();
    const same = now === last;
    last = now;
    return same;
  }).toBe(true);
  return last;
}

// Zooms by each gesture from a reset view and returns the factors.
async function zoomFactors(page, { point, read, reset, settled = async () => {} }) {
  const factors = {};
  for (const [key, events] of Object.entries({ notch: NOTCH, trackpad: TRACKPAD, pinch: PINCH })) {
    await reset();
    const before = await stable(page, read);
    await feed(page, await point(), events);
    await settled();
    await expect.poll(read).not.toBe(before);
    factors[key] = (await stable(page, read)) / before;
  }
  await reset();
  return factors;
}

const centre = (box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
const scaleOf = (locator) => locator.evaluate((el) => Number(/scale\(([^)]+)\)/.exec(el.style.transform)?.[1] || 0));

test("compare: a notch is one step, a trackpad zooms by distance, a pinch by spread", async () => {
  const ctx = await launchApp({ testName: "wheel-zoom-compare" });
  try {
    const w = ctx.window;
    const cards = galleryCards(w);
    await expect(cards.nth(1)).toBeVisible({ timeout: 10_000 });
    await cards.nth(0).click();
    await cards.nth(1).click({ modifiers: ["Meta"] });
    await cards.nth(1).click({ button: "right" });
    await w.getByText("Compare", { exact: true }).click();
    const images = w.getByTestId("compare-image");
    await expect(images.first()).toBeVisible({ timeout: 10_000 });
    const layouts = w.getByTestId("compare-layout-controls").getByRole("button");
    const factors = await zoomFactors(w, {
      point: async () => centre(await images.first().boundingBox()),
      read: () => scaleOf(images.first()),
      reset: async () => {
        if ((await scaleOf(images.first())) === 1) return;
        // A layout change resets the zoom.
        await layouts.nth(1).click();
        await layouts.nth(0).click();
        await expect.poll(() => scaleOf(images.first())).toBe(1);
      },
    });
    expect(factors.notch).toBeCloseTo(EXPECTED.notch, 3);
    expect(factors.trackpad).toBeCloseTo(EXPECTED.trackpad, 3);
    expect(factors.pinch).toBeCloseTo(EXPECTED.pinch, 3);
    // Both sides zoom together.
    await feed(w, centre(await images.first().boundingBox()), NOTCH);
    await expect.poll(() => scaleOf(images.nth(1))).toBeCloseTo(EXPECTED.notch, 3);
  } finally {
    await closeApp(ctx.app, ctx.userDataDir);
  }
});

test("collage: a cell zooms by the same rule, and shift zooms finer", async () => {
  const ctx = await launchApp({ testName: "wheel-zoom-collage" });
  try {
    const w = ctx.window;
    const cards = galleryCards(w);
    await expect(cards.nth(1)).toBeVisible({ timeout: 10_000 });
    await cards.nth(0).click();
    await cards.nth(1).click({ modifiers: ["Shift"] });
    await cards.nth(0).click({ button: "right" });
    await w.getByText(/^Collage$/).click();
    const canvas = w.getByTestId("collage-canvas");
    await expect(canvas).toBeVisible({ timeout: 10_000 });
    // The canvas mounts a frame before the overlay hands it the photos and the
    // layout (an effect sets them), and a click in that frame selects nothing:
    // CI clicked 13 ms after opening and the zoom slider never came. The image
    // list fills in the same render as the layout, so wait for it.
    await expect(w.getByTestId("collage-image-list").locator("> *")).toHaveCount(2);
    const box = await canvas.boundingBox();
    const cell = { x: box.x + box.width * 0.25, y: box.y + box.height * 0.25 };
    await w.mouse.click(cell.x, cell.y);
    // The panel's zoom slider follows the selected cell, to 0.01.
    const slider = w.locator("input[type='range'][min='0.5'][max='5']");
    await expect(slider).toBeVisible({ timeout: 5_000 });
    const read = async () => Number(await slider.inputValue());
    const reset = async () => {
      if ((await read()) === 1) return;
      await slider.evaluate((el) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, "1");
        el.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await expect.poll(read).toBe(1);
    };
    const factors = await zoomFactors(w, { point: async () => cell, read, reset });
    expect(Math.abs(factors.notch - EXPECTED.notch)).toBeLessThanOrEqual(0.006);
    expect(Math.abs(factors.trackpad - EXPECTED.trackpad)).toBeLessThanOrEqual(0.006);
    expect(Math.abs(factors.pinch - EXPECTED.pinch)).toBeLessThanOrEqual(0.006);

    // Shift + wheel: a quarter of the rate, read from deltaX when macOS has
    // turned the wheel horizontal.
    await w.evaluate(({ x, y }) => {
      const target = document.elementFromPoint(x, y);
      target.dispatchEvent(new WheelEvent("wheel", {
        deltaX: -100, deltaY: 0, shiftKey: true, clientX: x, clientY: y, bubbles: true, cancelable: true,
      }));
    }, cell);
    await expect.poll(read).toBe(Number((EXPECTED.notch ** 0.25).toFixed(2)));
  } finally {
    await closeApp(ctx.app, ctx.userDataDir);
  }
});

test("editor: the workspace zooms by the same rule", async () => {
  const fixturePath = await ensureFixture();
  const ctx = await launchApp({ testName: "wheel-zoom-editor" });
  try {
    const w = ctx.window;
    const state = () => w.evaluate(() => window.__afterframeTest.getState());
    await w.evaluate((p) => window.__afterframeTest.openEditor(p), fixturePath);
    await expect(w.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 15_000 });
    await waitForEditor(w, { preview: true });
    await w.evaluate(() => window.__afterframeTest.setTool("crop"));
    const viewport = w.locator("[data-editor-viewport='true']");
    const base = (await state()).imageZoom;
    const factors = await zoomFactors(w, {
      point: async () => {
        const b = await viewport.boundingBox();
        const r = (await state()).cropRect;
        return { x: b.x + r.x + r.width / 2, y: b.y + r.y + r.height / 2 };
      },
      read: async () => (await state()).imageZoom,
      // A gesture becomes a history entry 160 ms after its last event. A slow
      // machine can pause that long mid-gesture and make it two, so undo until
      // the zoom is back.
      settled: () => w.waitForTimeout(300),
      reset: async () => {
        for (let i = 0; i < 5 && Math.abs((await state()).imageZoom - base) >= 1e-9; i += 1) {
          await w.evaluate(() => window.__afterframeTest.undo());
          await w.waitForTimeout(50);
        }
        expect((await state()).imageZoom).toBeCloseTo(base, 9);
      },
    });
    expect(factors.notch).toBeCloseTo(EXPECTED.notch, 3);
    expect(factors.trackpad).toBeCloseTo(EXPECTED.trackpad, 3);
    expect(factors.pinch).toBeCloseTo(EXPECTED.pinch, 3);
  } finally {
    await closeApp(ctx.app, ctx.userDataDir);
  }
});
