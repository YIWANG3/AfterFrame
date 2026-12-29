import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({ tell: null, cameras: [] }));
vi.mock("../../api", () => ({
  default: {
    nativeMapOpen: async () => true,
    nativeMapClose: () => {},
    nativeMapCamera: async (view) => { native.cameras.push(view); return {}; },
    onNativeMap: (listener) => { native.tell = listener; return () => {}; },
  },
}));
import { createAppleBase } from "./appleBase";

const element = (parentElement = null) => ({
  parentElement,
  style: { setProperty() {}, getPropertyValue: () => "" },
  getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 300 }),
});
const target = () => ({ addEventListener() {}, removeEventListener() {} });

describe("createAppleBase", () => {
  let told, hole, base;
  beforeEach(async () => {
    told = []; hole = false; native.cameras = [];
    vi.stubGlobal("window", target());
    vi.stubGlobal("navigator", { onLine: true });
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    vi.stubGlobal("document", { body: null, querySelector: () => null, documentElement: { toggleAttribute: (_name, on) => { hole = on; } } });
    base = createAppleBase({
      map: { on() {}, off() {}, getCenter: () => ({ lng: 2, lat: 48 }), getZoom: () => 7 },
      container: element(element()), dark: () => true, satellite: () => false,
      onAvailable: (on) => told.push(`available ${on}`),
      onShown: (on) => told.push(`shown ${on}`),
    });
    await vi.waitFor(() => expect(native.cameras).toHaveLength(1));
  });
  afterEach(() => { base.destroy(); vi.unstubAllGlobals(); });

  it("is not let through before it has drawn", () => {
    expect([told, hole]).toEqual([[], false]);
    native.tell("drawn");
    expect([told, hole]).toEqual([["available true", "shown true"], true]);
  });

  it("gives its place to the offline map while it has no picture, and stays available", () => {
    native.tell("drawn");
    told = [];
    native.tell("waiting");
    expect([told, hole]).toEqual([["shown false"], false]);
    // It goes on under the page, or it would never have one.
    expect(native.cameras.at(-1).visible).toBe(true);
    native.tell("drawn");
    expect([told, hole]).toEqual([["shown false", "shown true"], true]);
  });

  it("is not available after a failure until it has drawn again", () => {
    native.tell("drawn");
    told = [];
    native.tell("failed");
    expect(told).toEqual(["available false", "shown false"]);
    native.tell("waiting");
    expect(told).toHaveLength(2);
    native.tell("drawn");
    expect(told.slice(2)).toEqual(["available true", "shown true"]);
  });
});
