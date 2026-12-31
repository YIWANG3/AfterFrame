// The layout of the document's frame, and what it is laid out with: laid out where the
// artboard has anything on it but the photo, of another version only when something
// changed, and never an edit.

import v8 from "node:v8";
import vm from "node:vm";
import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deepFreeze } from "../../../../shared/editDocument.mjs";
import { testHooksInPlace } from "../../../testing/testHooksInPlace";

const hooks = testHooksInPlace();
vi.mock("../../../api", () => ({ default: {
  getAssetDetailById: async () => ({ image_metadata: { camera_model: "Canon EOS R5", camera_make: "Canon" } }),
  getWatermarkProfile: async () => ({ author: "Y" }),
  listFrameTemplates: async () => [],
} }));
const REGISTRY = { base: { byId: new Map() }, registry: { byId: new Map() }, svgs: {} };
// What a read of the logos gives (REGISTRY unless said), and who is told of another choice.
const reads = vi.hoisted(() => ({ registry: null, listeners: new Set() }));
vi.mock("../render/brandLogos", () => ({
  loadLogoRegistry: async () => reads.registry ?? REGISTRY,
  labelledExif: (exif, logos) => (logos ? { ...exif, camera_label: "R5" } : exif),
  prepareLogoNeed: async (need) => ({ src: `logo ${need.key}`, naturalWidth: 3, naturalHeight: 1 }),
  subscribeBrandLogos: (listener) => {
    reads.listeners.add(listener);
    return () => reads.listeners.delete(listener);
  },
}));
vi.mock("./useFrameResources", async (original) => ({ ...(await original()), cameraLabel: () => "Canon" }));
// The page's fonts: loading a text's makes those that were not loaded, and the page says
// so ("loadingdone") as Chromium does, `page.says` ms later; "first": before the load is
// done, which takes 2 ms then.
const faces = vi.hoisted(() => []);
const page = vi.hoisted(() => ({ fonts: null, says: 0 }));
vi.mock("../render/drawLayers", () => ({
  loadLayerFonts: async () => {
    const loading = faces.filter((face) => face.status !== "loaded");
    for (const face of loading) face.status = "loaded";
    if (!loading.length) return;
    const tell = () => [...page.fonts.listeners].forEach((listener) => listener());
    if (page.says !== "first") {
      setTimeout(tell, page.says);
      return;
    }
    tell();
    await new Promise((resolve) => { setTimeout(resolve, 2); });
  },
}));
// The env's store, to see what it holds.
const stores = vi.hoisted(() => []);
vi.mock("./layoutEnv", async (original) => {
  const real = await original();
  return { ...real, createLayoutEnv: (options) => stores[stores.push(real.createLayoutEnv(options)) - 1] };
});
vi.mock("../textState", () => ({ measureTextWidthDOM: () => 10 }));
// A text is in a font that has loaded when every face of the page has.
vi.mock("../fontFaces", () => ({ fontLoaded: () => faces.every((face) => face.status === "loaded") }));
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
const sampling = vi.hoisted(() => ({ updates: [], clears: 0, behind: false, settles: 0, photos: [], pictures: [] }));
vi.mock("../render/sampleBase", () => ({
  createSampleBase: ({ onChange }) => {
    sampling.onChange = onChange;
    return {
      update: (next) => sampling.updates.push(next),
      isBehind: () => sampling.behind,
      settle: async () => { sampling.settles += 1; sampling.behind = false; },
      readPhoto: async ({ photoKey, cut }) => { sampling.photos.push([photoKey, cut()]); },
      photoLight: async ({ photoKey, cut }, geom) => {
        sampling.photos.push([photoKey, cut()]);
        return (spot) => ({ photoKey, geom, spot });
      },
      readPicture: async ({ board, photoKey, cut }) => { sampling.pictures.push([board, photoKey, cut()]); },
      sampleBase: () => null,
      marginLight: () => null,
      clear: () => { sampling.clears += 1; },
    };
  },
}));

import api from "../../../api";
import { useLayoutEnv } from "./useLayoutEnv";
import { envFor } from "./frameEnv";
import { exifFromItem } from "./useFrameResources";

