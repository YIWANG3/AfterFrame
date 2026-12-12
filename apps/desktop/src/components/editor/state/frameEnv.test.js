import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The layout: what it was laid out with (`made`), and what a document says it needs.
const layouts = vi.hoisted(() => ({ made: [] }));
vi.mock("../doc/layout", () => ({
  resolveArtboard: (doc, env) => {
    // What the layout asks for, as it asks: a logo there, its picture.
    for (const need of doc.needs?.logos ?? []) env.logoImage(need);
    layouts.made.push({ doc, env, light: env.marginLight() });
    return { size: { w: 1.5, h: 1 } };
  },
  needsResources: (doc) => ({ logos: [], fonts: [], stickers: [], mockups: [], ...doc.needs }),
}));
vi.mock("../doc/frameColors", () => ({ withColors: (doc, layout) => ({ ...layout, colors: {} }) }));
vi.mock("../doc/sampledBoard", () => ({ sampledBoard: (doc) => doc.sampled ?? null }));
// The pixels: read once asked for, and not again (as sampleBase's are, by their key), a
// light margin from then on.
const sampling = vi.hoisted(() => ({ photos: [], pictures: [], light: null, hold: null }));
vi.mock("../render/sampleBase", () => ({
  createSampleBase: ({ onChange }) => ({
    readPhoto: async ({ photoKey, cut }) => {
      if (sampling.hold) await sampling.hold;
      if (sampling.photos.some(([key]) => key === photoKey)) return;
      sampling.photos.push([photoKey, cut()]);
      sampling.light = 0.8;
      onChange();
    },
    readPicture: async ({ board, photoKey, cut }) => {
      if (sampling.pictures.some(([read]) => read === board)) return;
      sampling.pictures.push([board, photoKey, cut()]);
      onChange();
    },
    sampleBase: () => null,
    marginLight: () => sampling.light,
  }),
}));
vi.mock("./useFrameResources", () => ({ cameraLabel: () => "Canon" }));
vi.mock("./frameLoaders", () => ({ frameLoaders: () => ({}) }));
vi.mock("../render/brandLogos", () => ({ labelledExif: (exif, logos) => (logos ? { ...exif, camera_label: "R5" } : exif) }));
vi.mock("../render/frameGlyphs", () => ({ fontHasGlyph: () => true }));
vi.mock("../textState", () => ({ measureTextWidthDOM: () => 10 }));
vi.mock("../fontFaces", () => ({ fontLoaded: () => true }));

const { SETTLE_LIMIT_MS, envFor } = await import("./frameEnv");
const { createFrameResources } = await import("../doc/frameResources");

const LOGO = { key: "canon/wordmark/#ffffff" };
const FONT = { type: "text", text: "R5", fontFamily: "Outfit", fontWeight: 500 };
const REGISTRY = { registry: { byId: new Map() } };
const EXIF = { camera_model: "Canon EOS R5", make: "Canon" };
const CUT = { width: 3, height: 2 };

// What is asked of the loaders, each settled when the test says.
function loaders() {
  const asked = [];
  const loader = (kind) => (item) => new Promise((resolve, reject) => { asked.push({ kind, item, resolve, reject }); });
  return { asked, load: { logos: loader("logos"), fonts: loader("fonts"), stickers: loader("stickers"), mockups: loader("mockups") } };
}

const open = (load) => envFor({
  sid: "s1", source: { naturalWidth: 6000, naturalHeight: 4000 }, cut: () => CUT, photoKey: "/photo.jpg",
  exif: EXIF, profile: { author: "Y" }, logos: REGISTRY, load,
});

const promises = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); };

beforeEach(() => {
  layouts.made = [];
  Object.assign(sampling, { photos: [], pictures: [], light: null, hold: null });
});
afterEach(() => vi.useRealTimers());

