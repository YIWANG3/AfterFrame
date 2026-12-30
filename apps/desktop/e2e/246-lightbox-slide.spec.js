// In the lightbox the photos lie side by side: an arrow key, a drag or two
// fingers sideways slide the next one in, and the bars come in from the
// window's edges. A photo stops at its place: only an arrow with no photo to
// go to takes it a little past, and it comes back.

const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");
const { lightbox, revealLightboxControl } = require("./helpers/lightbox");

let ctx;
const w = () => ctx.window;
const viewport = () => w().locator("[data-lightbox-viewport='true']");
const position = () => w().locator("[data-lightbox-position]");
const shows = (index) => expect(position()).toContainText(new RegExp(`^\\s*${index}\\s*/\\s*14`));
const middle = async () => {
  const { x, y, width, height } = await viewport().boundingBox();
  return { x: x + width / 2, y: y + height / 2, width };
};

// Every frame from here on: which photo is shown, how far it is from its place,
// and how many neighbours are drawn beside it.
const watch = () => w().evaluate(() => {
  const stage = document.querySelector("[data-lightbox-viewport='true']");
  window.__slide = [];
  const look = () => {
    const stack = [...stage.querySelectorAll("*")].find((el) => el.style.translate);
    window.__slide.push({
      at: parseInt(document.querySelector("[data-lightbox-position]")?.textContent, 10),
      away: stack ? parseFloat(stack.style.translate.replace("calc(", "")) : 0,
      beside: [...stage.querySelectorAll("[data-page]")].filter((el) => el.style.visibility === "visible").length,
    });
    window.__slideFrame = requestAnimationFrame(look);
  };
  cancelAnimationFrame(window.__slideFrame);
  look();
});
const slid = () => w().evaluate(() => window.__slide.filter((frame) => frame.away && frame.beside).length);
const atRest = () => expect.poll(() => w().evaluate(() => window.__slide.at(-1))).toMatchObject({ away: 0, beside: 0 });
// Watched from before the page was turned: it slid there, and has stopped. The
// number changes before the first frame of the slide is drawn, and until then
// the photos look at rest (CI's Mac, 2026-12-28).
async function turnedTo(index) {
  await shows(index);
  await expect.poll(slid, { message: "frames with both photos on the screen" }).toBeGreaterThan(2);
  await atRest();
}

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "lightbox-slide" });
  await expect(galleryCards(w())).toHaveCount(14, { timeout: 30_000 });
  await galleryCards(w()).first().dblclick();
  await expect(lightbox(w())).toBeVisible();
  await shows(1);
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
});

test("an arrow key slides the next photo in, and the last one gives a little", async () => {
  await watch();
  await w().keyboard.press("ArrowRight");
  await turnedTo(2);

  // Before the first there is nothing: it moves and comes back.
  await watch();
  await w().keyboard.press("ArrowLeft");
  await turnedTo(1);
  await watch();
  await w().keyboard.press("ArrowLeft");
  await expect.poll(() => w().evaluate(() => window.__slide.some((frame) => frame.away > 0))).toBe(true);
  await atRest();
  await shows(1);
});

test("a drag turns the page when it goes far enough, and comes back when it does not", async () => {
  const at = await middle();
  await watch();
  const drag = async (share) => {
    await w().mouse.move(at.x, at.y);
    await w().mouse.down();
    await w().mouse.move(at.x - at.width * share, at.y, { steps: 6 });
    await expect.poll(() => w().evaluate(() => window.__slide.at(-1).away)).not.toBe(0);
    // Held still first, or a quick hand would count as a flick.
    await w().waitForTimeout(150);
    await w().mouse.up();
  };
  await drag(0.1);
  await atRest();
  await shows(1);
  await drag(0.4);
  await shows(2);
  await atRest();
});

test("two fingers sideways turn the page", async () => {
  const at = await middle();
  await w().mouse.move(at.x, at.y);
  await watch();
  await w().mouse.wheel(at.width * 0.4, 0);
  await turnedTo(3);
});

test("the bars wait beyond the window's edges and come in for the pointer", async () => {
  const at = await middle();
  const header = w().locator("[data-layer='lightbox'] > div[data-lightbox-control='true']");
  const bottom = w().locator("[data-layer='lightbox'] > div[data-lightbox-control='bottom']").first();
  await w().mouse.move(at.x, at.y);
  await expect(lightbox(w())).toHaveAttribute("data-lightbox-controls-hidden", "true");
  // Above the lightbox: on Windows that is under the window's own title bar,
  // which is drawn over it.
  const edge = (await lightbox(w()).boundingBox()).y;
  await expect.poll(async () => { const { y, height } = await header.boundingBox(); return y + height; }).toBeLessThanOrEqual(edge + 0.5);
  await expect(bottom).not.toBeInViewport();
  await revealLightboxControl(w(), w().getByRole("button", { name: "Pin preview controls", includeHidden: true }));
  expect((await header.boundingBox()).y).toBeCloseTo(edge, 0);
  await expect(bottom).toBeInViewport();
});

test("with reduced motion the next photo is simply there", async () => {
  await w().emulateMedia({ reducedMotion: "reduce" });
  const at = parseInt(await position().textContent(), 10);
  await watch();
  await w().keyboard.press("ArrowRight");
  await shows(at + 1);
  await atRest();
  expect(await slid()).toBe(0);
  await w().emulateMedia({ reducedMotion: null });
});

test("turned straight back, the first photo and the last stop at their place", async () => {
  const press = (key) => w().keyboard.press(key);
  // `beyond`: the side with no photo, where an arrow gives a little.
  const turnBack = async ({ card, index, away, back, beyond }) => {
    await card.dblclick();
    await shows(index);
    // One turn at a time first: there is a slide here (a video has none).
    await watch();
    await press(away);
    await expect.poll(slid).toBeGreaterThan(2);
    await atRest();
    await watch();
    await press(back);
    await turnedTo(index);

    // Both keys at once, so that the second comes before the photo has moved far.
    await watch();
    await Promise.all([press(away), press(back)]);
    await shows(index);
    // The number is there before the first frame of the way back.
    await w().evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await atRest();
    const past = await w().evaluate(([at, side]) => Math.max(...window.__slide.filter((frame) => frame.at === at).map((frame) => frame.away * side)), [index, beyond]);
    expect.soft(past, `photo ${index}, % of the stage past its place`).toBeLessThanOrEqual(0);
    await press("Escape");
    await expect(lightbox(w())).toBeHidden();
  };

  // A machine may have animations turned off (Windows Server).
  await w().emulateMedia({ reducedMotion: "no-preference" });
  await press("Escape");
  await expect(lightbox(w())).toBeHidden();
  await turnBack({ card: galleryCards(w()).first(), index: 1, away: "ArrowRight", back: "ArrowLeft", beyond: 1 });
  // By name from the end: the video, which is last otherwise, comes first.
  const toolbar = w().locator(".app-toolbar");
  await toolbar.getByRole("button", { name: /^Imported/ }).click();
  await toolbar.getByRole("button", { name: "Name Z-A", exact: true }).click();
  await expect(galleryCards(w()).last()).toContainText("001-red");
  await turnBack({ card: galleryCards(w()).last(), index: 14, away: "ArrowLeft", back: "ArrowRight", beyond: -1 });
});
