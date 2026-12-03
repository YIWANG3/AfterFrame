// The crop tool's turn and mirror as the history sees them. The geometry is
// transformCrop's (transformCrop.test.js).

import { beforeEach, describe, expect, it, vi } from "vitest";

// One render of the hook, with no React to render it: state and refs at their
// first value, no effects.
vi.mock("react", async (original) => ({
  ...(await original()),
  useState: (initial) => [initial, () => {}],
  useRef: (initial) => ({ current: initial }),
  useEffect: () => {},
}));
const calls = vi.hoisted(() => []);
vi.mock("./useViewportWheel", () => ({
  useViewportWheel: () => ({ flushCommit: () => calls.push("wheel"), cancelCommit: () => {} }),
}));

import { BASE_STATE } from "./editorStateModel";
import { centreCrop, transformCrop } from "./transformCrop";
import { useCropTool } from "./useCropTool";

const viewportSize = { width: 1440, height: 860 };
const previewSource = { width: 2200, height: 1467 };
const state = {
  ...BASE_STATE, cropRect: { x: 500, y: 300, width: 300, height: 200 }, imageZoom: 1.5, imageOffsetX: 60, imageOffsetY: 30,
};

function CropTool(over = {}) {
  return useCropTool({
    open: true, previewSource, viewportSize, editorState: state, editorStateRef: { current: state },
    apply: () => calls.push("apply"), commitCurrent: () => calls.push("commit"),
    record: (next) => calls.push(next), layersRef: { current: [] }, ...over,
  });
}

describe("commitTransform", () => {
  beforeEach(() => { calls.length = 0; });

  it("is one step, after a wheel zoom still waiting to be one", () => {
    const patch = { quarterTurns: 1, freeAngle: 0 };
    CropTool().commitTransform(patch);
    expect(calls).toEqual(["wheel", transformCrop(state, patch, previewSource, viewportSize)]);
  });

  it("starts from the state the wheel left, not from the one last rendered", () => {
    const wheeled = { ...state, imageZoom: 2 };
    CropTool({ editorStateRef: { current: wheeled } }).commitTransform({ flipX: true });
    expect(calls[1].imageZoom).toBe(2);
  });

  it("puts the crop back to a centred one when the photo has a layer, which does not follow a turn yet", () => {
    for (const layer of [{ type: "text" }, { type: "sticker" }, { type: "overlay" }]) {
      calls.length = 0;
      const patch = { quarterTurns: 1, freeAngle: 0 };
      CropTool({ layersRef: { current: [layer] } }).commitTransform(patch);
      expect(calls).toEqual(["wheel", centreCrop(state, patch, previewSource, viewportSize)]);
      expect(calls[1]).not.toEqual(transformCrop(state, patch, previewSource, viewportSize));
    }
  });

  it("does nothing until the photo is decoded", () => {
    CropTool({ previewSource: null }).commitTransform({ flipX: true });
    expect(calls).toEqual([]);
  });
});
