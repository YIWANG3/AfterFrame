import { beforeEach, describe, expect, it } from "vitest";
import { createDerivedStore } from "../derived/derivedStore";
import {
  depthFieldOf, depthLastKey, depthStatus, depthStoreKey, isAnswerFor, pickDepthField, sameShape,
} from "./sceneDepthModel";

const MODEL = "bundled:DepthAnythingV2SmallF16.mlpackage:1";
const OTHER_MODEL = "custom:4f2a";
const S1 = { w: 6000, h: 4000 };

// A field worked out from a picture of `size` by a model.
const fieldOf = (renditionKey, { modelKey = MODEL, size = S1 } = {}) => (
  depthFieldOf({ width: 518, height: 392 }, { renditionKey, modelKey, srcW: size.w, srcH: size.h })
);

describe("sameShape", () => {
  it("goes by the ratio, at any resolution", () => {
    expect(sameShape(S1, { w: 2200, h: 1467 })).toBe(true); // a preview, rounded
    expect(sameShape(S1, { w: 4000, h: 6000 })).toBe(false);
    expect(sameShape(S1, { w: 6000, h: 3376 })).toBe(false); // 16:9 in the camera
  });

  it("lets half a percent through, either way", () => {
    for (const [w, same] of [[6029, true], [6031, false], [5971, true], [5969, false]]) {
      expect(sameShape({ w, h: 4000 }, S1), String(w)).toBe(same);
    }
  });

  it("takes a size that is not known for the same", () => {
    for (const unknown of [null, undefined, {}, { w: null, h: null }, { w: 0, h: 0 }]) {
      expect(sameShape(unknown, S1)).toBe(true);
      expect(sameShape(S1, unknown)).toBe(true);
    }
  });
});

describe("depthFieldOf", () => {
  it("carries what the main process said it was worked out from", () => {
    const canvas = { width: 518, height: 392 };
    expect(depthFieldOf(canvas, { outputPath: "/x.png", srcW: 6000, srcH: 4000, renditionKey: "r", modelKey: MODEL })).toEqual({
      canvas, fw: 518, fh: 392, srcW: 6000, srcH: 4000, renditionKey: "r", modelKey: MODEL,
    });
  });

  it("knows nothing of one loaded from a file", () => {
    const canvas = { width: 64, height: 64 };
    expect(depthFieldOf(canvas)).toEqual({ canvas, fw: 64, fh: 64, srcW: null, srcH: null, renditionKey: null, modelKey: null });
  });
});

