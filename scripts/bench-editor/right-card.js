// What the editor's right card costs, in milliseconds and in counts (tally.js), on a build
// with a rail of tools and on one whose card has pages (places.js): the numbers a change of
// the card is held to. Each scene is a launch of its own, about a minute.
//   ONLY=crop-done-save,lut-1200 REPS=5 node scripts/bench-editor/right-card.js
// Scenes:
//   crop-done-save   a photo opened to be cropped, a corner dragged, Done, saved
//   places           each place of the card once, one after the other, as a user first gets
//                    there: what it asks for and loads
//   artboard-photo   the artboard and the photo selected in turn, ten times
//   lut-40, lut-1200, lut-1200-layers
//                    the LUTs, that many of them, -layers with ten layers and a frame on the
//                    photo: opened, the strength dragged, the arrow keys, left, opened again
//   lut-left         what is kept of the LUTs' thumbnails once they are left
// A step's first time in a launch (`first`: its chunk, the scan of the files, the workers are
// all to come) is printed apart from the ones after it (`again`, REPS of them, and their
// median): for more of the first, launch again. spread.js puts several launches side by side.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { PHOTOS, helpers, installSampler, sample, medianOf, fmt, pause, wiggle, CLOCK, cost, openRow, closeEd } = require("./lib");
const { api, state } = require("./backdoor");
const { installPlaces, goTo } = require("./places");
const { installTally, tallied } = require("./tally");
const { writeLuts } = require("./luts");
const { stickerPicture, layerSet, nearOnTheRight, staged } = require("./layer-set");
const { launchApp, closeApp, callTool } = helpers;

const REPS = Number(process.env.REPS || 5);
const STEM = process.env.STEM || "p24";

// The numbers' median over the runs, and of what is counted by name (the requests, the
// chunks) what each run had, or how it differed.
function together(runs) {
  const named = Object.keys(runs[0]).filter((k) => runs[0][k] && typeof runs[0][k] === "object");
  const saying = (k) => [...new Set(runs.map((run) => fmt(run[k])))];
  return { ...medianOf(runs), ...Object.fromEntries(named.map((k) => [k, saying(k).length === 1 ? runs[0][k] : saying(k)])) };
}

// One step: its cost on the main thread (lib.js, `events` of them in it) with what was
// counted, and what fn gives. `after`: ms waited once it is over, whose requests and draws
// are counted with it, and whose longest task is told apart (`afterLongestTask`).
async function step(ctx, fn, { events = 1, after = 0 } = {}) {
  let gave = null;
  const { out, counts } = await tallied(ctx.tally, async () => {
    const own = await cost(ctx.cdp, ctx.window, async () => { gave = await fn(); }, events);
    const rest = after ? await sample(ctx.window, () => pause(after)) : null;
    return { ...own, ...(rest && { afterLongestTask: rest.longestTask }) };
  });
  const { taskMs, scriptMs, styleMs, layoutMs, perEventMs, p95, over33, longtasks, longestTask, afterLongestTask } = out;
  return {
    ...gave, taskMs, scriptMs, styleMs, layoutMs, ...(events > 1 ? { events, perEventMs, p95, over33 } : {}),
    longtasks, longestTask, ...(after ? { afterLongestTask } : {}), ...counts,
  };
}

const say = (scene, name, numbers) => console.log("right-card", scene, name, fmt(numbers));

// `steps(first)` gives { name: numbers } of one round: the first round's, then REPS more and
// their medians.
async function rounds(scene, steps) {
  for (const [name, numbers] of Object.entries(await steps(true))) say(scene, `${name} first`, numbers);
  const again = [];
  for (let rep = 0; rep < REPS; rep++) {
    again.push(await steps(false));
    for (const [name, numbers] of Object.entries(again.at(-1))) say(scene, `${name} rep ${rep + 1}/${REPS}`, numbers);
  }
  if (REPS > 1) for (const name of Object.keys(again[0])) say(scene, `${name} again median`, together(again.map((round) => round[name])));
}

// How long the task of each `type` event took, from the event reaching the page to the task
// after its own: the app's handlers and the render they set off, not the frame's layout and
// paint. `stop()` gives { inputs, inputP50, inputP95 }.
async function timeEvents(window, type) {
  await window.evaluate((kind) => {
    const took = [];
    const channel = new MessageChannel();
    const begun = [];
    channel.port1.onmessage = () => { took.push(performance.now() - begun.shift()); };
    const note = () => { begun.push(performance.now()); channel.port2.postMessage(0); };
    addEventListener(kind, note, { capture: true });
    window.__stopTiming = () => {
      removeEventListener(kind, note, { capture: true });
      channel.port1.close();
      const sorted = took.sort((a, b) => a - b);
      const at = (p) => (sorted.length ? +sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))].toFixed(2) : null);
      return { inputs: sorted.length, inputP50: at(0.5), inputP95: at(0.95) };
    };
  }, type);
  return () => window.evaluate(() => window.__stopTiming());
}

