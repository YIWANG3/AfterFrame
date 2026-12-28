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

// Apple's flat map never shows more than half the world across, nor anything
// past its north and south edge. Beyond that it would not lie under the photos,
// and the offline map, which has the whole world, is shown instead.
export function appleCanShow({ width, height, lat, zoom }) {
  if (!(width > 0 && height > 0)) return false;
  const { north, across } = worldView({ width, height, lng: 0, lat, zoom });
  const down = (across * height) / width;
  return across <= 0.5 && north >= 0 && north + down <= 1;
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