describe("envFor", () => {
  // What the agent's apply_frame, the template thumbnails (frameThumbnails.js) and the
  // site's film frames (site/scripts/film/frames.cjs, run by nobody's test) take of it:
  // R4 draws plans in two halves, and this stays as it is.
  it("gives the photo's labelled EXIF, its env as it is now, the pictures laid out with and settle()", () => {
    const made = open(loaders().load);
    expect(Object.keys(made).sort()).toEqual(["env", "exif", "pictures", "settle"]);
    expect(Object.getOwnPropertyDescriptor(made, "env").get).toBeTypeOf("function");
    expect(made.pictures).toBeInstanceOf(Map);
    expect(made.settle).toBeTypeOf("function");
    expect(made.env).toBe(made.env);
    expect(made.env.renditions).toEqual({ s1: { w: 6000, h: 4000 } });
  });

  it("lays a photo's document out with the photo's parts, at once where it needs nothing", async () => {
    const made = open(loaders().load);
    const layout = await made.settle({ name: "bare" });
    expect(layout).toEqual({ size: { w: 1.5, h: 1 }, colors: {} });
    expect(made.exif).toEqual({ ...EXIF, camera_label: "R5" });
    expect(made.env).toMatchObject({
      exif: { s1: { ...EXIF, camera_label: "R5" } },
      profile: { author: "Y" },
      registry: REGISTRY.registry,
      label: { s1: "Canon" },
      renditions: { s1: { w: 6000, h: 4000 } },
    });
    expect(Object.isFrozen(made.env)).toBe(true);
  });

  it("waits for what the document is drawn with, and gives the logos it drew by their src", async () => {
    const { asked, load } = loaders();
    const made = open(load);
    let layout = null;
    made.settle({ needs: { logos: [LOGO], fonts: [FONT] } }).then((laid) => { layout = laid; });
    await promises();
    expect(asked.map(({ kind, item }) => [kind, item])).toEqual([["logos", LOGO], ["fonts", FONT]]);
    const logo = { src: "data:logo", naturalWidth: 30, naturalHeight: 10 };
    asked[0].resolve(logo);
    await promises();
    expect(layout).toBe(null);
    // A font that failed to load is as settled as one that did.
    asked[1].reject(new Error("no such font"));
    await promises();
    expect(layout).toMatchObject({ colors: {} });
    expect(made.env.logoImage(LOGO)).toBe(logo);
    expect([...made.pictures]).toEqual([["data:logo", logo]]);
  });

  it("reads the pixels its colours are of, and lays it out with them", async () => {
    const made = open(loaders().load);
    const board = { reads: { photo: true, picture: true } };
    await made.settle({ sampled: board });
    expect(sampling.photos).toEqual([["/photo.jpg", CUT]]);
    expect(sampling.pictures).toEqual([[board, "/photo.jpg", CUT]]);
    expect(layouts.made.at(-1).light).toBe(0.8);
    expect(made.env.marginLight()).toBe(0.8);
  });

  it("has what an env before it loaded, given its resources: nothing is asked again", async () => {
    const { asked, load } = loaders();
    const resources = createFrameResources({ load });
    const env = (photoKey) => envFor({
      sid: "s1", source: CUT, cut: () => CUT, photoKey, exif: EXIF, logos: REGISTRY, resources,
    });
    const first = env("small 1");
    const settled = first.settle({ needs: { logos: [LOGO] } });
    await promises();
    const logo = { src: "data:logo", naturalWidth: 30, naturalHeight: 10 };
    asked[0].resolve(logo);
    await settled;
    const second = env("small 2");
    await second.settle({ needs: { logos: [LOGO] } });
    expect(asked).toHaveLength(1);
    expect(second.env.logoImage(LOGO)).toBe(logo);
    expect([...second.pictures]).toEqual([["data:logo", logo]]);
  });

  it("gives up after 10 s, saying what had not come", async () => {
    vi.useFakeTimers();
    const { load } = loaders();
    const made = open(load);
    let error = null;
    made.settle({ needs: { logos: [LOGO], fonts: [FONT], mockups: ["hasselblad-907x"] } }).catch((thrown) => { error = thrown; });
    await vi.advanceTimersByTimeAsync(SETTLE_LIMIT_MS - 1);
    expect(error).toBe(null);
    await vi.advanceTimersByTimeAsync(1);
    expect(error?.message).toBe(
      "The frame was not ready after 10 s: logo canon/wordmark/#ffffff, font Outfit 500, camera hasselblad-907x had not loaded. Nothing was saved.",
    );
  });

  it("gives up after 10 s on the pixels too", async () => {
    vi.useFakeTimers();
    sampling.hold = new Promise(() => {});
    const made = open(loaders().load);
    let error = null;
    made.settle({ sampled: { reads: { photo: true, picture: false } } }).catch((thrown) => { error = thrown; });
    await vi.advanceTimersByTimeAsync(SETTLE_LIMIT_MS);
    expect(error?.message).toMatch(/not ready after 10 s: the photo's pixels had not loaded/);
  });
});
