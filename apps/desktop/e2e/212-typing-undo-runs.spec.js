// ⌘Z, ⇧⌘Z and Edit › Undo / Redo while a text is typed in (src/components/editor/typingUndo.js).
// Chromium keeps one undo stack for the page and ends the typing step it adds to whenever any node
// anywhere in the page is taken out (FrameSelection::NodeWillBeRemoved): a job's card going, a
// toast, the gallery windowing its cards on an import or a resize. So ⌘Z took back only the keys
// typed since (6: an import between two runs of keys left "Hello wor"; 21: before an IME word, or
// while one composes; 24: two, in a run whose words repeat). And with nothing of the box's own on
// that stack, ⌘Z and Edit › Undo / Redo undid or redid another field (the gallery's Search, the
// text panel's textarea, any field typed in first), moved the focus there and closed the box (15:
// with the panel's textarea, steps of the edit too). Now one press takes back a run of typing, and
// a run begins only where Chromium ends its step (4, 5, 8, 17 to 20, 23, 27, 28): a caret that
// reads differently (even back), or a key that ends the step where the caret stays (a Mac's End,
// ⌘→, Ctrl+E, ↓ at the end, ⇧ with them); a Backspace after typing; a delete by word or line, and
// the change after one over a selection (27: no typing step of Chromium's is open after it, ⌃⌥⌫'s
// and Ctrl+K's too); the first keys or IME word after an IME's commit or an insertText no key made
// (28: also after a word or line delete ends a composition with no compositionend). A key or a
// click that leaves the caret where it is, a forward Delete after typing, a Backspace after a word
// delete or after a plain Backspace over a selection, an IME's word over a range it selects go on,
// as in Chromium, so a press does not take a step past the run's start, the field's, where the
// floor's words come back inside Chromium's step (8, 17, 18, 23, 27). With nothing of its own left
// it does nothing (1, 8 to 18, 21 to 25, 27, 28; 14: a key that changes nothing is no step to take
// back; 22: a long session, back to where the box began; 25: a long text past what the box keeps,
// its redo kept).
// Edit › Redo still works (3, 12, 13): Chromium's own undo still takes every step. Chromium sends no
// beforeinput for some steps (one with two Backspaces in it), so the keys are taken as they go down
// (7), and Edit › Undo of such a step is Chromium's, the box going on from where it left it (13).
// Edit › Undo / Redo are their menu roles as run (webContents.undo / redo).
// With R5's layer canvas, which draws the words typed (its draft) while the box's own are clear,
// every press here leaves the canvas drawing the box's words (expectBox), the line shaped whole
// (26); and what the window shows after ⌘Z, Edit › Undo, ⇧⌘Z and Edit › Redo is what it showed
// with the same words typed, which are the document's once it is done (29).

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const sharp = require("sharp");
const { launchApp, closeApp, closeEditor, openEditorOn, openTool, importThroughToolbar, expectSoundDocument, wideStage, layersPanelAsLaunched } = require("./helpers/app");
const { putLayers } = require("./helpers/document");
const { registerPhoto } = require("./helpers/slices");
const { captureElement } = require("./helpers/screenshot");
const { withIme } = require("./helpers/ime");
const { readRaw, difference } = require("./helpers/pixels");

sharp.cache(false);

let ctx;
let tmp;
let photo;
let made = 0;
const backdoor = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const BOX = '[data-editor-layer-wrapper="words"] [contenteditable]';
const box = () => ctx.window.locator(BOX);
const boxWords = () => ctx.window.evaluate((s) => document.querySelector(s)?.textContent ?? null, BOX);
const steps = async () => {
  const { historyIndex, historyLength } = await backdoor("getState");
  return { historyIndex, historyLength };
};
const wordsOf = async () => (await backdoor("getState")).leaves.find(({ id }) => id === "words")?.text;
const press = (key) => ctx.window.keyboard.press(key);
const type = (s) => ctx.window.keyboard.type(s);
const UNDO = "ControlOrMeta+z";
const REDO = "ControlOrMeta+Shift+z";
// A delete of the word before the caret: ⌥⌫ on a Mac, Ctrl+Backspace elsewhere; after it, ⌥⌦ and
// Ctrl+Delete. The word before the caret selected: ⇧⌥←, Ctrl+⇧←.
const WORD_BACK = process.platform === "darwin" ? "Alt+Backspace" : "Control+Backspace";
const WORD_FORWARD = process.platform === "darwin" ? "Alt+Delete" : "Control+Delete";
const SELECT_WORD_BACK = process.platform === "darwin" ? "Alt+Shift+ArrowLeft" : "Control+Shift+ArrowLeft";
const note = (s) => console.log(`[212] ${s}`);
// Something taken out of the page away from the box, as a job's card going is.
const removeANode = () => ctx.window.evaluate(() => document.body.appendChild(document.createElement("i")).remove());
// How many nodes the page had taken out while `keys` were typed: each ends Chromium's typing step.
async function takenOutDuring(keys) {
  await ctx.window.evaluate(() => {
    const count = (records) => { window.__takenOut.nodes += records.reduce((sum, { removedNodes }) => sum + removedNodes.length, 0); };
    const observer = new MutationObserver(count);
    window.__takenOut = { nodes: 0, stop: () => { count(observer.takeRecords()); observer.disconnect(); } };
    observer.observe(document, { childList: true, subtree: true });
  });
  await keys();
  return ctx.window.evaluate(() => { window.__takenOut.stop(); return window.__takenOut.nodes; });
}

// A field outside the editor, typed in before the box: its steps are on Chromium's one stack
// under the box's (as the gallery's Search's are, 16).
const FIELD = "typing-undo-field";
const fieldValue = () => ctx.window.evaluate((id) => document.getElementById(id).value, FIELD);
async function typeInField(s, { thenUndo = false } = {}) {
  await ctx.window.locator(`#${FIELD}`).focus();
  await type(s);
  if (thenUndo) await press(UNDO);
  await ctx.window.locator(`#${FIELD}`).blur();
}

async function photoFile(file, w, h) {
  made += 1;
  await sharp({ create: { width: w, height: h, channels: 3, background: { r: (made * 47) % 230, g: (made * 89) % 230, b: 120 } } }).png().toFile(file);
  return file;
}

// The jobs registering a photo starts over, and nothing taken out of the page for QUIET_MS
// (R5's 185 jobsTakenIn): what follows starts from a page at rest.
const QUIET_MS = 2500;
async function jobsTakenIn() {
  await expect.poll(() => ctx.window.evaluate(async () => (await window.mediaWorkspace.getActiveJobs()).length), {
    timeout: 60_000, message: "the jobs registering the photo, over",
  }).toBe(0);
  const quiet = await ctx.window.evaluate((ms) => new Promise((resolve) => {
    const start = performance.now();
    const done = (ok) => { observer.disconnect(); clearTimeout(timer); clearTimeout(cap); resolve(ok ? Math.round(performance.now() - start) : null); };
    const observer = new MutationObserver((records) => {
      if (!records.some((record) => record.removedNodes.length)) return;
      clearTimeout(timer);
      timer = setTimeout(() => done(true), ms);
    });
    let timer = setTimeout(() => done(true), ms);
    const cap = setTimeout(() => done(false), 30_000);
    observer.observe(document, { childList: true, subtree: true });
  }), QUIET_MS);
  expect(quiet, `nothing taken out of the page for ${QUIET_MS} ms within 30 s`).not.toBeNull();
}

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-typing-undo-"));
  ctx = await launchApp({ testName: "typing-undo" });
  photo = await photoFile(path.join(tmp, "grey.png"), 1600, 1000);
  await registerPhoto(ctx.window, photo);
  // Inter loaded: on main the text measurer's first measure after launch takes a node out.
  await ctx.window.evaluate(() => document.fonts.load('100px "Inter"').then(() => document.fonts.ready).then(() => undefined));
  await jobsTakenIn();
  await ctx.window.evaluate((id) => {
    // Undo's and redo's events as the page has them once its own listeners are done: where
    // each was aimed (the box, or another field).
    window.__historySeen = [];
    const at = (n) => (n?.isContentEditable ? "box" : n?.id || n?.getAttribute?.("placeholder") || n?.tagName || "?");
    document.addEventListener("beforeinput", (e) => {
      if (/^history/.test(e.inputType)) window.__historySeen.push({ kind: "before", type: e.inputType, at: at(e.target), cancelled: e.defaultPrevented });
    });
    document.addEventListener("input", (e) => {
      if (/^history/.test(e.inputType)) window.__historySeen.push({ kind: "input", type: e.inputType, at: at(e.target) });
    });
    const field = document.createElement("input");
    field.id = id;
    field.style.cssText = "position:fixed;left:4px;top:4px;width:120px;height:20px;z-index:2147483647";
    document.body.appendChild(field);
  }, FIELD);
});

