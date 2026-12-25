import { describe, expect, it } from "vitest";
import { createImageLayer, createShapeLayer, createTextLayer } from "../../../../shared/editDocument.mjs";
import {
  affine, geometryFromLegacy, makeFrames, mirrorGeometry, placeAttached, placeDriver, turnGeometry,
} from "../../../../shared/editGeometry.mjs";
import { resolveCanvasPad } from "../imageMath";
import { attachedAt, newPicture, newText, newWash } from "./newNodes";
import { scaledNodeSizes } from "./nodeSizes";
import { projectAttached } from "./projectLayers";
import { overPhoto } from "./testing/overPhoto";

const S1 = { w: 6000, h: 4000 };
// Each as a tool has it: where it is over the photo as it is turned, and how large against that.
const TEXT = { ...newText({ text: "TOKYO", fontSize: 220, strokeWidth: 2, shadowX: -3, glowBlur: 31, rotation: 12 }, { id: "text" }), x: 0.31, y: 0.62 };
const STICKER = { ...newPicture({ source: { kind: "file", path: "/a.png" }, natural: { w: 900, h: 600 } }, { scale: 0.18, rotation: -8 }, { id: "sticker" }), x: 0.7, y: 0.35 };
const WASH = newWash({ edge: "left", coverage: 0.4 }, { id: "wash" });
const LAYERS = [TEXT, STICKER, WASH];
const attached = ({ x, y, ...node }, frames) => (node.type === "shape" ? node : attachedAt(node, { x, y }, frames));

const TURNS = [0, 1, 2, 3].flatMap((quarterTurns) => [false, true].flatMap((flipX) => [false, true].map((flipY) => ({ quarterTurns, flipX, flipY }))));
const ANGLES = [0, 12.5, -30];
// Whole pixels of S1 either way up, so the save's rounding of the crop is not in it.
const CROPS = [null, { x: 0.3, y: 0.15, width: 0.45, height: 0.5 }, { x: -0.06, y: 0.31, width: 1.12, height: 0.28 }];
const PADS = [null, { top: 0.05, right: 0.1, bottom: 0.2, left: 0.15 }];

// The save before the render plan (render/saveImage.js, the canvas path, until R2's
// C10): the output's size, where the content is on it, and a layer there.
function todaysSave({ fullW, fullH, crop, pad, outScale }) {
  const contentSrc = crop
    ? { x: Math.round(crop.x * fullW), y: Math.round(crop.y * fullH), width: Math.round(crop.width * fullW), height: Math.round(crop.height * fullH) }
    : { x: 0, y: 0, width: fullW, height: fullH };
  const p = resolveCanvasPad({ pad }, contentSrc.width, contentSrc.height);
  const short = Math.min(contentSrc.width, contentSrc.height);
  const compW = Math.round((contentSrc.width + (p.left + p.right) * short) * outScale);
  const compH = Math.round((contentSrc.height + (p.top + p.bottom) * short) * outScale);
  const contentRect = { x: p.left * short * outScale, y: p.top * short * outScale, width: contentSrc.width * outScale, height: contentSrc.height * outScale };
  return {
    target: { w: compW, h: compH },
    toTarget: affine.mul(affine.translate(contentRect.x, contentRect.y), affine.scale(outScale)),
    mapLayer(layer) {
      if (layer.type === "shape") {
        return { ...layer, overlayRect: { x: contentRect.x / compW, y: contentRect.y / compH, width: contentRect.width / compW, height: contentRect.height / compH } };
      }
      const X = layer.x * fullW;
      const Y = layer.y * fullH;
      const k = (fullW * outScale) / compW;
      return {
        ...layer,
        x: (contentRect.x + (X - contentSrc.x) * outScale) / compW,
        y: (contentRect.y + (Y - contentSrc.y) * outScale) / compH,
        ...scaledNodeSizes(layer, k),
      };
    },
  };
}

// The numbers a renderer reads off a projected layer.
const drawn = ({ x, y, scale, rotation = 0, fontSize, strokeWidth, shadowX, shadowY, shadowBlur, glowBlur, overlayRect }) => (
  { x, y, scale, rotation, fontSize, strokeWidth, shadowX, shadowY, shadowBlur, glowBlur, ...overlayRect && { overlayX: overlayRect.x, overlayY: overlayRect.y, overlayW: overlayRect.width, overlayH: overlayRect.height } }
);
function expectSame(actual, expected, at, eps = 1e-9) {
  for (const [key, value] of Object.entries(drawn(expected))) {
    if (value === undefined) expect(drawn(actual)[key], `${key} ${at}`).toBe(undefined);
    else expect(Math.abs(drawn(actual)[key] - value), `${key} ${at}: ${drawn(actual)[key]} is not ${value}`).toBeLessThanOrEqual(eps);
  }
}

