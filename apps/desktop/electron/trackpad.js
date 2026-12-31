// Passes on when two fingers touch down on a Mac's trackpad and when they lift
// (native/trackpad.mm), so that the lightbox can tell a swipe from a mouse
// wheel (src/components/lightbox/useTrackpadSwipe.js). The scrolling itself
// reaches the page as wheel events, by another way: the page can get one before
// what was said ahead of it. So it can ask, and is answered "told" after all of that,
// also without the addon. On Windows it does not ask, nothing is sent, and every
// scroll is a wheel's.

const path = require("node:path");

function watchTrackpad({
  BrowserWindow, ipcMain, nativeBin,
  addonPath = path.join(nativeBin || "", "trackpad.node"),
  platform = process.platform, loadAddon = require,
}) {
  if (platform !== "darwin") return false;
  ipcMain.on("app:trackpad-ask", (event) => event.sender.send("app:trackpad", "told"));
  try {
    return loadAddon(addonPath).watch((phase, natural) => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) window.webContents.send("app:trackpad", phase, natural);
      }
    });
  } catch (err) {
    console.warn("[trackpad] addon unavailable:", err?.message || err);
    return false;
  }
}

module.exports = { watchTrackpad };
