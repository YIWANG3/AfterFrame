import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ has: vi.fn(), can: vi.fn(), computeDepth: vi.fn() }));
vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/effectHost")).hooks }));
vi.mock("../../../api", () => ({ default: api }));

import { useEffect, useState } from "react";
import { effectHost } from "../../../testing/effectHost";
import { graphicsBack, watchGraphics } from "../../../graphicsLoss";
import { testHooksInPlace } from "../../../testing/testHooksInPlace";
import { askRendition } from "./loadPicture";
import { useDepthModel } from "./useDepthModel";
import { useSceneDepth } from "./useSceneDepth";
import { adoptDepthField } from "./testing/adoptDepthField";

testHooksInPlace();

const BUNDLED = "bundled:DepthAnythingV2SmallF16.mlpackage:1";
const CUSTOM = "custom:4f2a";
const CHANGED = "The photo changed on disk.";
const S1 = { w: 6000, h: 4000 };

// What is on screen: a photo, the picture of it and what is known of that one.
const picture = (itemKey, name, s1 = S1) => ({ itemKey, sid: "s1", sourcePath: `/photos/${name}`, rendition: { renditionKey: `key of ${name}`, s1 } });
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
// Each test's own are gone after it: what goes on in the page (lossOfAll) is told to all.
const hosts = [];
const mounted = (...given) => {
  hosts.push(effectHost(...given));
  return hosts.at(-1);
};
afterEach(() => {
  for (const host of hosts.splice(0)) host.unmount();
  vi.unstubAllGlobals();
});

