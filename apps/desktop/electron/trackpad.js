// Passes on when two fingers touch down on a Mac's trackpad and when they lift
// (native/trackpad.mm), so that the lightbox can tell a swipe from a mouse
// wheel (src/components/lightbox/useTrackpadSwipe.js). The scrolling itself
// reaches the page as wheel events. Without the addon, and on Windows, nothing
// is sent, and every scroll is a wheel's.

const path = require("node:path");

function watchTrackpad({
  BrowserWindow, nativeBin,
  addonPath = path.join(nativeBin || "", "trackpad.node"),
  platform = process.platform, loadAddon = require,
}) {
  if (platform !== "darwin") return false;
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
