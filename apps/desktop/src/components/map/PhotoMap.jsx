import { useEffect, useRef, useState } from "react";
import { Button } from "../../ui";
import { loadMapCoreData, loadMapDetailData, loadMaplibre } from "./mapData";
import { createMarkerElement, updateMarkerElement, sortPointsForCover } from "./PhotoClusterMarker";
import { createAppleBase } from "./appleBase";
import { createStreetBase } from "./streetBase";
import { APPLE_LEGAL_URL, APPLE_MIN_ZOOM, OFFLINE_MAX_ZOOM, ONLINE_MAX_ZOOM, STREET_CREDITS } from "./onlineBase";
import "./map.css";

const MAX_DOM_MARKERS = 300;
const MAX_REGION_LABELS = 28;
const MAX_CITY_LABELS = 64;

// Base-map palettes per app theme (documentElement.dataset.theme).
// Dark stays neutral gray/black (matching the app chrome) — no blue/teal cast.
const PALETTES = {
  dark: {
    ocean: "#0c0c0c",
    landStops: ["#161616", "#191919", "#1d1d1d"],
    countryLine: "#4a4a4a",
    admin1Line: "#606060",
    cityDot: "#8c8c8c",
    cityStroke: "#0f0f0f",
  },
  light: {
    ocean: "#dbe4e9",
    landStops: ["#f2f0ea", "#efede6", "#ebe8e0"],
    countryLine: "#a3adb2",
    admin1Line: "#b4bcbe",
    cityDot: "#8b979b",
    cityStroke: "#f4f2ec",
  },
};

function currentPalette() {
  const theme = document.documentElement.dataset.theme === "light" ? "light" : "dark";
  return PALETTES[theme];
}

function pointsToGeoJSON(points) {
  return {
    type: "FeatureCollection",
    features: sortPointsForCover(points).map((point) => ({
      type: "Feature",
      properties: {
        asset_id: point.asset_id,
        preview_path: point.preview_path || "",
        source: point.source,
        longitude: point.longitude,
        latitude: point.latitude,
      },
      geometry: { type: "Point", coordinates: [point.longitude, point.latitude] },
    })),
  };
}

// How long a framing request keeps re-framing as the drawer grows, from the
// first time it could be applied: the open animation is 400 ms.
const FIT_SETTLE_MS = 2500;

// Framing the photos stops at a whole town: one photo, or all in one street,
// would otherwise fill the map with a few blocks.
const PHOTOS_MAX_ZOOM = 10;

// The box around the points, or null when there are none.
function pointBounds(points) {
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
  for (const { latitude, longitude } of points || []) {
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) continue;
    west = Math.min(west, longitude);
    east = Math.max(east, longitude);
    south = Math.min(south, latitude);
    north = Math.max(north, latitude);
  }
  return Number.isFinite(west) ? { west, south, east, north } : null;
}

function markerMode(zoom) {
  return zoom < 2.45 ? "compact" : zoom < 5.6 ? "stack" : "detail";
}

// The marker size and the lit level (World / Region / City) follow the zoom.
function syncMarkerMode(stage, map) {
  const mode = markerMode(map.getZoom());
  if (stage && stage.dataset.markerMode !== mode) stage.dataset.markerMode = mode;
}

// Representative zoom for each detail level (matching the markerMode bands).
const LEVEL_ZOOMS = { world: 1.35, region: 4, city: 7 };

// What the offline map draws, bottom up: hidden while an online base shows
// under it (onlineBase.js). The first is where that one's layers go below.
const OFFLINE_BASE_LAYERS = [
  "ocean", "land-fill", "country-outline",
  "admin1-major", "admin1-regional", "admin1-local", "admin1-fine", "admin1-z9", "admin1-z10", "admin1-z11",
  "major-cities", "regional-cities", "local-cities",
];

// Clusters must come apart below the map's own limit: points uncluster at
// clusterMaxZoom+1, so equal values would leave clusters at max zoom that
// clicking can never expand (dead buttons).
const clusterOptions = (maxZoom) => ({ cluster: true, clusterRadius: 52, clusterMaxZoom: maxZoom - 1 });