describe("the keys", () => {
  it("are one per picture and model, and one per stay on a photo and version of it", () => {
    const keys = [
      depthStoreKey({ renditionKey: "r", modelKey: MODEL }), depthStoreKey({ renditionKey: "r2", modelKey: MODEL }),
      depthStoreKey({ renditionKey: "r", modelKey: OTHER_MODEL }), depthLastKey(1, "s1"), depthLastKey(2, "s1"), depthLastKey(1, "s2"),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("pickDepthField", () => {
  let store;
  beforeEach(() => { store = createDerivedStore(); });
  const pick = (on) => pickDepthField({ get: store.get, visit: "photo A", sid: "s1", renditionKey: "a", modelKey: MODEL, s1: S1, ...on });
  const put = (field) => store.put(depthStoreKey(field), field);
  const showed = (visit, field, sid = "s1") => store.put(depthLastKey(visit, sid), field);

  it("is the field of the picture on screen by the model in use", () => {
    expect(pick()).toBe(null);
    const field = fieldOf("a");
    put(field);
    put(fieldOf("a", { modelKey: OTHER_MODEL }));
    put(fieldOf("b"));
    showed("photo A", fieldOf("a", { modelKey: OTHER_MODEL }));
    expect(pick()).toBe(field);
  });

  it("is nothing under half a key", () => {
    for (const half of [{ modelKey: null }, { renditionKey: null }]) {
      put(fieldOf(half.renditionKey === null ? null : "a", half));
      expect(pick(half)).toBe(null);
    }
  });

  it("is never another photo's, however late that one's inference ends", async () => {
    let end;
    const slow = store.ensure(depthStoreKey({ renditionKey: "a", modelKey: MODEL }), () => new Promise((resolve) => { end = resolve; }));
    const onB = { visit: "photo B", renditionKey: "b" };
    expect(pick(onB)).toBe(null);
    const field = fieldOf("a");
    end(field);
    await slow;
    showed("photo A", field);
    expect(pick(onB)).toBe(null);
    expect(depthStatus(store.get(depthStoreKey({ renditionKey: "b", modelKey: MODEL })))).toEqual({ generating: false, error: null });
    expect(pick()).toBe(field); // back on A
  });

  it("goes on with the photo's own while another picture of it is looked up, so no frame is without it", async () => {
    const before = fieldOf("a");
    put(before);
    showed("photo A", before);
    const neutral = { renditionKey: "a neutral" };
    expect(pick(neutral)).toBe(before); // not asked yet
    expect(pick({ ...neutral, s1: null, modelKey: null })).toBe(before); // nor its size known
    const hit = fieldOf("a neutral");
    put(hit);
    expect(pick(neutral)).toBe(hit); // it had one of its own (F25)
    expect(pick()).toBe(before); // and back
  });

  it("goes on with it when the other picture has none, if it is the same part of the photo", () => {
    showed("photo A", fieldOf("a", { size: { w: 2000, h: 1333 } }));
    expect(pick({ renditionKey: "a neutral", s1: { w: 11648, h: 7768 } })).not.toBe(null);
    // The camera's JPEG was 16:9, the render is the whole sensor.
    expect(pick({ renditionKey: "a neutral", s1: { w: 6000, h: 5000 } })).toBe(null);
    expect(pick({ renditionKey: "a neutral", s1: { w: 7768, h: 11648 } })).toBe(null);
  });

  it("is never another version's of the photo, though that has its shape", () => {
    const [original, repaint] = [fieldOf("a"), fieldOf("a repaint")];
    showed("photo A", original);
    const onRepaint = { sid: "s2", renditionKey: "a repaint" };
    expect(pick(onRepaint)).toBe(null);
    showed("photo A", repaint, "s2");
    expect([pick(onRepaint), pick()]).toEqual([repaint, original]);
  });

  it("takes an inference of the picture before the swap, which ended after it", async () => {
    let end;
    const key = depthStoreKey({ renditionKey: "a", modelKey: MODEL });
    const slow = store.ensure(key, () => new Promise((resolve) => { end = resolve; }));
    const neutral = { renditionKey: "a neutral" };
    expect(pick(neutral)).toBe(null);
    const field = fieldOf("a");
    end(field);
    await slow;
    showed("photo A", field); // whoever worked it out knows whose photo it is
    expect(pick(neutral)).toBe(field);
  });

  it("keeps the one there is while another model works, and if it fails", async () => {
    const before = fieldOf("a");
    put(before);
    showed("photo A", before);
    const key = depthStoreKey({ renditionKey: "a", modelKey: OTHER_MODEL });
    let fail;
    const work = store.ensure(key, () => new Promise((_, reject) => { fail = reject; }));
    expect(pick({ modelKey: OTHER_MODEL })).toBe(before);
    expect(depthStatus(store.get(key))).toEqual({ generating: true, error: null });
    fail(new Error("not a depth model"));
    await expect(work).rejects.toThrow();
    expect(pick({ modelKey: OTHER_MODEL })).toBe(before);
    expect(depthStatus(store.get(key))).toEqual({ generating: false, error: "not a depth model" });
    const after = fieldOf("a", { modelKey: OTHER_MODEL });
    await store.ensure(key, async () => after);
    expect(pick({ modelKey: OTHER_MODEL })).toBe(after);
    expect(depthStatus(store.get(key))).toEqual({ generating: false, error: null });
  });

  it("keeps it while it is worked out again", async () => {
    const before = fieldOf("a");
    put(before);
    const key = depthStoreKey(before);
    let end;
    const work = store.ensure(key, () => new Promise((resolve) => { end = resolve; }), { force: true });
    expect(pick()).toBe(before);
    const after = fieldOf("a");
    end(after);
    await work;
    expect(pick()).toBe(after);
  });

  it("is none once cleared, for whichever picture of the photo, until one is made again", () => {
    const field = fieldOf("a");
    put(field);
    put(fieldOf("a neutral"));
    showed("photo A", field);
    for (const renditionKey of ["a", "a neutral", "a third"]) expect(pick({ renditionKey, dismissed: true })).toBe(null);
    expect(pick({ dismissed: false })).toBe(field);
  });

  it("is none with no photo open", () => {
    showed(null, fieldOf("a"));
    showed(undefined, fieldOf("a"));
    put(fieldOf("a"));
    expect(pick({ visit: null })).toBe(null);
    expect(pick({ visit: undefined })).toBe(null);
  });

  it("is none after the editor closed, whatever is still running", async () => {
    const field = fieldOf("a");
    put(field);
    showed("photo A", field);
    let end;
    const work = store.ensure(depthStoreKey({ renditionKey: "a", modelKey: OTHER_MODEL }), () => new Promise((resolve) => { end = resolve; }));
    store.clear();
    end(fieldOf("a", { modelKey: OTHER_MODEL }));
    await work;
    expect(pick()).toBe(null);
    expect(pick({ modelKey: OTHER_MODEL })).toBe(null);
  });

  it("shows a field loaded from a file, whose photo's shape is not known", () => {
    const test = depthFieldOf({ width: 64, height: 64 });
    showed("photo A", test);
    expect(pick()).toBe(test);
    expect(pick({ s1: { w: 4000, h: 6000 } })).toBe(test);
  });
});

describe("depthStatus", () => {
  it("says nothing of a key nobody asked for", () => {
    expect(depthStatus(createDerivedStore().get("x"))).toEqual({ generating: false, error: null });
  });

  it("has words for an error that is no Error", async () => {
    const store = createDerivedStore();
    await store.ensure("x", () => Promise.reject("exit 1")).catch(() => {});
    expect(depthStatus(store.get("x")).error).toBe("exit 1");
  });
});

describe("isAnswerFor", () => {
  it("goes by the picture's key: a file replaced while it is edited has another", () => {
    expect(isAnswerFor({ renditionKey: "r" }, "r")).toBe(true);
    expect(isAnswerFor({ renditionKey: "r2" }, "r")).toBe(false);
    // Nobody could describe it when it was opened, and now somebody can.
    expect(isAnswerFor({ renditionKey: "r2" }, "path:/photos/a.jpg")).toBe(false);
  });

  it("takes one that does not say", () => {
    expect(isAnswerFor({ outputPath: "/x.png" }, "r")).toBe(true);
    expect(isAnswerFor(null, "r")).toBe(true);
  });
});