// ── A photo cropped and saved ────────────────────────────────────────────────

// Done pressed in Crop: ms to the stage drawn in the place it goes to, and the main thread's
// own (CDP's TaskDuration, to two frames after).
async function pressDone({ window, cdp }) {
  const taskMs = async () => (await cdp.send("Performance.getMetrics")).metrics.find(({ name }) => name === "TaskDuration").value * 1000;
  const t0 = await taskMs();
  const doneMs = await window.evaluate(async () => {
    const from = performance.now();
    document.querySelector("[data-testid='crop-done']").click();
    const at = await window.__place.until("layers", () => {
      const layers = window.__afterframeTest.getLayerCanvas?.();
      return window.__afterframeTest.getPlanCanvas()?.settled && (layers == null || layers.settled);
    });
    return at - from;
  });
  return { doneMs: +doneMs.toFixed(1), doneTaskMs: +((await taskMs()) - t0).toFixed(2) };
}

async function cropDoneSave(ctx, scene) {
  const { window, row, outDir } = ctx;
  await rounds(scene, async () => {
    const open = await step(ctx, () => window.evaluate(async (item) => {
      const { mounted, preview, edit, basePainted } = await window.__perf.untilOpen(() => window.__afterframeTest.openEditor(item));
      // The large picture and what the panel reads land after.
      await new Promise((resolve) => { setTimeout(resolve, 2500); });
      return { mountedMs: Math.round(mounted), previewMs: Math.round(preview), editMs: Math.round(edit), paintedMs: Math.round(basePainted) };
    }, row));
    if (!open.askedAll) throw new Error(`${scene}: the photo was opened and no request was counted (tally.js)`);
    if (!(await window.evaluate(() => window.__place.there("crop")))) throw new Error(`${scene}: a photo does not open in Crop`);
    const stage = await window.locator("[data-editor-viewport='true']").boundingBox();
    const { cropRect: r } = await state(window);
    const corner = { x: stage.x + r.x + r.width - 12, y: stage.y + r.y + r.height - 12 };
    const crop = await step(ctx, async () => {
      await window.mouse.move(corner.x, corner.y);
      await window.mouse.down();
      for (let i = 1; i <= 60; i++) { await window.mouse.move(corner.x - 2.5 * i, corner.y - 1.8 * i); await pause(8); }
      await window.mouse.up();
    }, { events: 60, after: 600 });
    if ((await state(window)).cropRect.width > r.width - 100) throw new Error(`${scene}: the crop's corner was not dragged`);
    const done = await step(ctx, () => pressDone(ctx), { after: 2500 });
    // What one costs is a few ms, too few to compare: ten more of them, from Crop as it is.
    const tenDones = await step(ctx, async () => {
      const presses = [];
      for (let i = 0; i < 10; i++) {
        await goTo(window, "crop");
        await pause(400);
        presses.push(await pressDone(ctx));
        await pause(400);
      }
      return medianOf(presses);
    });
    const file = path.join(outDir, "saved.jpg");
    fs.rmSync(file, { force: true });
    const save = await step(ctx, () => window.evaluate(async (to) => {
      const t0 = performance.now();
      await window.__afterframeTest.saveAs(to);
      return { saveMs: Math.round(performance.now() - t0) };
    }, file), { after: 1500 });
    if (!fs.existsSync(file)) throw new Error(`${scene}: nothing was saved`);
    await closeEd(window);
    return { open, crop, done, "done ten times": tenDones, save };
  });
}

// ── The card's places ────────────────────────────────────────────────────────

async function eachPlace(ctx, scene) {
  const { window, row, userDataDir } = ctx;
  writeLuts(userDataDir, 40);
  await openRow(window, row);
  for (const place of ["image", "artboard", "frames", "stickers", "cutout", "repaint", "lut", "split", "layers", "crop"]) {
    say(scene, place, await step(ctx, () => window.evaluate(async (name) => {
      const t0 = performance.now();
      window.__place.go(name);
      return { thereMs: Math.round(await window.__place.until(name) - t0) };
    }, place), { after: 2000 }));
  }
}

// ── The artboard and the photo in turn ───────────────────────────────────────

// The panel the templates are in, until every one has its thumbnail.
const lookAtTemplates = (window) => window.evaluate(async () => {
  const cells = () => document.querySelectorAll("[data-frame-template]").length;
  const t0 = performance.now();
  window.__place.go("templates");
  const at = await window.__place.until("templates", () => cells() > 0 && document.querySelectorAll("[data-frame-template] img").length >= cells(), 30000);
  return { shownMs: Math.round(at - t0), templates: cells() };
});

