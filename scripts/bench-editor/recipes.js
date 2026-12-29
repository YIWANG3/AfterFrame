// What it costs that a saved edit keeps its recipe (docs/edit-document.md, section 9): the
// saves, the ways the editor opens, and the library's opening. It runs on an app that knows
// no recipes too (BENCH_EDITOR_APP, lib.js), which is the "before".
// STEM=p24 REPS=6 SECTIONS=save,open,library EDITS=cut,framed,pictures node recipes.js
// (REPS even: a saved file is written over with its recipe and without it two and two.)
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DESKTOP, PHOTOS, helpers, installSampler, medianOf, fmt, pause } = require("./lib");
const { untilLayers } = require("./backdoor");
const { goTo } = require("./places");
const { launchApp, closeApp, closeEditor, waitForEditor, importAndWait, byImagePath } = helpers;
const sharp = require(path.join(DESKTOP, "node_modules/sharp"));

const STEM = process.env.STEM || "p24";
const REPS = Number(process.env.REPS || 6);
const listed = (value) => value.split(",").filter(Boolean);
const SECTIONS = listed(process.env.SECTIONS || "save,open,library");
const EDITS = listed(process.env.EDITS || "cut,framed,pictures");

const CUT = { crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 } };
const HEADER = ".editor-header-actions";
let ctx, dir, outDir, sticker;
const sidecar = []; // { command, ran } of each the resident sidecar answered

const call = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const round = (ms) => (ms === undefined ? null : Math.round(ms * 10) / 10);

// Every request of the page to the main process from now on: which, when, how long. With
// `noRecipe` a save is told that there is nothing to store its recipe in, and goes without.
const timeRequests = (app) => app.evaluate(({ ipcMain }) => {
  const calls = globalThis.__calls = { done: [], open: 0, noRecipe: false };
  for (const [channel, answer] of ipcMain._invokeHandlers) {
    ipcMain._invokeHandlers.set(channel, async (...args) => {
      if (calls.noRecipe && channel === "workspace:prepare-edit-recipe") return { doc: null, reason: "no_library", at: "" };
      const at = performance.now();
      calls.open += 1;
      try {
        return await answer(...args);
      } finally {
        calls.open -= 1;
        calls.done.push({ channel: channel.replace(/^workspace:/, ""), at, ms: performance.now() - at });
      }
    });
  }
});

// Asked of the main process, and again where the answer was lost: V8 may collect the promise
// Playwright waits for ("Execution context was destroyed"). So `ask` must do no harm twice.
async function main(ask, arg) {
  for (let tries = 3; ; tries -= 1) {
    try {
      return await ctx.app.evaluate(ask, arg);
    } catch (error) {
      if (tries === 1 || !/context was destroyed/.test(error.message)) throw error;
    }
  }
}

// Until nothing has been asked for `still` ms (what a save or a click sets off is over, so it
// is in no other's time), then what was since the last time: { requests, commands }.
let seen = 0;
async function quiet(still = 300) {
  for (let last = -1, since = Date.now(), end = since + 10_000; Date.now() < end && Date.now() - since < still; await pause(25)) {
    const { done, open } = await main(() => ({ done: globalThis.__calls.done.length, open: globalThis.__calls.open }));
    if (done !== last || open) [last, since] = [done, Date.now()];
  }
  const requests = await main((_electron, from) => globalThis.__calls.done.slice(from), seen);
  seen += requests.length;
  return { requests, commands: sidecar.splice(0) };
}

// Of what was asked for a save: the recipe made ready, the file written, the wait from that to
// its registering (for the recipe), the registering, and what the sidecar took of it.
function partsOf({ requests, commands }) {
  const [prepared, written, registered, over] = [["prepare-edit-recipe"], ["save-image", "process-and-save"], ["quick-register"], ["overwrite-original"]]
    .map((channels) => requests.find(({ channel }) => channels.includes(channel)));
  return {
    prepare: round(prepared?.ms), write: round((over ?? written)?.ms),
    gap: registered && written ? round(registered.at - written.at - written.ms) : null, register: round(registered?.ms),
    sidecar: commands.find(({ command }) => ["quick-register", "refresh-overwritten"].includes(command))?.ran ?? null,
  };
}

// The runs of one kind, and their medians. The first is left out: it loads what the rest have.
function report(what, runs) {
  for (const [i, run] of runs.entries()) console.log(fmt({ what, i, ...run }));
  console.log("median", fmt({ what, n: runs.length - 1, ...medianOf(runs.slice(1)) }));
}

const rowOf = async (file) => (await ctx.window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 500 })))
  .find(({ image_path: at }) => at === file);

