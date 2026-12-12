import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effectHost } from "../../testing/effectHost";
import { elementsOf } from "../../testing/hookHost";
import { SoftCanvas } from "../../testing/softCanvas";
import { geometryFromLegacy, makeFrames } from "../../../shared/editGeometry.mjs";
import { depthMaskForView } from "./render/depthProjection";
import TextCanvas from "./TextCanvas";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../testing/effectHost")).hooks }));

const S1 = { w: 1600, h: 1000 };
const RECT = { x: 40, y: 30, width: 800, height: 500 };

let made; // the masks encoded, in order
beforeEach(() => {
  made = [];
  class Canvas extends SoftCanvas {
    toDataURL() {
      made.push(this);
      return `mask-${made.length}:${this.width}x${this.height}:${this.at(2, this.height >> 1)[3]}:${this.at(this.width - 3, this.height >> 1)[3]}`;
    }
  }
  vi.stubGlobal("document", { createElement: () => new Canvas() });
});
afterEach(() => vi.unstubAllGlobals());

// Near on the photo's left half, far on its right.
function field(fw = 64, fh = 64) {
  const canvas = new SoftCanvas(fw, fh);
  for (let i = 0; i < fw * fh; i += 1) canvas.pixels.fill(i % fw < fw / 2 ? 255 : 0, i * 4, i * 4 + 3);
  return { canvas, fw, fh };
}

const viewOf = (rect, contentRect = rect) => ({ rect, contentRect });

// How many px a mask has is depthMaskForView's matter (depthProjection.test.js):
// small ones here, they are drawn in JavaScript. The photo drawn box for box, at its own
// size: what the plan draws it with where it is not straightened.
function maskFor(of, state = {}, view = viewOf(RECT)) {
  const frames = makeFrames(geometryFromLegacy({ normalizedCrop: null, ...state }), { s1: S1 });
  const place = { x: 0, y: 0, w: frames.s3.w, h: frames.s3.h };
  return depthMaskForView({ matrix: frames.M("S1", "S3"), place, s1: S1, view, field: of, maxEdge: 256 });
}

function host(props) {
  return effectHost(TextCanvas, {
    tool: "text", selectedIds: new Set(), imageRect: RECT, onSelectionChange() {}, onPatch() {}, ...props,
  });
}

const text = (id, zPosition) => ({ id, type: "text", text: id, x: 0.5, y: 0.5, rotation: 0, fontSize: 72, zPosition });

// layer id → the url of its wrapper's mask, or null
function masks(canvas) {
  return Object.fromEntries(elementsOf(canvas.result)
    .filter((el) => el.props["data-editor-layer-wrapper"])
    .map((el) => [el.props["data-editor-layer-wrapper"], el.props.style.maskImage ?? null]));
}

describe("the mask of a layer that is behind something", () => {
  it("hides it where the photo is near, and follows the photo's mirror", () => {
    const of = field();
    const canvas = host({ layers: [text("a", 0.5)], depthField: of, depthMask: maskFor(of) });
    expect(masks(canvas).a).toBe("url(mask-1:205x128:0:255)");
    canvas.render({ depthMask: maskFor(of, { flipX: true }) });
    expect(masks(canvas).a).toBe("url(mask-2:205x128:255:0)");
    // The canvas it was encoded from is let go.
    expect(made.map((mask) => mask.width)).toEqual([0, 0]);
  });

  it("is made once for as long as it is the same picture: not for a pan, a zoom or another layer's edit", () => {
    const of = field();
    const layers = [text("a", 0.5), text("b", 0.5), text("c", 0.2)];
    const canvas = host({ layers, depthField: of, depthMask: maskFor(of) });
    const before = masks(canvas);
    expect(before.a).toBe(before.b);
    expect(before.c).not.toBe(before.a);
    expect(made.length).toBe(2);
    const zoomed = { x: -300, y: -90, width: 2400, height: 1500 };
    canvas.render({ imageRect: zoomed, depthMask: maskFor(of, {}, viewOf(zoomed)), layers: [{ ...layers[0], x: 0.1 }, ...layers.slice(1)] });
    expect(masks(canvas)).toEqual(before);
    expect(made.length).toBe(2);
  });

  it("is made again for other margins, another softness or another field", () => {
    const of = field();
    const canvas = host({ layers: [text("a", 0.5)], depthField: of, depthMask: maskFor(of), depthFeather: 0.08 });
    const margins = viewOf(RECT, { x: 80, y: 55, width: 720, height: 450 });
    canvas.render({ depthMask: maskFor(of, {}, margins) });
    expect(made.length).toBe(2);
    expect(masks(canvas).a).toMatch(/^url\(mask-2:256x160:255:255\)$/); // its edges are the margins now
    canvas.render({ depthFeather: 0.3 });
    expect(made.length).toBe(3);
    canvas.render({ depthField: field() });
    expect(made.length).toBe(4);
  });

  it("is not made again when all is as it was: a crop or a margin is undone", () => {
    const of = field();
    const canvas = host({ layers: [text("a", 0.5), text("b", 0.2)], depthField: of, depthMask: maskFor(of) });
    const before = masks(canvas);
    // The one shown again and again is never the one let go.
    for (let i = 1; i <= 40; i += 1) {
      canvas.render({ depthMask: maskFor(of, { normalizedCrop: { x: 0, y: 0, width: 1 - i / 100, height: 1 } }) });
      expect(masks(canvas).a).not.toBe(before.a);
      canvas.render({ depthMask: maskFor(of) });
      expect(masks(canvas)).toEqual(before);
    }
    expect(made.length).toBe(2 * 41);
  });

  it("is let go for the ones used since, but never while it is shown", () => {
    const of = field();
    const at = (n) => [text("a", n / 100)];
    const canvas = host({ layers: at(1), depthField: of, depthMask: maskFor(of) });
    for (let n = 2; n <= 40; n += 1) canvas.render({ layers: at(n) }); // the slider over Position
    expect(made.length).toBe(40);
    for (let n = 40; n > 24; n -= 1) canvas.render({ layers: at(n) }); // and back
    expect(made.length).toBe(40);
    canvas.render({ layers: at(24) });
    expect(made.length).toBe(41);

    const many = Array.from({ length: 30 }, (_, i) => text(`t${i}`, 0.5 + i / 100));
    canvas.render({ layers: many });
    const all = made.length;
    canvas.render({ layers: many.map((layer) => ({ ...layer, x: 0.1 })) });
    expect(made.length).toBe(all);
  });

  it("is not there in front of everything, without a depth field, or without a photo to put it on", () => {
    const of = field();
    const layers = [text("front", 1), text("unset", undefined), text("behind", 0.5)];
    const canvas = host({ layers, depthField: of, depthMask: maskFor(of) });
    expect(masks(canvas)).toEqual({ front: null, unset: null, behind: "url(mask-1:205x128:0:255)" });
    canvas.render({ depthMask: null });
    expect(masks(canvas).behind).toBe(null);
    canvas.render({ depthField: null, depthMask: maskFor(of) });
    expect(masks(canvas).behind).toBe(null);
    expect(made.length).toBe(1);
  });
});