async function artboardPhoto(ctx, scene) {
  const { window, row } = ctx;
  await openRow(window, row);
  const first = await step(ctx, () => lookAtTemplates(window), { after: 1500 });
  if (!first.frameThumbs) throw new Error(`${scene}: the templates' thumbnails were not counted`);
  say(scene, "templates first", first);
  for (let rep = 0; rep < REPS; rep++) {
    say(scene, `ten times rep ${rep + 1}/${REPS}`, await step(ctx, () => window.evaluate(async () => {
      const took = { image: [], artboard: [] };
      for (let i = 0; i < 10; i++) for (const place of ["image", "artboard"]) {
        const t0 = performance.now();
        window.__place.go(place);
        took[place].push(await window.__place.until(place) - t0);
        await new Promise((resolve) => { setTimeout(resolve, 150); });
      }
      const middle = (list) => +list.sort((a, b) => a - b)[5].toFixed(1);
      return { toImageMs: middle(took.image), toArtboardMs: middle(took.artboard) };
    }), { events: 20, after: 1500 }));
  }
}

// ── The LUTs ─────────────────────────────────────────────────────────────────

// The LUTs opened: to the cells there, and to the last picture of those in view (none for
// 600 ms after it).
const openLuts = (window, count) => window.evaluate(async (n) => {
  const cells = () => document.querySelectorAll("[data-lut-cell]").length;
  const t0 = performance.now();
  window.__place.go("lut");
  const cellsMs = Math.round(await window.__place.until("lut", () => cells() >= n, 30000) - t0);
  let [pictures, at] = [0, performance.now()];
  await window.__place.until("lut", () => {
    const now = document.querySelectorAll("[data-lut-cell] img").length;
    if (now !== pictures) [pictures, at] = [now, performance.now()];
    return pictures > 0 && performance.now() - at > 600;
  }, 30000);
  return { cellsMs, picturesMs: Math.round(at - t0), cells: cells(), pictures };
}, count);

// The LUT of that name chosen in its own pack (one that was used is under Recent as well),
// and the photo graded by it.
async function choose(window, name) {
  await window.locator(`[data-lut-cell][data-lut-name='${name}']`).last().click();
  await window.waitForFunction((n) => {
    const { lut, gradedReady } = window.__afterframeTest.getLutState();
    return gradedReady && lut?.name === n;
  }, name, { timeout: 15000 });
  await pause(1200);
}

async function lutScene(ctx, scene, count, { layered = false } = {}) {
  const { window, row, userDataDir } = ctx;
  writeLuts(userDataDir, count);
  if (layered) await staged(window, row, layerSet(10, await stickerPicture()), { depth: await nearOnTheRight() });
  else await openRow(window, row);
  // What a frame is made with is read at the first look at the templates, and is there while
  // the LUTs are open.
  await lookAtTemplates(window);
  await goTo(window, "image");
  await pause(1500);
  let isFirst = true;
  await rounds(scene, async () => {
    const open = await step(ctx, () => openLuts(window, count));
    if (isFirst && open.lutCellRenders < count) throw new Error(`${scene}: ${count} cells were put up and ${open.lutCellRenders} renders of one counted (tally.js)`);
    if (isFirst && !open.lutThumbs) throw new Error(`${scene}: no thumbnail was counted (tally.js)`);
    isFirst = false;
    await choose(window, "L003-17");
    const track = await window.getByTestId("lut-strength").boundingBox();
    const strength = await step(ctx, async () => {
      const stop = await timeEvents(window, "input");
      await wiggle(window, { x: track.x + track.width * 0.3, y: track.y + track.height / 2 }, track.width * 0.5, 0, 1);
      return stop();
    }, { events: 120, after: 800 });
    if (strength.inputs < 40) throw new Error(`${scene}: the strength was dragged and changed ${strength.inputs} times`);
    const arrows = await step(ctx, async () => {
      const stop = await timeEvents(window, "keydown");
      for (let i = 0; i < 15; i++) { await window.keyboard.press("ArrowRight"); await pause(30); }
      // The LUT stopped at is recorded 700 ms later.
      await pause(2000);
      return stop();
    }, { events: 15 });
    const { lut } = await api(window, "getLutState");
    if (lut?.name !== "L018-17") throw new Error(`${scene}: 15 arrows from L003-17 are at ${lut?.name}`);
    const leave = await step(ctx, () => window.evaluate(async () => {
      const t0 = performance.now();
      window.__place.go("image");
      return { leaveMs: +(await window.__place.until("image") - t0).toFixed(1) };
    }), { after: 1000 });
    return { open, strength, arrows, leave };
  });
}

