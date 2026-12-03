import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ has: vi.fn(), can: vi.fn(), computeDepth: vi.fn() }));
vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/effectHost")).hooks }));
vi.mock("../../../api", () => ({ default: api }));

import { effectHost } from "../../../testing/effectHost";
import { useDepthModel } from "./useDepthModel";
import { useSceneDepth } from "./useSceneDepth";

const BUNDLED = "bundled:DepthAnythingV2SmallF16.mlpackage:1";
const CUSTOM = "custom:4f2a";
const CHANGED = "The photo changed on disk.";
const S1 = { w: 6000, h: 4000 };

// What is on screen: a photo, the picture of it and what is known of that one.
const picture = (itemKey, name, s1 = S1) => ({ itemKey, sourcePath: `/photos/${name}`, rendition: { renditionKey: `key of ${name}`, s1 } });
const A = picture("a", "a.jpg");
const B = picture("b", "b.jpg");
const RAW = picture("raw", "raw_hd.jpg");
const NEUTRAL = picture("raw", "raw_neutral.jpg");

const settled = () => new Promise((resolve) => { setTimeout(resolve); });

// The main process: every question waits for the test. `ask` is the next one
// that has no answer, which has to be what the test expects.
let asked;
let images;
beforeEach(() => {
  asked = [];
  images = [];
  api.has.mockReset().mockReturnValue(true);
  api.can.mockReset().mockReturnValue(true);
  api.computeDepth.mockReset().mockImplementation((request) => new Promise((resolve, reject) => {
    asked.push({ ...request, resolve, reject });
  }));
  vi.stubGlobal("Image", class {
    set src(url) {
      this.url = url;
      images.push(this);
    }

    load() {
      Object.assign(this, { naturalWidth: 518, naturalHeight: 392 });
      this.onload();
    }
  });
  vi.stubGlobal("document", {
    createElement: () => {
      const canvas = { getContext: () => ({ drawImage: (image) => { canvas.url = image.url; } }) };
      return canvas;
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

const answerTo = (sourcePath, { outputPath = null, modelKey = BUNDLED, s1 = S1, ...rest } = {}) => ({
  outputPath, srcW: s1.w, srcH: s1.h, space: "S1", modelKey, renditionKey: `key of ${sourcePath.split("/").at(-1)}`, ...rest,
});

function nextAsk(kind) {
  const next = asked.shift();
  expect(next, `a question: ${kind}`).toBeTruthy();
  expect(next.checkOnly ? "lookup" : "inference").toBe(kind);
  return next;
}

async function answer(kind, patch = {}) {
  const question = nextAsk(kind);
  question.resolve(answerTo(question.sourcePath, patch));
  await settled();
  return question;
}

async function decode() {
  expect(images.length).toBe(1);
  images.shift().load();
  await settled();
}

const shown = (host) => host.result.field?.canvas.url ?? null;
const url = (name) => `media:///maps/${name}`;

describe.each([["", false], [" in StrictMode", true]])("useSceneDepth%s", (_, strict) => {
  const mount = (on = A) => effectHost(useSceneDepth, { open: true, photoChangedLabel: CHANGED, ...on }, { strict });
  // Open on a photo that has no cached map, in the model's words.
  async function opened(on = A, patch) {
    const host = mount(on);
    await answer("lookup", patch);
    expect(asked).toEqual([]);
    return host;
  }
  // Open on it with a field found in the cache.
  async function withField(on = A, map = "found.png", patch = {}) {
    const host = await opened(on, { outputPath: `/maps/${map}`, ...patch });
    await decode();
    expect(shown(host)).toBe(url(map));
    return host;
  }
  // The answers of one generation: which model it is, the map, its pixels.
  async function generated(map, { modelKey = BUNDLED, ...patch } = {}) {
    await answer("lookup", { modelKey });
    await answer("inference", { modelKey, outputPath: `/maps/${map}`, ...patch });
    await decode();
  }

  it("has the field of a photo worked out before, and asks for no inference", async () => {
    const host = mount();
    expect(host.result).toMatchObject({ field: null, generating: false, error: null, modelKey: null });
    const { sourcePath } = await answer("lookup", { outputPath: "/maps/a.png" });
    expect(sourcePath).toBe("/photos/a.jpg");
    expect(host.result.generating).toBe(false);
    await decode();
    expect(host.result.field).toEqual({
      canvas: expect.objectContaining({ width: 518, height: 392, url: url("a.png") }),
      fw: 518, fh: 392, srcW: 6000, srcH: 4000, renditionKey: "key of a.jpg", modelKey: BUNDLED,
    });
    expect(host.result.modelKey).toBe(BUNDLED);
    expect(asked).toEqual([]);
    // The same object from render to render: the masks are kept by it.
    const { field } = host.result;
    expect(host.render().field).toBe(field);
  });

  it("works a field out when asked, and says so meanwhile", async () => {
    const host = await opened();
    void host.result.compute();
    await answer("lookup");
    expect(host.result).toMatchObject({ field: null, generating: true, error: null });
    const { force, sourcePath } = await answer("inference", { outputPath: "/maps/a.png" });
    expect({ force, sourcePath }).toEqual({ force: false, sourcePath: "/photos/a.jpg" });
    expect(host.result.generating).toBe(true); // its pixels are not there yet
    await decode();
    expect(shown(host)).toBe(url("a.png"));
    expect(host.result.generating).toBe(false);
  });

  it("works it out once for two clicks", async () => {
    const host = await opened();
    void host.result.compute();
    void host.result.compute();
    await answer("lookup");
    await answer("lookup");
    await answer("inference", { outputPath: "/maps/a.png" });
    expect(asked).toEqual([]);
    await decode();
    expect(shown(host)).toBe(url("a.png"));
  });

  it("never shows a field on another photo: an inference that ends on the next one is the first one's", async () => {
    const host = await opened(A);
    void host.result.compute();
    await answer("lookup");
    const slow = nextAsk("inference");
    expect(host.result.generating).toBe(true);

    host.render(B);
    expect(host.result).toMatchObject({ field: null, generating: false, error: null });
    await answer("lookup");
    slow.resolve(answerTo(A.sourcePath, { outputPath: "/maps/a.png" }));
    await settled();
    await decode();
    expect(host.result).toMatchObject({ field: null, generating: false, error: null });

    // Back on the first, it is there.
    host.render(A);
    expect(shown(host)).toBe(url("a.png"));
  });

  it("never shows an error on another photo", async () => {
    const host = await opened(A);
    void host.result.compute();
    await answer("lookup");
    const slow = nextAsk("inference");
    host.render(B);
    await answer("lookup");
    slow.reject(new Error("exit 1"));
    await settled();
    expect(host.result.error).toBe(null);
    host.render(A);
    expect(host.result).toMatchObject({ error: "exit 1", generating: false, field: null });
    // Asked for again, the error goes.
    void host.result.compute();
    await answer("lookup"); // the one of coming back
    await answer("lookup");
    expect(host.result).toMatchObject({ error: null, generating: true });
  });

  it("never shows a field on another photo: nor a cached one still being decoded when the next opens", async () => {
    const host = mount(A);
    await answer("lookup", { outputPath: "/maps/a.png" });
    host.render(B);
    await answer("lookup");
    await decode();
    expect(shown(host)).toBe(null);
    host.render(A);
    expect(shown(host)).toBe(url("a.png"));
  });

  it("asks about the other picture of a RAW that takes the first one's place, and has its field", async () => {
    const host = await withField(RAW, "preview.png");
    const seen = [];
    host.render(NEUTRAL);
    seen.push(shown(host));
    await answer("lookup", { outputPath: "/maps/neutral.png" });
    seen.push(shown(host));
    await decode();
    seen.push(shown(host));
    // At no time without one.
    expect(seen).toEqual([url("preview.png"), url("preview.png"), url("neutral.png")]);
  });

  it("goes on with the first picture's where the other has none, if it is the same part of the photo", async () => {
    const host = await withField(RAW, "preview.png");
    host.render(NEUTRAL);
    await answer("lookup");
    expect(shown(host)).toBe(url("preview.png"));

    // The camera's JPEG was 3:2, the render is all of a 4:3 sensor.
    const other = await withField(RAW, "preview.png");
    other.render(picture("raw", "raw_neutral.jpg", { w: 8000, h: 6000 }));
    await answer("lookup");
    expect(shown(other)).toBe(null);
  });

  it("takes an inference of the picture before the swap, which ended after it", async () => {
    const host = await opened(RAW);
    void host.result.compute();
    await answer("lookup");
    const slow = nextAsk("inference");
    host.render(NEUTRAL);
    await answer("lookup");
    expect(shown(host)).toBe(null);
    slow.resolve(answerTo(RAW.sourcePath, { outputPath: "/maps/preview.png" }));
    await settled();
    await decode();
    expect(shown(host)).toBe(url("preview.png"));
    expect(host.result.generating).toBe(false);
  });

  it("keeps what there is while it is worked out again, and if that fails", async () => {
    const host = await withField();
    void host.result.compute({ force: true });
    await answer("lookup", { outputPath: "/maps/found.png" });
    expect(host.result.generating).toBe(true);
    expect(shown(host)).toBe(url("found.png"));
    expect(images).toEqual([]); // the cached one is not loaded again for it
    const again = nextAsk("inference");
    expect(again.force).toBe(true);
    again.reject(new Error("exit 1"));
    await settled();
    expect(shown(host)).toBe(url("found.png"));
    expect(host.result).toMatchObject({ generating: false, error: "exit 1" });

    void host.result.compute({ force: true });
    await generated("again.png");
    expect(shown(host)).toBe(url("again.png"));
    expect(host.result.error).toBe(null);
  });

  it("changes to another model's field when there is one, and keeps the old one if it never comes", async () => {
    const host = await withField();
    // The main process has another model from here on.
    void host.result.compute({ force: true });
    await answer("lookup", { modelKey: CUSTOM });
    expect(host.result).toMatchObject({ generating: true, modelKey: CUSTOM });
    expect(shown(host)).toBe(url("found.png"));
    nextAsk("inference").reject(new Error("not a depth model"));
    await settled();
    expect(host.result).toMatchObject({ generating: false, error: "not a depth model" });
    expect(shown(host)).toBe(url("found.png"));

    void host.result.compute({ force: true });
    await generated("custom.png", { modelKey: CUSTOM });
    expect(shown(host)).toBe(url("custom.png"));
    expect(host.result.field.modelKey).toBe(CUSTOM);
    // And back.
    void host.result.compute({ force: true });
    await generated("bundled.png");
    expect(shown(host)).toBe(url("bundled.png"));
  });

  it("goes by the main process's word where a custom model was swapped between its two answers", async () => {
    const host = await opened(A, { modelKey: "custom:before" });
    void host.result.compute();
    await answer("lookup", { modelKey: "custom:before" });
    await answer("inference", { modelKey: "custom:after", outputPath: "/maps/after.png" });
    await decode();
    expect(shown(host)).toBe(url("after.png"));
    expect(host.result).toMatchObject({ modelKey: "custom:after", generating: false, error: null });
    // Nothing of it under the one before: a picture with that model has none.
    void host.result.compute();
    await answer("lookup", { modelKey: "custom:before" });
    expect(host.result.generating).toBe(true);
  });

  it("does not let an older answer take the model back", async () => {
    const host = await opened();
    host.render(B);
    const late = nextAsk("lookup"); // of the model in use then
    host.render(A);
    await answer("lookup", { modelKey: CUSTOM });
    late.resolve(answerTo(B.sourcePath, { modelKey: BUNDLED }));
    await settled();
    expect(host.result.modelKey).toBe(CUSTOM);
  });

  it("stays without one once it is cleared, for whichever picture of the photo, until one is made", async () => {
    const host = await withField(RAW, "preview.png");
    host.result.clear();
    expect(shown(host)).toBe(null);
    host.render(NEUTRAL);
    await answer("lookup", { outputPath: "/maps/neutral.png" });
    await decode();
    expect(shown(host)).toBe(null);

    // Generated again: what is in memory already is not worked out twice.
    void host.result.compute();
    await answer("lookup", { outputPath: "/maps/neutral.png" });
    expect(asked).toEqual([]);
    expect(shown(host)).toBe(url("neutral.png"));
  });

  it("does not come back by itself on another photo's account, nor when cleared while it is worked out", async () => {
    const host = await withField();
    host.result.clear();
    host.render(B);
    await answer("lookup", { outputPath: "/maps/b.png" });
    await decode();
    expect(shown(host)).toBe(url("b.png")); // it was A that was cleared
    host.result.clear();

    void host.result.compute({ force: true });
    await answer("lookup");
    host.result.clear();
    await answer("inference", { outputPath: "/maps/b2.png" });
    await decode();
    expect(shown(host)).toBe(null);
    void host.result.compute();
    await answer("lookup");
    expect(shown(host)).toBe(url("b2.png"));
  });

  it("stays cleared when making one fails", async () => {
    const host = await withField();
    host.result.clear();
    void host.result.compute({ force: true });
    await answer("lookup");
    nextAsk("inference").reject(new Error("exit 1"));
    await settled();
    expect(shown(host)).toBe(null);
    expect(host.result.error).toBe("exit 1");
    host.result.clearAll();
    expect(host.result.error).toBe(null);
  });

  it("has all of it anew when the editor opens again", async () => {
    const host = await withField();
    host.result.clear();
    void host.result.compute({ force: true });
    await answer("lookup");
    const slow = nextAsk("inference");
    host.render({ open: false });
    expect(host.result.field).toBe(null);
    host.render({ open: true });
    expect(host.result).toMatchObject({ field: null, generating: false });
    // What was running when it closed is dropped.
    slow.resolve(answerTo(A.sourcePath, { outputPath: "/maps/late.png" }));
    await settled();
    await decode();
    expect(shown(host)).toBe(null);
    await answer("lookup", { outputPath: "/maps/found.png" });
    await decode();
    expect(shown(host)).toBe(url("found.png"));
  });

  it("starts no inference for an editor that closed while it was asked which model", async () => {
    const host = await opened();
    void host.result.compute();
    const question = nextAsk("lookup");
    host.render({ open: false });
    question.resolve(answerTo(A.sourcePath));
    await settled();
    expect(asked).toEqual([]);
  });

  it("is not a field of the file that is in the photo's place now: says so instead", async () => {
    const host = mount();
    await answer("lookup", { renditionKey: "key of another", outputPath: "/maps/other.png" });
    expect(images).toEqual([]);
    expect(host.result).toMatchObject({ field: null, error: null }); // nobody asked

    void host.result.compute();
    await answer("lookup", { renditionKey: "key of another" });
    expect(asked).toEqual([]); // and not worked out either
    expect(host.result).toMatchObject({ field: null, error: CHANGED, generating: false });

    // Put in its place while it was worked out.
    void host.result.compute();
    await answer("lookup");
    await answer("inference", { renditionKey: "key of another", outputPath: "/maps/other.png" });
    expect(images).toEqual([]);
    expect(host.result).toMatchObject({ field: null, error: CHANGED });
  });

  it("works where the main process names neither the picture nor the model (the demo)", async () => {
    api.computeDepth.mockImplementation(async ({ checkOnly }) => (checkOnly ? null : { outputPath: "blob:map", cached: false }));
    const host = mount({ ...A, rendition: { renditionKey: "path:/photos/a.jpg", s1: null } });
    await settled();
    void host.result.compute();
    await settled();
    expect(host.result.generating).toBe(true);
    await decode();
    expect(shown(host)).toBe("blob:map");
    expect(host.result).toMatchObject({ generating: false, modelKey: null });
  });

  it("says what the main process does of a picture it cannot make one of", async () => {
    const host = mount();
    nextAsk("lookup").resolve(null);
    await settled();
    void host.result.compute();
    nextAsk("lookup").resolve(null);
    await settled();
    nextAsk("inference").reject(new Error("Not a picture the editor can show"));
    await settled();
    expect(host.result).toMatchObject({ field: null, generating: false, error: "Not a picture the editor can show" });
  });

  it("asks nothing while the picture is not known, the editor is closed, or there is no depth engine", async () => {
    const host = mount({ ...A, rendition: null });
    await host.result.compute();
    host.render({ ...A, open: false });
    await host.result.compute();
    api.can.mockReturnValue(false);
    host.render({ open: true });
    await host.result.compute();
    expect(asked).toEqual([]);
    expect(host.result).toMatchObject({ field: null, error: "Depth API unavailable." });
    host.result.setError(null);
    expect(host.result.error).toBe(null);
  });

  it("shows a field out of a file the same way, before the picture is known or after", async () => {
    const host = mount({ ...A, rendition: null });
    void host.result.adoptField("data:early");
    await decode();
    expect(shown(host)).toBe("data:early");
    host.render(A);
    await answer("lookup");
    expect(shown(host)).toBe("data:early");
    host.result.clear();
    void host.result.adoptField("data:later");
    await decode();
    expect(shown(host)).toBe("data:later");
    host.render(B);
    expect(shown(host)).toBe(null);
  });

  it("keeps an error of the model's picker on its photo", async () => {
    const host = await opened();
    host.result.setError("Path not found");
    expect(host.result.error).toBe("Path not found");
    host.render(B);
    expect(host.result.error).toBe(null);
    host.render(A);
    expect(host.result.error).toBe(null);
  });

  it("keeps the softness and whether the map is shown from one photo to the next", async () => {
    const host = await opened();
    host.result.setFeather(0.2);
    host.result.setMapVisible(true);
    host.render(B);
    expect(host.result).toMatchObject({ feather: 0.2, mapVisible: true });
  });

  it("a picked model works on the photo there is when its dialog closes", async () => {
    let choose;
    const picked = { path: "/models/x.mlpackage", name: "x.mlpackage", isCustom: true };
    Object.assign(api, {
      getDepthModel: async () => ({ name: "bundled" }),
      pickDepthModel: () => new Promise((resolve) => { choose = resolve; }),
    });
    const host = await opened(A);
    const model = effectHost(useDepthModel, { onComputeDepth: host.result.compute, onError: host.result.setError }, { strict });
    void model.result.pickDepthModel();
    host.render(B);
    await answer("lookup");
    choose(picked);
    await settled();
    expect(model.result.depthModel).toBe(picked);
    const { sourcePath } = await answer("lookup", { modelKey: CUSTOM });
    expect(sourcePath).toBe(B.sourcePath);
    expect(await answer("inference", { modelKey: CUSTOM, outputPath: "/maps/b.png" })).toMatchObject({ sourcePath: B.sourcePath, force: true });
    await decode();
    expect(shown(host)).toBe(url("b.png"));
  });

  it("changes nothing after it is gone", async () => {
    const host = await opened();
    void host.result.compute();
    host.unmount();
    const { renders } = host;
    nextAsk("lookup").resolve(answerTo(A.sourcePath));
    await settled();
    expect(asked).toEqual([]);
    expect(host.renders).toBe(renders);
  });
});