// A document of the photo, with `children` on its artboard beside it. What else it says
// is for the layout above.
const PHOTO = { id: "photo", source: { kind: "source", sid: "s1" } };
const docOf = (children = [], more = {}) => deepFreeze({ artboards: [{ driver: "photo", children: [PHOTO, ...children] }], ...more });
const TEXT = { id: "t1", type: "text" };

let fonts; // what document.fonts was told
function stubDocument() {
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  fonts = { listeners: new Set(), status: "loaded", forEach: (f) => faces.forEach(f) };
  page.fonts = fonts;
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

// A full collection, as jest's leak detector has one: whether something is let go of.
function collect() {
  v8.setFlagsFromString("--expose-gc");
  vm.runInNewContext("gc")();
}

beforeEach(() => {
  vi.useFakeTimers();
  layouts.made = [];
  layouts.asks = null;
  faces.splice(0, faces.length, { status: "loaded" });
  page.says = 0;
  stores.length = 0;
  Object.assign(sampling, { updates: [], clears: 0, behind: false, settles: 0, photos: [], pictures: [] });
  strict = false;
  root = createRoot(stubDocument());
  props = {
    open: true, item: { asset_id: "a" }, itemKey: "a", active: false, doc: docOf(),
    sourceImage: { naturalWidth: 6000, naturalHeight: 4000 },
    plain: { ready: true, key: "as it is", draw: vi.fn(() => ({ width: 3, height: 2 })) },
    whenGraded: async () => {},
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

  it("has a sticker's size of the picture its layer is drawn from", async () => {
    const pictures = { ready: vi.fn(async () => ({ naturalWidth: 300, naturalHeight: 200 })) };
    const cat = { kind: "file", path: "/stickers/cat.png" };
    const sizes = [];
    layouts.asks = (laidWith) => sizes.push(laidWith.pictureSize(cat));
    await show({ doc: docOf([TEXT]), pictures });
    await later();
    expect([sizes[0], sizes.at(-1)]).toEqual([null, { w: 300, h: 200 }]);
    expect(pictures.ready.mock.calls).toEqual([["/stickers/cat.png"]]);
  });

  // apply_frame's (frameEnv.js): the same parts, of the same photo.
  it("is the env envFor makes of the photo", async () => {
    await show({ doc: docOf([TEXT]) });
    await later();
    const { env: laidWith } = layouts.made.at(-1);
    const exif = exifFromItem(await api.getAssetDetailById("a"));
    const made = envFor({ sid: "s1", source: props.sourceImage, cut: () => null, photoKey: "a", exif, profile: { author: "Y" }, logos: REGISTRY, load: {} }).env;
    const data = (env) => Object.fromEntries(Object.entries(env).filter(([key, value]) => typeof value !== "function" && key !== "version"));
    expect(Object.keys(made).sort()).toEqual(Object.keys(laidWith).sort());
    expect(data(made)).toEqual(data(laidWith));
    expect(made.hasGlyph).toBe(laidWith.hasGlyph);
  });

  it("is laid out with the photo's data for every version of it there may be, each of its own size", async () => {
    const sized = { s1: { w: 5000, h: 3000 }, s2: { w: 1536, h: 1024 } };
    const known = () => ({ sids: ["s1", "s2", "s3"], sizes: { ...sized } }); // new ones each render
    await show({ doc: docOf([TEXT]), ...known() });
    await later();
    const { env: laidWith } = layouts.made.at(-1);
    const exif = { camera_model: "Canon EOS R5", camera_label: "R5" };
    expect(laidWith).toMatchObject({ exif: { s1: exif, s2: exif, s3: exif }, label: { s1: "Canon", s2: "Canon", s3: "Canon" } });
    expect(laidWith.renditions).toEqual(sized); // the third's is not known
    // The document goes to another of them, which is no news for the env.
    const onS2 = deepFreeze({ artboards: [{ driver: "photo", children: [{ id: "photo", source: { kind: "source", sid: "s2" } }, TEXT] }] });
    await show({ doc: onS2, sourceImage: { naturalWidth: 1536, naturalHeight: 1024 }, ...known() });
    expect(layouts.made.at(-1)).toMatchObject({ doc: onS2, env: laidWith });
    expect(env.env).toBe(laidWith);
    // Without a size of its own, the one there is has the picture's.
    await show({ sids: ["s1"], sizes: { s1: sized.s1 } });
    expect(env.env.renditions).toEqual(sized);
    expect(Object.keys(env.env.exif)).toEqual(["s1", "s2"]);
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

  it("is nothing while the editor is closed, and nothing it was laid out with is held then", async () => {
    layouts.asks = (laidWith) => laidWith.logoImage({ key: "canon" });
    await show({ doc: docOf([TEXT]) });
    await later();
    await later();
    const [store] = stores;
    expect(store.env.logoImage({ key: "canon" })).toMatchObject({ src: "logo canon" });
    // The edit's document is as it was until another photo is opened.
    const made = layouts.made.length;
    await show({ open: false });
    await later();
    expect([env.needed, env.layout, layouts.made.length]).toEqual([false, null, made]);
    expect(Object.keys(store.env).sort()).toEqual(["measure", "version"]);
    await show({ open: true });
    await later();
    await later();
    expect([env.needed, layouts.made.length > made]).toEqual([true, true]);
  });

  it("lets go of a template a test tried on once the editor is closed", async () => {
    vi.useRealTimers();
    await show();
    let held;
    await act(async () => { held = tryOnHolding(); });
    await show();
    expect(env.doc?.name).toBe("tried");
    await show({ open: false });
    // Twice more: React keeps the render before for a while.
    await show({ freeAngle: 1 });
    await show({ freeAngle: 2 });
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => { setTimeout(resolve, 0); });
      collect();
    }
    expect(held.deref()).toBe(undefined);
  });
});

// A template tried on whose `make` holds something, as the backdoor's holds the editor's
// handles; what it holds, weakly.
function tryOnHolding() {
  const handles = { preview: "a canvas" };
  env.tryOn(() => docOf([TEXT], { name: "tried", of: handles.preview }));
  return new WeakRef(handles);
}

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
    // A font loaded, and pixels read: one each.
    faces.push({ status: "loaded" });
    await act(async () => fonts.listeners.forEach((listener) => listener()));
    await act(async () => sampling.onChange());
    expect(versions()).toEqual([...settled, settled.at(-1) + 1, settled.at(-1) + 2]);
  });

  it.each([["before", 0], ["after", 5]])("goes up once a font a text is in came, which the page tells of %s what waited for it, and what was measured before it came is measured again; not for one that was there", async (_, says) => {
    page.says = says;
    const FONT = { fontPx: 20, weight: 400, italic: false, family: "Outfit", tracking: 0 };
    let words = "Canon";
    layouts.asks = (laidWith) => laidWith.measure(words, FONT);
    const needs = (text) => ({ needs: { fonts: [{ type: "text", text, fontFamily: "Outfit" }] } });
    await show({ doc: docOf([TEXT], needs("Canon")) });
    await later();
    await later();
    const [version, measured] = [env.version, env.measured()];
    // Measured in another font until its own has come, and then again.
    faces.push({ status: "unloaded" });
    words = "Canon EOS";
    await show({ doc: docOf([TEXT], needs("Canon EOS")) });
    for (let i = 0; i < 4; i++) await later(says + 1);
    expect([env.version, env.measured()]).toEqual([version + 1, measured + 2]);
    await show({ doc: docOf([TEXT], needs("Canon EOS R5")) });
    for (let i = 0; i < 4; i++) await later(says + 1);
    expect([env.version, env.measured()]).toEqual([version + 1, measured + 2]);
  });

  // The templates' thumbnails load every frame font, whatever the frame is in.
  it("goes up for a font that loaded that no text is in, and measures nothing again", async () => {
    const FONT = { fontPx: 20, weight: 400, italic: false, family: "Outfit", tracking: 0 };
    layouts.asks = (laidWith) => laidWith.measure("Canon", FONT);
    await show({ doc: docOf([TEXT]) });
    await later();
    await later();
    const [version, measured, made] = [env.version, env.measured(), layouts.made.length];
    faces.push({ status: "loaded" });
    await act(async () => fonts.listeners.forEach((listener) => listener()));
    await later();
    expect(layouts.made.length).toBeGreaterThan(made);
    expect([env.version, env.measured()]).toEqual([version + 1, measured]);
  });

  it("goes up for a picture that came with a font the page told of already", async () => {
    page.says = "first";
    await show({ doc: docOf([TEXT]) });
    await later();
    hooks().hold("logos", 2);
    let picture;
    layouts.asks = (laidWith) => { picture = laidWith.logoImage({ key: "late" }); };
    faces.push({ status: "unloaded" });
    await show({ doc: docOf([TEXT], { needs: { fonts: [{ type: "text", text: "Canon", fontFamily: "Outfit" }] } }) });
    for (let i = 0; i < 4; i++) await later(1);
    expect(picture).toMatchObject({ src: "logo late" });
  });

  it("does not go up for a picture asked for the photo before that comes after another was opened", async () => {
    layouts.asks = (laidWith) => laidWith.logoImage({ key: "canon" });
    await show({ doc: docOf([TEXT]) });
    await later();
    hooks().hold("logos", 1000);
    layouts.asks = (laidWith) => laidWith.logoImage({ key: "late" });
    await show({ doc: docOf([TEXT], { name: "asks for a late one" }) });
    await later();
    // Another photo, whose frame asks for nothing.
    layouts.asks = null;
    await show({ item: { asset_id: "b" }, itemKey: "b", doc: docOf([TEXT], { name: "b" }) });
    for (let i = 0; i < 4; i++) await later(1);
    const [version, made] = [env.version, layouts.made.length];
    await later(1000);
    for (let i = 0; i < 4; i++) await later(1);
    expect([env.version, layouts.made.length]).toEqual([version, made]);
  });

  // What is attached to the photo is off the artboard or not by its words' widths, which a
  // font that loaded changes: the editor is rendered with that (useEditDocument's offBoard,
  // which Overwrite goes by), whether anything is laid out or not.
  it("renders with how many times fonts have loaded, also while nothing is laid out", async () => {
    await show();
    await later();
    const before = env.fonts;
    faces.push({ status: "loaded" });
    await act(async () => fonts.listeners.forEach((listener) => listener()));
    expect([env.env, env.fonts]).toEqual([null, before + 1]);
    // A picture that came is no font.
    await act(async () => sampling.onChange());
    expect(env.fonts).toBe(before + 1);
  });

  it("is had without a render while nothing is laid out", async () => {
    await show();
    await later();
    const made = layouts.made.length;
    const before = env.version;
    faces.push({ status: "loaded" });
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
    await show({ plain: { ...props.plain, ready: true, key: "under the LUT" } });
    const [{ board, photoKey, cut }] = sampling.updates.filter(Boolean);
    expect([board, photoKey]).toEqual([SAMPLED, "under the LUT"]);
    cut();
    expect(props.plain.draw).toHaveBeenCalled();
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

// As the editor has it: the history lays the edit out (layoutOf), with the env this hook
// gives it as soon as it is known (envRef). Its layout is by what is not attached to the
// photo, nor its LUT: here a document's `frame`.
describe("the edit's layout, the history's", () => {
  const SAMPLED = { reads: { picture: true, photo: false } };
  let envRef, layoutOf, laidWith;
  beforeEach(() => {
    envRef = { current: null };
    laidWith = [];
    const kept = new Map();
    layoutOf = vi.fn((doc) => {
      laidWith.push(envRef.current);
      const key = `${doc.frame} ${envRef.current?.version}`;
      if (!kept.has(key)) kept.set(key, { photo: { box: { x: 0, y: 0, w: 1.5, h: 1 } }, size: { w: 1.5, h: 1.2 }, colors: {}, key });
      return kept.get(key);
    });
  });
  const framed = (more) => docOf([TEXT], { frame: "bar", sampled: SAMPLED, ...more });

  it("is laid out once, with the env of the render, and not again for a drag of what is attached or of a LUT", async () => {
    await show({ doc: framed(), envRef, layoutOf });
    await later();
    expect(envRef.current).toBe(env.env);
    expect(laidWith.at(-1)).toBe(env.env);
    expect(env.layout).toBe(layoutOf.mock.results.at(-1).value);
    const { layout } = env;
    const updates = sampling.updates.length;
    for (let i = 1; i <= 5; i++) await show({ doc: framed({ attached: i }) });
    for (let i = 1; i <= 5; i++) await show({ doc: framed({ lut: i / 10 }) });
    expect(env.layout).toBe(layout);
    expect(layouts.made).toEqual([]);
    // Nor is what is under its text asked for again.
    expect(sampling.updates.slice(updates)).toEqual([]);
    expect(sampling.updates.at(-1).board).toBe(SAMPLED);
  });

  it("is waited for by settle with what it did without, laid out on the side", async () => {
    layouts.asks = (laidWithEnv) => laidWithEnv.logoImage({ key: "canon" });
    await show({ doc: framed({ needs: { logos: [] } }), envRef, layoutOf });
    await later();
    hooks().hold("logos", 1000);
    let settled;
    env.settle().then((done) => { settled = done; });
    await later(10);
    expect(layouts.made.map(({ doc }) => doc)).toEqual([props.doc]);
    expect(settled).toBe(undefined);
    await later(990);
    for (let i = 0; i < 4; i++) await later(1);
    expect(settled).toBe(true);
  });
});

// A background made from the photo: the photo as it is seen is read before it is put on,
// so the frame's colours on it are there from its first frame.
describe("the photo read before a background made from it", () => {
  const ON_BLUR = { reads: { picture: false, photo: true } };
  let grade;
  const grading = () => {
    let go;
    const graded = new Promise((resolve) => { go = resolve; });
    grade = async (key) => {
      go();
      await show({ plain: { ...props.plain, ready: true, key } });
    };
    return { whenGraded: () => graded, plain: { ...props.plain, ready: false } };
  };

  it("by prepare, once the photo is under its LUT, before the logos are waited for", async () => {
    await show({ doc: docOf(), ...grading() });
    await later();
    let prepared;
    env.prepare(() => docOf([TEXT], { sampled: ON_BLUR })).then((given) => { prepared = given; });
    for (let i = 0; i < 4; i++) await later(1);
    expect([sampling.photos, prepared]).toEqual([[], undefined]);
    await grade("under the LUT");
    for (let i = 0; i < 4; i++) await later(1);
    expect(sampling.photos.map(([key]) => key)).toEqual(["under the LUT"]);
    expect(prepared).toMatchObject({ pictures: new Map() });
    expect(props.plain.draw).toHaveBeenCalled();
  });

  it("by prepare not for a frame on a background of its own", async () => {
    await show({ doc: docOf() });
    await later();
    let prepared;
    env.prepare(() => docOf([TEXT], { sampled: { reads: { picture: true, photo: false } } })).then((given) => { prepared = given; });
    for (let i = 0; i < 4; i++) await later(1);
    expect([sampling.photos, !!prepared]).toEqual([[], true]);
  });

  // Text over the photo's pixels is black or white by the artboard under it: read before
  // the template is put on, it has its colour from the first layout on.
  it.each([
    ["on a background of its own", { picture: true, photo: false }, []],
    ["on a background made from the photo", { picture: true, photo: true }, ["under the LUT"]],
  ])("by prepare, the artboard under a template's text %s, once the photo is under its LUT", async (_where, reads, photos) => {
    await show({ doc: docOf(), ...grading() });
    await later();
    const board = { reads, fill: { kind: "derived", mode: "blur" } };
    let prepared;
    env.prepare(() => docOf([TEXT], { sampled: board })).then((given) => { prepared = given; });
    for (let i = 0; i < 4; i++) await later(1);
    expect([sampling.pictures, prepared]).toEqual([[], undefined]);
    await grade("under the LUT");
    for (let i = 0; i < 4; i++) await later(1);
    expect(sampling.photos.map(([key]) => key)).toEqual(photos);
    expect(sampling.pictures.map(([given, key]) => [given, key])).toEqual([[board, "under the LUT"]]);
    expect(prepared).toMatchObject({ pictures: new Map() });
  });

  it("for a background, where something is laid out on it, once the photo is under its LUT", async () => {
    await show({ doc: docOf() });
    await later();
    expect(await env.readPhoto()).toBe(true);
    expect(sampling.photos).toEqual([]);
    await show({ doc: docOf([TEXT]), ...grading() });
    await later();
    let read;
    env.readPhoto().then((done) => { read = done; });
    for (let i = 0; i < 4; i++) await later(1);
    expect(read).toBe(undefined);
    await grade("under the LUT");
    for (let i = 0; i < 4; i++) await later(1);
    expect([read, sampling.photos.map(([key]) => key)]).toEqual([true, ["under the LUT"]]);
  });

  // R4's C6: how light the photo is where something is put on it (useFramePlacement), of a
  // read made then, whatever the board reads: a logo on a white board reads nothing else.
  it("for what is put on it: once it is under its LUT, read whatever the frame reads", async () => {
    await show({ doc: docOf([TEXT], { sampled: { reads: { picture: false, photo: false } } }), ...grading() });
    await later();
    let light;
    env.photoLight("geom").then((given) => { light = given; });
    for (let i = 0; i < 4; i++) await later(1);
    expect([light, sampling.photos]).toEqual([undefined, []]);
    await grade("under the LUT");
    for (let i = 0; i < 4; i++) await later(1);
    expect(sampling.photos.map(([key]) => key)).toEqual(["under the LUT", "under the LUT"]); // asked twice, read once
    expect(light("spot")).toEqual({ photoKey: "under the LUT", geom: "geom", spot: "spot" });
  });

  it("for what is put on it, also where nothing is laid out: a logo on the photo alone", async () => {
    await show({ doc: docOf(), ...grading() });
    await later();
    let light;
    env.photoLight("geom").then((given) => { light = given; });
    await grade("under the LUT");
    for (let i = 0; i < 4; i++) await later(1);
    expect(light("spot")).toEqual({ photoKey: "under the LUT", geom: "geom", spot: "spot" });
  });

  it("for what is put on it, nothing while the editor is closed or it is not wanted", async () => {
    await show({ open: false });
    expect(await env.photoLight("geom")).toBe(null);
    await show({ open: true, doc: docOf([TEXT]), ...grading() });
    await later();
    let wanted = true;
    let light;
    env.photoLight("geom", { isWanted: () => wanted }).then((given) => { light = given; });
    wanted = false;
    await grade("under the LUT");
    for (let i = 0; i < 4; i++) await later(1);
    expect([light, sampling.photos]).toEqual([null, []]);
  });

  it("for a background, not once it is not wanted", async () => {
    await show({ doc: docOf([TEXT]), ...grading() });
    await later();
    let wanted = true;
    let read;
    env.readPhoto({ isWanted: () => wanted }).then((done) => { read = done; });
    wanted = false;
    await grade("under the LUT");
    for (let i = 0; i < 4; i++) await later(1);
    expect([read, sampling.photos]).toEqual([false, []]);
  });
});

describe("settle", () => {
  it("waits for what the layout needs, laid out with, and for the pixels it reads", async () => {
    layouts.asks = (laidWith) => laidWith.logoImage({ key: "canon" });
    await show({ doc: docOf([TEXT], { sampled: { reads: { picture: true } } }) });
    await later();
    hooks().hold("logos", 1000);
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
    hooks().hold("logos", 1000);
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

describe("prepare", () => {
  const FRAMED = docOf([TEXT], { needs: { logos: [{ key: "canon" }] } });

  it("waits for the reads, rendered, and for what the document made of them needs, and gives its logos", async () => {
    layouts.asks = (laidWith) => laidWith.logoImage({ key: "canon" });
    await show();
    hooks().hold("logos", 1000);
    const made = vi.fn(() => FRAMED);
    let prepared;
    env.prepare(made).then((given) => { prepared = given; });
    // The reads, and a render of them, which comes as each act() ends.
    for (let i = 0; i < 4; i++) await later(1);
    // Of the photo's detail, with its camera's name in the app.
    expect(made).toHaveBeenCalledTimes(1);
    expect(made.mock.calls[0][0]).toMatchObject({ camera_model: "Canon EOS R5", camera_label: "R5" });
    await later(990);
    expect(prepared).toBe(undefined);
    await later(10);
    await later();
    expect(prepared.exif).toBe(made.mock.calls[0][0]);
    expect([...prepared.pictures.keys()]).toEqual(["logo canon"]);
    expect(prepared.pictures.get("logo canon")).toBe(env.resources.frame.get("logos", { key: "canon" }));
    // And what it was laid out with, that logo in it: a command that goes by the layout has the same.
    expect(layouts.made.every(({ env: laidWith }) => laidWith === prepared.env)).toBe(true);
    expect(prepared.env.logoImage({ key: "canon" })).toBe(prepared.pictures.get("logo canon"));
    // Laid out on the side: the edit's document is not, nor anything tried on.
    expect(env.doc).toBe(null);
    expect(layouts.made.every(({ doc }) => doc === FRAMED)).toBe(true);
  });

  it("is had once it is late, without what has not come, and is nothing once it is not wanted", async () => {
    layouts.asks = (laidWith) => laidWith.logoImage({ key: "canon" });
    await show();
    hooks().hold("logos", 1000);
    const ends = [];
    env.prepare(() => FRAMED, { limit: 500 }).then((given) => ends.push(["late", given && [...given.pictures.keys()]]));
    let wanted = true;
    env.prepare(() => FRAMED, { isWanted: () => wanted }).then((given) => ends.push(["wanted", given]));
    for (let i = 0; i < 4; i++) await later(1);
    await later(400);
    wanted = false;
    await later(200);
    expect(ends).toEqual([["late", []]]);
    await later(500);
    await later();
    expect(ends).toEqual([["late", []], ["wanted", null]]);
  });
});

// A drag in the colour picker asks for one logo after another.
describe("a logo in a colour the user chose", () => {
  const inColor = (color, { id = "wordmark", own = true } = {}) => ({ key: `canon:${id}:${color}`, brandId: "canon", variant: { id }, own });
  const image = (need) => env.env.logoImage(need)?.src ?? null;
  const logo = (color) => `logo canon:wordmark:${color}`;

  it("is drawn as it was until it has come", async () => {
    await show({ doc: docOf([TEXT]) });
    await later();
    expect(image(inColor("dark", { own: false }))).toBe(null);
    await later();
    expect(image(inColor("dark", { own: false }))).toBe(logo("dark"));
    hooks().hold("logos", 1000);
    expect([image(inColor("red")), image(inColor("blue"))]).toEqual([logo("dark"), logo("dark")]);
    await later(1000);
    expect([image(inColor("red")), image(inColor("blue"))]).toEqual([logo("red"), logo("blue")]);
    expect(image(inColor("green"))).toBe(logo("blue"));
  });

  it("is drawn as it was where it cannot be had, and nothing is laid out again for it", async () => {
    await show({ doc: docOf([TEXT]) });
    await later();
    await later();
    image(inColor("dark"));
    await later();
    expect(image(inColor("dark"))).toBe(logo("dark"));
    hooks().hold("logos", "fail");
    const { version } = env.env;
    image(inColor("blue"));
    for (let i = 0; i < 4; i++) await later(1);
    expect(image(inColor("blue"))).toBe(logo("dark"));
    expect(env.env.logoError(inColor("blue"))).toBeInstanceOf(Error);
    expect(env.env.logoError(inColor("dark"))).toBe(null);
    expect(env.env.version).toBe(version);
    // Settled, but not for who does not do without it.
    layouts.asks = ({ logoImage }) => logoImage(inColor("blue"));
    await show({ doc: docOf([TEXT, { ...TEXT, id: "t2" }]) });
    const ends = [];
    const errors = [];
    env.settle({ limit: 1000 }).then((end) => ends.push(end));
    env.settle({ limit: 1000, isLet: (error) => { errors.push(error); return false; } }).then((end) => ends.push(end));
    for (let i = 0; i < 4; i++) await later(1);
    expect([ends, errors]).toEqual([[true, false], [expect.any(Error)]]);
  });

  it("is none of another mark's, nor one before it where nobody chose, nor of the photo before", async () => {
    await show({ doc: docOf([TEXT]) });
    await later();
    image(inColor("red"));
    await later();
    expect(image(inColor("red"))).toBe(logo("red"));
    hooks().hold("logos", 1000);
    expect([image(inColor("white", { own: false })), image(inColor("red", { id: "symbol" }))]).toEqual([null, null]);
    await show({ item: { asset_id: "b" }, itemKey: "b" });
    await later();
    expect(image(inColor("blue"))).toBe(null);
  });
});

describe("logos read again", () => {
  // The brand given another logo: the frame asks for that one.
  const CHOSEN = { ...REGISTRY, registry: { byId: new Map(), chosen: "mine" } };
  const asksForTheChoice = (laidWith) => laidWith.logoImage({ key: laidWith.registry?.chosen ?? "canon" });
  async function choose(registry = CHOSEN) {
    reads.registry = registry;
    await act(async () => { [...reads.listeners].forEach((listener) => listener()); });
  }
  afterEach(() => { reads.registry = null; });

  it("are laid out with once the logo they draw is there, the one before until then; a save and a command wait for it", async () => {
    layouts.asks = asksForTheChoice;
    await show({ doc: docOf([TEXT]) });
    await later();
    expect(env.env.registry).toBe(REGISTRY.registry);
    hooks().hold("logos", 1000);
    await choose();
    await later();
    expect(env.resources.logos).toBe(CHOSEN);
    expect(env.env.registry).toBe(REGISTRY.registry);
    let settled;
    env.settle().then((done) => { settled = done; });
    const made = vi.fn(() => docOf([TEXT]));
    env.prepare(made);
    await later(990);
    expect([env.env.registry, settled, made.mock.calls.length]).toEqual([REGISTRY.registry, undefined, 0]);
    await later(10);
    for (let i = 0; i < 4; i++) await later(1);
    expect(env.env.registry).toBe(CHOSEN.registry);
    expect(env.resources.frame.get("logos", { key: "mine" })).toMatchObject({ src: "logo mine" });
    expect([settled, made.mock.calls.length]).toEqual([true, 1]);
  });

  it("are laid out with after as long as a save waits, however often the edit changes meanwhile", async () => {
    layouts.asks = asksForTheChoice;
    await show({ doc: docOf([TEXT]) });
    await later();
    hooks().hold("logos", 30_000);
    await choose();
    await later();
    for (let second = 1; second < 10; second++) {
      await later(1000);
      await show({ doc: docOf([{ ...TEXT, second }]) });
      expect(env.env.registry, `at ${second} s`).toBe(REGISTRY.registry);
    }
    await later(1000);
    for (let i = 0; i < 4; i++) await later(1);
    expect(env.env.registry).toBe(CHOSEN.registry);
  });

  it("are laid out with at once where nothing is, and once the logo failed", async () => {
    layouts.asks = asksForTheChoice;
    await show({ doc: docOf([TEXT]) });
    await later();
    await show({ doc: docOf() });
    hooks().hold("logos", 1000);
    await choose();
    await later();
    expect([env.resources.logos, env.env]).toEqual([CHOSEN, null]);
    await show({ doc: docOf([TEXT]) });
    expect(env.env.registry).toBe(CHOSEN.registry);
    await later(1000);

    const BROKEN = { ...REGISTRY, registry: { byId: new Map(), chosen: "broken" } };
    hooks().hold("logos", "fail");
    await choose(BROKEN);
    for (let i = 0; i < 4; i++) await later(1);
    expect(env.env.registry).toBe(BROKEN.registry);
    expect(env.resources.frame.get("logos", { key: "broken" })).toBe(null);
  });
});
