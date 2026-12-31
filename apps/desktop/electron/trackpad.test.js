const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const { watchTrackpad } = require("./trackpad");

function setup({ platform = "darwin", loadAddon } = {}) {
  const sent = [];
  const ipcMain = new EventEmitter();
  let tell;
  const windowOf = (destroyed) => ({
    isDestroyed: () => destroyed,
    webContents: { send: (...args) => sent.push(args) },
  });
  const watching = watchTrackpad({
    BrowserWindow: { getAllWindows: () => [windowOf(false), windowOf(true)] },
    ipcMain, platform, addonPath: "trackpad.node",
    loadAddon: loadAddon || (() => ({ watch: (callback) => { tell = callback; return true; } })),
  });
  return { watching, sent, ipcMain, tell: (...args) => tell(...args) };
}

test("the fingers' phases go to the open windows", () => {
  const { watching, sent, tell } = setup();
  assert.equal(watching, true);
  tell("began", true);
  tell("ended", true);
  assert.deepEqual(sent, [["app:trackpad", "began", true], ["app:trackpad", "ended", true]]);
});

test("without the addon, and off the Mac, nothing is watched", (t) => {
  t.mock.method(console, "warn", () => {});
  assert.equal(setup({ loadAddon: () => { throw new Error("no such file"); } }).watching, false);
  assert.equal(setup({ platform: "win32", loadAddon: () => assert.fail("loaded") }).watching, false);
});

test("a window that asks is answered, after all it was told: also where there is no addon", (t) => {
  t.mock.method(console, "warn", () => {});
  for (const loadAddon of [undefined, () => { throw new Error("no such file"); }]) {
    const answered = [];
    setup({ loadAddon }).ipcMain.emit("app:trackpad-ask", { sender: { send: (...args) => answered.push(args) } });
    assert.deepEqual(answered, [["app:trackpad", "told"]]);
  }
});

test("the built addon loads", (t) => {
  const built = path.join(__dirname, "..", "native", "bin", "trackpad.node");
  if (process.platform !== "darwin" || !fs.existsSync(built)) return t.skip("trackpad.node isn't built");
  const addon = require(built);
  assert.equal(typeof addon.watch, "function");
  assert.throws(() => addon.watch(), /needs a function/);
});
