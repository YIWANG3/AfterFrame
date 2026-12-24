// What a frame is made with, read while the frame's panels are at hand, and while a
// frame is laid out without it; and the pictures of a document's frame, each had once.

import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ reads: [], registry: null }));
vi.mock("../../../api", () => ({ default: {
  getAssetDetailById: async (id) => {
    io.reads.push("detail");
    return { image_metadata: { camera_model: `the camera of ${id}` } };
  },
  getWatermarkProfile: async () => {
    io.reads.push("profile");
    return { author: "Y" };
  },
  listFrameTemplates: async () => {
    io.reads.push("templates");
    return [];
  },
} }));
vi.mock("../render/brandLogos", () => ({
  loadLogoRegistry: () => {
    io.reads.push("registry");
    return io.registry ?? Promise.resolve({ base: { byId: new Map() }, registry: { byId: new Map() }, svgs: {} });
  },
  prepareLogoNeed: async (need) => (need.key === "none" ? null : { src: `logo ${need.key}`, naturalWidth: 3, naturalHeight: 1 }),
  subscribeBrandLogos: () => () => {},
}));
vi.mock("../mockups", async (original) => ({ ...(await original()), loadMockupImage: async (id) => ({ src: `camera ${id}` }) }));
// The page's fonts: loading a text's makes the one of its family that was not loaded.
const faces = vi.hoisted(() => []);
vi.mock("../render/drawLayers", () => ({
  loadLayerFonts: async ([layer]) => {
    for (const face of faces) if (face.family === layer.fontFamily) face.status = "loaded";
  },
}));

import { testHooksInPlace } from "../../../testing/testHooksInPlace";
import { useFrameResources } from "./useFrameResources";

const hooks = testHooksInPlace();

function stubDocument() {
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  const document = { ...on, nodeType: 9, createElement: () => ({}), fonts: { forEach: (f) => faces.forEach(f) } };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return { ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document };
}

let root;
let props;
let strict;
let resources; // what the hook returned last
function Host(hookProps) {
  resources = useFrameResources(hookProps);
  return null;
}
const show = (patch = {}) => {
  props = { ...props, ...patch };
  const host = <Host {...props} />;
  return act(async () => root.render(strict ? <StrictMode>{host}</StrictMode> : host));
};
const later = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const readsOf = (what) => io.reads.filter((read) => read === what).length;

