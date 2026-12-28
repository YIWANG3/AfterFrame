import { describe, expect, it } from "vitest";
import { appleCanShow, onlineProvider, streetLayers, worldView } from "./onlineBase";

const bridge = (platform, onlineMap) => ({
  platform,
  capabilities: onlineMap === undefined ? {} : { onlineMap },
  can(flag) { return this.capabilities[flag] !== false; },
});

describe("whose map", () => {
  it("is Apple's on macOS, OpenFreeMap elsewhere, and none where it is off", () => {
    expect(onlineProvider(bridge("darwin"))).toBe("apple");
    expect(onlineProvider(bridge("win32"))).toBe("openfreemap");
    expect(onlineProvider(bridge("linux"))).toBe("openfreemap");
    expect(onlineProvider(bridge("darwin", "openfreemap"))).toBe("openfreemap");
    expect(onlineProvider(bridge("darwin", false))).toBeNull();
    expect(onlineProvider(bridge(undefined, false))).toBeNull(); // the web build
  });
});

describe("worldView", () => {
  it("is the map's corner and width in worlds", () => {
    // At zoom 0 the world is 512 px: a 512 px map on its middle shows all of it.
    const whole = worldView({ width: 512, height: 512, lng: 0, lat: 0, zoom: 0 });
    expect(whole.west).toBeCloseTo(0, 12);
    expect(whole.north).toBeCloseTo(0, 12);
    expect(whole.across).toBe(1);
    const quarter = worldView({ width: 512, height: 512, lng: 90, lat: 66.51326044311186, zoom: 1 });
    expect(quarter.west).toBeCloseTo(0.5, 12);
    expect(quarter.north).toBeCloseTo(0, 12);
  });
});

describe("what Apple's map can show", () => {
  const map = { width: 900, height: 380, lat: 40, zoom: 10 };
  it("is up to half the world across", () => {
    expect(appleCanShow(map)).toBe(true);
    const half = Math.log2((900 * 2) / 512);
    expect(appleCanShow({ ...map, lat: 0, zoom: half + 0.001 })).toBe(true);
    expect(appleCanShow({ ...map, lat: 0, zoom: half - 0.001 })).toBe(false);
  });
  it("is nothing past the poles' edge, and nothing in a closed drawer", () => {
    expect(appleCanShow({ ...map, lat: 84.9, zoom: 3 })).toBe(false);
    expect(appleCanShow({ ...map, lat: -84.9, zoom: 3 })).toBe(false);
    expect(appleCanShow({ ...map, height: 0 })).toBe(false);
  });
});

describe("OpenFreeMap's style under the offline map", () => {
  const NAME = ["case", ["has", "name:nonlatin"], ["concat", ["get", "name:latin"], "\n", ["get", "name:nonlatin"]], ["get", "name"]];
  const style = {
    sources: { shade: { type: "raster" }, openmaptiles: { type: "vector" } },
    layers: [
      { id: "background", type: "background" },
      { id: "building", type: "fill", source: "openmaptiles", "source-layer": "building", maxzoom: 14 },
      { id: "building-3d", type: "fill-extrusion", source: "openmaptiles", "source-layer": "building" },
      { id: "city", type: "symbol", source: "openmaptiles", layout: { "text-field": NAME, "text-size": 12 } },
      { id: "shield", type: "symbol", source: "openmaptiles", layout: { "text-field": ["to-string", ["get", "ref"]] } },
    ],
  };
  const byId = (built) => Object.fromEntries(built.layers.map((layer) => [layer.id, layer]));

  it("keeps apart from the offline map's own layers and sources", () => {
    const built = streetLayers(style);
    expect(Object.keys(built.sources)).toEqual(["streets:shade", "streets:openmaptiles"]);
    expect(built.vector).toBe("streets:openmaptiles");
    expect(built.layers.map((layer) => layer.id)).toEqual(["streets:background", "streets:building", "streets:city", "streets:shield"]);
    expect(byId(built)["streets:building"]).toMatchObject({ source: "streets:openmaptiles" });
  });
  it("keeps flat buildings at every zoom in place of the raised ones", () => {
    expect(byId(streetLayers(style))["streets:building"].maxzoom).toBeUndefined();
  });
  it("names places in Chinese for a Chinese app, and leaves road numbers", () => {
    const chinese = byId(streetLayers(style, { chinese: true }));
    expect(chinese["streets:city"].layout).toEqual({ "text-size": 12, "text-field": ["coalesce", ["get", "name:zh-Hans"], ["get", "name:zh"], ["get", "name"]] });
    expect(chinese["streets:shield"].layout["text-field"]).toEqual(["to-string", ["get", "ref"]]);
    expect(byId(streetLayers(style))["streets:city"].layout["text-field"]).toBe(NAME);
  });
  it("adds the names of places to the dark style, which has none", () => {
    expect(byId(streetLayers(style, { dark: true }))["streets:places"]).toMatchObject({ source: "streets:openmaptiles", "source-layer": "poi" });
    expect(byId(streetLayers(style))["streets:places"]).toBeUndefined();
  });
  it("leaves the fetched style as it was", () => {
    const before = JSON.stringify(style);
    streetLayers(style, { dark: true, chinese: true });
    expect(JSON.stringify(style)).toBe(before);
  });
});
