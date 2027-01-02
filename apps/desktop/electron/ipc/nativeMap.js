// Apple's map behind the page's photo map (native/map-view.mm). The renderer
// (src/components/map/appleBase.js) keeps the camera and says on every move
// where its map is and what it shows; one map per window. The page is told
// when the map has drawn, when it has nothing to show yet of the place it was
// moved to, and when it could not load.
const path = require("node:path");

const finite = (...values) => values.every(Number.isFinite);

function register({
  ipcMain, BrowserWindow, app, nativeBin,
  addonPath = path.join(nativeBin, "map-view.node"),
  platform = process.platform, loadAddon = require,
}) {
  let addon;
  const maps = new Map();   // webContents id -> { id: the addon's, window }
  const watched = new Set();

  function close(owner) {
    const map = maps.get(owner);
    maps.delete(owner);
    if (map) addon?.close({ id: map.id });
  }
  function watch(owner, sender, window) {
    if (watched.has(owner)) return;
    watched.add(owner);
    sender.once("destroyed", () => { close(owner); watched.delete(owner); });
    sender.on("did-start-navigation", (_event, _url, inPlace, mainFrame) => { if (mainFrame && !inPlace) close(owner); });
    window.once("closed", () => close(owner));
  }
  function load() {
    if (addon) return addon;
    const loaded = loadAddon(addonPath);
    loaded.listen((id, what) => {
      for (const map of maps.values()) {
        if (map.id === id && !map.window.isDestroyed()) map.window.webContents.send("app:native-map-event", what);
      }
    });
    addon = loaded;
    return addon;
  }
  const windowOf = (event) => {
    if (event.senderFrame !== event.sender.mainFrame) return null;
    const window = BrowserWindow.fromWebContents(event.sender);
    return window && !window.isDestroyed() ? window : null;
  };

  // False: there is none here (another platform, no addon), and the page keeps
  // the map it draws itself.
  ipcMain.handle("app:native-map-open", (event, look) => {
    const window = platform === "darwin" ? windowOf(event) : null;
    if (!window) return false;
    const owner = event.sender.id;
    close(owner);
    watch(owner, event.sender, window);
    try {
      const id = load().open({ handle: window.getNativeWindowHandle(), dark: look?.dark === true, satellite: look?.satellite === true });
      maps.set(owner, { id, window });
      return true;
    } catch (error) {
      console.warn("[native-map] unavailable:", error.message);
      return false;
    }
  });
  // { x, y, width, height } in CSS px; { west, north, across } in worlds, and
  // the three parts a view of more than half the world (`wide`) is put together
  // from. The answer is what the map then shows, the same way round.
  ipcMain.handle("app:native-map-camera", (event, view) => {
    const window = windowOf(event);
    const map = window && maps.get(event.sender.id);
    if (!map || !finite(view?.x, view?.y, view?.width, view?.height, view?.west, view?.north, view?.across)) return null;
    const zoom = window.webContents.getZoomFactor();
    const parts = Array.isArray(view.parts) && view.parts.length === 3
      && view.parts.every((part) => finite(part?.x, part?.width, part?.west, part?.across) && part.across > 0)
      ? view.parts.map(({ x, width, west, across, seen, marked }) => ({
        x: x * zoom, width: width * zoom, west, across, seen: seen === true, marked: marked === true,
      }))
      : [];
    return addon.camera({
      id: map.id, west: view.west, north: view.north, across: view.across,
      wide: view.wide === true && parts.length > 0, parts,
      x: view.x * zoom, y: view.y * zoom, width: view.width * zoom, height: view.height * zoom,
      visible: view.visible === true, dark: view.dark === true, satellite: view.satellite === true,
    });
  });
  ipcMain.handle("app:native-map-close", (event) => {
    if (windowOf(event)) close(event.sender.id);
    return true;
  });
  // Not before-quit: that can be called off (electron/closing.js), and the page would have no map.
  app.on("will-quit", () => { for (const owner of [...maps.keys()]) close(owner); });
}

module.exports = { register };
