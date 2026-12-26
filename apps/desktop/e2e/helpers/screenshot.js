const sharp = require("sharp");

// CDP's clipped Page.captureScreenshot temporarily presents the clipped surface
// in our transparent macOS Electron window. Polling locator.screenshot() makes
// the entire app visibly flicker. Capture the existing full surface through
// Electron, then crop the pixels without changing what the window displays.
// `captured`: called once the window's picture is taken and before it is encoded (which
// takes a while), to read what the page had then (184 #13: whether a picture the stage
// makes 150 ms after a pan had been made by the shot).
//
// Without the toasts and job cards (CornerCards), which stand over the editor's stage and come
// and go in their own time: a save is said 20 s, a job is listed whenever it starts.
async function captureElement(app, page, locator, options = {}) {
  await locator.waitFor({ state: "visible" });
  const areHidden = await page.evaluate(async () => {
    const cards = document.querySelector('[data-testid="corner-cards"]');
    if (!cards?.offsetHeight) return false; // none: the shot is at once
    cards.style.display = "none"; // a toast's transition would keep it visible a while
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return true;
  });
  try {
    return await capture(app, page, locator, options);
  } finally {
    if (areHidden) await page.evaluate(() => { document.querySelector('[data-testid="corner-cards"]').style.display = ""; });
  }
}

async function capture(app, page, locator, { captured = null } = {}) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const box = await locator.boundingBox();
  const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  if (!box || box.width <= 0 || box.height <= 0 || box.x < 0 || box.y < 0
    || box.x + box.width > viewport.width || box.y + box.height > viewport.height) {
    throw new Error("captureElement requires an element fully inside the visible viewport");
  }
  const browserWindow = await app.browserWindow(page);
  let dataUrl;
  try {
    if (captured) {
      await browserWindow.evaluate(async (win) => {
        globalThis.__e2eCapture = await win.webContents.capturePage();
      });
      await captured();
      dataUrl = await browserWindow.evaluate(() => {
        const image = globalThis.__e2eCapture;
        delete globalThis.__e2eCapture;
        return image.toDataURL();
      });
    } else {
      dataUrl = await browserWindow.evaluate(async (win) =>
        (await win.webContents.capturePage()).toDataURL());
    }
  } finally {
    await browserWindow.dispose();
  }
  const pixels = sharp(Buffer.from(dataUrl.split(",")[1], "base64"));
  const { width, height } = await pixels.metadata();
  if (!width || !height) {
    // capturePage() returns an empty image when the window is occluded,
    // minimized or not painted yet; say so instead of failing inside extract().
    throw new Error("captureElement: capturePage() returned an empty image — is the app window visible?");
  }
  const scaleX = width / viewport.width;
  const scaleY = height / viewport.height;
  const left = Math.floor(box.x * scaleX);
  const top = Math.floor(box.y * scaleY);
  return pixels.extract({
    left, top,
    width: Math.min(width, Math.ceil((box.x + box.width) * scaleX)) - left,
    height: Math.min(height, Math.ceil((box.y + box.height) * scaleY)) - top,
  }).png().toBuffer();
}