describe("an attached layer, projected", () => {
  it("is where today's save puts the layer it was: every turn, angle, crop, margin and output size", () => {
    for (const turn of TURNS) for (const freeAngle of ANGLES) for (const crop of CROPS) for (const pad of PADS) for (const outScale of [1, 0.4]) {
      const frames = makeFrames(geometryFromLegacy({ ...turn, freeAngle, normalizedCrop: crop }), { s1: S1 });
      const save = todaysSave({ fullW: frames.s2.w, fullH: frames.s2.h, crop, pad, outScale });
      for (const layer of LAYERS) {
        const node = attached(layer, frames);
        expectSame(projectAttached(node, { frames, ...save }), save.mapLayer(layer), JSON.stringify({ turn, freeAngle, crop, pad, outScale }));
      }
    }
  });

  it("keeps everything else it has", () => {
    const frames = makeFrames(geometryFromLegacy({ normalizedCrop: null }), { s1: S1 });
    const node = { ...attached(TEXT, frames), later: 1 };
    expect(projectAttached(node, { frames, toTarget: affine.identity(), target: S1 })).toMatchObject({ id: TEXT.id, text: "TOKYO", tracking: 0, later: 1, occlusion: null });
  });

  // However the photo was turned when it was put there.
  it("is where the save puts what the tools read of it, on the photo turned, straightened and cropped another way", () => {
    const first = makeFrames(geometryFromLegacy({ quarterTurns: 1, freeAngle: 4, normalizedCrop: CROPS[1] }), { s1: S1 });
    const nodes = LAYERS.map((layer) => attached(layer, first));
    for (const turn of TURNS) for (const freeAngle of ANGLES) for (const crop of CROPS) for (const pad of PADS) {
      const frames = makeFrames(geometryFromLegacy({ ...turn, freeAngle, normalizedCrop: crop }), { s1: S1 });
      const save = todaysSave({ fullW: frames.s2.w, fullH: frames.s2.h, crop, pad, outScale: 1 });
      for (const node of nodes) {
        const at = JSON.stringify({ turn, freeAngle, crop, pad });
        expectSame(projectAttached(node, { frames, ...save }), save.mapLayer(overPhoto(node, { frames })), at);
      }
    }
  });

  const geometries = () => {
    const base = geometryFromLegacy({ freeAngle: 7, normalizedCrop: { x: 0.2, y: 0.3, width: 0.5, height: 0.4 } });
    const all = [];
    for (const angle of [0, 7, -21.5]) {
      let turned = { ...base, angle };
      for (let i = 0; i < 4; i += 1) {
        all.push(turned, mirrorGeometry(turned, "h"), mirrorGeometry(turned, "v"));
        turned = turnGeometry(turned, 1);
      }
    }
    return all;
  };
  const MARK = { u: 0.41, v: 0.52 };
  const text = createTextLayer({ id: "t", anchor: MARK, fontSize: 100, shadowX: 0, shadowY: 4, shadowBlur: 8, strokeWidth: 0, glowBlur: 24, rotation: 3 });

  it("is on its mark of the photo, upright and as big against it, however the photo is turned, mirrored, straightened or cropped", () => {
    for (const geometry of geometries()) {
      const frames = makeFrames(geometry, { s1: S1 });
      const target = { w: frames.s3.w, h: frames.s3.h };
      const layer = projectAttached(text, { frames, toTarget: affine.identity(), target });
      const mark = affine.apply(frames.M("S1", "S3"), [MARK.u * S1.w, MARK.v * S1.h]);
      expect(Math.hypot(layer.x * target.w - mark[0], layer.y * target.h - mark[1])).toBeLessThan(1e-6);
      expect(layer.rotation).toBe(3);
      // In px of the photo: 100/1920 of its width.
      expect((layer.fontSize * target.w) / 1920).toBeCloseTo((100 * S1.w) / 1920, 9);
    }
  });

  it("is the same at any resolution of the photo", () => {
    for (const geometry of geometries()) {
      const at = (scale) => {
        const frames = makeFrames(geometry, { s1: { w: S1.w * scale, h: S1.h * scale } });
        return projectAttached(text, { frames, toTarget: affine.scale(0.7), target: { w: frames.s3.w * 0.7, h: frames.s3.h * 0.7 } });
      };
      expectSame(at(0.25), at(1), JSON.stringify(geometry));
    }
  });

  it("on an artboard: through the photo's place on it", () => {
    const geometry = geometryFromLegacy({ quarterTurns: 1, freeAngle: -4, normalizedCrop: { x: 0.2, y: 0.3, width: 0.5, height: 0.4 } });
    const { s3 } = makeFrames(geometry, { s1: S1 });
    const frames = makeFrames(geometry, { s1: S1, place: placeDriver({ s3, padTopLeft: { left: 0.15, top: 0.05 } }) });
    const short = Math.min(s3.w, s3.h);
    const pxPerR = 800;
    const target = { w: (s3.w / short + 0.25) * pxPerR, h: (s3.h / short + 0.25) * pxPerR };
    const toTarget = affine.mul(affine.scale(pxPerR), frames.M("S3", "A"));

    const layer = projectAttached(text, { frames, toTarget, target });
    const [x, y] = frames.P("S1n", "A")([MARK.u, MARK.v]);
    expect(layer.x * target.w).toBeCloseTo(x * pxPerR, 9);
    expect(layer.y * target.h).toBeCloseTo(y * pxPerR, 9);
    expect((layer.fontSize * target.w) / 1920).toBeCloseTo((100 / 1920) * (S1.w / short) * pxPerR, 9);

    // A picture is as placeAttached has it, its shape and all.
    const picture = createImageLayer({ id: "k", anchor: MARK, source: { kind: "file", path: "/a.png" }, scale: 0.18, rotation: -8 });
    const own = { w: 900, h: 600 };
    const matrix = affine.mul(affine.scale(pxPerR), placeAttached({ parentFrames: frames, anchor: MARK, scale: 0.18, rotation: -8, s3: own }));
    const placed = projectAttached(picture, { frames, toTarget, target });
    const [cx, cy] = affine.apply(matrix, [own.w / 2, own.h / 2]);
    expect(placed.x * target.w).toBeCloseTo(cx, 9);
    expect(placed.y * target.h).toBeCloseTo(cy, 9);
    expect(placed.scale * target.w).toBeCloseTo(own.w * Math.hypot(matrix[0], matrix[3]), 9);
    expect(placed.rotation).toBeCloseTo((Math.atan2(matrix[3], matrix[0]) * 180) / Math.PI, 9);
  });

  it("turns with a photo that is turned as a layer", () => {
    const frames = makeFrames(geometryFromLegacy({ normalizedCrop: null }), { s1: S1 });
    const toTarget = affine.mul(affine.translate(50, 60), affine.rotateDeg(20), affine.scale(0.1));
    const layer = projectAttached(text, { frames, toTarget, target: { w: 1000, h: 1000 } });
    expect(layer.rotation).toBeCloseTo(23, 9);
    expect((layer.fontSize * 1000) / 1920).toBeCloseTo((100 * S1.w * 0.1) / 1920, 9);
  });

  it("a wash turns with it, about the content's centre, and covers no more than the content", () => {
    const frames = makeFrames(geometryFromLegacy({ normalizedCrop: { x: 0.1, y: 0.2, width: 0.5, height: 0.6 } }), { s1: S1 });
    const target = { w: 1500, h: 1000 };
    const toTarget = affine.mul(affine.translate(800, 100), affine.rotateDeg(45), affine.scale(0.2));
    const { overlayRect, rotation } = projectAttached(createShapeLayer({ id: "w", edge: "left", coverage: 0.4 }), { frames, toTarget, target });
    expect(rotation).toBeCloseTo(45, 9);
    expect(overlayRect.width * target.w).toBeCloseTo(0.5 * S1.w * 0.2, 9);
    expect(overlayRect.height * target.h).toBeCloseTo(0.6 * S1.h * 0.2, 9);
    // Its corners, turned about its centre, are the content's.
    const box = { x: overlayRect.x * target.w, y: overlayRect.y * target.h, w: overlayRect.width * target.w, h: overlayRect.height * target.h };
    const [cx, cy] = [box.x + box.w / 2, box.y + box.h / 2];
    const turn = affine.mul(affine.translate(cx, cy), affine.rotateDeg(rotation), affine.translate(-cx, -cy));
    const content = affine.quad(toTarget, { x: 0, y: 0, w: frames.s3.w, h: frames.s3.h });
    affine.quad(turn, box).forEach(([x, y], i) => expect(Math.hypot(x - content[i][0], y - content[i][1])).toBeLessThan(1e-9));
  });

  it("a wash covers the content", () => {
    const frames = makeFrames(geometryFromLegacy({ freeAngle: 5, normalizedCrop: { x: 0.2, y: 0.3, width: 0.5, height: 0.4 } }), { s1: S1 });
    const toTarget = affine.mul(affine.translate(100, 50), affine.scale(0.5));
    const layer = projectAttached(createShapeLayer({ id: "w", edge: "left", coverage: 0.4 }), { frames, toTarget, target: { w: 2000, h: 1000 } });
    expect(layer).toMatchObject({ edge: "left", coverage: 0.4 });
    expect(drawn(layer)).toMatchObject({ overlayX: 0.05, overlayY: 0.05, overlayW: 0.75, overlayH: 0.8 });
  });
});