const EDIT = {
  cut: () => call("loadRecipe", { geometry: CUT }),
  async framed() {
    await call("loadRecipe", { geometry: CUT, layers: [{ type: "text", text: "A morning at the harbour", x: 0.5, y: 0.8 }] });
    await goTo(ctx.window, "frame");
    await call("applyFramePreset", "bar-id");
  },
  async pictures() {
    await call("loadRecipe", { geometry: CUT, layers: [{ type: "sticker", path: sticker, x: 0.3, y: 0.4, scale: 0.3 }] });
    const { window } = ctx;
    // With the photo's rail the button is in the panel of a text (places.js), whose place the
    // handwriting takes: one put on for it.
    if (await window.locator("[data-photo-rail]").count()) await call("addTextLayer", "harbour");
    await goTo(window, "handwriting");
    await window.getByTitle("AI handwriting").or(window.getByTestId("sticker-handwriting")).or(window.getByTestId("text-handwriting")).first().click();
    await window.getByTestId("handwriting-text-input").fill("harbour");
    await window.getByTestId("handwriting-generate").click();
    await window.getByTestId("handwriting-candidate-0").waitFor({ timeout: 30_000 });
    await window.getByTestId("handwriting-add").click();
    await window.getByTestId("handwriting-add").waitFor({ state: "detached" });
    await untilLayers(window, 2);
  },
};

async function openOn(row, options) {
  await ctx.window.evaluate(([item, how]) => window.__afterframeTest.openEditor(item, ...(how ? [how] : [])), [row, options]);
  await waitForEditor(ctx.window, { preview: true });
}

// The Overwrite button pressed, until it says that there is nothing new to write.
const overwrite = () => ctx.window.evaluate(async (header) => {
  const button = () => [...document.querySelectorAll(`${header} button`)].find((b) => b.textContent.trim() === "Overwrite");
  const until = (test) => new Promise((resolve, reject) => {
    if (test()) return resolve();
    const seen = new MutationObserver(() => { if (test()) { seen.disconnect(); resolve(); } });
    seen.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    setTimeout(() => reject(new Error(`Overwrite: waited 30 s, the button is ${button()?.disabled ? "grey" : "on"}`)), 30_000);
  });
  await until(() => button() && !button().disabled);
  const t0 = performance.now();
  button().click();
  const question = () => document.querySelector("[data-layer='confirm']");
  const isDone = () => button()?.disabled && !document.querySelector(`${header} [data-saving-spinner]`);
  await until(() => question() || isDone());
  if (question()) {
    [...question().querySelectorAll("button")].find((b) => b.textContent.trim() === "Overwrite").click();
    await until(() => !question() && isDone());
  }
  return performance.now() - t0;
}, HEADER);

// The edit that is open and the same with its crop a little to the side, over the file in
// turn: with the recipe, and for a file that has one as often without it, two and two.
async function overwrites(what, { hasRecipe = false } = {}) {
  const doc = await call("getDocument");
  doc.artboards[0].children.find(({ source }) => source).geometry.crop.cx += 0.02;
  await call("loadDocument", doc);
  const runs = { [what]: [], ...(hasRecipe && { [`${what}, without its recipe`]: [] }) };
  const kinds = Object.values(runs);
  for (let i = 0; i <= REPS * kinds.length; i += 1) {
    const which = hasRecipe && i ? Math.floor((i - 1) / 2) % 2 : 0;
    await main((_electron, off) => { globalThis.__calls.noRecipe = off; }, which === 1);
    if (i) await call(i % 2 ? "undo" : "redo");
    await call("waitForRender");
    await quiet();
    const run = { ms: round(await overwrite()), ...partsOf(await quiet()) };
    for (const kind of i ? [kinds[which]] : kinds) kind.push(run); // the first is left out of both
  }
  await main(() => { globalThis.__calls.noRecipe = false; });
  for (const kind of Object.entries(runs)) report(...kind);
}

async function saves(edit) {
  const photo = path.join(dir, `${STEM}-${edit}.jpg`);
  await openOn(await rowOf(photo));
  await EDIT[edit]();
  await call("waitForRender");
  const file = (i) => path.join(outDir, `${STEM}-${edit}-${i}.jpg`);
  const runs = [];
  for (let i = 0; i <= REPS; i += 1) {
    // Its pictures are kept anew each time, as a new edit's are.
    fs.rmSync(path.join(ctx.catalogDir, "edit-assets"), { recursive: true, force: true });
    await quiet();
    const ms = await ctx.window.evaluate(async (to) => {
      const t0 = performance.now();
      await window.__afterframeTest.saveAs(to);
      return performance.now() - t0;
    }, file(i));
    runs.push({ ms: round(ms), ...partsOf(await quiet()) });
  }
  report(`Save As ${edit}`, runs);
  // The photo last: once that is another, a file saved from it is not written over.
  if (ctx.knowsRecipes) {
    await closeEditor(ctx.window);
    await openOn(await rowOf(file(REPS)), { from: "original" });
    await overwrites(`Overwrite a saved file ${edit}`, { hasRecipe: true });
    await closeEditor(ctx.window);
    await openOn(await rowOf(photo));
    await EDIT[edit]();
  }
  await overwrites(`Overwrite the photo ${edit}`);
  await closeEditor(ctx.window);
}

