import { describe, expect, it } from "vitest";
import { appleParts, onlineProvider, streetLayers, worldView } from "./onlineBase";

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

describe("the parts of a view wider than Apple's map shows", () => {
  const ATLANTIC = 155 / 360, PACIFIC = 335 / 360;
  const seen = (view) => appleParts({ width: 900, ...view }).parts.filter((part) => part.seen);

  it("are used from half the world across", () => {
    expect(appleParts({ width: 900, west: 0.2, across: 0.5 }).wide).toBe(false);
    expect(appleParts({ width: 900, west: 0.2, across: 0.51 }).wide).toBe(true);
  });
  it("cover the view without a gap, none of them more than half the world", () => {
    for (const [west, across] of [[0, 1], [0, 0.6], [0.1, 0.7], [0.4, 0.6], [0.45, 0.55]]) {
      const parts = seen({ west, across });
      expect(parts[0].x).toBe(0);
      expect(parts[0].west).toBe(west);
      parts.forEach((part, i) => {
        expect(part.across).toBeLessThanOrEqual(0.5 + 1e-12);
        expect(part.width / part.across).toBeCloseTo(900 / across, 8);
        expect(part.x + part.width).toBeCloseTo(parts[i + 1]?.x ?? 900, 8);
        expect(part.west + part.across).toBeCloseTo(parts[i + 1]?.west ?? west + across, 12);
      });
    }
  });
  it("are cut in the Atlantic and east of Australia", () => {
    const parts = seen({ west: 0, across: 1 });
    expect(parts).toHaveLength(3);
    expect(parts[1].west).toBeCloseTo(ATLANTIC, 12);
    expect(parts[2].west).toBeCloseTo(PACIFIC, 12);
  });
  it("wait beside the view while they are not in it", () => {
    const [left, middle, right] = appleParts({ width: 900, west: 0, across: 0.6 }).parts;
    expect([left.seen, middle.seen, right.seen]).toEqual([true, true, false]);
    expect(right.x).toBeGreaterThan(900);
    const [behind] = appleParts({ width: 900, west: 0.45, across: 0.55 }).parts;
    expect(behind.seen).toBe(false);
    expect(behind.x + behind.width).toBeLessThanOrEqual(0);
  });
  it("wait under a closer view as the first wide one will have them", () => {
    const paris = 0.5065;
    const waiting = appleParts({ width: 900, west: paris - 0.0005, across: 0.001 }).parts;
    const first = appleParts({ width: 900, west: paris - 0.25005, across: 0.5001 }).parts;
    waiting.forEach((part, i) => {
      expect(Math.abs(part.x - first[i].x)).toBeLessThan(0.5);
      expect(Math.abs(part.width - first[i].width)).toBeLessThan(0.5);
    });
    // Near the date line the view stays inside the world.
    expect(appleParts({ width: 900, west: 0.98, across: 0.01 }).parts[1].x).toBe(0);
  });
  it("show Apple's mark once, on the first with room for it", () => {
    const marked = (view) => appleParts({ width: 900, ...view }).parts.map((part) => part.marked);
    expect(marked({ west: 0, across: 1 })).toEqual([true, false, false]);
    expect(marked({ west: 0.4, across: 0.6 })).toEqual([false, true, false]);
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
