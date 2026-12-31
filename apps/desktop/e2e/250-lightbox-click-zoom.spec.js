// A photo that fits the lightbox shows a magnifier under the pointer, and a
// click zooms in on the spot it points at. A double-click comes to what it
// always did: in on that spot, and back to where the photo fits. Both take the
// photo there in one short move, which the wheel, a drag, the next photo or
// closing can take over at any point. Where a click zooms nothing (beside the
// photo, on a video, a photo that won't load) there is no magnifier either.
// e2e/22 and e2e/127 are what the photo's layers do during a zoom.

const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");
const { lightbox } = require("./helpers/lightbox");

let ctx, w;
const viewport = () => w.locator("[data-lightbox-viewport='true']");
const photo = () => viewport().locator("[data-lightbox-layer='preview']");
const stack = () => viewport().locator("[data-lightbox-photo]");
const shows = (index) => expect(w.locator("[data-lightbox-position]")).toContainText(new RegExp(`^\\s*${index}\\s*/\\s*14`));
const frames = () => w.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
// What the pointer looks like, as the window has it. Electron calls the plain
// arrow "pointer" (and a link's hand "hand").
const ARROW = "pointer";
const cursor = () => ctx.app.evaluate(() => globalThis.__cursor);
const box = () => photo().evaluate((image) => {
  const { x, y, width, height } = image.getBoundingClientRect();
  return { x, y, width, height };
});
const scale = () => photo().evaluate((image) => image.getBoundingClientRect().width / image.offsetWidth);
// Where a double-click has always zoomed in to.
const zoomedIn = (fitted) => Math.min(8, Math.max(1, fitted * 2));

// The photo has stopped.
async function rest() {
  await expect.poll(async () => {
    const before = await box();
    await frames();
    return JSON.stringify(before) === JSON.stringify(await box());
  }).toBe(true);
  return box();
}
function expectSame(now, then, within = 0.5) {
  for (const side of ["x", "y", "width", "height"]) expect(Math.abs(now[side] - then[side]), side).toBeLessThan(within);
}

// Every frame from here on: where the photo is.
const watch = () => w.evaluate(() => {
  const image = document.querySelector("[data-lightbox-layer='preview']");
  window.__seen = [];
  const look = () => {
    const { x, y, width } = image.getBoundingClientRect();
    window.__seen.push({ x, y, width });
    window.__watching = requestAnimationFrame(look);
  };
  cancelAnimationFrame(window.__watching);
  look();
});
const seen = () => w.evaluate(() => { cancelAnimationFrame(window.__watching); return window.__seen; });
// The sizes it went through, each once.
const sizes = (list) => list.map(({ width }) => width).filter((width, i, all) => i === 0 || Math.abs(width - all[i - 1]) > 0.01);

// A spot on the photo off its middle, as a share of it and in the window.
const SPOT = { x: 0.3, y: 0.35 };
const spotOf = (at) => ({ x: at.x + at.width * SPOT.x, y: at.y + at.height * SPOT.y });

test.beforeAll(async () => {
  test.setTimeout(120_000);
  ctx = await launchApp({ testName: "lightbox-click-zoom" });
  w = ctx.window;
  await ctx.app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].webContents.on("cursor-changed", (_event, type) => { globalThis.__cursor = type; });
  });
  await expect(galleryCards(w)).toHaveCount(14, { timeout: 30_000 });
});
test.afterAll(async () => { if (ctx) await closeApp(ctx.app, ctx.userDataDir); });

test.beforeEach(async () => {
  await w.emulateMedia({ reducedMotion: "no-preference" });
  await galleryCards(w).first().dblclick();
  await expect(photo()).toBeVisible({ timeout: 10_000 });
  await expect(lightbox(w)).not.toHaveAttribute("data-photo-motion");
  await shows(1);
  await rest();
});
test.afterEach(async () => {
  if (await lightbox(w).count()) await w.keyboard.press("Escape");
  await expect(lightbox(w)).toHaveCount(0);
});

test("a click on a photo that fits zooms in on the spot it points at, in one move", async () => {
  const fitted = await box();
  const fit = await scale();
  const at = spotOf(fitted);
  await w.mouse.move(at.x, at.y);
  await expect.poll(cursor).toBe("zoom-in");

  await watch();
  await w.mouse.click(at.x, at.y);
  await expect(stack()).toHaveAttribute("data-lightbox-photo", "zoomed");
  const zoomed = await rest();
  const list = await seen();
  expect(zoomed.width / fitted.width).toBeCloseTo(zoomedIn(fit) / fit, 3);
  // It grew there, and the spot clicked never left the pointer.
  const grew = sizes(list);
  expect(grew.length).toBeGreaterThan(4);
  expect(grew).toEqual([...grew].sort((a, b) => a - b));
  const height = fitted.height / fitted.width;
  for (const { x, y, width } of list) {
    expect(Math.abs(x + width * SPOT.x - at.x)).toBeLessThan(1);
    expect(Math.abs(y + width * height * SPOT.y - at.y)).toBeLessThan(1);
  }

  // Now a hand is there to move it, and a click does nothing.
  await w.mouse.move(at.x + 1, at.y);
  await expect.poll(cursor).toBe("grab");
  await w.mouse.click(at.x, at.y);
  await frames();
  expectSame(await rest(), zoomed);
});

