const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createClosing } = require("./closing");

const turn = () => new Promise((resolve) => { setImmediate(() => setImmediate(resolve)); });

// Electron's own order: a quit tells of itself, then closes the windows, and one that stays
// open calls it off.
function setup() {
  const handlers = new Map();
  const windows = [];
  const app = Object.assign(new EventEmitter(), {
    hasQuit: false,
    quit() {
      app.emit("before-quit");
      app.hasQuit = windows.every((window) => window.close());
    },
  });
  const closing = createClosing({
    app, ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
    BrowserWindow: { getAllWindows: () => windows.filter((window) => !window.isDestroyed()) },
  });
  function open() {
    const webContents = Object.assign(new EventEmitter(), {
      id: windows.length + 1, sent: [], isDestroyed: () => window.isClosed, send: (channel) => webContents.sent.push(channel),
    });
    const window = Object.assign(new EventEmitter(), {
      webContents, isClosed: false, isDestroyed: () => window.isClosed,
      close() {
        const event = { prevented: false, preventDefault() { event.prevented = true; } };
        if (!window.isClosed) window.emit("close", event);
        if (!event.prevented) window.isClosed = true;
        return window.isClosed;
      },
    });
    windows.push(window);
    closing.watch(window);
    return window;
  }
  const call = (channel, window, value) => handlers.get(channel)({ sender: window.webContents }, value);
  const hold = (window, holds = true) => call("app:hold-closing", window, holds);
  const answer = async (window, ok) => {
    call("app:answer-closing", window, ok);
    await turn();
  };
  return { app, closing, open, hold, answer };
}

test("a page with nothing to lose is not asked", () => {
  const { open, hold } = setup();
  const window = open();
  hold(window);
  hold(window, false);
  assert.equal(window.close(), true);
  assert.deepEqual(window.webContents.sent, []);
});

test("one that has is asked, and the window closes on a yes", async () => {
  const { app, open, hold, answer } = setup();
  const window = open();
  hold(window);
  assert.equal(window.close(), false);
  assert.deepEqual(window.webContents.sent, ["app:closing"]);
  await answer(window, true);
  assert.equal(window.isClosed, true);
  assert.equal(app.hasQuit, false);
});

test("a no leaves it open, to be asked again the next time", async () => {
  const { app, open, hold, answer } = setup();
  const window = open();
  hold(window);
  app.quit();
  await answer(window, false);
  assert.deepEqual([window.isClosed, app.hasQuit], [false, false]);
  window.close();
  assert.equal(window.webContents.sent.length, 2);
  await answer(window, true);
  // That one was the window only: the quit before it was called off.
  assert.deepEqual([window.isClosed, app.hasQuit], [true, false]);
});

test("a quit goes on as one", async () => {
  const { app, open, hold, answer } = setup();
  const window = open();
  hold(window);
  app.quit();
  assert.equal(app.hasQuit, false);
  await answer(window, true);
  assert.equal(app.hasQuit, true);
});

test("tried again while the question is open, it is not asked twice", async () => {
  const { app, open, hold, answer } = setup();
  const window = open();
  hold(window);
  window.close();
  app.quit();
  assert.equal(window.webContents.sent.length, 1);
  await answer(window, true);
  assert.equal(app.hasQuit, true);
});

test("an update asks before it closes anything", async () => {
  const { closing, open, hold, answer } = setup();
  const [first, second] = [open(), open()];
  hold(second);
  for (const ok of [false, true]) {
    const may = closing.mayQuit();
    await answer(second, ok);
    assert.equal(await may, ok);
  }
  assert.deepEqual(first.webContents.sent, []);
  assert.equal(await closing.mayQuit(), true);
});

test("a page that is gone or does not answer holds nothing", async () => {
  for (const [name, ...args] of [["render-process-gone"], ["unresponsive"], ["did-start-navigation", {}, "file:///index.html", false, true]]) {
    const { open, hold } = setup();
    const window = open();
    hold(window);
    window.webContents.emit(name, ...args);
    assert.equal(window.close(), true, name);
  }
  const { open, hold } = setup();
  const window = open();
  hold(window);
  window.webContents.emit("unresponsive");
  window.webContents.emit("responsive");
  window.webContents.emit("did-start-navigation", {}, "file:///index.html#a", true, true);
  assert.equal(window.close(), false);
});

test("gone while it was asked, or with nothing to lose any more, what waited for it goes on", async () => {
  for (const over of ["gone", "let go"]) {
    const { app, open, hold, answer } = setup();
    const window = open();
    hold(window);
    app.quit();
    if (over === "gone") window.webContents.emit("render-process-gone");
    else hold(window, false);
    await turn();
    assert.equal(app.hasQuit, true, over);
    await answer(window, false); // its answer comes too late to matter
    assert.equal(window.isClosed, true);
  }
});

test("an update that did not close anything after all: it is asked again", async () => {
  const { closing, open, hold, answer } = setup();
  const window = open();
  hold(window);
  const may = closing.mayQuit();
  await answer(window, true);
  assert.equal(await may, true);
  closing.stays();
  assert.equal(window.close(), false);
  assert.equal(window.webContents.sent.length, 2);
  await answer(window, true);
  assert.equal(window.isClosed, true);
});

test("an answer nobody waited for lets nothing close later", async () => {
  const { open, hold, answer } = setup();
  const window = open();
  hold(window);
  await answer(window, true);
  assert.equal(window.close(), false);
});