// What the editor shows of the picture a save writes: the composed output with
// margins, a ratio or a camera, else the crop (the whole photo without one).
// The layers, their masks and the straightened photo are in it, which
// sampleDisplayPixel (the photo's own canvas, not there in a frame) has none of.
// For Properties and the pages in it that leave the output on screen whole (LUT, the
// templates, the stickers);
// deselect first, or the selection's handles are in the picture too. Returns
// (fx, fy) => [r, g, b], 0..1 across that picture.
// In a frame it is read where the stage's canvas paints the artboard (its box on the page),
// which is the layout's outputRect put on the screen's px: read by the layout's rect, up
// to half a px from that, a column of samples fell a px over an edge (R5's C4b: 132's
// camera-screen-stack turned, in GitHub's 1024 × 681 window, outputRect x 230.48 w 167.03
// painted at 230 w 167, read 30.67 against the file where the screen was the canvas pixel
// for pixel). That box is held to be the layout's rect on the screen's px: each edge and
// the size within half a px of it. Read so, what is on screen is what the canvas drew
// (132's "as drawn"), so a spec reading both learns from this one only that the canvas is
// put there and shown as drawn. The old reading of that cell was C0's 20.56 (passing) plus
// what R5's C3 changed there: the stack's photo drawn where the plan has it on that canvas's
// px, its left and right edge columns the background (C0 blended them, as the file made
// smaller does), "as drawn" 0.65 to 10.63 in that cell.
//
// On the export's lattice (R5's C5b: stageLattice.exact) the artboard is the plan a save at
// the stage's width makes, W × H of the screen's px: the painted box is stageRect, put at the
// viewport's corner from the screen's px before it (c), to a thousandth of a px; its corner
// and width within half a px of the layout's rect (and c, which is 0 where the viewport is on
// the screen's px: every window the specs run in); its canvas W × H; and its height the
// lattice's, within its two roundings of the layout's shape (W·h/w), not the layout's rect
// on screen's, which has the preview's shape (a 3000 × 2000 photo's preview is 2200 × 1467).
// That H is the file's at W is held by 184 #3, 184 #17 and 173 (against a save). Past the
// canvas's caps (R5's C6b-2: stageLattice.windowed) its canvas is smaller, stretched over the
// box, and what of it is seen is the frame's window's (windowWrong).
async function captureComposed(app, page) {
  const view = page.locator("[data-editor-viewport]");
  const { rect, layout } = await page.evaluate(() => {
    const s = window.__afterframeTest.getState();
    const pad = s.board.size.pad;
    const framed = !!(pad.top || pad.right || pad.bottom || pad.left || s.board.size.aspect || (s.frame?.visible ? s.frame.params.mockup : null));
    if (!framed) return { rect: s.outputContentRect, layout: null };
    const viewport = document.querySelector("[data-editor-viewport]");
    const canvases = viewport.querySelectorAll("canvas[data-plan-canvas]");
    if (canvases.length !== 1) throw new Error(`captureComposed: ${canvases.length} canvases paint the artboard, not one`);
    const [box, origin] = [canvases[0].getBoundingClientRect(), viewport.getBoundingClientRect()];
    const dpr = window.devicePixelRatio;
    // Past the caps (R5's C6b-2), the frame's window: its box on the viewport and its px.
    const windows = viewport.querySelectorAll("canvas[data-plan-window]");
    const win = s.stageLattice?.windowed && windows.length === 1 && windows[0].getBoundingClientRect();
    const lattice = s.stageLattice?.exact ? {
      ...s.stageLattice, stageRect: s.stageRect, backing: [canvases[0].width, canvases[0].height],
      size: window.__afterframeTest.getLayout().size,
      c: { x: (Math.round(origin.left * dpr) - origin.left * dpr) / dpr, y: (Math.round(origin.top * dpr) - origin.top * dpr) / dpr },
      window: s.stageLattice.windowed ? {
        count: windows.length, settled: window.__afterframeTest.getPlanCanvas().window?.settled ?? false,
        box: win && { x: win.left - origin.left, y: win.top - origin.top, width: win.width, height: win.height },
        backing: win && [windows[0].width, windows[0].height], seen: { width: origin.width, height: origin.height },
      } : null,
    } : null;
    return {
      rect: { x: box.left - origin.left, y: box.top - origin.top, width: box.width, height: box.height },
      layout: { rect: s.outputRect, dpr, lattice },
    };
  });
  if (!rect) throw new Error("captureComposed: the editor shows no picture yet");
  if (layout?.lattice) {
    const { W, H, stageRect, backing, size, c, window: win } = layout.lattice;
    const painted = { x: stageRect.x + c.x, y: stageRect.y + c.y, width: W / layout.dpr, height: H / layout.dpr };
    const off = ["x", "y", "width", "height"].filter((side) => !(Math.abs(rect[side] - painted[side]) <= 1e-3));
    const near = { x: 0.5 / layout.dpr + Math.abs(c.x) + 1e-6, y: 0.5 / layout.dpr + Math.abs(c.y) + 1e-6, width: 0.5 / layout.dpr + 1e-6 };
    const apart = ["x", "y", "width"].filter((side) => !(Math.abs(rect[side] - layout.rect[side]) <= near[side]));
    const wrong = [
      ...(off.length ? [`not stageRect's box ${JSON.stringify(painted)} (${off.join(", ")})`] : []),
      ...(apart.length ? [`not the layout's ${JSON.stringify(layout.rect)} on the screen's px (${apart.join(", ")})`] : []),
      ...(!win && (backing[0] !== W || backing[1] !== H) ? [`its canvas ${backing.join(" × ")}, not the lattice's ${W} × ${H}`] : []),
      ...(win ? windowWrong(win, { painted, dpr: layout.dpr, c }) : []),
      ...(!(Math.abs(H - (W * size.h) / size.w) <= 1 + 1e-6) ? [`its height ${H} more than 1 px from the layout's ${(W * size.h) / size.w}`] : []),
    ];
    if (wrong.length) throw new Error(`captureComposed: the artboard on the lattice is painted at ${JSON.stringify(rect)}: ${wrong.join("; ")}`);
  } else if (layout) {
    const near = 0.5 / layout.dpr + 1e-6;
    const apart = ["x", "y", "width", "height"].filter((side) => !(Math.abs(rect[side] - layout.rect[side]) <= near));
    if (apart.length) {
      throw new Error(`captureComposed: the artboard is painted at ${JSON.stringify(rect)}, not the layout's ${JSON.stringify(layout.rect)} on the screen's px (${apart.join(", ")})`);
    }
  }
  const box = await view.boundingBox();
  const { data, info } = await sharp(await captureElement(app, page, view))
    .removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const kx = info.width / box.width, ky = info.height / box.height;
  return (fx, fy) => {
    const x = Math.round((rect.x + fx * rect.width) * kx - 0.5);
    const y = Math.round((rect.y + fy * rect.height) * ky - 0.5);
    if (x < 0 || y < 0 || x >= info.width || y >= info.height) {
      throw new Error(`captureComposed: (${fx}, ${fy}) is outside the editor's viewport`);
    }
    const i = (y * info.width + x) * info.channels;
    return [data[i], data[i + 1], data[i + 2]];
  };
}

