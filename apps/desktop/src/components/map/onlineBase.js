// The streets behind the photo map while there is a network: Apple's map on
// macOS (appleBase.js), OpenFreeMap elsewhere (streetBase.js). Without one, or
// until theirs has drawn, the map is the offline one PhotoMap draws itself.
//
// Both lie UNDER the offline map's layers, so showing them is hiding those,
// and losing the network is showing those again: the photos, the camera and
// the gestures are PhotoMap's either way.
//
// The pure parts are here, unit-tested; the map itself needs WebGL.

// The offline data ends at towns; with streets there is something to see
// further in.
export const OFFLINE_MAX_ZOOM = 14;
export const ONLINE_MAX_ZOOM = 18;

export function onlineProvider(api) {
  if (!api.can("onlineMap")) return null;
  if (api.capabilities.onlineMap === "openfreemap") return "openfreemap";
  return api.platform === "darwin" ? "apple" : "openfreemap";
}

// MapLibre's world is 512 px wide at zoom 0.
const worldSize = (zoom) => 512 * 2 ** zoom;

// What a map of this size shows, in worlds (Web Mercator, 0..1 from the date
// line and from 85° north): the form Apple's map takes it in.
export function worldView({ width, height, lng, lat, zoom }) {
  const size = worldSize(zoom);
  const sin = Math.sin((lat * Math.PI) / 180);
  const x = (lng + 180) / 360;
  const y = 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI);
  return { west: x - width / 2 / size, north: y - height / 2 / size, across: width / size };
}

// Nor does Apple's map draw the world smaller than this zoom's 1024 points.
export const APPLE_MIN_ZOOM = 1;

// Apple's flat map never shows more than half the world across, whatever its
// size. A wider view is three of them side by side, cut where no name is: down
// the Atlantic, and between Australia and the Pacific's islands.
const EDGES = [-180, -25, 155, 180].map((lng) => (lng + 180) / 360);
// Room for the Apple Maps mark and its Legal link, which one of them shows.
const MARK_WIDTH = 110;
// What is kept of one that is out of the view, for when it comes in.
const WAITING_WIDTH = 32;

// The three, always: MapKit takes a moment to start drawing one, so they wait,
// under the map that shows less than half the world (`wide` is false), as they
// will be when the view gets there. Their x and width are in px of a map of
// this width, their west and across in worlds.
export function appleParts({ width, west, across }) {
  const wide = across > 0.5;
  const start = wide ? west : Math.min(0.5, Math.max(0, west + across / 2 - 0.25));
  const span = wide ? across : 0.5;
  const px = width / span;
  const parts = EDGES.slice(1).map((to, i) => {
    let low = Math.max(EDGES[i], start), high = Math.min(to, start + span);
    const seen = (high - low) * px >= 1;
    if (!seen && to <= start) [low, high] = [to - WAITING_WIDTH / px, to];
    else if (!seen) [low, high] = [EDGES[i], EDGES[i] + WAITING_WIDTH / px];
    return { x: (low - start) * px, width: (high - low) * px, west: low, across: high - low, seen, marked: false };
  });
  const seen = parts.filter((part) => part.seen);
  (seen.find((part) => part.width >= MARK_WIDTH) || seen[0]).marked = true;
  return { wide, parts };
}

// ── OpenFreeMap ──

export const STREETS = "streets";
export const STYLE_URL = { dark: "https://tiles.openfreemap.org/styles/dark", light: "https://tiles.openfreemap.org/styles/liberty" };
// The credit its terms ask for, shown on the map.
export const STREET_CREDITS = [
  ["OpenFreeMap", "https://openfreemap.org"],
  ["© OpenMapTiles", "https://www.openmaptiles.org/"],
  ["© OpenStreetMap", "https://www.openstreetmap.org/copyright"],
];
export const APPLE_LEGAL_URL = "https://gspe21-ssl.ls.apple.com/html/attribution.html";

const CHINESE_NAME = ["coalesce", ["get", "name:zh-Hans"], ["get", "name:zh"], ["get", "name"]];
const named = (field) => JSON.stringify(field ?? "").includes('"name');

// The dark style names streets and districts but no places.
const darkPlaces = (source) => ({
  id: "places",
  type: "symbol",
  source,
  "source-layer": "poi",
  minzoom: 15,
  filter: ["step", ["zoom"], ["<=", ["coalesce", ["get", "rank"], 99], 6], 16, ["<=", ["coalesce", ["get", "rank"], 99], 19], 17, true],
  layout: {
    "text-field": ["coalesce", ["get", "name:latin"], ["get", "name"]],
    "text-font": ["Noto Sans Regular"],
    "text-size": 11,
    "text-max-width": 9,
    "text-padding": 6,
  },
  paint: { "text-color": "#9a9a9a", "text-halo-color": "#0c0c0c", "text-halo-width": 1 },
});

// OpenFreeMap's style as sources and layers to add under the offline map's,
// their ids prefixed so that the two can't meet.
export function streetLayers(style, { dark = false, chinese = false } = {}) {
  const id = (name) => `${STREETS}:${name}`;
  const sources = Object.fromEntries(Object.entries(style.sources).map(([name, source]) => [id(name), source]));
  const vector = Object.keys(style.sources).find((name) => style.sources[name].type === "vector");
  const layers = [...style.layers, ...(dark && vector ? [darkPlaces(vector)] : [])]
    // Extruded buildings lean away from the middle of a map seen from above:
    // the flat ones stay, at every zoom.
    .filter((layer) => layer.type !== "fill-extrusion")
    .map((layer) => {
      const next = { ...layer, id: id(layer.id) };
      if (layer.source) next.source = id(layer.source);
      if (layer["source-layer"] === "building") delete next.maxzoom;
      if (chinese && named(layer.layout?.["text-field"])) next.layout = { ...layer.layout, "text-field": CHINESE_NAME };
      return next;
    });
  return { sources, layers, vector: vector && id(vector) };
}
