const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");

const { placeWindow, trackWindow } = require("./windowPlacement");

const at = (x, y, width, height) => ({ x, y, width, height });
const display = (bounds, inset = 25) => ({ bounds, workArea: at(bounds.x, bounds.y + inset, bounds.width, bounds.height - inset) });
const laptop = display(at(0, 0, 1512, 982));
const external = display(at(1512, -200, 2560, 1440));
const open = (saved, { displays = [laptop, external], platform = "darwin" } = {}) => placeWindow(saved, { displays, primary: displays[0], platform });

test("without a record, or with one that is none, the window opens as it always did", () => {
  assert.equal(open(null), null);
  for (const wrong of ["", [], {}, at(0, 0, 0, 800), at(0, 0, "1200", 800), at(0, NaN, 1200, 800), { ...at(0, 0, 1200, 800), x: null }]) {
    assert.equal(open(wrong), null, JSON.stringify(wrong));
  }
  assert.equal(placeWindow(at(0, 0, 1200, 800), { displays: [], primary: undefined }), null);
});

test("it opens where it was, on the display it was on", () => {
  assert.deepEqual(open(at(40, 60, 1200, 800)), { bounds: at(40, 60, 1200, 800), workArea: laptop.workArea, maximized: false });
  assert.deepEqual(open(at(1700, 100, 1900, 1100)).bounds, at(1700, 100, 1900, 1100));
  // Across two: on the one that has most of it, wholly.
  assert.deepEqual(open(at(1400, 100, 1300, 800)).bounds, at(1512, 100, 1300, 800));
});

test("a display that is gone: on the main one, in its middle, as large as it was", () => {
  const { bounds } = open(at(1700, 100, 1200, 800), { displays: [laptop] });
  assert.deepEqual(bounds, at(156, 25 + 79, 1200, 800));
});

test("larger than the display there is now, it fills it", () => {
  const filled = open(at(1700, 100, 1900, 1100), { displays: [laptop] });
  assert.deepEqual(filled.bounds, laptop.workArea);
  assert.deepEqual(filled.wanted, { width: 1900, height: 1100 });
  // In one direction too: a tall one from a display turned on its side.
  assert.deepEqual(open(at(100, 100, 1100, 1300), { displays: [laptop] }).bounds, laptop.workArea);
});

test("a place partly off the screen is pulled in, and the size stays", () => {
  assert.deepEqual(open(at(900, 500, 1200, 800), { displays: [laptop] }).bounds, at(312, 182, 1200, 800));
  assert.deepEqual(open(at(-500, -90, 1200, 800), { displays: [laptop] }).bounds, at(0, 25, 1200, 800));
});

test("never smaller than the window may be, nor than a small screen lets it", () => {
  assert.deepEqual(open(at(40, 60, 600, 400), { displays: [laptop] }).bounds, at(40, 60, 1080, 720));
  const small = display(at(0, 0, 1024, 640), 0);
  assert.deepEqual(open(at(0, 0, 1000, 600), { displays: [small] }).bounds, at(0, 0, 1024, 640));
});

test("Windows: a snapped window's invisible borders are not off the screen, and maximized stays maximized", () => {
  const screen = { bounds: at(0, 0, 1920, 1080), workArea: at(0, 0, 1920, 1032) };
  const windows = (saved) => open(saved, { displays: [screen], platform: "win32" });
  assert.deepEqual(windows(at(-7, 0, 1088, 1039)).bounds, at(-7, 0, 1088, 1039));
  assert.deepEqual(windows({ ...at(100, 50, 1440, 920), maximized: true }), { bounds: at(100, 50, 1440, 920), workArea: screen.workArea, maximized: true });
});

function fakeWindow(bounds) {
  const window = new EventEmitter();
  const state = { bounds, normal: bounds, full: false, simple: false, minimized: false, maximized: false };
  return Object.assign(window, {
    state,
    change(next, event = "resize") { Object.assign(state, next); window.emit(event); },
    isDestroyed: () => false, isMinimized: () => state.minimized, isMaximized: () => state.maximized,
    isFullScreen: () => state.full, isSimpleFullScreen: () => state.simple,
    getBounds: () => state.bounds, getNormalBounds: () => state.normal,
  });
}

test("it is kept a moment after the last change, and at once when the window closes", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const saved = [];
  const window = fakeWindow(at(0, 25, 1440, 920));
  trackWindow(window, (placement) => saved.push(placement), { platform: "darwin" });
  for (const width of [1400, 1300, 1200]) window.change({ bounds: at(0, 25, width, 920) });
  assert.deepEqual(saved, []);
  t.mock.timers.tick(400);
  assert.deepEqual(saved, [{ ...at(0, 25, 1200, 920), maximized: false }]);
  window.change({ bounds: at(50, 60, 1200, 920) }, "move");
  window.emit("close");
  assert.deepEqual(saved.at(-1), { ...at(50, 60, 1200, 920), maximized: false });
  t.mock.timers.tick(400);
  assert.equal(saved.length, 2);
});

test("a window nobody touched is not kept: the built-in size, or the larger one it was on another display, stays", () => {
  const saved = [];
  const window = fakeWindow(at(0, 25, 1440, 920));
  trackWindow(window, (placement) => saved.push(placement), { platform: "darwin" });
  window.emit("resize");
  window.emit("move");
  window.emit("close");
  assert.deepEqual(saved, []);
});

test("the size that had no room stays kept while the window is only moved, until it is made another size", () => {
  const saved = [];
  const window = fakeWindow(laptop.workArea);
  trackWindow(window, (placement) => saved.push(placement), { platform: "darwin", wanted: { width: 1900, height: 1100 } });
  window.change({ bounds: { ...laptop.workArea, x: 120 } }, "move");
  window.emit("close");
  assert.deepEqual(saved, [{ x: 120, y: 25, width: 1900, height: 1100, maximized: false }]);
  window.change({ bounds: at(120, 25, 1300, 800) });
  window.change({ bounds: at(0, 25, 1300, 800) }, "move");
  window.emit("close");
  assert.deepEqual(saved.at(-1), { ...at(0, 25, 1300, 800), maximized: false });
});

test("full screen and the Dock are not kept: it opens as it was before", () => {
  for (const mode of ["full", "simple", "minimized"]) {
    const saved = [];
    const window = fakeWindow(at(0, 25, 1440, 920));
    trackWindow(window, (placement) => saved.push(placement), { platform: "darwin" });
    window.change({ bounds: at(10, 30, 1200, 800) });
    window.change({ [mode]: true, bounds: at(0, 0, 1512, 982) });
    window.emit("close");
    assert.deepEqual(saved, [{ ...at(10, 30, 1200, 800), maximized: false }], mode);
  }
});

test("a maximized window is kept with the size it goes back to; the Mac's zoomed one is a large one", () => {
  const change = { maximized: true, bounds: at(-8, -8, 1936, 1048), normal: at(100, 50, 1440, 920) };
  for (const [platform, kept] of [["win32", { ...change.normal, maximized: true }], ["darwin", { ...change.bounds, maximized: false }]]) {
    const saved = [];
    const window = fakeWindow(at(100, 50, 1440, 920));
    trackWindow(window, (placement) => saved.push(placement), { platform });
    window.change(change, "maximize");
    window.emit("close");
    assert.deepEqual(saved, [kept], platform);
  }
});