// What is wrong with the frame's window of an artboard on the lattice past the caps (R5's
// C6b-2), which draws what is seen of it one to one: one, drawn for what is seen, its px the
// screen's and on them (its css box × dpr its backing, its corner on a screen px), and over
// all of the artboard the viewport shows.
function windowWrong(win, { painted, dpr, c }) {
  if (win.count !== 1) return [`${win.count} windows over it, not one`];
  const wrong = [];
  if (!win.settled) wrong.push("its window not drawn for what is seen");
  const { box, backing, seen } = win;
  if (!(Math.abs(box.width * dpr - backing[0]) <= 1e-3 && Math.abs(box.height * dpr - backing[1]) <= 1e-3)) {
    wrong.push(`its window ${backing.join(" × ")} px over ${box.width} × ${box.height} css px, not one to one`);
  }
  for (const axis of ["x", "y"]) {
    const v = (box[axis] - c[axis]) * dpr;
    if (Math.abs(v - Math.round(v)) > 1e-3) wrong.push(`its window's ${axis} ${box[axis]}, off the screen's px`);
  }
  const shown = {
    x0: Math.max(0, painted.x), y0: Math.max(0, painted.y),
    x1: Math.min(seen.width, painted.x + painted.width), y1: Math.min(seen.height, painted.y + painted.height),
  };
  const near = 1e-3;
  if (box.x > shown.x0 + near || box.y > shown.y0 + near || box.x + box.width < shown.x1 - near || box.y + box.height < shown.y1 - near) {
    wrong.push(`its window ${JSON.stringify(box)} short of what the viewport shows of it, ${JSON.stringify(shown)}`);
  }
  return wrong;
}

// One pixel of it. Each call takes a screenshot: for more than a few, sample
// one captureComposed().
async function sampleComposedPixel(app, page, fx, fy) {
  return (await captureComposed(app, page))(fx, fy);
}

module.exports = { captureElement, captureComposed, sampleComposedPixel };