// Twelve screens of the list looked through, the LUTs left, the photo turned (so that each
// thumbnail there is is of another picture) and the same again: what is kept (`kept`, the
// store's own count; null where a build has none) is of one set, not of both; and the LUTs
// opened once more, how many are made that were there.
async function lutLeft(ctx, scene) {
  const { window, cdp, row, userDataDir } = ctx;
  const kept = () => window.evaluate(() => window.__afterframeTest.getLutThumbCount?.() ?? null);
  const heapMB = async () => {
    await window.evaluate(async () => {
      for (let i = 0; i < 3; i++) {
        window.gc();
        await new Promise((resolve) => { setTimeout(resolve, 250); });
      }
    });
    const { metrics } = await cdp.send("Performance.getMetrics");
    return +(metrics.find(({ name }) => name === "JSHeapUsedSize").value / 2 ** 20).toFixed(1);
  };
  writeLuts(userDataDir, 1200);
  await openRow(window, row);
  await goTo(window, "image");
  await pause(1000);
  console.log("right-card", scene, "before", fmt({ kept: await kept(), heapMB: await heapMB() }));
  const lookThrough = async () => {
    const opened = await openLuts(window, 1200);
    for (let i = 0; i < 12; i++) {
      await window.evaluate(() => {
        const list = document.querySelector("[data-testid='lut-list']");
        list.scrollTop += list.clientHeight;
      });
      await window.evaluate(async () => {
        const list = document.querySelector("[data-testid='lut-list']").getBoundingClientRect();
        const inView = () => [...document.querySelectorAll("[data-lut-cell]")].filter((cell) => {
          const { top, bottom } = cell.getBoundingClientRect();
          return bottom > list.top && top < list.bottom;
        });
        await window.__place.until("lut", () => inView().every((cell) => cell.querySelector("img")), 30000);
      });
    }
    return { picturesMs: opened.picturesMs };
  };
  for (const set of ["one set", "another set"]) {
    const looked = await step(ctx, lookThrough);
    const keptOpen = await kept();
    await goTo(window, "image");
    await pause(1000);
    say(scene, set, { ...looked, keptOpen, keptLeft: await kept(), heapMB: await heapMB() });
    if (set === "one set") {
      await goTo(window, "crop");
      await window.getByRole("button", { name: /90° L/ }).click();
      await pause(600);
      await goTo(window, "image");
      await pause(600);
    }
  }
  say(scene, "opened again", await step(ctx, () => openLuts(window, 1200)));
}

// ── The launches ─────────────────────────────────────────────────────────────

const SCENES = {
  "crop-done-save": cropDoneSave,
  places: eachPlace,
  "artboard-photo": artboardPhoto,
  "lut-40": (ctx, scene) => lutScene(ctx, scene, 40),
  "lut-1200": (ctx, scene) => lutScene(ctx, scene, 1200),
  "lut-1200-layers": (ctx, scene) => lutScene(ctx, scene, 1200, { layered: true }),
  "lut-left": lutLeft,
};

async function launched(scene) {
  const importDir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-perfphotos-"));
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-perfout-"));
  fs.copyFileSync(path.join(PHOTOS, `${STEM}.jpg`), path.join(importDir, `${STEM}.jpg`));
  let app = null;
  let userDataDir = null;
  try {
    const launch = await launchApp({ testName: `perf-${scene}` });
    ({ app, userDataDir } = launch);
    const { window, mcpPort } = launch;
    const cdp = await window.context().newCDPSession(window);
    await cdp.send("Performance.enable", CLOCK);
    await callTool(mcpPort, "import_directory", { image_dirs: [importDir] });
    await installSampler(window);
    await installPlaces(window);
    const tally = await installTally(app, window);
    const rows = await window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 500 }));
    const row = rows.find(({ stem }) => stem === STEM);
    if (!row) throw new Error(`${STEM} was not imported`);
    // What an import sets off in the library is over.
    await pause(3000);
    await SCENES[scene]({ window, cdp, tally, row, userDataDir, outDir }, scene);
  } finally {
    if (app) await closeApp(app, userDataDir);
    fs.rmSync(importDir, { recursive: true, force: true });
    fs.rmSync(outDir, { recursive: true, force: true });
  }
}

(async () => {
  const only = process.env.ONLY ? process.env.ONLY.split(",") : Object.keys(SCENES);
  const unknown = only.filter((scene) => !SCENES[scene]);
  if (unknown.length) throw new Error(`There is no scene ${unknown.join(", ")}: ${Object.keys(SCENES).join(", ")}`);
  for (const scene of only) await launched(scene);
})().catch((e) => { console.error(e); process.exit(1); });