function addDetailLayers(map, mapData, palette) {
  if (map.getSource("admin1-lines")) return;
  map.addSource("admin1-lines", { type: "geojson", data: mapData.admin1Lines });
  map.addSource("context-cities", { type: "geojson", data: mapData.cities });

  const adminBands = [
    ["admin1-major", 2, ["<=", ["get", "min_zoom"], 3]],
    ["admin1-regional", 4.1, ["all", [">", ["get", "min_zoom"], 3], ["<=", ["get", "min_zoom"], 5]]],
    ["admin1-local", 5.5, ["all", [">", ["get", "min_zoom"], 5], ["<=", ["get", "min_zoom"], 7]]],
    ["admin1-fine", 7.4, ["all", [">", ["get", "min_zoom"], 7], ["<=", ["get", "min_zoom"], 8]]],
    ["admin1-z9", 8.35, ["all", [">", ["get", "min_zoom"], 8], ["<=", ["get", "min_zoom"], 9]]],
    ["admin1-z10", 9.35, ["all", [">", ["get", "min_zoom"], 9], ["<=", ["get", "min_zoom"], 10]]],
    ["admin1-z11", 10.35, [">", ["get", "min_zoom"], 10]],
  ];
  for (const [id, minzoom, filter] of adminBands) {
    const upperStop = Math.max(8, minzoom + 1);
    map.addLayer({
      id,
      type: "line",
      source: "admin1-lines",
      minzoom,
      filter,
      paint: {
        "line-color": palette.admin1Line,
        "line-width": ["interpolate", ["linear"], ["zoom"], minzoom, 0.65, upperStop, 1.35],
        "line-opacity": ["interpolate", ["linear"], ["zoom"], minzoom, 0.38, upperStop, 0.78],
      },
    });
  }

  const cityBands = [
    ["major-cities", 2.5, 4.4, [">=", ["get", "population"], 1000000], 2.5],
    ["regional-cities", 4, 6.4, [">=", ["get", "population"], 150000], 2.1],
    ["local-cities", 6, 24, [">=", ["get", "population"], 0], 1.8],
  ];
  for (const [id, minzoom, maxzoom, filter, radius] of cityBands) {
    map.addLayer({
      id,
      type: "circle",
      source: "context-cities",
      minzoom,
      maxzoom,
      filter,
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], minzoom, radius, 8, radius + 1.4],
        "circle-color": palette.cityDot,
        "circle-opacity": 0.7,
        "circle-stroke-color": palette.cityStroke,
        "circle-stroke-width": 1,
      },
    });
  }
}