test.afterAll(async () => {
  await closeApp(ctx?.app, ctx?.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test.afterEach(async () => {
  if (await box().count()) await press("Escape");
  if (await backdoor("getEditorOpen")) {
    await expectSoundDocument(ctx.window);
    await closeEditor(ctx.window);
  }
  await layersPanelAsLaunched(ctx.window);
});

const LAYER = {
  id: "words", type: "text", text: "Hello", fontFamily: "Inter", fontSize: 100, fontWeight: 400, bold: false, italic: false,
  underline: false, strikethrough: false, tracking: 0, lineHeight: 1.2, textCase: "none", align: "center",
  fillMode: "solid", fillColor: "#ffffff", fillOpacity: 100, opacity: 100, rotation: 0, anchor: { u: 0.5, v: 0.5 },
  strokeEnabled: false, strokeColor: "#000000", strokeWidth: 0, bgMode: "none", shadow: false, glow: false,
};
// The photo open in Properties with one text on it, "Hello": the edit's steps then.
async function withText() {
  await openPhoto();
  return putText();
}
async function openPhoto() {
  await openEditorOn(ctx.window, photo);
  await openTool(ctx.window, "none");
}
async function putText() {
  await putLayers(ctx.window, [LAYER]);
  await backdoor("selectLayers", []);
  await expect(ctx.window.locator('[data-editor-layer-wrapper="words"]')).toBeAttached();
  await backdoor("waitForRender");
  return steps();
}
// Double-clicked to type into (its words all selected), the caret put after them.
async function startTyping() {
  await backdoor("selectLayers", []);
  await ctx.window.locator('[data-editor-layer-wrapper="words"] > div').first().dblclick();
  await expect(box()).toBeFocused();
  await press("End");
  await ctx.window.evaluate(() => window.__historySeen.splice(0));
}
async function enter() {
  const before = await withText();
  await startTyping();
  return before;
}

// Edit › Undo / Redo as the menu runs them. `fires`: Chromium has a step for it, so its
// beforeinput comes, or (a step it sends none for) its undo's input: waited for. Else nothing
// comes, and nothing can happen.
async function menu(role, { fires = true } = {}) {
  const seen = await ctx.window.evaluate(() => window.__historySeen.length);
  await ctx.app.evaluate(({ BrowserWindow }, r) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents;
    if (r === "undo") wc.undo();
    else wc.redo();
  }, role);
  if (fires) await ctx.window.waitForFunction((n) => window.__historySeen.length > n, seen);
  else await ctx.window.waitForTimeout(300);
}

// The words R5's layer canvas draws the text with now (its compositor's draft, the box's words
// as each input left them, or where it has none the document's: a draft the same as those is let
// go of as it is drawn); null where there is no layer canvas (an editor without R5's). The draft
// is set and drawn in the box's input, so it is there as soon as the box's words are.
const canvasWords = () => ctx.window.evaluate(() => {
  const api = window.__afterframeTest;
  const lc = typeof api.getLayerCanvas === "function" ? api.getLayerCanvas() : null;
  if (!lc) return null;
  return lc.drafts?.words ?? api.getState().leaves.find(({ id }) => id === "words")?.text ?? "(no text)";
});

// What a press left: the box's words, the box open with the focus in it, the edit's steps as
// they were, and no undo or redo landed anywhere but in the box. With R5's layer canvas, the box's
// words are the ones it draws, the typing's undone or redone as the typing (none of 212's words
// ends in a line break, which the box's words and those drawn would differ by: TextCanvas's onPage).
async function expectBox(words, before, what) {
  await expect.poll(boxWords, { message: what, timeout: 5_000 }).toBe(words);
  await expect(box(), `${what}: the box open, the focus in it`).toBeFocused();
  const drawn = await canvasWords();
  if (drawn !== null) expect(drawn, `${what}: the words the layer canvas draws`).toBe(words);
  expect(await steps(), `${what}: no step of the edit`).toEqual(before);
  const seen = await ctx.window.evaluate(() => window.__historySeen.splice(0));
  expect(seen.filter((e) => e.kind === "input" && e.at !== "box"), `${what}: nothing but the box undone or redone`).toEqual([]);
  note(`${what}: ${words.length > 80 ? `${words.length} characters` : JSON.stringify(words)}`);
}

// ── the box alone (no field typed in yet) ───────────────────────────────────────────────

test("1: with nothing of the box's own, ⌘Z and ⇧⌘Z do nothing; typed, ⌘Z takes the typing back and no step; done, one step", async () => {
  const before = await enter();
  await press(UNDO);
  await expectBox("Hello", before, "⌘Z, nothing typed");
  await press(REDO);
  await expectBox("Hello", before, "⇧⌘Z, nothing typed");
  await type(" world");
  await expectBox("Hello world", before, "the draft is visible");
  expect(await wordsOf(), "the document still has the original text").toBe("Hello");
  await press(UNDO);
  await expectBox("Hello", before, "typed, ⌘Z");
  expect(await wordsOf()).toBe("Hello");
  await press(UNDO);
  await expectBox("Hello", before, "⌘Z again");
  expect(await wordsOf()).toBe("Hello");
  // Done with the words as they were: no step.
  await press("ControlOrMeta+Enter");
  await expect(box()).toHaveCount(0);
  await backdoor("waitForRender");
  expect(await wordsOf()).toBe("Hello");
  expect(await steps(), "left with the words as they were").toEqual(before);
  // Typed and done: one step, which ⌘Z (the editor's) takes back whole.
  await startTyping();
  await type("!!");
  await press("ControlOrMeta+Enter");
  await expect(box()).toHaveCount(0);
  await expect.poll(wordsOf).toBe("Hello!!");
  expect((await steps()).historyIndex, "one step").toBe(before.historyIndex + 1);
  await press(UNDO);
  await expect.poll(wordsOf).toBe("Hello");
  expect((await steps()).historyIndex).toBe(before.historyIndex);
});

test("2: a node taken out mid-run: one ⌘Z takes the run back, ⇧⌘Z puts it back; a delete after typing stays a run of its own; left, one step", async () => {
  const before = await enter();
  await type(" wor");
  await removeANode();
  await type("ldd");
  await press("Backspace");
  await type("!");
  await expectBox("Hello world!", before, "typed");
  await press(UNDO);
  await expectBox("Hello worldd", before, "⌘Z: the Backspace and \"!\"");
  await press(REDO);
  await expectBox("Hello world!", before, "⇧⌘Z");
  await press(UNDO);
  await expectBox("Hello worldd", before, "⌘Z");
  await press(UNDO);
  await expectBox("Hello", before, "⌘Z: \" wor\" and \"ldd\", one run a node split");
  await press(UNDO);
  await expectBox("Hello", before, "⌘Z: nothing more");
  await type(" ok");
  await press("ControlOrMeta+Enter");
  await expect(box()).toHaveCount(0);
  await expect.poll(wordsOf).toBe("Hello ok");
  expect((await steps()).historyIndex).toBe(before.historyIndex + 1);
  await press(UNDO);
  await expect.poll(wordsOf).toBe("Hello");
});

test("3: Edit › Undo takes back a run a node split, Edit › Redo puts it back, a Redo with nothing to redo does nothing", async () => {
  const before = await enter();
  await type(" wor");
  await removeANode();
  await type("ld");
  await menu("undo");
  await expectBox("Hello", before, "Edit › Undo");
  await menu("redo");
  await expectBox("Hello world", before, "Edit › Redo");
  await menu("redo", { fires: false });
  await expectBox("Hello world", before, "Edit › Redo again");
});

test("4: Chromium's own boundaries stay: arrows away and back, Backspace after typing, an insertText no key made, an IME's commit, two IME words, two word deletes", async () => {
  await openPhoto();
  await withIme(ctx, async (ime) => {
    const before = await putText();
    await startTyping();
    await type("abc");
    await press("ArrowLeft");
    await press("ArrowRight");
    await type("def");
    await press("Backspace");
    await press("Backspace");
    await type("gh");
    await ctx.window.waitForTimeout(1500);
    await type("ij");
    // CDP's insertText is an IME's commit to Chromium, not a paste.
    await ime.put("PASTE");
    await type("kl");
    const compose = async (steps, words) => {
      for (const s of steps) await ime.compose(s);
      await ime.put(words);
    };
    await compose(["n", "ni", "ni h", "ni ha", "ni hao"], "你好");
    // A second word right after the first: a step of its own to Chromium (for pinyin, each word
    // is a composition).
    await compose(["s", "sh", "shi", "shi j", "shi jie"], "世界");
    await type("mn big world");
    // Each a step of Chromium's own (TypingCommand adds no delete by word to an open step).
    await press(WORD_BACK);
    await press(WORD_BACK);
    const typed = "HelloabcdghijPASTEkl你好世界mn ";
    await expectBox(typed, before, "typed");
    // As Chromium has them with nothing taken out of the page (the typing lane's census, U3; the
    // second IME word, the review's C1; the word deletes, the second review's B11).
    const runs = [
      "HelloabcdghijPASTEkl你好世界mn big ", "HelloabcdghijPASTEkl你好世界mn big world", "HelloabcdghijPASTEkl你好世界",
      "HelloabcdghijPASTEkl你好", "HelloabcdghijPASTE", "Helloabcdef", "Helloabc", "Hello",
    ];
    for (const words of runs) {
      await press(UNDO);
      await expectBox(words, before, "⌘Z");
    }
    await press(UNDO);
    await expectBox("Hello", before, "⌘Z: nothing more");
    for (const words of [...runs.slice(0, -1).reverse(), typed]) {
      await press(REDO);
      await expectBox(words, before, "⇧⌘Z");
    }
  });
});

test("5: a Mac's Ctrl+B and Ctrl+F take the caret away and back, Ctrl+E at the end leaves it where it is: a run's end each, as Chromium has it", async () => {
  test.skip(process.platform !== "darwin", "a Mac's own caret keys");
  const before = await enter();
  await type("abc");
  await press("Control+b");
  await press("Control+f");
  await type("de");
  await removeANode();
  await type("fg");
  // Already at the end: the caret reads the same as the key goes down and comes up.
  await press("Control+e");
  await type("hi");
  await expectBox("Helloabcdefghi", before, "typed");
  await press(UNDO);
  await expectBox("Helloabcdefg", before, "⌘Z: \"hi\", after Ctrl+E");
  await press(UNDO);
  await expectBox("Helloabc", before, "⌘Z: \"de\" and \"fg\", one run a node split");
  await press(UNDO);
  await expectBox("Hello", before, "⌘Z");
});

test("6: an import that starts and ends between two runs of keys: one ⌘Z takes both back", async () => {
  test.setTimeout(120_000);
  const dir = path.join(tmp, `imported-${Date.now()}`);
  fs.mkdirSync(dir);
  for (let i = 0; i < 3; i += 1) await photoFile(path.join(dir, `p6-${i}.png`), 1600, 1000);
  const answer = await importThroughToolbar(ctx.app, ctx.window, [dir], { hold: true });
  const before = await enter();
  await type(" wor");
  await answer();
  // The job's card in the dock comes and goes: taken out of the page, it ended Chromium's step.
  const dock = ctx.window.locator("[data-testid=job-dock-card]");
  await expect.poll(() => dock.count(), { timeout: 30_000 }).toBeGreaterThan(0);
  await expect.poll(() => dock.count(), { timeout: 60_000 }).toBe(0);
  await ctx.window.waitForTimeout(1500);
  await expect(box()).toBeFocused();
  await type("ld");
  await expectBox("Hello world", before, "typed");
  await press(UNDO);
  await expectBox("Hello", before, "⌘Z: both runs of keys, not \"Hello wor\"");
  await press(UNDO);
  await expectBox("Hello", before, "⌘Z: nothing more");
});

test("7: a run of Backspaces a node split, its top step two Backspaces (Chromium sends no beforeinput for it): one ⌘Z takes the run back", async () => {
  const before = await enter();
  await type(" world");
  await press("ArrowLeft");
  await press("ArrowRight");
  await press("Backspace");
  await removeANode();
  await press("Backspace");
  await press("Backspace");
  await expectBox("Hello wo", before, "deleted");
  // Taken as the key goes down: Chromium's own undo of the [Backspace Backspace] step, which no
  // beforeinput announces, would take just that step ("Hello worl").
  await press(UNDO);
  await expectBox("Hello world", before, "⌘Z: the three Backspaces, one run a node split");
  await press(UNDO);
  await expectBox("Hello", before, "⌘Z: the typing");
  await press(REDO);
  await expectBox("Hello world", before, "⇧⌘Z: the typing");
  await press(REDO);
  await expectBox("Hello wo", before, "⇧⌘Z: the three Backspaces");
});

// ── with another field typed in first (its steps under the box's on Chromium's stack) ─────

// The field typed in right under the box (its step the one under the box's on Chromium's
// stack, whatever an earlier case left), the box entered as startTyping does (or with its words
// all selected), `keys` there; then each press and the words it leaves, the field as it was.
async function underField(label, keys, typed, presses, { allSelected = false, layer = LAYER } = {}) {
  await withIme(ctx, async (ime) => {
    if (await box().count()) await press("Escape");
    await expect(box()).toHaveCount(0);
    await typeInField("abc");
    const field = await fieldValue();
    await putLayers(ctx.window, [layer]);
    if (allSelected) {
      await backdoor("selectLayers", []);
      await ctx.window.locator('[data-editor-layer-wrapper="words"] > div').first().dblclick();
      await expect(box()).toBeFocused();
      await ctx.window.evaluate(() => window.__historySeen.splice(0));
    } else {
      await startTyping();
    }
    const before = await steps();
    await keys(ime);
    await expectBox(typed, before, `${label}: typed`);
    for (const [key, words] of presses) {
      await press(key);
      await expectBox(words, before, `${label}: ${key === UNDO ? "⌘Z" : "⇧⌘Z"}`);
    }
    expect(await fieldValue(), `${label}: the field as it was`).toBe(field);
  });
}
// Chromium's one step back to the floor's words, then nothing more (the field's step under it
// kept), then the redo.
const backThenNothing = (typed, floor = "Hello") => [[UNDO, floor], [UNDO, floor], [UNDO, floor], [REDO, typed], [REDO, typed]];
// ⌫ and "o": the floor's words again, inside Chromium's step.
const backAndRetyped = async () => {
  await press("Backspace");
  await type("o");
};
// A click at the caret, the end of the words: just inside the box's right edge, level with its
// middle.
async function clickAtTheEnd() {
  const at = await ctx.window.evaluate((s) => { const g = document.querySelector(s).getBoundingClientRect(); return { x: g.right - 2, y: g.y + g.height / 2 }; }, BOX);
  await ctx.window.mouse.click(at.x, at.y);
}

test("8: a click in the box that leaves the caret where it is (its pointerdown taken: no mousedown) ends no run, as in Chromium: ⌘Z takes the one step and never the field's, the floor's words back inside it too", async () => {
  await typeInField("abc");
  const field = await fieldValue();
  const before = await enter();
  await type(" wor");
  // Chromium has no mousedown, no caret move: its typing step goes on, and so does the run.
  await ctx.window.evaluate((s) => document.querySelector(s).addEventListener("pointerdown", (e) => e.preventDefault(), { once: true }), BOX);
  await box().click();
  await type("ld");
  await expectBox("Hello world", before, "typed");
  await press(UNDO);
  await expectBox("Hello", before, "⌘Z: Chromium's one step");
  await press(UNDO);
  await expectBox("Hello", before, "⌘Z: nothing more");
  await press(REDO);
  await expectBox("Hello world", before, "⇧⌘Z: Chromium's one step back");
  expect(await fieldValue(), "the field as it was").toBe(field);
  // The second review's C4: ⌫, "o", the click, "x". Its run start after the click had the
  // second ⌘Z take the field's step.
  await underField("⌫, o, a click taken, x", async () => {
    await backAndRetyped();
    await ctx.window.evaluate((s) => document.querySelector(s).addEventListener("pointerdown", (e) => e.preventDefault(), { once: true }), BOX);
    await box().click();
    await type("x");
  }, "Hellox", backThenNothing("Hellox"));
});

test("9: Edit › Undo in a box with nothing typed, another field's step on top: nothing", async () => {
  await typeInField("abc");
  const field = await fieldValue();
  const before = await enter();
  await menu("undo");
  await expectBox("Hello", before, "Edit › Undo, nothing typed");
  expect(await fieldValue()).toBe(field);
});

test("10: typed, Edit › Undo three times: the typing, then nothing; the field kept", async () => {
  await typeInField("abc");
  const field = await fieldValue();
  const before = await enter();
  await type(" wor");
  await removeANode();
  await type("ld");
  await menu("undo");
  await expectBox("Hello", before, "Edit › Undo");
  await menu("undo");
  await expectBox("Hello", before, "Edit › Undo, past the box's typing");
  await menu("undo");
  await expectBox("Hello", before, "Edit › Undo, again");
  expect(await fieldValue()).toBe(field);
});

test("11: another field's step on the redo side: Edit › Redo and ⇧⌘Z in a box with nothing typed do nothing", async () => {
  await typeInField("abc", { thenUndo: true });
  const field = await fieldValue();
  const before = await enter();
  await menu("redo");
  await expectBox("Hello", before, "Edit › Redo, nothing typed");
  await press(REDO);
  await expectBox("Hello", before, "⇧⌘Z, nothing typed");
  expect(await fieldValue()).toBe(field);
});

test("12: typed, Edit › Undo, then Edit › Redo twice: the typing, back, then nothing", async () => {
  await typeInField("abc");
  const field = await fieldValue();
  const before = await enter();
  await type(" wor");
  await removeANode();
  await type("ld");
  await menu("undo");
  await expectBox("Hello", before, "Edit › Undo");
  await menu("redo");
  await expectBox("Hello world", before, "Edit › Redo");
  await menu("redo", { fires: false });
  await expectBox("Hello world", before, "Edit › Redo, nothing to redo");
  expect(await fieldValue()).toBe(field);
});

test("13: Edit › Undo of a step Chromium sends no beforeinput for on a Mac (two Backspaces in it): Chromium takes it, the box goes on from there; elsewhere the box takes it", async () => {
  await openPhoto();
  let field;
  let before;
  // This case is of one step that has both Backspaces and "ld" in it. A node the app takes out of
  // the page between them (a job's card, a toast: test 6's import is seconds ago) splits it, and
  // for what comes after the split Chromium sends a beforeinput on a Mac too. Typed again then.
  await expect(async () => {
    if (await box().count()) await press("Escape");
    await expect(box()).toHaveCount(0);
    await typeInField("abc");
    field = await fieldValue();
    before = await putText();
    await startTyping();
    await type(" worxx");
    expect(await takenOutDuring(async () => {
      await press("Backspace");
      await press("Backspace");
      await type("ld");
    }), "nothing taken out of the page between the Backspaces and \"ld\"").toBe(0);
  }).toPass({ timeout: 30_000 });
  await expectBox("Hello world", before, "typed");
  await menu("undo");
  await expect.poll(boxWords).toBe("Hello worxx");
  // What this case is of: on a Mac, Chromium's own undo of the step, with no beforeinput to stop
  // it. On Windows (CI, PR #681's first run) Chromium sends a beforeinput for this step: the box
  // cancels it and takes the step itself, by execCommand, whose input comes inside that
  // beforeinput's dispatch (the box listens in the capture phase), so the document has it first.
  const seen = await ctx.window.evaluate(() => window.__historySeen.map(({ kind, at, cancelled }) => `${kind}@${at}${cancelled ? " cancelled" : ""}`));
  if (process.platform === "darwin") expect(seen, "no beforeinput came").toEqual(["input@box"]);
  else expect(seen, "the box took Chromium's beforeinput").toEqual(["input@box", "before@box cancelled"]);
  await expectBox("Hello worxx", before, "Edit › Undo: Chromium's own, the Backspaces and \"ld\"");
  await press(UNDO);
  await expectBox("Hello", before, "⌘Z: the run before");
  await press(UNDO);
  await expectBox("Hello", before, "⌘Z: nothing more");
  await menu("redo");
  await expectBox("Hello worxx", before, "Edit › Redo");
  await press(REDO);
  await expectBox("Hello world", before, "⇧⌘Z");
  expect(await fieldValue()).toBe(field);
});

test("14: a key that changes nothing (Backspace at the start, Delete at the end) is no step to take back: ⌘Z does nothing, the field kept; after an undo, ⇧⌘Z still redoes; in a run, the run goes on", async () => {
  await typeInField("abc");
  const field = await fieldValue();
  const before = await enter();
  await press("Home");
  await press("Backspace");
  await press(UNDO);
  await expectBox("Hello", before, "Backspace at the start, ⌘Z");
  await press("End");
  await press("Delete");
  await press(UNDO);
  await expectBox("Hello", before, "Delete at the end, ⌘Z");
  await press("Delete");
  await menu("undo");
  await expectBox("Hello", before, "Delete at the end, Edit › Undo");
  await type(" world");
  await press(UNDO);
  await expectBox("Hello", before, "typed, ⌘Z");
  await press("Home");
  await press("Backspace");
  await press(UNDO);
  await expectBox("Hello", before, "Backspace at the start, ⌘Z");
  await press(REDO);
  await expectBox("Hello world", before, "⇧⌘Z: the typing back");
  await press(UNDO);
  await expectBox("Hello", before, "⌘Z");
  // Chromium's typing step stays open over such a key: only the node splits the run.
  await press("End");
  await type("ab");
  await removeANode();
  await press("Delete");
  await type("c");
  await expectBox("Helloabc", before, "typed");
  await press(UNDO);
  await expectBox("Hello", before, "⌘Z: \"ab\" and \"c\", one run a node split, a Delete at the end in it");
  expect(await fieldValue(), "the field as it was").toBe(field);
});

// ── the app's own fields ─────────────────────────────────────────────────────────────────

test("15: the text panel's textarea typed in, then the box: ⌘Z past the box's typing moves no focus and makes no step", async () => {
  await withText();
  await backdoor("selectLayers", ["words"]);
  const start = await steps();
  const area = ctx.window.locator('textarea[placeholder="Enter text…"]').first();
  await area.click();
  await press("End");
  await type(" there");
  await expect.poll(wordsOf).toBe("Hello there");
  // The panel's typing is a step of the edit once it settles.
  await expect.poll(async () => (await steps()).historyIndex, { timeout: 10_000 }).toBeGreaterThan(start.historyIndex);
  await ctx.window.waitForTimeout(1000);
  await startTyping();
  const before = await steps();
  await type("!");
  await press(UNDO);
  await expectBox("Hello there", before, "⌘Z: the \"!\"");
  await press(UNDO);
  await expectBox("Hello there", before, "⌘Z past the box's typing");
  await menu("undo");
  await expectBox("Hello there", before, "Edit › Undo past it");
  expect(await wordsOf()).toBe("Hello there");
});

test("16: the gallery's Search typed in before the editor opens: ⌘Z in a box with nothing typed does nothing; Search and the focus kept", async () => {
  const search = ctx.window.locator('input[placeholder="Search"]').first();
  await search.click();
  await type("grey");
  await ctx.window.waitForTimeout(800);
  await ctx.window.evaluate(() => document.activeElement?.blur());
  const before = await enter();
  await press(UNDO);
  await expectBox("Hello", before, "⌘Z, nothing typed");
  expect(await search.inputValue()).toBe("grey");
  expect(await backdoor("getEditorOpen")).toBe(true);
  await type("x");
  await expectBox("Hellox", before, "the next key, in the box");
  expect(await search.inputValue()).toBe("grey");
});

// ── where Chromium's one step brings back the floor's words (the second review's C1 to C7) ──

test("17: a forward Delete after typing, and a Backspace after a word delete, go on with Chromium's typing step: one ⌘Z takes it back to the floor's words, the next never the field's", async () => {
  await withText();
  // C1: Home, "H", Delete, "!": one step of Chromium's (B1).
  await underField("Home, H, Delete, !", async () => {
    await press("Home");
    await type("H");
    await press("Delete");
    await type("!");
  }, "H!ello", backThenNothing("H!ello"));
  // C2: " world", ← →, a word deleted, ⌫, " world!": [" world"], [the delete, ⌫ and " world!"] (B3).
  await underField("a word deleted, then ⌫", async () => {
    await type(" world");
    await press("ArrowLeft");
    await press("ArrowRight");
    await press(WORD_BACK);
    await press("Backspace");
    await type(" world!");
  }, "Hello world!", [[UNDO, "Hello world"], [UNDO, "Hello"], [UNDO, "Hello"], [REDO, "Hello world"], [REDO, "Hello world!"]]);
});

test("18: a key or a click that leaves the caret where it is (→ or Ctrl+F at the end, PageDown, a click at the caret) ends no run, as in Chromium: one ⌘Z takes the step back to the floor's words, the next never the field's", async () => {
  await withText();
  // C3: ⌫, "o", → at the end, "x" (B4).
  await underField("⌫, o, → at the end, x", async () => {
    await backAndRetyped();
    await press("ArrowRight");
    await type("x");
  }, "Hellox", backThenNothing("Hellox"));
  // C5: a Mac's Ctrl+F at the end (B5).
  if (process.platform === "darwin") {
    await underField("⌫, o, Ctrl+F at the end, x", async () => {
      await backAndRetyped();
      await press("Control+f");
      await type("x");
    }, "Hellox", backThenNothing("Hellox"));
  }
  // PageDown on one line (B8).
  await underField("⌫, o, PageDown, x", async () => {
    await backAndRetyped();
    await press("PageDown");
    await type("x");
  }, "Hellox", backThenNothing("Hellox"));
  // C7: a click at the caret (B9).
  await underField("⌫, o, a click at the caret, x", async () => {
    await backAndRetyped();
    await clickAtTheEnd();
    await type("x");
  }, "Hellox", backThenNothing("Hellox"));
  // C6: its words all selected, typed over with the same, → at the end, " world".
  await underField("Hello typed over Hello, →, world", async () => {
    await type("Hello");
    await press("ArrowRight");
    await type(" world");
  }, "Hello world", backThenNothing("Hello world"), { allSelected: true });
});

test("19: a click away and back, and a Mac's ⌘→ and ⇧↓ at the end, end a run as Chromium has it, the caret where it was", async () => {
  const before = await enter();
  await type("ab");
  // Two clicks before the first one's selectionchange can come: to the start, and back.
  const at = await ctx.window.evaluate((s) => { const g = document.querySelector(s).getBoundingClientRect(); return { left: g.x + 3, right: g.right - 2, y: g.y + g.height / 2 }; }, BOX);
  await ctx.window.mouse.click(at.left, at.y);
  await ctx.window.mouse.click(at.right, at.y);
  await type("cd");
  const runs = ["Helloab", "Hello"];
  let typed = "Helloabcd";
  if (process.platform === "darwin") {
    // Already at the end: each ends Chromium's step where the caret stays (the key probe).
    await press("Meta+ArrowRight");
    await type("ef");
    await press("Shift+ArrowDown");
    await type("gh");
    runs.unshift("Helloabcdef", "Helloabcd");
    typed = "Helloabcdefgh";
  }
  await expectBox(typed, before, "typed");
  for (const words of runs) {
    await press(UNDO);
    await expectBox(words, before, "⌘Z");
  }
  await press(UNDO);
  await expectBox("Hello", before, "⌘Z: nothing more");
  for (const words of [...runs.slice(0, -1).reverse(), typed]) {
    await press(REDO);
    await expectBox(words, before, "⇧⌘Z");
  }
});

test("20: a Mac's ⇧ with the line, paragraph and text keys (⌘, ⌥ or Ctrl), where the caret stays, ends a run as Chromium has it: at the end and at the start", async () => {
  test.skip(process.platform !== "darwin", "a Mac's own keys");
  const before = await enter();
  await type("ab");
  let typed = "Helloab";
  const runs = ["Hello"];
  // At the end: nothing to select, the caret stays (the third review's key probe).
  const atEnd = ["Meta+Shift+ArrowRight", "Meta+Shift+ArrowDown", "Alt+Shift+ArrowDown", "Control+Shift+n", "Control+Shift+ArrowRight"];
  for (const [i, key] of atEnd.entries()) {
    runs.unshift(typed);
    await press(key);
    const s = "cdefghijkl".slice(i * 2, i * 2 + 2);
    await type(s);
    typed += s;
  }
  // At the start: a forward Delete before each key and after the last, the caret staying at 0.
  await press("Home");
  for (const key of ["Meta+Shift+ArrowLeft", "Meta+Shift+ArrowUp", "Alt+Shift+ArrowUp", "Control+Shift+a", "Control+Shift+p", "Control+Shift+ArrowLeft", null]) {
    runs.unshift(typed);
    await press("Delete");
    typed = typed.slice(1);
    if (key) await press(key);
  }
  await expectBox(typed, before, "typed");
  for (const words of runs) {
    await press(UNDO);
    await expectBox(words, before, "⌘Z");
  }
  await press(UNDO);
  await expectBox("Hello", before, "⌘Z: nothing more");
  for (const words of [...runs.slice(0, -1).reverse(), typed]) {
    await press(REDO);
    await expectBox(words, before, "⇧⌘Z");
  }
});

test("21: a node taken out before an IME word and while one composes: one ⌘Z takes the word back with the typing before it, ⇧⌘Z puts them back, the field kept", async () => {
  await withText();
  const back = (typed) => [[UNDO, "Hello"], [UNDO, "Hello"], [REDO, typed], [REDO, typed]];
  // Before the word: Chromium ends its step there, the run goes on.
  await underField("a node taken out, then an IME word", async (ime) => {
    await type(" ab");
    await removeANode();
    await ime.compose("n");
    await ime.compose("ni");
    await ime.put("你");
  }, "Hello ab你", back("Hello ab你"));
  // While it composes, after its first update: Chromium's step goes on over it (the third
  // review's probe), and the box's run too.
  await underField("a node taken out mid-composition", async (ime) => {
    await type(" ab");
    await ime.compose("n");
    await removeANode();
    for (const s of ["ni", "ni h", "ni ha", "ni hao"]) await ime.compose(s);
    await ime.put("你好");
  }, "Hello ab你好", back("Hello ab你好"));
});

test("22: a long session, 110 runs of ten letters and a Backspace (1210 changes, 111 of Chromium's steps): ⌘Z goes back run by run to where the box began, the field kept", async () => {
  test.setTimeout(180_000);
  await withText();
  // The words after the box's first r runs: each but the first a Backspace and ten letters,
  // the last a Backspace alone.
  const after = (r) => (r === 0 ? "Hello" : r <= 110 ? `Hello${"abcdefghi".repeat(r - 1)}abcdefghij` : `Hello${"abcdefghi".repeat(110)}`);
  const presses = [];
  for (let r = 110; r >= 0; r -= 1) presses.push([UNDO, after(r)]);
  presses.push([UNDO, "Hello"], [REDO, after(1)], [REDO, after(2)]);
  await underField("110 runs", async () => {
    for (let i = 0; i < 110; i += 1) {
      await type("abcdefghij");
      await press("Backspace");
    }
  }, after(111), presses);
});

test("23: an IME's word over a range it selects (an overtype, then a word composed over it) goes on with Chromium's step: one ⌘Z to the floor's words, the next never the field's, ⇧⌘Z back", async () => {
  await withText();
  // "Hel|lo": "l", Delete ("Hello" again, the caret at 4), then "LO" composed over "lo" (3 to 5):
  // one step of Chromium's, the selection it began with moved to 3 to 5 (TypingCommand::
  // InsertText; the fourth review's 982). The IME's selection reaches the page after its
  // compositionstart, so the box sees no caret move.
  await underField("an overtype, then a word composed over it", async (ime) => {
    await press("ArrowLeft");
    await press("ArrowLeft");
    await type("l");
    await press("Delete");
    await ime.compose("LO", { replacementStart: 3, replacementEnd: 5 });
    await ime.put("LO");
  }, "HelLO", [[UNDO, "Hello"], [UNDO, "Hello"], [UNDO, "Hello"], [REDO, "HelLO"], [REDO, "HelLO"]]);
});

test("24: words that repeat in a run, two nodes taken out inside it: ⌘Z goes back to the run's start and ⇧⌘Z to its end, where Chromium's steps begin, the field kept", async () => {
  await withText();
  // " wo", ⌫, a node out, "o", a node out, "rld": Chromium's [" wo"] [⌫] ["o"] ["rld"], and the
  // words after "o" are the run's start's (the fourth review's S1).
  await underField("⌫, then the letter typed back, two nodes out", async () => {
    await type(" wo");
    await press("Backspace");
    await removeANode();
    await type("o");
    await removeANode();
    await type("rld");
  }, "Hello world", [[UNDO, "Hello wo"], [UNDO, "Hello"], [UNDO, "Hello"], [REDO, "Hello wo"], [REDO, "Hello world"], [REDO, "Hello world"]]);
  // " ok", ⌫, a node out, ⌫, a node out, "ok": [" ok"] [⌫] [⌫] ["ok"], the run back where it began
  // (S3).
  await underField("two ⌫, then the letters typed back, two nodes out", async () => {
    await type(" ok");
    await press("Backspace");
    await removeANode();
    await press("Backspace");
    await removeANode();
    await type("ok");
  }, "Hello ok", [[UNDO, "Hello ok"], [UNDO, "Hello"], [UNDO, "Hello"], [REDO, "Hello ok"], [REDO, "Hello ok"], [UNDO, "Hello ok"], [UNDO, "Hello"]]);
});

test("25: a long text typed at length, past the characters the box keeps: ⌘Z takes the run back, ⇧⌘Z puts it back, the field kept", async () => {
  test.setTimeout(120_000);
  // In CI's window with the layers panel open something of the page is taken out a few letters
  // in. The box's floor has moved up inside that run, so ⌘Z leaves those letters there: a limit
  // of the cap (RUN_LIMIT, CHAR_LIMIT) that is not what this looks at.
  await wideStage(ctx.window);
  await withText();
  // 9,999 characters (100 lines of 99), then 500 letters in one step of Chromium's: about 5.1
  // million characters of snapshots, over the 4 million kept, so the box's floor moved up inside
  // that step (the fourth review's 982: ⇧⌘Z then put nothing back).
  const long = Array.from({ length: 100 }, () => "x".repeat(99)).join("\n");
  const typed = `${long}${"a".repeat(500)}`;
  await underField("500 letters at the end of 9,999 characters", async () => {
    await press(process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End");
    await type("a".repeat(500));
  }, typed, [[UNDO, long], [UNDO, long], [REDO, typed], [UNDO, long], [REDO, typed], [REDO, typed]], { layer: { ...LAYER, text: long, fontSize: 8 } });
});

// ── with R5's layer canvas (skipped where there is none) ────────────────────────────────

// How far, css px, the box's line is from the same words shaped whole: each caret's place, before
// and after R5's shapeWhole toggle is put on once more (the fourth review's 988).
const apartFromWhole = () => ctx.window.evaluate(async (s) => {
  const el = document.querySelector(s);
  const carets = () => {
    const texts = [];
    const walk = (n) => (n.nodeType === 3 ? texts.push(n) : n.childNodes.forEach(walk));
    walk(el);
    const out = [];
    for (const t of texts) for (let k = 0; k <= t.data.length; k += 1) {
      const r = document.createRange();
      r.setStart(t, k);
      r.collapse(true);
      out.push((r.getClientRects()[0] ?? r.getBoundingClientRect()).left);
    }
    return out;
  };
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  const now = carets();
  const feature = el.style.fontFeatureSettings;
  el.style.fontFeatureSettings = feature ? "" : '"dlig" 0';
  el.getBoundingClientRect();
  const whole = carets();
  el.style.fontFeatureSettings = feature;
  el.getBoundingClientRect();
  let worst = 0;
  for (let i = 0; i < Math.min(now.length, whole.length); i += 1) worst = Math.max(worst, Math.abs(now[i] - whole[i]));
  return worst;
}, BOX);

test("26: with R5's layer canvas, a ⌘Z and a ⇧⌘Z of three of Chromium's steps inside a Caveat line: the canvas draws the box's words, the line shaped whole", async () => {
  await openEditorOn(ctx.window, photo);
  await openTool(ctx.window, "none");
  test.skip(!(await ctx.window.evaluate(() => typeof window.__afterframeTest.getLayerCanvas === "function")), "no layer canvas: R5's");
  const words = "Lake Tahoe at dusk";
  await putLayers(ctx.window, [{ ...LAYER, text: words, fontFamily: "Caveat", fontSize: 96, align: "left" }]);
  await backdoor("selectLayers", []);
  await expect(ctx.window.locator('[data-editor-layer-wrapper="words"]')).toBeAttached();
  await backdoor("waitForRender");
  const before = await steps();
  await startTyping();
  // The draft the canvas draws the box with once it has caught up: none at the layer's own words.
  const drawn = async () => {
    await backdoor("waitForRender");
    await expect.poll(async () => (await backdoor("getLayerCanvas"))?.settled ?? null, { timeout: 15_000 }).toBe(true);
    return (await backdoor("getLayerCanvas"))?.drafts?.words ?? null;
  };
  await press("Home");
  for (let i = 0; i < 5; i += 1) await press("ArrowRight");
  await type("big");
  await removeANode();
  await type(" ol");
  await removeANode();
  await type("d ");
  const typed = "Lake big old Tahoe at dusk";
  await expectBox(typed, before, "typed inside the line, two nodes out");
  expect(await drawn(), "typed: the draft").toBe(typed);
  await press(UNDO);
  await expectBox(words, before, "⌘Z, three steps");
  expect(await drawn(), "⌘Z: the layer's own words, no draft").toBe(null);
  expect(await apartFromWhole(), "⌘Z: the line shaped whole").toBeLessThan(0.01);
  await press(REDO);
  await expectBox(typed, before, "⇧⌘Z, three steps");
  expect(await drawn(), "⇧⌘Z: the draft").toBe(typed);
  expect(await apartFromWhole(), "⇧⌘Z: the line shaped whole").toBeLessThan(0.01);
});

// ── a delete by word or line over a selection (the fifth review's S1) ──────────────────────

test("27: a delete by word or line over a selection is a step of Chromium's own with none open after it: the ⌫ or the letter after it is a run of its own; after a plain ⌫ over one, the ⌫ goes on, as in Chromium", async () => {
  await withText();
  // " big world", "world" selected (10 to 15), deleted by word (its beforeinput says
  // deleteContentBackward), ⌫: Chromium's [" big world"] [the delete] [⌫] (the fifth review's
  // R8; one ⌘Z took the last two on 99f95c0f).
  const back = (typed) => [[UNDO, "Hello big "], [UNDO, "Hello big world"], [UNDO, "Hello"], [UNDO, "Hello"], [REDO, "Hello big world"], [REDO, "Hello big "], [REDO, typed]];
  await underField("a word selected, deleted by word, then ⌫", async () => {
    await type(" big world");
    await press(SELECT_WORD_BACK);
    await press(WORD_BACK);
    await press("Backspace");
  }, "Hello big", back("Hello big"));
  // Forward (deleteContentForward), then a letter (W3).
  await underField("a word selected, deleted by word forward, then x", async () => {
    await type(" big world");
    await press(SELECT_WORD_BACK);
    await press(WORD_FORWARD);
    await type("x");
  }, "Hello big x", back("Hello big x"));
  if (process.platform === "darwin") {
    // A Mac's ⌘⌫, a delete to the line's start (W4).
    await underField("a word selected, ⌘⌫, then ⌫", async () => {
      await type(" big world");
      await press(SELECT_WORD_BACK);
      await press("Meta+Backspace");
      await press("Backspace");
    }, "Hello big", back("Hello big"));
    // ⌃⌥⌫, AppKit's deleteWordBackward: as ⌥⌫ is (the verify round's K19; one ⌘Z took the last
    // two on d60778d3).
    await underField("a word selected, ⌃⌥⌫, then ⌫", async () => {
      await type(" big world");
      await press(SELECT_WORD_BACK);
      await press("Control+Alt+Backspace");
      await press("Backspace");
    }, "Hello big", back("Hello big"));
    // Ctrl+K, a delete to the paragraph's end: over a selection it says deleteHardLineForward and
    // is a DeleteSelectionCommand too (K12; one ⌘Z took the last two on d60778d3).
    await underField("a word selected, Ctrl+K, then x", async () => {
      await type(" big world");
      await press(SELECT_WORD_BACK);
      await press("Control+k");
      await type("x");
    }, "Hello big x", back("Hello big x"));
  }
  // A plain ⌫ over it is typing (TypingCommand::DeleteKeyPressed), and the ⌫ after it goes on:
  // one step of Chromium's (the fifth review's W6 and R5). A run begun at the second ⌫ would be
  // one inside that step.
  await underField("a word selected, ⌫, then ⌫", async () => {
    await type(" big world");
    await press(SELECT_WORD_BACK);
    await press("Backspace");
    await press("Backspace");
  }, "Hello big", [[UNDO, "Hello big world"], [UNDO, "Hello"], [UNDO, "Hello"], [REDO, "Hello big world"], [REDO, "Hello big"], [REDO, "Hello big"]]);
});

// ── a delete while an IME composes (the verify round's I1, I2, I5; the loop's L6) ─────────────

test("28: a delete while an IME composes is heard, whether Chromium ends the composition with no compositionend (⌥⌫, ⌘⌫) or it goes on (⌫): ⌘Z takes back each of Chromium's steps and ⇧⌘Z puts them back, the field kept", async () => {
  test.skip(process.platform !== "darwin", "a Mac's ⌥⌫ and ⌘⌫ while composing (not run elsewhere)");
  await withText();
  const compose = async (ime) => {
    for (const s of ["n", "ni"]) await ime.compose(s);
  };
  // " big world", "ni" composing, ⌥⌫ (it takes "worldni"), "你" committed (an insertText: no
  // composition is left), "x": Chromium's [" big world" and "ni"] [⌥⌫ and "你"] ["x"]. On
  // d60778d3 the box heard nothing after ⌥⌫: one ⌘Z took "x", the next ones nothing.
  await underField("ni composing, ⌥⌫, 你, x", async (ime) => {
    await type(" big world");
    await compose(ime);
    await press("Alt+Backspace");
    await ime.put("你");
    await type("x");
  }, "Hello big 你x", [
    [UNDO, "Hello big 你"], [UNDO, "Hello big worldni"], [UNDO, "Hello"], [UNDO, "Hello"],
    [REDO, "Hello big worldni"], [REDO, "Hello big 你"], [REDO, "Hello big 你x"],
  ]);
  // ⌘⌫ there takes the whole line.
  await underField("ni composing, ⌘⌫, 你, x", async (ime) => {
    await type(" big world");
    await compose(ime);
    await press("Meta+Backspace");
    await ime.put("你");
    await type("x");
  }, "你x", [
    [UNDO, "你"], [UNDO, "Hello big worldni"], [UNDO, "Hello"], [UNDO, "Hello"],
    [REDO, "Hello big worldni"], [REDO, "你"], [REDO, "你x"],
  ]);
  // The word composed over "world" (selected by ⇧⌥←), then ⌥⌫, "你", ⌫: Chromium's
  // [" big world"] ["ni" over "world"] [⌥⌫ and "你"] [⌫].
  await underField("ni over world, ⌥⌫, 你, ⌫", async (ime) => {
    await type(" big world");
    await press(SELECT_WORD_BACK);
    await compose(ime);
    await press("Alt+Backspace");
    await ime.put("你");
    await press("Backspace");
  }, "Hello big ", [
    [UNDO, "Hello big 你"], [UNDO, "Hello big ni"], [UNDO, "Hello big world"], [UNDO, "Hello"], [UNDO, "Hello"],
    [REDO, "Hello big world"], [REDO, "Hello big ni"], [REDO, "Hello big 你"], [REDO, "Hello big "],
  ]);
  // A plain ⌫ there takes the "i" and the composition goes on: the commit replaces the "n" and
  // a compositionend comes. Chromium's [" big world" and "ni"] [⌫ and "你"] ["x"]; its
  // beforeinput and input say no composition either way, so ending the composition at them left
  // the commit unheard (a floor at "Hello big world你").
  await underField("ni composing, ⌫, 你, x", async (ime) => {
    await type(" big world");
    await compose(ime);
    await press("Backspace");
    await ime.put("你");
    await type("x");
  }, "Hello big world你x", [
    [UNDO, "Hello big world你"], [UNDO, "Hello big worldni"], [UNDO, "Hello"], [UNDO, "Hello"],
    [REDO, "Hello big worldni"], [REDO, "Hello big world你"], [REDO, "Hello big world你x"],
  ]);
});

// ── with R5's layer canvas: what it draws after a press (skipped where there is none) ─────────

// Drawn as the stage has it now: rendered, nothing held, nothing left to make, and two frames put
// on the screen after (185's settled).
async function canvasSettled() {
  await backdoor("waitForRender");
  await expect.poll(async () => (await backdoor("getLayerCanvas"))?.settled ?? null, { timeout: 10_000 }).toBe(true);
  await ctx.window.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}
// The box's caret and selection drawn clear (a hook of this spec's, not the app's): nothing of the
// box is then seen but what the canvas draws, wherever Chromium's undo leaves the selection.
async function boxUnseen(hide) {
  await ctx.window.evaluate((on) => {
    document.querySelector("style[data-e2e-box-unseen]")?.remove();
    if (!on) return;
    const style = document.createElement("style");
    style.dataset.e2eBoxUnseen = "";
    style.textContent = "[data-text-editor] { caret-color: transparent !important; } [data-text-editor]::selection { background-color: transparent !important; }";
    document.head.append(style);
  }, hide);
}
// What the window shows of `area` (css px of the page), its own px (185's shot).
async function shot(area) {
  await ctx.window.evaluate((a) => {
    const el = document.createElement("div");
    el.dataset.e2eArea = "";
    Object.assign(el.style, { position: "fixed", left: `${a.x}px`, top: `${a.y}px`, width: `${a.width}px`, height: `${a.height}px`, pointerEvents: "none" });
    document.body.append(el);
  }, area);
  try {
    return await readRaw(await captureElement(ctx.app, ctx.window, ctx.window.locator("[data-e2e-area]")));
  } finally {
    await ctx.window.evaluate(() => document.querySelector("[data-e2e-area]")?.remove());
  }
}
const round = (v, d = 3) => Math.round(v * 10 ** d) / 10 ** d;

test("29: with R5's layer canvas, ⌘Z, Edit › Undo, ⇧⌘Z and Edit › Redo (the box's runs a node split, a step Chromium redoes itself): the canvas draws the box's words as it drew them typed, and they are the document's once it is done", async () => {
  await openEditorOn(ctx.window, photo);
  await openTool(ctx.window, "none");
  test.skip(!(await ctx.window.evaluate(() => typeof window.__afterframeTest.getLayerCanvas === "function")), "no layer canvas: R5's");
  // The window read: the text's box with words wider than any typed here, and 8 css px round it.
  await putLayers(ctx.window, [{ ...LAYER, text: "Hello big world house" }]);
  await backdoor("selectLayers", []);
  await ctx.window.mouse.move(2, 2);
  await canvasSettled();
  const wide = await ctx.window.locator('[data-editor-layer-wrapper="words"] > div').first().boundingBox();
  const area = { x: wide.x - 8, y: wide.y - 8, width: wide.width + 16, height: wide.height + 16 };
  await putLayers(ctx.window, [LAYER]);
  await backdoor("selectLayers", []);
  await backdoor("waitForRender");
  const before = await steps();
  await startTyping();
  await ctx.window.mouse.move(2, 2);
  await boxUnseen(true);
  try {
    // What the window shows of the text with each words typed, as they are typed: the canvas's.
    const seen = {};
    const typedSeen = async (words) => {
      await expectBox(words, before, `typed: ${words}`);
      await canvasSettled();
      seen[words] = await shot(area);
    };
    await typedSeen("Hello");
    // " big", a node out, " world": one run, two of Chromium's steps.
    await type(" big");
    await removeANode();
    await type(" world");
    await typedSeen("Hello big world");
    // Five Backspaces, a node out (the window read, and one more), "house": a run of its own (a
    // Backspace after typing begins one), two of Chromium's steps, the first five Backspaces.
    for (let i = 0; i < 5; i += 1) await press("Backspace");
    await typedSeen("Hello big ");
    await removeANode();
    await type("house");
    await typedSeen("Hello big house");
    // Each press, and the words it may leave in the box: the box's run back or on (the keys as they
    // go down, Edit › Undo / Redo as their beforeinput), or Chromium's own step where it sends no
    // beforeinput for it (13): on a Mac Edit › Redo of the five Backspaces (measured), the box
    // going on from there; on Windows (CI, measured) it comes as the box's, the run whole, and the
    // ⇧⌘Z after it has nothing left to take: no compose, the canvas keeps what it last drew.
    const presses = [
      ["⌘Z", () => press(UNDO), ["Hello big world"]],
      ["Edit › Undo", () => menu("undo"), ["Hello"]],
      ["⇧⌘Z", () => press(REDO), ["Hello big world"]],
      ["Edit › Redo, the Backspaces", () => menu("redo"), process.platform === "darwin" ? ["Hello big "] : ["Hello big ", "Hello big house"]],
      ["⇧⌘Z", () => press(REDO), ["Hello big house"]],
      ["⌘Z", () => press(UNDO), ["Hello big world"]],
    ];
    const problems = [];
    // The words the canvas drew last, and the box's words then: typed, "Hello big house".
    let lastDrew = "Hello big house";
    let lastWords = "Hello big house";
    for (const [what, run, allowed] of presses) {
      await backdoor("traceLayerCanvas", true);
      await run();
      let words = allowed[0];
      if (allowed.length > 1) {
        await expect.poll(async () => allowed.includes(await boxWords()), { message: `${what}: the box's words one of ${JSON.stringify(allowed)}` }).toBe(true);
        words = await boxWords();
      }
      await expectBox(words, before, what);
      await canvasSettled();
      const composes = await backdoor("traceLayerCanvas", false);
      const drew = composes.map(({ texts }) => texts.words ?? null);
      const apart = difference(seen[words], await shot(area));
      note(`29 ${what}: the words each compose drew the text with, the window against the words typed (RGB): ${JSON.stringify({ drew, mean: round(apart.mean, 4), max: apart.max })}`);
      // A press that leaves the box's words as they were composes nothing; any other composes.
      if (drew.length === 0) expect(words, `${what}: nothing composed, so the box's words are as they were`).toBe(lastWords);
      const last = drew.length > 0 ? drew.at(-1) : lastDrew;
      expect(last, `${what}: the words the canvas last drew`).toBe(words);
      lastDrew = last;
      lastWords = words;
      if (!(apart.mean <= 1 && apart.max <= 8)) problems.push(`${what} (${words}): mean ${round(apart.mean)}, max ${apart.max}`);
    }
    expect(problems, "the window after each press against the same words typed").toEqual([]);

    // Done with the words the last ⌘Z left: they are the document's, in one step, drawn as typed.
    await press("ControlOrMeta+Enter");
    await expect(box()).toHaveCount(0);
    await expect.poll(wordsOf).toBe("Hello big world");
    expect((await steps()).historyIndex, "one step").toBe(before.historyIndex + 1);
    await backdoor("selectLayers", []);
    await ctx.window.mouse.move(2, 2);
    await canvasSettled();
    expect((await backdoor("getLayerCanvas")).drafts, "no draft once it is done").toEqual({});
    const done = difference(seen["Hello big world"], await shot(area));
    note(`29 done: the window against the words typed (RGB): ${JSON.stringify({ mean: round(done.mean, 4), max: done.max })}`);
    expect(done.mean <= 1 && done.max <= 8, `done: mean ${round(done.mean)}, max ${done.max}`).toBe(true);
  } finally {
    await boxUnseen(false);
  }
});

// ── a word an IME composes that is all of the box, or of its line (Pinyin's "ni hao") ─────────

test("30: a word composed with a space in it where it is all of the box, or of its line (Apple Pinyin's \"ni hao\"), or the first letter in an emptied box: Chromium ends its step inside the composition; one ⌘Z takes the word whole, never back to the pinyin, ⇧⌘Z puts it back, the field kept", async () => {
  await withText();
  const compose = async (ime) => {
    for (const s of ["n", "ni", "ni h", "ni ha", "ni hao"]) await ime.compose(s);
    await ime.put("你好");
  };
  // Chromium's [n, ni, "ni h"] ["ni ha", "ni hao"] ["你好"]: "ni" and its text node went as "ni h" was put in.
  await underField("over all the words", compose, "你好", [[UNDO, "Hello"], [UNDO, "Hello"], [REDO, "你好"], [REDO, "你好"], [UNDO, "Hello"]], { allSelected: true });
  await underField("in an emptied box", async (ime) => {
    await press("Backspace");
    await compose(ime);
  }, "你好", [[UNDO, "Hello"], [UNDO, "Hello"], [REDO, "你好"], [REDO, "你好"]], { allSelected: true });
  await underField("alone on a new line", async (ime) => {
    await press("Enter");
    await compose(ime);
  }, "Hello\n你好", [[UNDO, "Hello"], [UNDO, "Hello"], [REDO, "Hello\n你好"], [REDO, "Hello\n你好"]]);
  // A second word after it: a run of its own.
  await underField("two words, the first over all", async (ime) => {
    await compose(ime);
    await compose(ime);
  }, "你好你好", [[UNDO, "你好"], [UNDO, "Hello"], [UNDO, "Hello"], [REDO, "你好"], [REDO, "你好你好"], [REDO, "你好你好"]], { allSelected: true });
});