beforeEach(() => {
  vi.useFakeTimers();
  io.reads = [];
  io.registry = null;
  faces.splice(0, faces.length, { family: "Outfit", status: "loaded" }, { family: "Fraunces", status: "unloaded" });
  strict = false;
  root = createRoot(stubDocument());
  props = { active: false, needed: false, item: { asset_id: "a" } };
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("what is read", () => {
  it("is the photo's detail alone while there is no frame to make", async () => {
    await show();
    await later();
    expect(io.reads).toEqual(["detail"]);
    expect(resources.exif.camera_model).toBe("the camera of a");
    expect(resources.logos).toBe(null);
  });

  it("is the profile, the user's templates and the logos, once, when a frame is laid out while no panel asks for them", async () => {
    strict = true;
    await show({ needed: true });
    await later();
    await show({ item: props.item }); // a render more
    expect(["profile", "templates", "registry"].map(readsOf)).toEqual([1, 1, 1]);
    expect(resources.profile).toEqual({ author: "Y" });
    expect(resources.logos).not.toBe(null);
  });

  it("is the profile again each time it is active anew, and the logos once", async () => {
    await show({ active: true });
    await later();
    await show({ active: false });
    await later();
    await show({ active: true });
    await later();
    expect(["profile", "registry"].map(readsOf)).toEqual([2, 1]);
  });

  // R2's N23: what the templates' thumbnails are made again for is what these are.
  it("is the same profile, templates and EXIF where they are read again unchanged", async () => {
    // The row has what the detail has.
    await show({ active: true, item: { asset_id: "a", image_metadata: { camera_model: "the camera of a" } } });
    await later();
    const { profile, userTemplates, exif } = resources;
    expect(readsOf("detail")).toBe(1);
    expect(profile).toEqual({ author: "Y" });
    await show({ active: false });
    await later();
    await show({ active: true });
    await later();
    expect(readsOf("profile")).toBe(2);
    expect(resources.profile).toBe(profile);
    expect(resources.userTemplates).toBe(userTemplates);
    await show({ item: { ...props.item } });
    await later();
    expect(resources.exif).toBe(exif);
  });

  it("is caught up with once every read is done and rendered", async () => {
    let give;
    io.registry = new Promise((resolve) => { give = resolve; });
    await show({ needed: true });
    await later();
    expect(resources.caughtUp()).toBe(false);
    let loaded = false;
    resources.whenLoaded().then(() => { loaded = true; });
    await later();
    expect(loaded).toBe(false);
    await act(async () => give({ base: { byId: new Map() }, registry: { byId: new Map() }, svgs: {} }));
    await later();
    expect([loaded, resources.caughtUp()]).toEqual([true, true]);
  });
});

describe("the pictures of a document's frame", () => {
  it("are had once each, and one that comes is told a task later; one there is none of is not", async () => {
    await show({ needed: true });
    await later();
    const told = vi.fn();
    resources.subscribe(told);
    const { frame } = resources;
    expect(frame.get("logos", { key: "k" })).toBe(null);
    expect(frame.get("mockups", "x100")).toBe(null);
    await act(async () => {}); // they come
    expect(told).not.toHaveBeenCalled();
    await later();
    expect(told).toHaveBeenCalledTimes(1);
    expect(told).toHaveBeenLastCalledWith(new Set(["logos", "mockups"]));
    expect(frame.get("logos", { key: "k" })).toEqual({ src: "logo k", naturalWidth: 3, naturalHeight: 1 });
    expect(frame.get("mockups", "x100")).toEqual({ src: "camera x100" });
    frame.get("logos", { key: "none" });
    await later();
    expect(told).toHaveBeenCalledTimes(1);
    expect(frame.pending({ logos: [{ key: "none" }, { key: "k" }] })).toEqual([]);
  });

  it("tell of a text's fonts where one of them was not loaded yet, and not where all were", async () => {
    await show({ needed: true });
    await later();
    const told = vi.fn();
    resources.subscribe(told);
    const { frame } = resources;
    frame.pending({ fonts: [{ type: "text", text: "Canon", fontFamily: "Outfit" }] });
    await later();
    expect(told).not.toHaveBeenCalled();
    frame.pending({ fonts: [{ type: "text", text: "Canon", fontFamily: "Fraunces" }] });
    await later();
    expect(told).toHaveBeenCalledWith(new Set(["fonts"]));
    // Settled either way: nothing is waited for.
    expect(frame.pending({ fonts: [{ type: "text", text: "Canon", fontFamily: "Outfit" }, { type: "text", text: "Canon", fontFamily: "Fraunces" }] })).toEqual([]);
  });

  it("are, for a sticker, those its layer is drawn from", async () => {
    const cat = { src: "media:///stickers/cat.png" };
    const pictures = { ready: vi.fn(async () => cat) };
    await show({ needed: true, pictures });
    await later();
    const source = { kind: "file", path: "/stickers/cat.png" };
    expect(resources.frame.get("stickers", source)).toBe(null);
    await later();
    expect(resources.frame.get("stickers", source)).toBe(cat);
    expect(pictures.ready.mock.calls).toEqual([["/stickers/cat.png"]]);
  });

  it("are had again for another photo", async () => {
    await show({ needed: true, photoKey: "a" });
    await later();
    resources.frame.get("mockups", "x100");
    await later();
    const first = resources.frame;
    await show({ photoKey: "b" });
    expect(resources.frame).not.toBe(first);
    expect(resources.frame.get("mockups", "x100")).toBe(null);
  });

  it("are told of only for the photo open now", async () => {
    await show({ needed: true, photoKey: "a" });
    await later();
    const told = vi.fn();
    resources.subscribe(told);
    hooks().hold("mockups", 1000);
    resources.frame.get("mockups", "x100");
    await show({ photoKey: "b" });
    await later(1000);
    for (let i = 0; i < 4; i++) await later(1);
    expect(told).not.toHaveBeenCalled();
    hooks().hold("mockups", null);
    resources.frame.get("mockups", "x100");
    for (let i = 0; i < 4; i++) await later(1);
    expect(told).toHaveBeenCalledTimes(1);
    expect(told).toHaveBeenCalledWith(new Set(["mockups"]));
  });

  it("come late, or fail, when a test holds them back", async () => {
    await show({ needed: true });
    await later();
    hooks().hold("mockups", 2000);
    hooks().hold("logos", "fail");
    const { frame } = resources;
    frame.get("mockups", "x100");
    frame.get("logos", { key: "k" });
    await later(1999);
    expect(frame.pending({ mockups: ["x100"], logos: [{ key: "k" }] })).toHaveLength(1);
    await later(1);
    expect(frame.get("mockups", "x100")).toEqual({ src: "camera x100" });
    expect(frame.get("logos", { key: "k" })).toBe(null);
    hooks().hold("mockups", null);
    frame.get("mockups", "x200");
    await later();
    expect(frame.get("mockups", "x200")).toEqual({ src: "camera x200" });
    expect(() => hooks().hold("photos", 10)).toThrow(RangeError);
    expect(() => hooks().hold("logos", -1)).toThrow(RangeError);
  });
});
