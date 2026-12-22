// What a test turns on and counts (createTestHooks.js), as the product's code asks for it:
// with the object in its place (testHooks.js), and without one, which is the product.

import { describe, expect, it } from "vitest";
import { canvas2d, selectExecutor } from "../components/editor/render/executors";
import { takeCanvasLimit } from "../components/editor/render/canvasLimit";
import { layerCanvasLimit } from "../components/editor/render/layerCut";
import { installTestHooks, testHooks } from "../testHooks";
import { LAYER_TRACE_MOST, TEST_ENCODE, createTestHooks } from "./createTestHooks";
import { testHooksInPlace } from "./testHooksInPlace";

describe("the test's depth engine (loadTestDepth)", () => {
  const hooks = testHooksInPlace();
  const need = (masks, adjustments = []) => ({ process: 1, adjustments, masks });

  it("gives a build without depth the depth it was given, and changes nothing else", () => {
    const without = { depth: false, lut: false };
    const drawnWith = (plan) => selectExecutor(plan, { capabilities: hooks().capabilitiesFor(without) });
    expect(drawnWith(need(["depth"]))).toEqual({ reason: "mask-unavailable" });
    hooks().setDepthEngine(true);
    expect(drawnWith(need(["depth"]))).toEqual({ executor: canvas2d });
    expect(drawnWith(need([], [{ kind: "lut", v: 1 }]))).toEqual({ reason: "no-executor" });
    expect(drawnWith(need(["subject"]))).toEqual({ reason: "unimplemented-mask" });
    expect(without).toEqual({ depth: false, lut: false });
    // A build that has one, or that does not say: its own flags.
    for (const capabilities of [{ depth: true }, {}, undefined]) expect(hooks().capabilitiesFor(capabilities)).toBe(capabilities);
    hooks().setDepthEngine(false);
    expect(hooks().capabilitiesFor(without)).toBe(without);
  });
});

describe("what is counted", () => {
  it("is each caller's own, and all of them together", () => {
    const hooks = createTestHooks();
    expect([hooks.workerReads(), hooks.workerReads("palette")]).toEqual([0, 0]);
    for (const by of ["palette", "frame-thumbs", "palette"]) hooks.readInWorker(by);
    expect([hooks.workerReads(), hooks.workerReads("palette"), hooks.workerReads("frame-thumbs"), hooks.workerReads("layer-thumb")]).toEqual([3, 2, 1, 0]);

    expect(hooks.lastEncode()).toEqual({ count: 0, path: null, format: null });
    hooks.encoded({ by: "save", path: "worker", format: "jpeg" });
    hooks.encoded({ by: "sticker", path: "main", format: "png" });
    hooks.encoded({ by: TEST_ENCODE, path: "main", format: "webp" });
    expect(hooks.lastEncode()).toEqual({ count: 2, path: "main", format: "png" });
    expect(hooks.lastEncode("save")).toEqual({ count: 1, path: "worker", format: "jpeg" });
  });

  it("is the draws of the photo's picture, a window's apart", () => {
    const hooks = createTestHooks();
    hooks.planDrawn(4);
    hooks.planDrawn(2);
    hooks.planDrawn(7, "window");
    expect(hooks.planDraws()).toEqual({ draws: 2, lastDrawMs: 2, windowDraws: 1, lastWindowMs: 7 });
  });
});

describe("a layer canvas traced", () => {
  it("is written down of that canvas only, until it is asked for, and cut at the most it keeps", () => {
    const hooks = createTestHooks();
    const [canvas, other] = [{}, {}];
    const compose = (on, n) => hooks.layersComposed(on, () => n);
    compose(canvas, 0);
    hooks.traceLayers(canvas);
    compose(canvas, 1);
    compose(other, 2);
    expect(hooks.layersTraced(canvas)).toEqual({ composes: [1], cut: false });
    compose(canvas, 3);
    expect(hooks.layersTraced(canvas)).toEqual({ composes: [], cut: false });
    // One put up anew in between: nothing of it was written down.
    hooks.traceLayers(canvas);
    compose(canvas, 4);
    expect(hooks.layersTraced(other)).toEqual({ composes: [], cut: false });

    hooks.traceLayers(canvas);
    for (let n = 0; n <= LAYER_TRACE_MOST; n += 1) compose(canvas, n);
    const { composes, cut } = hooks.layersTraced(canvas);
    expect([composes.length, cut]).toEqual([LAYER_TRACE_MOST, true]);
  });
});

describe("without them", () => {
  it("the product goes by its own limits", () => {
    installTestHooks(null);
    expect(testHooks()).toBe(null);
    const chromium = { area: 16384 * 16384, edge: 65535 };
    expect(takeCanvasLimit()).toEqual(chromium);
    expect(layerCanvasLimit()).toEqual(chromium);
  });
});