// The editor opened with its key on a card picked before (`isShown`: its details are there),
// from another photo each time.
async function openings(what, file, other, isShown) {
  const pick = (of) => ctx.window.locator(byImagePath(of)).first().evaluate((card) => card.click());
  const runs = [];
  for (let i = 0; i <= REPS; i += 1) {
    await pick(other);
    await quiet();
    if (isShown) {
      await pick(file);
      await quiet();
    }
    const marks = await ctx.window.evaluate(async (selector) => {
      if (selector) {
        document.querySelector(selector).click();
        await new Promise((resolve) => { setTimeout(resolve, 0); }); // the card is the selected one
      }
      const t0 = performance.now();
      const made = await window.__perf.untilOpen(() => {
        document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "e", code: "KeyE", bubbles: true, cancelable: true }));
      });
      const { getPlanCanvas, getLayerCanvas } = window.__afterframeTest;
      while (!getPlanCanvas().settled || getLayerCanvas()?.settled === false) await new Promise(requestAnimationFrame);
      return { ...made, settled: performance.now() - t0 };
    }, isShown ? null : byImagePath(file));
    const { requests } = await quiet();
    const asked = requests.find(({ channel }) => channel === "get-edit-recipe");
    runs.push({ ...Object.fromEntries(Object.entries(marks).map(([k, v]) => [k, round(v)])), recipeAsked: requests.filter(({ channel }) => channel === "get-edit-recipe").length, recipeMs: round(asked?.ms) });
    await closeEditor(ctx.window);
  }
  report(what, runs);
}

async function openingsOf() {
  const [photo, other] = [path.join(dir, `${STEM}-open.jpg`), path.join(dir, "other.jpg")];
  await openings("open the photo, details there", photo, other, true);
  await openings("open the photo, details not there", photo, other, false);
  if (!ctx.knowsRecipes) return;
  const saved = path.join(outDir, `${STEM}-open-framed.jpg`);
  await openOn(await rowOf(photo));
  await EDIT.framed();
  await call("saveAs", saved);
  await closeEditor(ctx.window);
  await openings("open a saved file on its original", saved, other, true);
}

// The library opened again: until it is prepared, and then its first page.
async function library() {
  const runs = [];
  for (let i = 0; i <= REPS; i += 1) {
    await quiet(1000);
    const ms = await ctx.window.evaluate(async (at) => {
      const t0 = performance.now();
      await window.mediaWorkspace.switchCatalog(at);
      const prepared = performance.now() - t0;
      await window.mediaWorkspace.browseImages({ status: "all", limit: 200 });
      return { prepared, firstPage: performance.now() - t0 - prepared };
    }, ctx.catalogDir);
    runs.push({ prepared: round(ms.prepared), firstPage: round(ms.firstPage), cleanUp: (await quiet(1000)).commands.find(({ command }) => command === "gc-edit-assets")?.ran ?? null });
  }
  report("open the library", runs);
}

(async () => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-recipes-")));
  outDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-recipes-out-")));
  // Each edit's own photo, as it is written over: another file by its last bytes, which no
  // decoder reads.
  for (const name of [...(SECTIONS.includes("save") ? EDITS : []), ...(SECTIONS.includes("open") ? ["open"] : [])]) {
    const file = path.join(dir, `${STEM}-${name}.jpg`);
    fs.copyFileSync(path.join(PHOTOS, `${STEM}.jpg`), file);
    fs.appendFileSync(file, name);
  }
  const sample = path.join(DESKTOP, "sample-photos/sample-01.jpg");
  await sharp(sample).resize(900, 600).toFile(path.join(dir, "other.jpg"));
  ctx = await launchApp({ testName: "bench-recipes", catalogFixture: "empty" });
  try {
    // A subject cut out of a photo, 1500 px, in the sticker library under its hash.
    sticker = path.join(ctx.userDataDir, "stickers", `${"5".repeat(40)}.png`);
    const round1500 = Buffer.from('<svg width="1500" height="1500"><circle cx="750" cy="750" r="740"/></svg>');
    await sharp(await sharp(sample).resize(1500, 1500).composite([{ input: round1500, blend: "dest-in" }]).png().toBuffer()).toFile(sticker);
    ctx.app.process().stdout.on("data", (chunk) => {
      for (const [, command, ran] of String(chunk).matchAll(/\[sidecar:resident\] done (\S+) in \d+ms \(\w+, ran (\d+)ms/g)) sidecar.push({ command, ran: Number(ran) });
    });
    ctx.knowsRecipes = await ctx.window.evaluate(() => typeof window.mediaWorkspace.getEditRecipe === "function");
    await ctx.window.evaluate(() => window.mediaWorkspace.updateAiPreferences({ kind: "add", provider: { id: "p_mock", type: "mock", name: "Mock (local)" } }));
    await importAndWait(ctx.mcpPort, { image_dirs: [dir] });
    await installSampler(ctx.window);
    await timeRequests(ctx.app);
    await quiet(1000);
    console.log(fmt({ app: DESKTOP, stem: STEM, recipes: ctx.knowsRecipes }));
    if (SECTIONS.includes("save")) for (const edit of EDITS) await saves(edit);
    if (SECTIONS.includes("open")) await openingsOf();
    if (SECTIONS.includes("library")) await library();
  } finally {
    await closeApp(ctx.app, ctx.userDataDir);
    for (const made of [dir, outDir]) fs.rmSync(made, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e); process.exit(1); });
