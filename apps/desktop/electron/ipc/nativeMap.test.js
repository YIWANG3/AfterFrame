const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { register } = require("./nativeMap");

function setup({ platform = "darwin", loadAddon } = {}) {
  const handlers = new Map(), calls = [], sent = [];
  let tell = null;
  const sender = Object.assign(new EventEmitter(), {
    id: 7, mainFrame: {}, getZoomFactor: () => 1.25, send: (...args) => sent.push(args),
  });
  const window = Object.assign(new EventEmitter(), {
    webContents: sender, isDestroyed: () => false, getNativeWindowHandle: () => Buffer.alloc(8),
  });
  const addon = {
    listen: (callback) => { tell = callback; },
    open: (arg) => { calls.push(["open", arg]); return calls.length; },
    camera: (arg) => { calls.push(["camera", arg]); return { west: arg.west }; },
    close: (arg) => calls.push(["close", arg]),
  };
  const app = new EventEmitter();
  register({
    ipcMain: { handle: (name, fn) => handlers.set(name, fn) }, BrowserWindow: { fromWebContents: () => window },
    app, addonPath: "map.node", platform, loadAddon: loadAddon || (() => addon),
  });
  const event = { sender, senderFrame: sender.mainFrame };
  const ask = (verb, ...args) => handlers.get(`app:native-map-${verb}`)(event, ...args);
  return { ask, calls, sent, tell: (...args) => tell(...args), sender, event, app };
}
const VIEW = { x: 100, y: 40, width: 800, height: 400, west: 0.5, north: 0.3, across: 0.01, visible: true, dark: true, satellite: false };

test("the page's CSS pixels become the window's points at the interface's zoom", () => {
  const { ask, calls } = setup();
  assert.equal(ask("open", { dark: true }), true);
  assert.deepEqual(ask("camera", VIEW), { west: 0.5 });
  assert.deepEqual(calls.at(-1), ["camera", { id: 1, west: 0.5, north: 0.3, across: 0.01, wide: false, parts: [], x: 125, y: 50, width: 1000, height: 500, visible: true, dark: true, satellite: false }]);
});

test("a camera that is not numbers, or without a map open, is not passed on", () => {
  const { ask, calls } = setup();
  assert.equal(ask("camera", VIEW), null);
  ask("open");
  const count = calls.length;
  assert.equal(ask("camera", { ...VIEW, west: NaN }), null);
  assert.equal(ask("camera", undefined), null);
  assert.equal(calls.length, count);
});

test("the three parts of a wide view go with it, in the window's points", () => {
  const { ask, calls } = setup();
  ask("open");
  const part = { x: 0, width: 400, west: 0, across: 0.4, seen: true, marked: true };
  const wide = { ...VIEW, wide: true, parts: [part, { ...part, marked: 1 }, { ...part, seen: false, more: 1 }] };
  const last = () => { const { wide: isWide, parts } = calls.at(-1)[1]; return { isWide, parts }; };
  ask("camera", wide);
  const sent = { ...part, width: 500 };
  assert.deepEqual(last(), { isWide: true, parts: [sent, { ...sent, marked: false }, { ...sent, seen: false }] });
  for (const parts of ["all", undefined, [part], [part, part, null], [part, part, { ...part, across: 0 }], [part, part, { ...part, x: "1" }]]) {
    ask("camera", { ...wide, parts });
    assert.deepEqual(last(), { isWide: false, parts: [] });
  }
});

test("the page hears of its own map, until it closes it", () => {
  const { ask, sent, tell } = setup();
  ask("open");
  tell(1, "drawn");
  tell(99, "failed");
  assert.deepEqual(sent, [["app:native-map-event", "drawn"]]);
  ask("close");
  tell(1, "failed");
  assert.equal(sent.length, 1);
});

test("a reload, a closed page and quitting take the map away; opening again leaves one", () => {
  const closes = (calls) => calls.filter(([what]) => what === "close").length;
  const { ask, calls, sender, app } = setup();
  ask("open"); ask("open");
  assert.equal(closes(calls), 1);
  sender.emit("did-start-navigation", {}, "", true, true);
  assert.equal(closes(calls), 1, "a change of the hash is the same page");
  sender.emit("did-start-navigation", {}, "", false, true);
  assert.equal(closes(calls), 2);
  ask("open"); sender.emit("destroyed");
  assert.equal(closes(calls), 3);
  ask("open"); app.emit("before-quit");
  assert.equal(closes(calls), 4);
});

test("elsewhere, from a frame, or without the addon there is no such map", () => {
  assert.equal(setup({ platform: "win32" }).ask("open"), false);
  const framed = setup(); framed.event.senderFrame = {};
  assert.equal(framed.ask("open"), false);
  assert.equal(framed.calls.length, 0);
  const warn = console.warn; console.warn = () => {};
  try { assert.equal(setup({ loadAddon: () => { throw new Error("no such file"); } }).ask("open"), false); }
  finally { console.warn = warn; }
});
