// A window whose page has something to lose (the editor is open) asks it before it closes:
// whether the user closes the window, quits the app or installs an update. The page waits for
// what it is writing, asks the user about what is in no file (src/components/editor/state/
// useLeaving.js), and answers. Then what was asked for goes on, or it was called off.
//
// A page that is gone, or has stopped answering, holds nothing: the app can always be quit.

function createClosing({ app, ipcMain, BrowserWindow }) {
  const held = new Set(); // the ids of the pages that are to be asked
  const stuck = new Set(); // and of those that do not answer
  const asked = new Map(); // id → [what to do once it may close, or may not: (ok) => void]
  const passes = new Set(); // the ids of those that said yes, until they close
  let isQuitting = false; // from a quit that was asked for until a window calls it off

  function forget(id) {
    held.delete(id);
    stuck.delete(id);
    passes.delete(id);
    const waiting = asked.get(id) ?? [];
    asked.delete(id);
    return waiting;
  }

  // It has nothing to lose any more: whoever waited for its answer goes on. Not from within the
  // page's own call, which can end with the page.
  function letGo(id) {
    const waiting = forget(id);
    setImmediate(() => waiting.forEach((then) => then(true)));
  }

  const isHeld = ({ webContents }) => !webContents.isDestroyed() && held.has(webContents.id) && !stuck.has(webContents.id);

  // Asked once, however often it is tried meanwhile: all of them go by the answer.
  function ask(window, then) {
    const { webContents } = window;
    const waiting = asked.get(webContents.id);
    if (waiting) {
      waiting.push(then);
      return;
    }
    asked.set(webContents.id, [then]);
    webContents.send("app:closing");
  }

  function answer(event, ok) {
    const { id } = event.sender;
    const waiting = asked.get(id);
    if (!waiting) return; // it let go meanwhile
    asked.delete(id);
    if (ok) passes.add(id);
    setImmediate(() => waiting.forEach((then) => then(ok === true)));
  }

  /** From the window's making on. */
  function watch(window) {
    const { webContents } = window;
    const { id } = webContents;
    window.on("close", (event) => {
      const quits = isQuitting;
      isQuitting = false;
      if (passes.delete(id) || !isHeld(window)) return;
      event.preventDefault(); // which calls the quit off too
      ask(window, (ok) => {
        if (!ok) return;
        if (quits) app.quit();
        else if (!window.isDestroyed()) window.close();
      });
    });
    webContents.on("unresponsive", () => stuck.add(id));
    webContents.on("responsive", () => stuck.delete(id));
    // Loaded again, or gone.
    const over = () => letGo(id);
    webContents.on("did-start-navigation", (_event, _url, isInPlace, isMainFrame) => { if (isMainFrame && !isInPlace) over(); });
    webContents.on("render-process-gone", over);
    webContents.once("destroyed", over);
  }

  /** Whether the app may close every window there is, each asked first. */
  async function mayQuit() {
    for (const window of BrowserWindow.getAllWindows()) {
      if (isHeld(window) && !passes.has(window.webContents.id) && !(await new Promise((resolve) => { ask(window, resolve); }))) return false;
    }
    return true;
  }

  /** What they said yes to did not come: they are asked again the next time. */
  const stays = () => passes.clear();

  app.on("before-quit", () => { isQuitting = true; });
  ipcMain.handle("app:hold-closing", (event, holds) => {
    const { id } = event.sender;
    if (holds) held.add(id);
    else letGo(id);
  });
  ipcMain.handle("app:answer-closing", answer);

  return { watch, mayQuit, stays };
}

module.exports = { createClosing };
