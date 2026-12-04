// The layout of the document's frame, and what it is laid out with: laid out where the
// artboard has anything on it but the photo, of another version only when something
// changed, and never an edit.

import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deepFreeze } from "../../../../shared/editDocument.mjs";

vi.mock("../../../api", () => ({ default: {
  getAssetDetailById: async () => ({ image_metadata: { camera_model: "Canon EOS R5", camera_make: "Canon" } }),
  getWatermarkProfile: async () => ({ author: "Y" }),
  listFrameTemplates: async () => [],
} }));
const REGISTRY = { base: { byId: new Map() }, registry: { byId: new Map() }, svgs: {} };
vi.mock("../render/brandLogos", () => ({
  loadLogoRegistry: async () => REGISTRY,
  labelledExif: (exif, logos) => (logos ? { ...exif, camera_label: "R5" } : exif),
  prepareLogoNeed: async (need) => ({ src: `logo ${need.key}`, naturalWidth: 3, naturalHeight: 1 }),
  subscribeBrandLogos: () => () => {},
}));
vi.mock("./useFrameResources", async (original) => ({ ...(await original()), cameraLabel: () => "Canon" }));
// The page's fonts: loading a text's makes those that were not loaded.
const faces = vi.hoisted(() => []);
vi.mock("../render/drawLayers", () => ({
  loadLayerFonts: async () => { for (const face of faces) face.status = "loaded"; },
}));
vi.mock("../textState", () => ({ measureTextWidthDOM: () => 10 }));
vi.mock("../../../utils/nextTask", () => ({ nextTask: () => new Promise((resolve) => { setTimeout(resolve, 0); }) }));
// The layout: what it was asked with, and what it asks of the env (`asks`).
const layouts = vi.hoisted(() => ({ made: [], asks: null }));
vi.mock("../doc/layout", () => ({
  resolveArtboard: (doc, env) => {
    layouts.made.push({ doc, env });
    layouts.asks?.(env);
    return { photo: { box: { x: 0, y: 0, w: 1.5, h: 1 } }, size: { w: 1.5, h: 1.2 } };
  },
  needsResources: (doc) => ({ logos: [], fonts: [], stickers: [], mockups: [], ...doc.needs }),
}));
vi.mock("../doc/frameColors", () => ({ withColors: (doc, layout) => ({ ...layout, colors: {} }) }));
vi.mock("../doc/sampledBoard", () => ({ sampledBoard: (doc) => doc.sampled ?? null }));
const sampling = vi.hoisted(() => ({ updates: [], clears: 0, behind: false, settles: 0 }));
vi.mock("../render/sampleBase", () => ({
  createSampleBase: ({ onChange }) => {
    sampling.onChange = onChange;
    return {
      update: (next) => sampling.updates.push(next),
      isBehind: () => sampling.behind,
      settle: async () => { sampling.settles += 1; sampling.behind = false; },
      sampleBase: () => null,
      marginLight: () => null,
      clear: () => { sampling.clears += 1; },
    };
  },
}));

import { useLayoutEnv } from "./useLayoutEnv";

// A document of the photo, with `children` on its artboard beside it. What else it says
// is for the layout above.
const PHOTO = { id: "photo", source: { kind: "source", sid: "s1" } };
const docOf = (children = [], more = {}) => deepFreeze({ artboards: [{ driver: "photo", children: [PHOTO, ...children] }], ...more });
const TEXT = { id: "t1", type: "text" };

let fonts; // what document.fonts was told
function stubDocument() {
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  fonts = { listeners: new Set(), status: "loaded", forEach: (f) => faces.forEach(f) };
  fonts.addEventListener = (type, listener) => fonts.listeners.add(listener);
  fonts.removeEventListener = (type, listener) => fonts.listeners.delete(listener);
  const document = { ...on, nodeType: 9, createElement: () => ({}), fonts };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return { ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document };
}

let root;
let props;
let strict;
let env; // what the hook returned last
function Host(hookProps) {
  env = useLayoutEnv(hookProps);
  return null;
}
const show = (patch = {}) => {
  props = { ...props, ...patch };
  const host = <Host {...props} />;
  return act(async () => root.render(strict ? <StrictMode>{host}</StrictMode> : host));
};
const later = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const versions = () => [...new Set(layouts.made.map(({ env: { version } }) => version))];