// The interactive map: the photos over the offline base, or over streets while
// there is a network. Owns one MapLibre instance for its lifetime —
// MapDrawer keeps this component mounted after the first open, so re-opening
// the drawer never re-parses the offline base-map data.
export default function PhotoMap({
  points,
  onViewportChange,
  onSelectAsset,
  visible,
  levelLabels,
  statusLabels,
  flyTo,
  fitBounds,
  scrollZoom = true,
  // "apple" | "openfreemap" | null (onlineBase.js), and what they are told.
  onlineBase = null,
  chinese = false,
  satellite = false,
  onSatelliteChange,
  onlineLabels,
  onOpenLink,
}) {
  const stageRef = useRef(null);
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  // Latest external fly-to request; parked here when the map instance is
  // still constructing (first open triggered by an Inspector location click).
  const pendingFlyToRef = useRef(null);
  // A request to frame an area (a Discover place the gallery is filtered to).
  // The drawer grows from zero height as it opens, so the area is framed
  // again on each resize for a moment, until the drawer has its size.
  const fitRef = useRef(null);
  const markersRef = useRef(new Map());
  const stateRef = useRef({ points: [], destroyed: false, maplibre: null });
  const callbacksRef = useRef({});
  const [loadState, setLoadState] = useState("loading");
  const [retryKey, setRetryKey] = useState(0);
  // What is under the photos: "offline", or the online base while it shows.
  const [base, setBase] = useState("offline");
  // The online base is there, also while it has no picture yet of this place
  // and the offline map is what is seen.
  const [online, setOnline] = useState(false);
  const baseRef = useRef(null);
  const lookRef = useRef({});
  lookRef.current = { satellite, chinese, visible };
  callbacksRef.current = { onViewportChange, onSelectAsset };
  const scrollZoomRef = useRef(scrollZoom);
  scrollZoomRef.current = scrollZoom;
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (scrollZoom) map.scrollZoom.enable();
    else map.scrollZoom.disable();
  }, [scrollZoom]);
  stateRef.current.points = points;

  // The user takes the camera. Viewport filtering engages only on a deliberate
  // user move — opening the drawer must never filter the gallery by the
  // whole-world viewport. userMovedAt marks the move in progress as the user's
  // own, by when it began, as opposed to the camera settling as the drawer
  // opens or resizes, or a fly-to.
  function userMoves() {
    stateRef.current.interacted = true;
    stateRef.current.userMovedAt = performance.now();
    fitRef.current = null;
  }

  // One-time map construction.
  useEffect(() => {
    const state = stateRef.current;
    state.destroyed = false;
    state.baseReady = false;
    state.cameraPlaced = false;
    let cancelled = false;
    let resizeObserver = null;

    stageRef.current?.removeAttribute("data-map-ready");
    stageRef.current?.setAttribute("data-map-state", "loading");
    setLoadState("loading");

    const failMap = (error) => {
      if (cancelled || state.destroyed) return;
      console.error("[photo-map] failed to initialize", error);
      stageRef.current?.setAttribute("data-map-state", "error");
      setLoadState("error");
    };

    (async () => {
      try {
        const [maplibregl, mapData] = await Promise.all([loadMaplibre(), loadMapCoreData()]);
        if (cancelled || !containerRef.current) return;
        state.maplibre = maplibregl;
        const palette = currentPalette();

        const map = new maplibregl.Map({
          container: containerRef.current,
          center: [8, 18],
          zoom: 1.35,
          minZoom: onlineBase === "apple" ? APPLE_MIN_ZOOM : 0.75,
          maxZoom: OFFLINE_MAX_ZOOM,
          attributionControl: false,
          renderWorldCopies: false,
          style: {
            version: 8,
            sources: {},
            layers: [{ id: "ocean", type: "background", paint: { "background-color": palette.ocean } }],
          },
        });
        mapRef.current = map;
        // The drawer animates from zero height. Observe the actual container
        // instead of relying on the `visible` effect, which can run before the
        // asynchronous map instance exists on first open.
        if (typeof ResizeObserver !== "undefined") {
          resizeObserver = new ResizeObserver(() => {
            if (!state.destroyed && containerRef.current?.clientWidth && containerRef.current?.clientHeight) {
              map.resize();
              applyFit();
            }
          });
          resizeObserver.observe(containerRef.current);
        }
        map.on("error", (event) => {
          if (baseRef.current?.handleError?.(event)) return;
          if (!state.baseReady) failMap(event?.error || event);
          else console.error("[photo-map] render error", event?.error || event);
        });
      // Embedded in a scrolling page (Discover) the wheel must keep scrolling
      // the page, not zoom the map — the +/− control and drag still work.
      if (!scrollZoomRef.current) map.scrollZoom.disable();
      if (pendingFlyToRef.current) {
        const request = pendingFlyToRef.current;
        pendingFlyToRef.current = null;
        state.cameraPlaced = true;
        map.flyTo({ center: [request.lon, request.lat], zoom: request.zoom ?? 12, duration: 900 });
      } else {
        framePhotos();
        applyFit();
      }
      map.addControl(
        new maplibregl.NavigationControl({ showCompass: false, visualizePitch: false }),
        "bottom-right",
      );

        map.on("load", () => {
          if (state.destroyed) return;
          try {
        map.addSource("land", { type: "geojson", data: mapData.land });
        map.addSource("country-boundaries", { type: "geojson", data: mapData.countryBoundaries });
        map.addSource("photo-locations", {
          type: "geojson",
          data: pointsToGeoJSON(state.points),
          ...clusterOptions(OFFLINE_MAX_ZOOM),
        });
        // A GeoJSON source no layer references never loads its tiles, and
        // querySourceFeatures would stay empty forever. Photos render as DOM
        // markers, so anchor the source with an invisible layer.
        map.addLayer({
          id: "photo-points-anchor",
          type: "circle",
          source: "photo-locations",
          paint: { "circle-radius": 0, "circle-opacity": 0 },
        });

        map.addLayer({
          id: "land-fill",
          type: "fill",
          source: "land",
          paint: {
            "fill-color": [
              "interpolate", ["linear"], ["zoom"],
              0.8, palette.landStops[0],
              4, palette.landStops[1],
              7, palette.landStops[2],
            ],
            "fill-opacity": 0.98,
          },
        });
        map.addLayer({
          id: "country-outline",
          type: "line",
          source: "country-boundaries",
          paint: {
            "line-color": palette.countryLine,
            "line-width": ["interpolate", ["linear"], ["zoom"], 1, 0.45, 5, 1.15],
            "line-opacity": ["interpolate", ["linear"], ["zoom"], 1, 0.52, 5, 0.8],
          },
        });
            const markReady = () => {
              if (state.destroyed || state.baseReady) return;
              if (!map.isSourceLoaded("land") || !map.isSourceLoaded("country-boundaries")) return;
              state.baseReady = true;
              stageRef.current?.setAttribute("data-map-ready", "true");
              stageRef.current?.setAttribute("data-map-state", "ready");
              setLoadState("ready");
              updateMarkers();
              emitViewport();
              startOnlineBase();
              // Detailed regional boundaries and city context are large. Load
              // them only after the useful world map is already on screen.
              loadMapDetailData()
                .then((detailData) => {
                  if (cancelled || state.destroyed || mapRef.current !== map) return;
                  addDetailLayers(map, detailData, currentPalette());
                  showOfflineLayers();
                  state.labelData = {
                    regions: [...detailData.admin1Labels.features].sort(
                      (a, b) => (a.properties.minZoom || 20) - (b.properties.minZoom || 20),
                    ),
                    cities: [...detailData.cities.features].sort(
                      (a, b) => (b.properties.population || 0) - (a.properties.population || 0),
                    ),
                  };
                  updateLabels();
                })
                .catch((error) => console.warn("[photo-map] detail layers unavailable", error));
            };
            map.on("sourcedata", markReady);
            markReady();
          } catch (error) {
            failMap(error);
          }
        });

      const scheduleLabels = () => {
        if (state.labelFrame) return;
        state.labelFrame = requestAnimationFrame(() => {
          state.labelFrame = 0;
          updateLabels();
        });
      };

      map.on("zoom", () => syncMarkerMode(stageRef.current, map));
      map.on("move", scheduleLabels);
      map.on("resize", scheduleLabels);
      // moveend can arrive while the style is still loading tiles for the new
      // zoom (updateLabels bails on !isStyleLoaded) — idle redraws them once
      // rendering settles. Coalesced through the same rAF, so it's cheap.
      map.on("idle", scheduleLabels);
      // Clusters have no place but their tile's: once the last zoom's tiles are
      // gone, theirs is exact.
      map.on("idle", updateMarkers);
      // The two that come without their event are the user's too: a first, single
      // notch of the wheel, and a zoom to the area drawn with Shift held.
      map.on("movestart", (event) => {
        if (event.originalEvent || map.scrollZoom.isZooming()) userMoves();
      });
      map.on("boxzoomend", userMoves);
      // Marker add/remove and gallery-filter updates wait for moveend — during
      // the move MapLibre keeps existing marker transforms correct on its own.
      map.on("moveend", () => {
        updateMarkers();
        updateLabels();
        emitViewport();
      });
      map.on("sourcedata", (event) => {
        if (event.sourceId === "photo-locations" && event.isSourceLoaded) updateMarkers();
      });

      // Test backdoor (same pattern as window.__afterframeTest): deterministic
      // camera moves for E2E — real pointer drags through the WebGL canvas are
      // timing-sensitive under automation. jumpTo counts as user interaction.
        window.__afterframeMapTest = {
        jumpTo(center, zoom) {
          userMoves();
          map.jumpTo({ center, zoom });
        },
        getState() {
          return {
            interacted: !!state.interacted,
            zoom: map.getZoom(),
            center: map.getCenter().toArray(),
            bounds: map.getBounds().toArray(),
            markerCount: markersRef.current.size,
            maxZoom: map.getMaxZoom(),
            base: state.base,
            native: baseRef.current?.state() || null,
          };
        },
        };
      } catch (error) {
        failMap(error);
      }
    })();

    // The offline map stays up until the online one has drawn, and is back when
    // that goes: the two swap under photos that don't move.
    function showOfflineLayers() {
      const map = mapRef.current;
      const visibility = state.base === "offline" ? "visible" : "none";
      for (const id of OFFLINE_BASE_LAYERS) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", visibility);
    }

    function startOnlineBase() {
      state.base = "offline";
      if (!onlineBase) return;
      const map = mapRef.current;
      const create = onlineBase === "apple" ? createAppleBase : createStreetBase;
      baseRef.current = create({
        map,
        container: containerRef.current,
        firstOwnLayer: OFFLINE_BASE_LAYERS[0],
        dark: () => document.documentElement.dataset.theme !== "light",
        chinese: () => lookRef.current.chinese,
        satellite: () => lookRef.current.satellite,
        onAvailable(available) {
          if (state.destroyed) return;
          setOnline(available);
          const maxZoom = available ? ONLINE_MAX_ZOOM : OFFLINE_MAX_ZOOM;
          map.setMaxZoom(maxZoom);
          state.pointsGeneration = (state.pointsGeneration || 0) + 1;
          map.getSource("photo-locations")?.setClusterOptions(clusterOptions(maxZoom));
        },
        onShown(shown) {
          if (state.destroyed) return;
          state.base = shown ? onlineBase : "offline";
          showOfflineLayers();
          setBase(state.base);
          updateLabels();
        },
      });
      baseRef.current.setVisible(lookRef.current.visible);
    }

    function emitViewport() {
      const map = mapRef.current;
      if (!map || state.destroyed) return;
      const bounds = map.getBounds();
      callbacksRef.current.onViewportChange?.({
        west: bounds.getWest(),
        south: bounds.getSouth(),
        east: bounds.getEast(),
        north: bounds.getNorth(),
        zoom: map.getZoom(),
        userMovedAt: state.userMovedAt || 0,
      });
      state.userMovedAt = 0;
    }

    function updateMarkers() {
      const map = mapRef.current;
      const maplibregl = state.maplibre;
      if (!map || state.destroyed || !map.getSource("photo-locations")) return;
      const source = map.getSource("photo-locations");
      const features = map.querySourceFeatures("photo-locations");
      const seen = new Set();
      const markers = markersRef.current;
      const next = [];
      for (const feature of features) {
        const props = feature.properties || {};
        const key = props.cluster ? `cluster:${props.cluster_id}` : `asset:${props.asset_id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        next.push({ key, feature, props });
        if (next.length >= MAX_DOM_MARKERS) break;
      }

      for (const [key, marker] of markers) {
        if (!seen.has(key)) {
          marker.remove();
          markers.delete(key);
        }
      }

      for (const { key, feature, props } of next) {
        // A tile keeps places to a fraction of a pixel at its own zoom, and
        // tiles of the zoom before stay a while after a jump: read from one of
        // those, a photo stood streets away from its place.
        const coordinates = props.cluster ? feature.geometry.coordinates : [props.longitude, props.latitude];
        let marker = markers.get(key);
        if (!marker) {
          const element = createMarkerElement({
            onClick: (data) => handleMarkerClick(data),
          });
          marker = new maplibregl.Marker({ element, anchor: "center" })
            .setLngLat(coordinates)
            .addTo(map);
          markers.set(key, marker);
        } else {
          marker.setLngLat(coordinates);
        }
        const element = marker.getElement();
        if (props.cluster) {
          element.__markerData = { type: "cluster", clusterId: props.cluster_id, coordinates };
          // The same id in the same point generation is the same cluster, so
          // covers it already shows are right: leave them. Blanking and
          // re-fetching them on every refresh (each moveend, each tile a drag
          // loads) made every cluster blink while the map moved. A new marker
          // starts blank; one whose id names a cluster of a new point set
          // keeps its old covers until the new ones arrive.
          const generation = state.pointsGeneration || 0;
          const coverKey = `${generation}:${props.cluster_id}`;
          updateMarkerElement(element, {
            count: props.point_count,
            previews: element.__coverKey === undefined ? ["", "", ""] : null,
            label: `${props.point_count} photos`,
          });
          if (element.__coverKey === coverKey) continue;
          // Representative covers load async; input features are pre-sorted so
          // the first three leaves are the stable representatives. cluster_ids
          // are reused across setData() generations, so a stale resolve could
          // otherwise paint the previous dataset's covers onto a new cluster.
          source.getClusterLeaves(props.cluster_id, 3, 0)
            .then((leaves) => {
              if (state.destroyed || !markers.has(key)) return;
              if ((state.pointsGeneration || 0) !== generation) return;
              element.__coverKey = coverKey;
              updateMarkerElement(element, {
                count: props.point_count,
                previews: [
                  leaves[0]?.properties?.preview_path || "",
                  leaves[1]?.properties?.preview_path || "",
                  leaves[2]?.properties?.preview_path || "",
                ],
                label: `${props.point_count} photos`,
              });
            })
            .catch(() => {});
        } else {
          element.__markerData = { type: "asset", assetId: props.asset_id, coordinates };
          updateMarkerElement(element, {
            count: 1,
            previews: [props.preview_path || "", "", ""],
            label: props.asset_id,
          });
        }
      }
    }

    function handleMarkerClick(data) {
      const map = mapRef.current;
      if (!map || !data) return;
      state.interacted = true;
      if (data.type === "cluster") {
        userMoves();
        const source = map.getSource("photo-locations");
        source.getClusterExpansionZoom(data.clusterId)
          .then((zoom) => {
            map.easeTo({ center: data.coordinates, zoom: Math.min(zoom, map.getMaxZoom()), duration: 480 });
          })
          .catch(() => {});
      } else if (data.type === "asset") {
        callbacksRef.current.onSelectAsset?.(data.assetId);
      }
    }

    function updateLabels() {
      const map = mapRef.current;
      const container = containerRef.current;
      if (!map || state.destroyed || !state.labelData || !container) return;
      const regionLayer = stageRef.current?.querySelector("[data-map-region-labels]");
      const cityLayer = stageRef.current?.querySelector("[data-map-city-labels]");
      if (!regionLayer || !cityLayer) return;
      const zoom = map.getZoom();
      // The online maps name their own places.
      if (state.base !== "offline" || !map.isStyleLoaded() || zoom < 3.15) {
        regionLayer.replaceChildren();
        cityLayer.replaceChildren();
        return;
      }
      const bounds = map.getBounds();
      const occupied = new Set();
      const regionFragment = document.createDocumentFragment();
      const cityFragment = document.createDocumentFragment();
      let regionCount = 0;
      let cityCount = 0;

      for (const region of state.labelData.regions) {
        if (regionCount >= MAX_REGION_LABELS) break;
        if ((region.properties.minZoom || 20) > zoom + 0.25) continue;
        const [longitude, latitude] = region.geometry.coordinates;
        if (!bounds.contains([longitude, latitude])) continue;
        const point = map.project([longitude, latitude]);
        const cell = `${Math.floor(point.x / 132)}:${Math.floor(point.y / 42)}`;
        if (occupied.has(cell)) continue;
        occupied.add(cell);
        const label = document.createElement("span");
        label.className = "photo-map-label photo-map-label--region";
        label.textContent = region.properties.name;
        label.style.transform = `translate(${Math.round(point.x)}px, ${Math.round(point.y)}px) translate(-50%, -50%)`;
        regionFragment.append(label);
        regionCount += 1;
      }

      for (const city of state.labelData.cities) {
        if (cityCount >= MAX_CITY_LABELS) break;
        if ((city.properties.minZoom || 7) > zoom + 0.45) continue;
        const [longitude, latitude] = city.geometry.coordinates;
        if (!bounds.contains([longitude, latitude])) continue;
        const point = map.project([longitude, latitude]);
        const cell = `${Math.floor(point.x / 104)}:${Math.floor(point.y / 32)}`;
        if (occupied.has(cell)) continue;
        occupied.add(cell);
        const label = document.createElement("span");
        label.className = "photo-map-label photo-map-label--city";
        label.textContent = city.properties.name;
        label.style.transform = `translate(${Math.round(point.x)}px, ${Math.round(point.y)}px) translate(-50%, -50%)`;
        cityFragment.append(label);
        cityCount += 1;
      }

      regionLayer.replaceChildren(regionFragment);
      cityLayer.replaceChildren(cityFragment);
    }

    const markers = markersRef.current;
    return () => {
      cancelled = true;
      state.destroyed = true;
      resizeObserver?.disconnect();
      if (state.labelFrame) cancelAnimationFrame(state.labelFrame);
      baseRef.current?.destroy();
      baseRef.current = null;
      setBase("offline");
      setOnline(false);
      for (const marker of markers.values()) marker.remove();
      markers.clear();
      if (window.__afterframeMapTest) delete window.__afterframeMapTest;
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, [retryKey, onlineBase]);

  // External fly-to (Inspector location click). App sends a fresh object per
  // click, so repeated jumps to the same place still animate. If the map is
  // still constructing (first open triggered by the click itself), the
  // request parks in pendingFlyToRef and applies right after creation.
  useEffect(() => {
    if (!flyTo || !Number.isFinite(flyTo.lat) || !Number.isFinite(flyTo.lon)) return;
    const map = mapRef.current;
    if (!map) {
      pendingFlyToRef.current = flyTo;
      return;
    }
    stateRef.current.cameraPlaced = true;
    map.flyTo({ center: [flyTo.lon, flyTo.lat], zoom: flyTo.zoom ?? 12, duration: 900 });
  }, [flyTo]);

  // Frame an area (App: the Discover place the gallery is filtered to, when
  // the map opens on it). A camera move of the map's own, so it never counts
  // as the user moving the map. Waits for the map and for a usable size.
  function applyFit() {
    const map = mapRef.current;
    const container = containerRef.current;
    const request = fitRef.current;
    if (!map || !container || !request) return;
    if (request.until && Date.now() > request.until) {
      fitRef.current = null;
      return;
    }
    if (container.clientWidth < 160 || container.clientHeight < 160) return;
    request.until ??= Date.now() + FIT_SETTLE_MS;
    const { west, south, east, north } = request.bounds;
    map.fitBounds([[west, south], [east, north]], { padding: 48, maxZoom: request.maxZoom ?? 11, duration: 0 });
    // The first fit can land before the map's zoom listener exists.
    syncMarkerMode(stageRef.current, map);
  }
  useEffect(() => {
    const bounds = fitBounds;
    if (!bounds || ![bounds.west, bounds.south, bounds.east, bounds.north].every(Number.isFinite)) return;
    stateRef.current.cameraPlaced = true;
    fitRef.current = { bounds, until: null };
    applyFit();
  }, [fitBounds]);

  // Until something has placed the camera (the user, a fly-to, a place to
  // frame), the map frames the photos it shows the first time it has some,
  // instead of the world view: a library shot in one part of the world would
  // otherwise open with its photos off screen. Once: re-opening the drawer
  // keeps the camera where it was. A move of the map's own, like a place's
  // frame, so it never filters the gallery. Asks for the frame; applyFit
  // makes it.
  function framePhotos() {
    const state = stateRef.current;
    if (state.cameraPlaced || !mapRef.current) return;
    if (state.interacted || fitRef.current || pendingFlyToRef.current) {
      state.cameraPlaced = true;
      return;
    }
    const bounds = pointBounds(state.points);
    if (!bounds) return;
    state.cameraPlaced = true;
    fitRef.current = { bounds, maxZoom: PHOTOS_MAX_ZOOM, until: null };
  }

  // Point data changes → swap the GeoJSON source, keep the camera (once the
  // first points have been framed, framePhotos). The generation bump
  // invalidates in-flight getClusterLeaves resolutions.
  useEffect(() => {
    framePhotos();
    applyFit();
    const map = mapRef.current;
    const source = map?.getSource?.("photo-locations");
    if (!source) return;
    stateRef.current.pointsGeneration = (stateRef.current.pointsGeneration || 0) + 1;
    source.setData(pointsToGeoJSON(points));
  }, [points]);

  // Theme switches restyle the base layers in place.
  useEffect(() => {
    const observer = new MutationObserver(() => {
      baseRef.current?.restyle();
      const map = mapRef.current;
      if (!map || !map.getLayer?.("land-fill")) return;
      const palette = currentPalette();
      map.setPaintProperty("ocean", "background-color", palette.ocean);
      map.setPaintProperty("land-fill", "fill-color", [
        "interpolate", ["linear"], ["zoom"],
        0.8, palette.landStops[0],
        4, palette.landStops[1],
        7, palette.landStops[2],
      ]);
      map.setPaintProperty("country-outline", "line-color", palette.countryLine);
      for (const id of ["admin1-major", "admin1-regional", "admin1-local", "admin1-fine", "admin1-z9", "admin1-z10", "admin1-z11"]) {
        if (map.getLayer(id)) map.setPaintProperty(id, "line-color", palette.admin1Line);
      }
      for (const id of ["major-cities", "regional-cities", "local-cities"]) {
        if (!map.getLayer(id)) continue;
        map.setPaintProperty(id, "circle-color", palette.cityDot);
        map.setPaintProperty(id, "circle-stroke-color", palette.cityStroke);
      }
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);

  // While hidden (drawer collapsed) the map keeps living but skips resizes;
  // MapDrawer calls map.resize() through this ref during the height animation.
  useEffect(() => {
    if (visible) mapRef.current?.resize();
    baseRef.current?.setVisible(visible);
  }, [visible]);

  useEffect(() => { baseRef.current?.sync(); }, [satellite]);

  return (
    <div ref={stageRef} className="photo-map-stage" data-marker-mode="compact" data-map-state={loadState} data-base={base}>
      <div ref={containerRef} className="photo-map-canvas" data-testid="photo-map" />
      <div data-map-region-labels className="photo-map-label-layer" aria-hidden="true" />
      <div data-map-city-labels className="photo-map-label-layer" aria-hidden="true" />
      {levelLabels ? (
        // Current-detail switcher: highlighting is pure CSS keyed off the
        // stage's data-marker-mode (compact=world / stack=region / detail=city);
        // clicking eases the camera to that level around the current center.
        <div className="photo-map-tools">
          <div className="photo-map-levels">
            {["world", "region", "city"].map((level) => (
              <button
                key={level}
                type="button"
                className={`photo-map-level photo-map-level--${level}`}
                onClick={() => {
                  const map = mapRef.current;
                  if (!map) return;
                  userMoves();
                  map.easeTo({ zoom: LEVEL_ZOOMS[level], duration: 600 });
                }}
              >
                {levelLabels[level]}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {onlineBase === "apple" && online ? (
        <div className="photo-map-tools photo-map-tools--right">
          <div className="photo-map-levels">
            <button
              type="button"
              className="photo-map-level photo-map-level--satellite"
              aria-pressed={satellite}
              onClick={() => onSatelliteChange?.(!satellite)}
            >
              {onlineLabels?.satellite}
            </button>
          </div>
        </div>
      ) : null}
      {base === "apple" ? (
        // Over the Legal link Apple's map draws, which is under the page.
        <button
          type="button"
          className="photo-map-legal"
          aria-label={onlineLabels?.legal}
          onClick={() => onOpenLink?.(APPLE_LEGAL_URL)}
        />
      ) : null}
      {base === "openfreemap" ? (
        <div className="photo-map-credits">
          {STREET_CREDITS.map(([name, url]) => (
            <button key={url} type="button" onClick={() => onOpenLink?.(url)}>{name}</button>
          ))}
        </div>
      ) : null}
      {loadState !== "ready" ? (
        <div className="photo-map-status" data-testid="map-status" role={loadState === "error" ? "alert" : "status"}>
          {loadState === "error" ? (
            <>
              <span>{statusLabels?.error || "Map couldn't load"}</span>
              <Button size="sm" onClick={() => setRetryKey((value) => value + 1)}>
                {statusLabels?.retry || "Retry"}
              </Button>
            </>
          ) : (
            <>
              <span className="photo-map-status__spinner" aria-hidden="true" />
              <span>{statusLabels?.loading || "Loading map…"}</span>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