for (const [how, pause] of [["quick", 0], ["slow", 140]]) {
  test(`a ${how} double-click zooms in on the spot, and another puts the photo back`, async () => {
    const fitted = await box();
    const fit = await scale();
    const at = spotOf(fitted);
    // As a hand does it: the second click a little off the first.
    const doubleClick = async () => {
      await w.mouse.move(at.x, at.y);
      await w.mouse.down();
      await w.mouse.up();
      if (pause) await w.waitForTimeout(pause);
      await w.mouse.move(at.x + 2, at.y + 1);
      await w.mouse.down({ clickCount: 2 });
      await w.mouse.up({ clickCount: 2 });
    };
    await watch();
    await doubleClick();
    const zoomed = await rest();
    let went = sizes(await seen());
    expect(zoomed.width / fitted.width).toBeCloseTo(zoomedIn(fit) / fit, 3);
    expect(Math.abs(spotOf(zoomed).x - at.x)).toBeLessThan(3);
    expect(Math.abs(spotOf(zoomed).y - at.y)).toBeLessThan(3);
    // In, and not out again with the second click.
    expect(went.length).toBeGreaterThan(4);
    expect(went).toEqual([...went].sort((a, b) => a - b));

    await watch();
    await doubleClick();
    await expect(stack()).toHaveAttribute("data-lightbox-photo", "");
    expectSame(await rest(), fitted);
    went = sizes(await seen());
    expect(went.length).toBeGreaterThan(4);
    expect(went).toEqual([...went].sort((a, b) => b - a));
  });
}

// It is going to where it fits, so a click that comes before it is there finds
// it as one that does.
for (const how of ["click", "dblclick"]) {
  test(`on its way back a ${how} takes the photo in again`, async () => {
    const fitted = await box();
    const at = spotOf(fitted);
    await w.mouse.click(at.x, at.y);
    const zoomed = await rest();
    expect(zoomed.width).toBeGreaterThan(fitted.width * 1.1);

    await watch();
    await w.mouse.dblclick(at.x, at.y);
    await w.waitForFunction((width) => window.__seen.at(-1).width < width, zoomed.width - 1);
    await w.mouse[how](at.x, at.y);
    expectSame(await rest(), zoomed, 1);
    await expect(stack()).toHaveAttribute("data-lightbox-photo", "zoomed");
    const went = sizes(await seen());
    const turn = went.indexOf(Math.min(...went));
    expect(turn).toBeGreaterThan(0);
    expect(went.slice(0, turn + 1)).toEqual(went.slice(0, turn + 1).sort((a, b) => b - a));
    expect(went.slice(turn)).toEqual(went.slice(turn).sort((a, b) => a - b));
  });
}

test("a press that moved is no click, and beside the photo there is nothing to zoom", async () => {
  const fitted = await box();
  const at = spotOf(fitted);
  const drag = async (...points) => {
    await w.mouse.move(at.x, at.y);
    await w.mouse.down();
    for (const [dx, dy] of points) await w.mouse.move(at.x + dx, at.y + dy, { steps: 4 });
    await w.mouse.up();
    await frames();
  };
  // Down, where nothing goes along, and aside and back, where the photos do.
  for (const points of [[[0, 60]], [[0, 60], [0, 0]], [[90, 0], [0, 0]]]) {
    await drag(...points);
    expectSame(await rest(), fitted);
    await expect(stack()).toHaveAttribute("data-lightbox-photo", "");
  }
  // On to the next photo, which fits.
  await drag([-0.6 * fitted.width, 0]);
  await shows(2);
  const upright = await rest();
  await expect(stack()).toHaveAttribute("data-lightbox-photo", "");

  // An upright one, with room beside it.
  const stage = await viewport().boundingBox();
  const beside = { x: (stage.x + upright.x) / 2, y: stage.y + stage.height * 0.3 };
  expect(upright.x - beside.x).toBeGreaterThan(20);
  await w.mouse.move(spotOf(upright).x, spotOf(upright).y);
  await expect.poll(cursor).toBe("zoom-in");
  await w.mouse.move(beside.x, beside.y);
  await expect.poll(cursor).toBe(ARROW);
  await w.mouse.click(beside.x, beside.y);
  await frames();
  expectSame(await rest(), upright);
});