beforeEach(() => {
  vi.useFakeTimers();
  layouts.made = [];
  layouts.asks = null;
  faces.splice(0, faces.length, { status: "loaded" });
  Object.assign(sampling, { updates: [], clears: 0, behind: false, settles: 0 });
  strict = false;
  root = createRoot(stubDocument());
  props = {
    open: true, item: { asset_id: "a" }, itemKey: "a", active: false, doc: docOf(),
    sourceImage: { naturalWidth: 6000, naturalHeight: 4000 },
    plain: { ready: true, layoutKey: "as it is", layoutPlain: vi.fn(() => ({ width: 3, height: 2 })) },
    whenGraded: async () => {},
    transformedPreview: { width: 2200, height: 1467 }, normalizedCrop: null, freeAngle: 0,
  };
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("what is laid out", () => {
  it("is nothing while the artboard has nothing on it but the photo", async () => {
    await show({ active: true });
    await later();
    expect([env.needed, env.layout, env.env]).toEqual([false, null, null]);
    expect(layouts.made).toEqual([]);
    expect(sampling.updates.every((next) => next === null)).toBe(true);
    let settled;
    env.settle().then((done) => { settled = done; });
    await later();
    expect(settled).toBe(true);
  });

  it("is an artboard with anything on it besides the photo, with what its frame is made with", async () => {
    await show({ doc: docOf([TEXT]) });
    await later();
    expect(env.needed).toBe(true);
    expect(env.layout).toMatchObject({ colors: {} });
    const { doc, env: laidWith } = layouts.made.at(-1);
    expect(doc).toBe(props.doc);
    expect(laidWith).toMatchObject({
      exif: { s1: { camera_model: "Canon EOS R5", camera_label: "R5" } },
      profile: { author: "Y" },
      registry: REGISTRY.registry,
      label: { s1: "Canon" },
      renditions: { s1: { w: 6000, h: 4000 } },
    });
    expect(Object.isFrozen(laidWith)).toBe(true);
  });

  it("is what a test tries on in place of the edit's, until another photo is opened", async () => {
    const tried = docOf([TEXT], { name: "tried" });
    const make = vi.fn(() => tried);
    await show();
    await act(async () => env.tryOn(make));
    await later();
    expect([env.tried, env.doc]).toEqual([make, tried]);
    expect(make).toHaveBeenLastCalledWith(props.doc, expect.objectContaining({ camera_model: "Canon EOS R5" }));
    await show({ item: { asset_id: "b" }, itemKey: "b" });
    expect([env.tried, env.doc]).toEqual([null, null]);
  });

  it("is the edit's again when the same photo is closed and opened again", async () => {
    await show();
    await act(async () => env.tryOn(() => docOf([TEXT], { name: "tried" })));
    await later();
    expect(env.doc?.name).toBe("tried");
    await show({ open: false });
    await show({ open: true });
    await later();
    expect([env.tried, env.doc]).toEqual([null, null]);
  });
});

describe("the version", () => {
  it("goes up once for each change, in StrictMode too, and the document is never written", async () => {
    strict = true;
    let picture = null;
    layouts.asks = (laidWith) => { picture = laidWith.logoImage({ key: "canon" }); };
    await show({ doc: docOf([TEXT]) });
    await later();
    await later();
    expect(picture).toEqual({ src: "logo canon", naturalWidth: 3, naturalHeight: 1 });
    const settled = versions();
    // Nothing changed: no other env, and no other layout.
    const made = layouts.made.length;
    await show({ doc: props.doc });
    expect([versions(), layouts.made.length]).toEqual([settled, made]);
    // Fonts loaded, and pixels read: one each.
    await act(async () => fonts.listeners.forEach((listener) => listener()));
    await act(async () => sampling.onChange());
    expect(versions()).toEqual([...settled, settled.at(-1) + 1, settled.at(-1) + 2]);
  });

  it("goes up once a font a text is in came, and every width is measured again; not for one that was there", async () => {
    const FONT = { fontPx: 20, weight: 400, italic: false, family: "Outfit", tracking: 0 };
    layouts.asks = (laidWith) => laidWith.measure("Canon", FONT);
    const needs = (text) => ({ needs: { fonts: [{ type: "text", text, fontFamily: "Outfit" }] } });
    await show({ doc: docOf([TEXT], needs("Canon")) });
    await later();
    await later();
    const [version, measured] = [env.version, env.measured()];
    faces.push({ status: "unloaded" });
    await show({ doc: docOf([TEXT], needs("Canon EOS")) });
    await later();
    await later();
    expect([env.version, env.measured()]).toEqual([version + 1, measured + 1]);
    await show({ doc: docOf([TEXT], needs("Canon EOS R5")) });
    await later();
    await later();
    expect([env.version, env.measured()]).toEqual([version + 1, measured + 1]);
  });

  it("is had without a render while nothing is laid out", async () => {
    await show();
    await later();
    const made = layouts.made.length;
    const before = env.version;
    await act(async () => fonts.listeners.forEach((listener) => listener()));
    expect([layouts.made.length, env.env]).toEqual([made, null]);
    await show();
    expect(env.version).toBe(before + 1);
  });
});

describe("the pixels under its text", () => {
  const SAMPLED = { reads: { picture: true, photo: false } };

  it("are read of the photo as it is seen, once it is under its LUT", async () => {
    await show({ doc: docOf([TEXT], { sampled: SAMPLED }), plain: { ...props.plain, ready: false } });
    await later();
    expect(sampling.updates.filter(Boolean)).toEqual([]);
    await show({ plain: { ...props.plain, ready: true, layoutKey: "under the LUT" } });
    const [{ board, photoKey, cut }] = sampling.updates.filter(Boolean);
    expect([board, photoKey]).toEqual([SAMPLED, "under the LUT"]);
    cut();
    expect(props.plain.layoutPlain).toHaveBeenCalledWith(props.transformedPreview, null, 0);
  });

  it("are forgotten for another photo, and asked of nothing when nothing is laid out", async () => {
    await show({ doc: docOf([TEXT], { sampled: SAMPLED }) });
    await later();
    const clears = sampling.clears;
    await show({ item: { asset_id: "b" }, itemKey: "b", doc: docOf() });
    expect(sampling.clears).toBe(clears + 1);
    expect(sampling.updates.at(-1)).toBe(null);
  });
});

describe("settle", () => {
  it("waits for what the layout needs, laid out with, and for the pixels it reads", async () => {
    layouts.asks = (laidWith) => laidWith.logoImage({ key: "canon" });
    await show({ doc: docOf([TEXT], { sampled: { reads: { picture: true } } }) });
    await later();
    env.resources.hold("logos", 1000);
    await show({ doc: docOf([TEXT], { sampled: { reads: { picture: true } }, needs: { logos: [{ key: "late" }] } }) });
    sampling.behind = true;
    let settled;
    env.settle().then((done) => { settled = done; });
    await later(999);
    expect(settled).toBe(undefined);
    await later(1);
    // A render with it, which comes as each act() ends, and a task between two looks.
    for (let i = 0; i < 4; i++) await later(1);
    expect([settled, sampling.settles]).toEqual([true, 1]);
    expect(env.resources.frame.get("logos", { key: "late" })).not.toBe(null);
  });

  it("gives up after its limit, and when it wakes to find it is not wanted", async () => {
    await show({ doc: docOf([TEXT]) });
    await later();
    env.resources.hold("logos", 1000);
    await show({ doc: docOf([TEXT], { needs: { logos: [{ key: "late" }] } }) });
    const ends = [];
    env.settle({ limit: 500 }).then((done) => ends.push(["limit", done]));
    let wanted = true;
    env.settle({ isWanted: () => wanted }).then((done) => ends.push(["wanted", done]));
    await later(400);
    wanted = false;
    await later(200);
    expect(ends).toEqual([["limit", false]]);
    await later(500);
    await later();
    expect(ends).toEqual([["limit", false], ["wanted", false]]);
  });
});
