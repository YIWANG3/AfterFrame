// OpenFreeMap's streets as the photo map's base (Windows and Linux): their
// style's layers, added under the offline map's in the same MapLibre map.
import { STREETS, STYLE_URL, streetLayers } from "./onlineBase";

const HOST = "https://tiles.openfreemap.org/";
const RETRY_MS = 30_000;
// Tiles that failed in a row before the streets give way to the offline map:
// one that is lost on the way leaves a gap, not a map without streets.
const FAILED_TILES = 3;

export function createStreetBase({ map, firstOwnLayer, dark, chinese, onAvailable, onShown }) {
  let attempt = 0, available = false, failures = 0, retry = null, gone = false, vector = null;

  function setAvailable(next) {
    if (next === available) return;
    available = next;
    onAvailable(next);
    onShown(next);
  }

  function clear() {
    for (const layer of map.getStyle()?.layers || []) if (layer.id.startsWith(`${STREETS}:`)) map.removeLayer(layer.id);
    for (const source of Object.keys(map.getStyle()?.sources || {})) if (source.startsWith(`${STREETS}:`)) map.removeSource(source);
    vector = null;
  }

  function fail(error) {
    if (gone) return;
    attempt += 1;
    setAvailable(false);
    clear();
    console.warn("[photo-map] streets unavailable, the offline map stays:", error?.message || error);
    clearTimeout(retry);
    if (navigator.onLine) retry = setTimeout(load, RETRY_MS);
  }

  async function load() {
    clearTimeout(retry);
    if (gone || !navigator.onLine) return;
    const mine = ++attempt;
    try {
      const isDark = dark();
      const response = await fetch(STYLE_URL[isDark ? "dark" : "light"]);
      if (!response.ok) throw new Error(`style: ${response.status}`);
      const style = await response.json();
      if (gone || mine !== attempt) return;
      const built = streetLayers(style, { dark: isDark, chinese: chinese() });
      clear();
      failures = 0;
      if (style.glyphs) map.setGlyphs(style.glyphs);
      if (style.sprite) map.setSprite(style.sprite);
      vector = built.vector;
      for (const [id, source] of Object.entries(built.sources)) map.addSource(id, source);
      for (const layer of built.layers) map.addLayer(layer, firstOwnLayer);
    } catch (error) {
      if (mine === attempt) fail(error);
    }
  }

  const onData = (event) => {
    if (!vector || event.sourceId !== vector) return;
    if (event.tile?.state === "loaded") failures = 0;
    if (!available && !failures && event.isSourceLoaded && map.isSourceLoaded(vector)) setAvailable(true);
  };
  const isOurs = (event) => String(event.sourceId || "").startsWith(`${STREETS}:`) || String(event.error?.url || "").startsWith(HOST);
  // True: the error was the streets' own and is dealt with.
  function handleError(event) {
    if (!isOurs(event)) return false;
    failures += 1;
    if (!available || failures >= FAILED_TILES) fail(event.error);
    return true;
  }
  const onOffline = () => { if (vector || available) fail("no network"); };

  map.on("sourcedata", onData);
  window.addEventListener("online", load);
  window.addEventListener("offline", onOffline);
  load();

  return {
    sync() {},
    restyle: load,
    setVisible() {},
    state: () => null,
    handleError,
    destroy() {
      gone = true;
      clearTimeout(retry);
      map.off("sourcedata", onData);
      window.removeEventListener("online", load);
      window.removeEventListener("offline", onOffline);
    },
  };
}
