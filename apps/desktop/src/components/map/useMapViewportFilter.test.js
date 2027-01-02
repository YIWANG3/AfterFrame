// The map's reports of the area it shows, as the gallery's filter: when one
// makes the filter, and that a filter taken off stays off until the user's
// next move (the map itself needs WebGL: e2e/23-map.spec.js).
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import useMapViewportFilter, { geoAfterClose, viewportFilters } from "./useMapViewportFilter";

const world = { west: -180, south: -60, east: 180, north: 80 };
const paris = { west: -5, south: 44, east: 10, north: 53 };
const tokyo = { west: 132, south: 31, east: 147, north: 40 };
const honolulu = { mode: "bounds", west: -158.3, south: 21.2, east: -157.6, north: 21.7, min_precision: "locality", label: "Honolulu" };
const memory = { date_from: "2024-01-02", date_to: "2024-01-06", geo: honolulu };
const areaOf = (view) => ({ mode: "bounds", ...view, min_precision: "locality" });

describe("viewportFilters", () => {
  it("never lets the camera settling on open replace a Discover place", () => {
    // The 0.5.8 bug: the drawer's first viewport (the world) replaced Honolulu.
    expect(viewportFilters({ viewport: world, filters: memory, userMove: false })).toBeNull();
  });

  it("lets the user's own move replace the place, keeping the dates", () => {
    const next = viewportFilters({ viewport: world, filters: memory, userMove: true });
    expect(next.date_from).toBe("2024-01-02");
    expect(next.date_to).toBe("2024-01-06");
    expect(next.geo).toEqual(areaOf(world));
    expect(next.geo.label).toBeUndefined();
  });

  it("engages on a deliberate move only, and then follows the viewport", () => {
    expect(viewportFilters({ viewport: world, filters: {}, userMove: false })).toBeNull();
    expect(viewportFilters({ viewport: world, filters: {}, userMove: true }).geo.west).toBe(-180);
    const tracking = { geo: { mode: "bounds", west: 0, south: 0, east: 1, north: 1, min_precision: "locality" } };
    expect(viewportFilters({ viewport: world, filters: tracking, userMove: false }).geo.east).toBe(180);
  });
});

describe("the filter and the map's reports", () => {
  let root, map, filters;
  const Host = ({ enabled }) => {
    map = useMapViewportFilter({ enabled, filters, applyFilters: (change) => show(change(filters)) });
    return null;
  };
  // The gallery's filters, as App has them: whoever changes them, the map is drawn with the new ones.
  function show(next, { enabled = true } = {}) {
    filters = next;
    act(() => root.render(createElement(Host, { enabled })));
  }
  const wait = (ms) => act(() => vi.advanceTimersByTime(ms));
  // What PhotoMap reports as a move ends: the user's, that began some time ago, or the map's own
  // (its size changed, it flew to a photo).
  const userMoved = (view, { began = 100 } = {}) => map.handleViewportChange({ ...view, userMovedAt: performance.now() - began });
  const mapMoved = (view) => map.handleViewportChange({ ...view, userMovedAt: 0 });

  beforeEach(() => {
    vi.useFakeTimers();
    const events = { addEventListener() {}, removeEventListener() {} };
    const document = { ...events, nodeType: 9 };
    vi.stubGlobal("window", { ...events, document, HTMLIFrameElement: class {} });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    root = createRoot({ ...events, nodeType: 1, nodeName: "DIV", tagName: "DIV", ownerDocument: document });
    show({ rating_min: 3 });
    wait(1000);
  });
  afterEach(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("a user's move filters, and the filter follows the map from then on", () => {
    mapMoved(world);
    wait(250);
    expect(filters).toEqual({ rating_min: 3 });
    userMoved(paris);
    wait(250);
    expect(filters).toEqual({ rating_min: 3, geo: areaOf(paris) });
    mapMoved(tokyo);
    wait(250);
    expect(filters).toEqual({ rating_min: 3, geo: areaOf(tokyo) });
  });

  it("is added to the filters as they are by then, drawn or not", () => {
    userMoved(paris);
    wait(200);
    filters = { ...filters, iso_min: 400 };
    wait(50);
    expect(filters).toEqual({ rating_min: 3, iso_min: 400, geo: areaOf(paris) });
  });

  it("taken off, it stays off whatever the map does by itself, until the user moves the map", () => {
    userMoved(paris);
    wait(250);
    show({ rating_min: 3 });
    for (const view of [paris, world, tokyo]) {
      wait(1000);
      mapMoved(view);
      wait(250);
      expect(filters).toEqual({ rating_min: 3 });
    }
    userMoved(tokyo);
    wait(250);
    expect(filters).toEqual({ rating_min: 3, geo: areaOf(tokyo) });
  });

  it.each([
    ["one filter", { rating_min: 3 }],
    ["all of them", {}],
  ])("a report that waits as %s goes doesn't bring it back", (_, left) => {
    userMoved(paris);
    wait(250);
    expect(filters.geo).toEqual(areaOf(paris));
    // The bar that opened above the map for the filter made the map smaller.
    mapMoved(paris);
    wait(100);
    show(left);
    wait(1000);
    expect(filters).toEqual(left);

    // Nor does the user's own, or the map's resize after it.
    userMoved(tokyo);
    wait(250);
    expect(filters.geo).toEqual(areaOf(tokyo));
    userMoved(paris);
    wait(100);
    show(left);
    mapMoved(paris);
    wait(1000);
    expect(filters).toEqual(left);
  });

  it("nor does a move that began before and ends after", () => {
    userMoved(paris);
    wait(250);
    show({});
    wait(300);
    userMoved(tokyo, { began: 500 });
    wait(250);
    expect(filters).toEqual({});
    userMoved(tokyo, { began: 200 });
    wait(250);
    expect(filters).toEqual({ geo: areaOf(tokyo) });
  });

  it("a place opened from Discover and taken off stays off, and so does a map closed and opened", () => {
    userMoved(paris);
    wait(250);
    show(memory);
    mapMoved(paris);
    wait(250);
    expect(filters).toEqual(memory);
    const { geo: _geo, ...dates } = memory;
    show(dates);
    mapMoved(world);
    wait(250);
    expect(filters).toEqual(dates);

    userMoved(paris);
    wait(250);
    show({ ...filters, geo: map.geoOnClose(filters.geo) }, { enabled: false });
    wait(1000);
    show(filters);
    mapMoved(world);
    wait(250);
    expect(filters.geo).toBeUndefined();
  });
});
describe("geoAfterClose", () => {
  const viewport = { mode: "bounds", ...world, min_precision: "locality" };

  it("keeps a place, drops the map's own viewport filter", () => {
    expect(geoAfterClose(honolulu, null)).toBe(honolulu);
    expect(geoAfterClose(viewport, null)).toBeUndefined();
    expect(geoAfterClose(undefined, null)).toBeUndefined();
  });

  it("puts back the place the user moved the map away from", () => {
    expect(geoAfterClose(viewport, { place: honolulu, applied: viewport })).toBe(honolulu);
  });

  it("does not resurrect it once the viewport filter has changed hands", () => {
    const elsewhere = { ...viewport, west: 10 };
    expect(geoAfterClose(elsewhere, { place: honolulu, applied: viewport })).toBeUndefined();
  });
});