test("what comes during the move goes on from where the photo is", async () => {
  const fitted = await box();
  const fit = await scale();
  const at = spotOf(fitted);

  // The wheel, a notch in, at a frame half-way there.
  await w.evaluate(({ x, y, width }) => {
    const image = document.querySelector("[data-lightbox-layer='preview']");
    const size = () => image.getBoundingClientRect().width;
    window.__wheel = new Promise((done) => {
      const look = () => {
        const now = size();
        if (now < width * 1.1) { requestAnimationFrame(look); return; }
        image.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, clientX: x, clientY: y, bubbles: true, cancelable: true }));
        requestAnimationFrame(() => requestAnimationFrame(() => done({ now, then: size() })));
      };
      look();
    });
  }, { ...at, width: fitted.width });
  await w.mouse.click(at.x, at.y);
  const { now, then } = await w.evaluate(() => window.__wheel);
  expect(then / now).toBeCloseTo(1.35, 2);
  const wheeled = await rest();
  expect(wheeled.width).toBeCloseTo(then, 1);
  expect(Math.abs(spotOf(wheeled).x - at.x)).toBeLessThan(1);
  await w.mouse.dblclick(at.x, at.y);
  expectSame(await rest(), fitted);

  // A drag: the photo is zoomed all the same, and the spot goes with the pointer.
  const drag = async () => {
    await w.mouse.down();
    await w.mouse.move(at.x + 60, at.y + 40, { steps: 3 });
    await w.mouse.up();
  };
  await w.mouse.click(at.x, at.y);
  await drag();
  const dragged = await rest();
  expect(dragged.width / fitted.width).toBeCloseTo(zoomedIn(fit) / fit, 3);
  expect(Math.abs(spotOf(dragged).x - at.x - 60)).toBeLessThan(1);
  expect(Math.abs(spotOf(dragged).y - at.y - 40)).toBeLessThan(1);
  // On its way back it gets back.
  await w.mouse.dblclick(at.x, at.y);
  await w.mouse.move(at.x, at.y);
  await drag();
  expectSame(await rest(), fitted);
  await shows(1);

  // The next photo comes up as it fits, and stays so.
  await w.mouse.click(at.x, at.y);
  await w.keyboard.press("ArrowRight");
  await shows(2);
  await expect(photo()).toBeVisible();
  await rest();
  await expect(stack()).toHaveAttribute("data-lightbox-photo", "");
  await w.keyboard.press("ArrowLeft");
  await shows(1);
  await expect(photo()).toBeVisible();
  expectSame(await rest(), fitted);

  // Closing.
  await w.mouse.click(at.x, at.y);
  await w.keyboard.press("Escape");
  await expect(lightbox(w)).toHaveCount(0);
});

test("with reduced motion the photo is simply zoomed", async () => {
  await w.emulateMedia({ reducedMotion: "reduce" });
  const fitted = await box();
  const fit = await scale();
  const at = spotOf(fitted);
  await watch();
  await w.mouse.click(at.x, at.y);
  await expect(stack()).toHaveAttribute("data-lightbox-photo", "zoomed");
  const zoomed = await rest();
  expect(zoomed.width / fitted.width).toBeCloseTo(zoomedIn(fit) / fit, 3);
  expect(sizes(await seen())).toHaveLength(2);
  await watch();
  await w.mouse.dblclick(at.x, at.y);
  expectSame(await rest(), fitted);
  expect(sizes(await seen())).toHaveLength(2);
});

test("a video, and a photo that will not load, show no magnifier and are not zoomed", async () => {
  // Every source of the photo turns out unreadable.
  const failed = viewport().getByText("Failed to load image");
  await expect(async () => {
    if (await failed.count()) return;
    await photo().dispatchEvent("error");
    await expect(failed).toBeVisible({ timeout: 500 });
  }).toPass();
  const stage = await viewport().boundingBox();
  const middle = { x: stage.x + stage.width / 2, y: stage.y + stage.height / 2 };
  await w.mouse.move(middle.x + 20, middle.y + 20);
  await expect.poll(cursor).toBe(ARROW);
  await w.mouse.click(middle.x + 20, middle.y + 20);
  await frames();
  await expect(stack()).toHaveAttribute("data-lightbox-photo", "");
  await w.keyboard.press("Escape");
  await expect(lightbox(w)).toHaveCount(0);

  await w.locator("[data-gallery-item='true'][data-asset-type='video']").dblclick();
  const player = w.locator("[data-video-engine]");
  await expect(player).toBeVisible({ timeout: 15_000 });
  const clip = await player.boundingBox();
  const room = await viewport().boundingBox();
  for (const [x, y] of [[clip.x + clip.width / 2, clip.y + clip.height / 3], [room.x + 3, room.y + 3]]) {
    await w.mouse.move(x, y);
    await w.mouse.move(x + 2, y + 2);
    await frames();
    expect(await cursor()).not.toBe("zoom-in");
    await w.mouse.click(x, y);
  }
  await expect(player).toBeVisible();
  expectSame(await player.boundingBox(), clip);
});