// Every canvas of the page lost, and given back (graphicsLoss.js).
let listening; // the page's canvas that is told, from one test to the next
function lossOfAll() {
  const { createElement } = document;
  document.createElement = (...given) => {
    const events = new EventTarget();
    const canvas = Object.assign(createElement(...given), {
      addEventListener(...on) {
        listening = events;
        events.addEventListener(...on);
      },
    });
    const { getContext } = canvas;
    canvas.getContext = (...on) => ({ ...getContext(...on), fillRect() {} });
    return canvas;
  };
  watchGraphics();
  return async () => {
    const events = listening;
    events.dispatchEvent(new Event("contextlost"));
    events.dispatchEvent(new Event("contextrestored"));
    await graphicsBack();
    await settled();
  };
}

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
  const mount = (on = A) => mounted(useSceneDepth, { open: true, photoChangedLabel: CHANGED, ...on }, { strict });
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
    expect(host.result.cleared).toBe(false);
    host.result.clear();
    expect([shown(host), host.result.cleared]).toEqual([null, true]);
    host.render(NEUTRAL);
    await answer("lookup", { outputPath: "/maps/neutral.png" });
    await decode();
    expect(shown(host)).toBe(null);

    // Generated again: what is in memory already is not worked out twice.
    void host.result.compute();
    await answer("lookup", { outputPath: "/maps/neutral.png" });
    expect(asked).toEqual([]);
    expect([shown(host), host.result.cleared]).toEqual([url("neutral.png"), false]);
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
    host.result.clear();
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

  it("has its field again once every canvas was lost, one being worked out as it comes, and none where it was cleared", async () => {
    const lose = lossOfAll();
    const host = await withField();
    const was = host.result.field;
    await lose();
    expect(host.result.field).toBe(null);
    await answer("lookup", { outputPath: "/maps/found.png" });
    await decode();
    expect(shown(host)).toBe(url("found.png"));
    expect(host.result.field).not.toBe(was);

    void host.result.compute({ force: true });
    await answer("lookup");
    const slow = nextAsk("inference");
    await lose();
    await answer("lookup"); // there is none yet
    expect(host.result.generating).toBe(true);
    slow.resolve(answerTo(A.sourcePath, { outputPath: "/maps/new.png" }));
    await settled();
    await decode();
    expect(shown(host)).toBe(url("new.png"));

    host.result.clear();
    await lose();
    await answer("lookup", { outputPath: "/maps/new.png" });
    await decode();
    expect(shown(host)).toBe(null);
  });

  it("keeps nothing of a cached field that was still being decoded when the editor closed", async () => {
    const host = mount();
    await answer("lookup", { outputPath: "/maps/found.png" });
    host.render({ open: false });
    await decode();
    host.render({ open: true });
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
    void adoptDepthField(host.result.adopting, "data:early");
    await decode();
    expect(shown(host)).toBe("data:early");
    host.render(A);
    await answer("lookup");
    expect(shown(host)).toBe("data:early");
    host.result.clear();
    void adoptDepthField(host.result.adopting, "data:later");
    await decode();
    expect(shown(host)).toBe("data:later");
    host.render(B);
    expect(shown(host)).toBe(null);
  });

  describe("the versions of a photo", () => {
    const version = (sid, name) => ({ ...picture("a", name), sid });
    const ORIGINAL = version("s1", "a.jpg");
    const REPAINT = version("s2", "a repaint.png");
    const FLAT = version("s3", "a flat.png");
    // What is asked about one that is not on screen: its file is a copy that is kept.
    const about = ({ sid, rendition, sourcePath }) => ({ sid, rendition, pixelPath: sourcePath });
    const seen = []; // the field of each render
    function useSeen(props) {
      const depth = useSceneDepth(props);
      seen.push(depth.field?.canvas.url ?? null);
      return depth;
    }
    // On the original, whose field is in the cache, or is not (null).
    async function onOriginal(found = "original.png") {
      const host = mounted(useSeen, { open: true, photoChangedLabel: CHANGED, ...ORIGINAL }, { strict });
      await answer("lookup", { outputPath: found && `/maps/${found}` });
      if (found) await decode();
      return host;
    }
    // Goes to a version: the field of the first render that shows it.
    function first(host, to) {
      seen.length = 0;
      host.render(to);
      return seen[0];
    }
    const readyFor = (host, ...versions) => versions.map((one) => host.result.isReady(about(one)));

    it("have one each, and have it at once when they come back", async () => {
      const host = await onOriginal();
      expect(first(host, REPAINT)).toBe(null); // not the original's, whose shape it has
      await answer("lookup");
      expect(shown(host)).toBe(null);
      void host.result.compute();
      await generated("repaint.png");
      for (const [to, map] of [[ORIGINAL, "original.png"], [REPAINT, "repaint.png"], [ORIGINAL, "original.png"]]) {
        expect(first(host, to)).toBe(url(map));
        await answer("lookup", { outputPath: `/maps/${map}` });
      }
      expect(images).toEqual([]); // decoded once
    });

    it("an inference is that of the version it was asked for, whichever is on screen when it ends", async () => {
      const host = await onOriginal(null);
      void host.result.compute();
      await answer("lookup");
      const slow = nextAsk("inference");
      host.render(REPAINT);
      await answer("lookup");
      slow.resolve(answerTo(ORIGINAL.sourcePath, { outputPath: "/maps/original.png" }));
      await settled();
      await decode();
      expect(shown(host)).toBe(null);
      expect(first(host, ORIGINAL)).toBe(url("original.png"));
      // Of its other picture too, as it is the original's.
      expect(first(host, version("s1", "a neutral.jpg"))).toBe(url("original.png"));
    });

    it("so is one found in the cache", async () => {
      const host = await onOriginal();
      host.render(REPAINT);
      const slow = nextAsk("lookup");
      host.render(ORIGINAL);
      await answer("lookup", { outputPath: "/maps/original.png" });
      slow.resolve(answerTo(REPAINT.sourcePath, { outputPath: "/maps/repaint.png" }));
      await settled();
      await decode();
      expect(shown(host)).toBe(url("original.png"));
      expect(first(host, REPAINT)).toBe(url("repaint.png"));
    });

    it("one about to be shown is prepared, of the file it is given, and has its field as it comes", async () => {
      const host = await onOriginal();
      expect(readyFor(host, ORIGINAL, REPAINT)).toEqual([true, false]);
      seen.length = 0;
      const prepared = host.result.prepare(about(REPAINT));
      await answer("lookup");
      expect(host.result.generating).toBe(false); // nothing of what is on screen
      const { sourcePath } = await answer("inference", { outputPath: "/maps/repaint.png" });
      expect(sourcePath).toBe(REPAINT.sourcePath);
      expect(readyFor(host, REPAINT)).toEqual([false]);
      await decode();
      await prepared;
      expect(readyFor(host, REPAINT, FLAT)).toEqual([true, false]);
      expect(new Set(seen)).toEqual(new Set([url("original.png")]));
      expect(first(host, { ...REPAINT, rendition: null })).toBe(url("repaint.png")); // which picture it is comes a render later
      expect(first(host, REPAINT)).toBe(url("repaint.png"));
    });

    it.each(["made", "failed"])("is ready as soon as that is over (%s), by a model that was heard of only then", async (outcome) => {
      const host = await onOriginal(null);
      const { prepare, isReady } = host.result; // of the render before
      const prepared = prepare(about(REPAINT));
      await answer("lookup", { modelKey: CUSTOM });
      expect(isReady(about(REPAINT))).toBe(false);
      if (outcome === "made") {
        await answer("inference", { modelKey: CUSTOM, outputPath: "/maps/repaint.png" });
        await decode();
      } else {
        nextAsk("inference").reject(new Error("exit 1"));
      }
      await prepared;
      expect(isReady(about(REPAINT))).toBe(true);
    });

    it("is not ready with the field of a model that is not in use any more, nor waited for where the new one fails", async () => {
      const host = await onOriginal();
      host.render(REPAINT);
      await answer("lookup", { outputPath: "/maps/repaint.png" });
      await decode();
      expect(readyFor(host, ORIGINAL, REPAINT)).toEqual([true, true]);
      void host.result.compute({ force: true }); // another model was picked
      await generated("by the other.png", { modelKey: CUSTOM });
      expect(readyFor(host, ORIGINAL, REPAINT)).toEqual([false, true]);
      const prepared = host.result.prepare(about(ORIGINAL));
      await answer("lookup", { modelKey: CUSTOM });
      nextAsk("inference").reject(new Error("exit 1"));
      await prepared;
      expect(readyFor(host, ORIGINAL)).toEqual([true]);
      expect(first(host, ORIGINAL)).toBe(url("original.png")); // better than none
    });

    it("one whose depth can't be worked out is not waited for, and says so once it is on screen", async () => {
      const host = await onOriginal();
      const prepared = host.result.prepare(about(REPAINT));
      await answer("lookup");
      nextAsk("inference").reject(new Error("exit 1"));
      await prepared;
      expect(host.result.error).toBe(null);
      expect(readyFor(host, REPAINT)).toEqual([true]);
      expect(first(host, REPAINT)).toBe(null);
      expect(host.result.error).toBe("exit 1");
    });

    it("nothing is prepared without a depth engine, a known picture or a photo, nor once the depth was cleared", async () => {
      const host = await onOriginal();
      const unknown = { ...REPAINT, rendition: null };
      expect(readyFor(host, unknown)).toEqual([true]);
      await host.result.prepare(about(unknown));
      host.result.clear();
      expect(readyFor(host, REPAINT)).toEqual([true]);
      api.can.mockReturnValue(false);
      await host.result.prepare(about(REPAINT));
      api.can.mockReturnValue(true);
      host.render({ open: false });
      expect(readyFor(host, REPAINT)).toEqual([true]);
      await host.result.prepare(about(REPAINT));
      expect(asked).toEqual([]);
    });

    it("one still being prepared when the editor closes is dropped", async () => {
      const host = await onOriginal();
      const prepared = host.result.prepare(about(REPAINT));
      const question = nextAsk("lookup");
      host.render({ open: false });
      question.resolve(answerTo(REPAINT.sourcePath));
      await prepared;
      expect(asked).toEqual([]);
    });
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

  // How softly layers go behind something is each photo's own: it is in the document.
  it("keeps whether the map is shown from one photo to the next", async () => {
    const host = await opened();
    host.result.setMapVisible(true);
    host.render(B);
    expect(host.result.mapVisible).toBe(true);
    expect(host.result).not.toHaveProperty("feather");
  });

  it("a picked model works on the photo there is when its dialog closes", async () => {
    let choose;
    const picked = { path: "/models/x.mlpackage", name: "x.mlpackage", isCustom: true };
    Object.assign(api, {
      getDepthModel: async () => ({ name: "bundled" }),
      pickDepthModel: () => new Promise((resolve) => { choose = resolve; }),
    });
    const host = await opened(A);
    const model = mounted(useDepthModel, { onComputeDepth: host.result.compute, onError: host.result.setError }, { strict });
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

  it("works out the photo it was asked for, if another opens before the main process says which model", async () => {
    const host = await opened(A);
    void host.result.compute({ force: true });
    const which = nextAsk("lookup");
    host.render(B);
    await answer("lookup");
    which.resolve(answerTo(A.sourcePath));
    await settled();
    expect(nextAsk("inference").sourcePath).toBe(A.sourcePath);
  });

  it("says what is wrong when the main process refuses even the question (the file is gone)", async () => {
    const host = await opened();
    void host.result.compute();
    nextAsk("lookup").reject(new Error("Source not found"));
    await settled();
    nextAsk("inference").reject(new Error("Source not found"));
    await settled();
    expect(host.result).toMatchObject({ generating: false, error: "Source not found" });
  });

  it("is not stuck on a map that cannot be loaded, nor one that is not there", async () => {
    const host = await opened();
    void host.result.compute();
    await answer("lookup");
    await answer("inference", { outputPath: "/maps/broken.png" });
    images.shift().onerror();
    await settled();
    expect(host.result).toMatchObject({ field: null, generating: false, error: "Failed to load depth field" });
    void host.result.compute();
    await answer("lookup");
    await answer("inference");
    expect(images).toEqual([]);
    expect(host.result).toMatchObject({ generating: false, error: "Empty result" });
  });

  it("drops the picker's error when a field is asked for, or it is cleared, and has a late one on the photo there is", async () => {
    const host = await opened();
    host.result.setError("Path not found");
    void host.result.compute();
    expect(host.result.error).toBe(null);
    await generated("a.png");
    host.result.setError("Path not found");
    host.result.clear();
    expect(host.result.error).toBe(null);
    const { setError } = host.result;
    host.render(B);
    await answer("lookup");
    setError("Path not found");
    expect(host.result.error).toBe("Path not found");
  });

  it("goes on working one out when it is cleared, and has it when asked again", async () => {
    const host = await withField();
    void host.result.compute({ force: true });
    await answer("lookup");
    const slow = nextAsk("inference");
    host.result.clear();
    expect(host.result).toMatchObject({ field: null, generating: true });
    slow.resolve(answerTo(A.sourcePath, { outputPath: "/maps/again.png" }));
    await settled();
    await decode();
    void host.result.compute();
    await answer("lookup");
    expect(asked).toEqual([]);
    expect(shown(host)).toBe(url("again.png"));
  });

  it("does not take a cached field, still being decoded, for the one being worked out", async () => {
    const host = mount();
    await answer("lookup", { outputPath: "/maps/found.png" });
    void host.result.compute({ force: true });
    await answer("lookup");
    const slow = nextAsk("inference");
    await decode();
    expect(host.result.generating).toBe(true);
    slow.resolve(answerTo(A.sourcePath, { outputPath: "/maps/again.png" }));
    await settled();
    await decode();
    expect(shown(host)).toBe(url("again.png"));
  });

  it("keeps it under the model that made it where that was swapped between the two answers", async () => {
    const host = await opened(A, { modelKey: "custom:before" });
    void host.result.compute();
    await answer("lookup", { modelKey: "custom:before" });
    await answer("inference", { modelKey: "custom:after", outputPath: "/maps/after.png" });
    await decode();
    void host.result.compute();
    await answer("lookup", { modelKey: "custom:after" });
    expect(asked).toEqual([]);
  });

  it("works the depth out again for the bundled model, not for a picker closed without one, and says what went wrong", async () => {
    const compute = vi.fn();
    const onError = vi.fn();
    Object.assign(api, {
      getDepthModel: async () => ({ name: "custom" }),
      pickDepthModel: async () => null,
      resetDepthModel: async () => ({ name: "bundled" }),
    });
    const model = mounted(useDepthModel, { onComputeDepth: compute, onError }, { strict });
    await settled();
    await model.result.pickDepthModel();
    expect(compute).not.toHaveBeenCalled();
    expect(model.result.depthModel).toEqual({ name: "custom" });
    await model.result.resetDepthModel();
    expect(compute.mock.calls).toEqual([[{ force: true }]]);
    expect(model.result.depthModel).toEqual({ name: "bundled" });
    api.pickDepthModel = async () => { throw new Error("Path not found"); };
    await model.result.pickDepthModel();
    api.resetDepthModel = async () => { throw new Error("no"); };
    await model.result.resetDepthModel();
    expect(onError.mock.calls).toEqual([["Path not found"], ["no"]]);
  });

  it("has nothing of the stay before when it comes back as another file: not for a RAW's other picture either", async () => {
    const host = await withField(RAW, "preview.png");
    host.render(NEUTRAL);
    await answer("lookup", { outputPath: "/maps/neutral.png" });
    await decode();
    host.render(B);
    await answer("lookup");
    // Replaced meanwhile. Its preview is made again in place; its render has another name.
    const preview = { ...RAW, rendition: { renditionKey: "key of the new preview", s1: S1 } };
    host.render(preview);
    expect(shown(host)).toBe(null);
    await answer("lookup", { renditionKey: preview.rendition.renditionKey });
    expect(shown(host)).toBe(null);
    host.render(picture("raw", "raw_neutral_2.jpg"));
    await answer("lookup");
    expect(shown(host)).toBe(null);
  });

  it("has nothing of the stay before from an inference that ends after the photo is back as another file", async () => {
    const host = await opened(A);
    void host.result.compute();
    await answer("lookup");
    const slow = nextAsk("inference");
    host.render(B);
    await answer("lookup");
    const replaced = { ...A, rendition: { renditionKey: "key of the new file", s1: S1 } };
    host.render(replaced);
    await answer("lookup", { renditionKey: replaced.rendition.renditionKey });
    slow.resolve(answerTo(A.sourcePath, { outputPath: "/maps/a.png" }));
    await settled();
    await decode();
    expect(host.result).toMatchObject({ field: null, generating: false });
  });

  it("has nothing of the stay before when the model is another by then, nor while that one works", async () => {
    const host = await withField(A);
    host.render(B);
    await answer("lookup", { modelKey: CUSTOM }); // picked on B
    host.render(A);
    expect(shown(host)).toBe(null);
    await answer("lookup", { modelKey: CUSTOM });
    expect(host.result).toMatchObject({ field: null, generating: false });
    void host.result.compute();
    await answer("lookup", { modelKey: CUSTOM });
    expect(host.result).toMatchObject({ field: null, generating: true });
    await answer("inference", { modelKey: CUSTOM, outputPath: "/maps/custom.png" });
    await decode();
    expect(shown(host)).toBe(url("custom.png"));
  });

  it("goes on with the first picture's on another stay too, however soon that begins", async () => {
    // Known from before, and nothing to decode.
    const host = await withField(RAW, "preview.png");
    host.render(B);
    await answer("lookup");
    host.render(RAW);
    expect(shown(host)).toBe(url("preview.png"));
    await answer("lookup", { outputPath: "/maps/preview.png" });
    expect(images).toEqual([]);
    host.render(NEUTRAL);
    await answer("lookup");
    expect(shown(host)).toBe(url("preview.png"));

    // Left and back before the main process answered.
    const quick = mount(RAW);
    quick.render(B);
    quick.render(RAW);
    for (const question of asked.splice(0)) {
      question.resolve(answerTo(question.sourcePath, question.sourcePath === RAW.sourcePath ? { outputPath: "/maps/preview.png" } : {}));
    }
    await settled();
    images.splice(0).forEach((image) => image.load());
    await settled();
    quick.render(NEUTRAL);
    await answer("lookup");
    expect(shown(quick)).toBe(url("preview.png"));
  });

  it("has as its own what the stay before began and ended in it, whichever picture is on screen then", async () => {
    // Opened, asked for, left and back, and not there yet.
    async function backBefore() {
      const host = await opened(RAW);
      void host.result.compute();
      await answer("lookup");
      const slow = nextAsk("inference");
      host.render(B);
      await answer("lookup");
      host.render(RAW);
      await answer("lookup");
      expect(host.result).toMatchObject({ field: null, generating: true });
      return { host, slow };
    }
    const ends = async (slow) => {
      slow.resolve(answerTo(RAW.sourcePath, { outputPath: "/maps/preview.png" }));
      await settled();
      await decode();
    };

    const { host, slow } = await backBefore();
    await ends(slow);
    expect(shown(host)).toBe(url("preview.png"));
    host.render(NEUTRAL);
    await answer("lookup");
    expect(shown(host)).toBe(url("preview.png"));

    const other = await backBefore();
    other.host.render(NEUTRAL);
    await answer("lookup");
    await ends(other.slow);
    expect(shown(other.host)).toBe(url("preview.png"));
  });

  it("shows what comes of the model before while the one picked since is still working", async () => {
    const host = await opened(A);
    void host.result.compute();
    await answer("lookup");
    const slow = nextAsk("inference");
    void host.result.compute({ force: true }); // another was picked
    await answer("lookup", { modelKey: CUSTOM });
    const slower = nextAsk("inference");
    slow.resolve(answerTo(A.sourcePath, { outputPath: "/maps/bundled.png" }));
    await settled();
    await decode();
    expect(shown(host)).toBe(url("bundled.png"));
    expect(host.result).toMatchObject({ generating: true, modelKey: CUSTOM });
    slower.resolve(answerTo(A.sourcePath, { modelKey: CUSTOM, outputPath: "/maps/custom.png" }));
    await settled();
    await decode();
    expect(shown(host)).toBe(url("custom.png"));
  });

  it("has nothing of what the stay before began by a model that is another by then", async () => {
    const host = await opened(RAW);
    void host.result.compute();
    await answer("lookup");
    const slow = nextAsk("inference");
    host.render(B);
    await answer("lookup", { modelKey: CUSTOM }); // picked on B
    host.render(RAW);
    await answer("lookup", { modelKey: CUSTOM });
    slow.resolve(answerTo(RAW.sourcePath, { outputPath: "/maps/preview.png" }));
    await settled();
    await decode();
    expect(host.result).toMatchObject({ field: null, generating: false });
    host.render(NEUTRAL);
    await answer("lookup", { modelKey: CUSTOM });
    expect(shown(host)).toBe(null);
  });

  it("has nothing of what the stay before began on a picture this one has not had", async () => {
    const host = await opened(RAW);
    host.render(NEUTRAL);
    await answer("lookup");
    void host.result.compute();
    await answer("lookup");
    const slow = nextAsk("inference");
    host.render(B);
    await answer("lookup");
    host.render(RAW);
    await answer("lookup");
    slow.resolve(answerTo(NEUTRAL.sourcePath, { outputPath: "/maps/neutral.png" }));
    await settled();
    await decode();
    expect(host.result).toMatchObject({ field: null, generating: false });
    host.render(NEUTRAL);
    expect(shown(host)).toBe(url("neutral.png"));
  });

  it("asks again about the picture that is back: another model may have a map of it", async () => {
    const host = await withField(RAW, "preview.png");
    host.render(NEUTRAL);
    await answer("lookup");
    void host.result.compute({ force: true });
    await generated("neutral-custom.png", { modelKey: CUSTOM });
    expect(shown(host)).toBe(url("neutral-custom.png"));
    host.render(RAW);
    await answer("lookup", { modelKey: CUSTOM, outputPath: "/maps/preview-custom.png" });
    await decode();
    expect(shown(host)).toBe(url("preview-custom.png"));
  });

  it("asks about the picture put in place of one it has no answer about yet", async () => {
    const host = mount(RAW);
    host.render(NEUTRAL);
    await answer("lookup");
    await answer("lookup", { outputPath: "/maps/neutral.png" });
    await decode();
    expect(shown(host)).toBe(url("neutral.png"));
  });
});

// As the editor has the two, over a main process with a cache.
describe.each([["", false], [" in StrictMode", true]])("useSceneDepth and what is known of the picture%s", (_, strict) => {
  function useBoth({ open, itemKey, sourcePath }) {
    const [known, setKnown] = useState(null);
    useEffect(() => {
      if (!open) return undefined;
      let isThere = true;
      void askRendition(sourcePath).then((rendition) => { if (isThere) setKnown({ sourcePath, rendition }); });
      return () => {
        isThere = false;
        setKnown(null);
      };
    }, [open, sourcePath]);
    const rendition = known?.sourcePath === sourcePath ? known.rendition : null;
    return useSceneDepth({ open, itemKey, sid: "s1", sourcePath, rendition, photoChangedLabel: CHANGED });
  }

  let version; // of the files
  let model;
  beforeEach(() => {
    version = {};
    model = BUNDLED;
    const cache = new Map();
    const keyOf = (file) => `${file}, version ${version[file] ?? 1}`;
    api.renditionInfo = async ({ path }) => ({ renditionKey: keyOf(path), orientation: 1, W0: S1.w, H0: S1.h });
    api.computeDepth.mockImplementation(async ({ sourcePath, checkOnly }) => {
      const key = `${keyOf(sourcePath)}, ${model}`;
      if (!checkOnly) cache.set(key, "/maps/made.png");
      return answerTo(sourcePath, { outputPath: cache.get(key) ?? null, modelKey: model, renditionKey: keyOf(sourcePath) });
    });
  });

  async function rest() {
    for (let i = 0; i < 6; i += 1) {
      await settled();
      images.splice(0).forEach((image) => image.load());
    }
  }
  // Which picture and model the field shown is of.
  const fieldIs = (host) => host.result.field && [host.result.field.renditionKey, host.result.field.modelKey];
  async function withDepth() {
    const host = mounted(useBoth, { open: true, itemKey: "a", sourcePath: A.sourcePath }, { strict });
    await rest();
    expect(fieldIs(host)).toBe(null);
    void host.result.compute();
    await rest();
    expect(fieldIs(host)).toEqual([`${A.sourcePath}, version 1`, BUNDLED]);
    return host;
  }
  const to = async (host, { itemKey, sourcePath }) => {
    host.render({ itemKey, sourcePath });
    await rest();
  };

  it("a photo that is back has its depth, and none once its file was replaced", async () => {
    const host = await withDepth();
    await to(host, B);
    expect(fieldIs(host)).toBe(null);
    await to(host, A);
    expect(fieldIs(host)).toEqual([`${A.sourcePath}, version 1`, BUNDLED]);
    await to(host, B);
    version[A.sourcePath] = 2;
    await to(host, A);
    expect(host.result).toMatchObject({ field: null, generating: false, error: null });
    void host.result.compute();
    await rest();
    expect(fieldIs(host)).toEqual([`${A.sourcePath}, version 2`, BUNDLED]);
  });

  it("a photo that is back has the depth of the model in use now, or none", async () => {
    const host = await withDepth();
    await to(host, B);
    model = CUSTOM;
    void host.result.compute({ force: true });
    await rest();
    await to(host, A);
    expect(host.result).toMatchObject({ field: null, generating: false, error: null, modelKey: CUSTOM });
    await to(host, B);
    expect(fieldIs(host)).toEqual([`${B.sourcePath}, version 1`, CUSTOM]);
  });
});
