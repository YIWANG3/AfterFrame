import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  applyDepthOcclusion, buildDepthOcclusion, depthMaskForView, depthMatrixForOutput, depthPlacement,
  drawDepthField, projectDepthMask,
} from "./depthProjection";
import { mockupById } from "../mockups";
import { mockupOutputScale } from "./mockupLayout";
import { getBasePlacement, resolveCanvasPad, transformOutputView } from "../imageMath";
import { placeEdit } from "../state/editorView";
import { photoPoint } from "../../../testing/photoPoint";
import { SoftCanvas } from "../../../testing/softCanvas";
import { affine, geometryFromLegacy, makeFrames } from "../../../../shared/editGeometry.mjs";
import { corpusEnv, corpusGroups, marginGroups } from "./testing/saveCorpus";
import { createTransition } from "../doc/transition";
import { photoOf } from "../doc/commands";
import { imageOf, planDocument } from "./renderPlan";

beforeAll(() => {
  vi.stubGlobal("document", { createElement: () => new SoftCanvas() });
  return () => vi.unstubAllGlobals();
});

const ORIENTS = [0, 1, 2, 3].flatMap((quarterTurns) => [false, true].flatMap((flipX) => (
  [false, true].map((flipY) => ({ quarterTurns, flipX, flipY }))
)));
// Each of the eight ways a photo can lie, once (a flipY is a flipX and a half turn).
const EIGHT = ORIENTS.filter((orient) => !orient.flipY);
const ANGLES = [0, 12.5, -30];
// The first reaches past the photo when it is straightened.
const CROPS = [
  { x: 0, y: 0, width: 1, height: 1 },
  { x: 0.3, y: 0.25, width: 0.4, height: 0.5 },
  { x: 0.41, y: 0.6, width: 0.2, height: 0.17 },
];

// Where a save puts the content (saveImage): the margins' fractions are of its
// short edge, the output around a camera is drawn smaller for a big photo.
const FRAMINGS = {
  "no margins": {},
  margins: { pad: { top: 0.1, right: 0.07, bottom: 0.31, left: 0.02 } },
  ratio: { aspect: "9:16", pad: { top: 0.05, right: 0, bottom: 0, left: 0 } },
  "camera, on its screen": { mockup: { id: "sony-a7-iv", fit: "contain", rotation: "auto", layout: "screen" } },
  "camera, stacked": { mockup: { id: "sony-a7-iv", fit: "fill", rotation: "auto", layout: "stack" }, pad: { top: 0.1, right: 0.1, bottom: 0.1, left: 0.1 } },
};

function framed(framing, frames) {
  const { w, h } = frames.s3;
  const pad = resolveCanvasPad(framing, w, h);
  const k = framing.mockup ? mockupOutputScale(mockupById(framing.mockup.id), framing.mockup, w, h) : 1;
  const short = Math.min(w, h) * k;
  return {
    k,
    contentRect: { x: pad.left * short, y: pad.top * short, width: w * k, height: h * k },
    width: w * k + (pad.left + pad.right) * short,
    height: h * k + (pad.top + pad.bottom) * short,
  };
}

function framesOf(state) {
  return makeFrames(geometryFromLegacy(state), { s1: state.s1 });
}

// depthMaskForView's of a plan that draws the photo at its own size box for box, with no
// lattice of whole pixels: M(S1 → S3) and the content's box there.
function plannedOf(state) {
  const frames = framesOf(state);
  return { matrix: frames.M("S1", "S3"), place: { x: 0, y: 0, w: frames.s3.w, h: frames.s3.h }, s1: state.s1 };
}

// A field of `fw` × `fh` whose depth (0..255) at the photo's (u, v) is depthAt.
function makeField(fw, fh, depthAt) {
  const canvas = new SoftCanvas(fw, fh);
  for (let y = 0; y < fh; y += 1) {
    for (let x = 0; x < fw; x += 1) {
      const depth = depthAt((x + 0.5) / fw, (y + 0.5) / fh);
      canvas.pixels.set([depth, depth, depth, 255], (y * fw + x) * 4);
    }
  }
  return { canvas, fw, fh };
}

const FIELD_SIZES = [[518, 392], [64, 64]]; // the model's, and the specs' test field

describe("the matrices", () => {
  it("put the output's every point on the photo where the editor's state says: turns, mirrors, angle, crop, margins", () => {
    let checked = 0;
    const scales = new Set();
    for (const s1 of [{ w: 1600, h: 1000 }, { w: 3000, h: 4000 }, { w: 6007, h: 4001 }]) {
      for (const orient of ORIENTS) {
        for (const freeAngle of ANGLES) {
          for (const normalizedCrop of CROPS) {
            const state = { s1, ...orient, freeAngle, normalizedCrop };
            const frames = framesOf(state);
            for (const [name, framing] of Object.entries(FRAMINGS)) {
              const { k, contentRect } = framed(framing, frames);
              scales.add(k);
              const toPhoto = affine.invert(depthMatrixForOutput({ frames, contentRect }));
              for (const [fx, fy] of [[0.1, 0.2], [0.9, 0.4], [0.5, 0.5], [0.25, 0.95]]) {
                const point = [contentRect.x + fx * contentRect.width, contentRect.y + fy * contentRect.height];
                const [x, y] = affine.apply(toPhoto, point);
                const [u, v] = photoPoint((fx * contentRect.width) / k, (fy * contentRect.height) / k, state);
                const off = Math.max(Math.abs(x / s1.w - u), Math.abs(y / s1.h - v));
                if (off > 1e-9) throw new Error(`${JSON.stringify(state)} ${name}: off by ${off}`);
                checked += 1;
              }
            }
          }
        }
      }
    }
    expect(checked).toBe(3 * 16 * 3 * 3 * 5 * 4);
    expect([...scales].some((k) => k < 0.9)).toBe(true); // a camera did bring the output down
  });

  it("put a field's middle of a px on the photo's own, whatever the field's shape, and one px further in for the repeated edge", () => {
    for (const [fw, fh] of FIELD_SIZES) {
      const s1 = { w: 6007, h: 4001 };
      const m = depthPlacement({ fw, fh }, s1);
      const [x, y] = affine.apply(m, [1 + 10.5, 1 + 3.5]);
      expect(x).toBeCloseTo((10.5 / fw) * s1.w, 8);
      expect(y).toBeCloseTo((3.5 / fh) * s1.h, 8);
    }
  });
});

describe("buildDepthOcclusion", () => {
  // The alpha of a layer's mask at a depth, until the masks went with the photo:
  // what saved edits with depth came out by.
  function alphaBefore(depth, zPosition, feather) {
    const z = Math.max(0, Math.min(1, zPosition));
    const f = Math.max(0, Math.min(0.5, feather));
    const lo = Math.max(0, z - f / 2);
    const hi = Math.min(1, z + f / 2);
    const d = depth / 255;
    if (d <= lo) return 255;
    if (d >= hi) return 0;
    return Math.round((1 - (d - lo) / (hi - lo)) * 255);
  }

  it("hides what a mask took away before, to the bit, at every depth, position and feather", () => {
    const field = makeField(16, 16, (u, v) => Math.floor(v * 16) * 16 + Math.floor(u * 16)); // 0..255
    for (const z of [-0.5, 0, 0.02, 0.3, 0.5, 0.77, 0.98, 1, 4]) {
      for (const feather of [-1, 0, 0.08, 0.3, 0.5, 2]) {
        const now = buildDepthOcclusion({ ...field }, z, feather);
        for (let depth = 0; depth < 256; depth += 1) {
          const [x, y] = [depth % 16, Math.floor(depth / 16)];
          expect(now.at(x + 1, y + 1)[3], `depth ${depth}, z ${z}, feather ${feather}`).toBe(255 - alphaBefore(depth, z, feather));
        }
      }
    }
  });

  it("repeats the field's outermost px once around it, and keeps its pixels in memory", () => {
    const field = makeField(5, 3, (u, v) => (Math.floor(v * 3) * 5 + Math.floor(u * 5)) * 16);
    const occlusion = buildDepthOcclusion(field, 0.4, 0.5);
    expect([occlusion.width, occlusion.height]).toEqual([7, 5]);
    for (let y = 0; y < 5; y += 1) {
      for (let x = 0; x < 7; x += 1) {
        const inner = [Math.min(Math.max(x, 1), 5), Math.min(Math.max(y, 1), 3)];
        expect(occlusion.at(x, y)).toEqual(occlusion.at(...inner));
      }
    }
    expect(new Set([1, 2, 3].map((y) => occlusion.at(3, y)[3])).size).toBe(3);
    expect(occlusion.options).toEqual({ willReadFrequently: true });
  });

  it("makes a position's once, and only the last few of a field are kept", () => {
    const field = makeField(4, 4, () => 100);
    const first = buildDepthOcclusion(field, 0.5, 0.08);
    expect(buildDepthOcclusion(field, 0.5, 0.08)).toBe(first);
    expect(buildDepthOcclusion(field, 0.5, 0.09)).not.toBe(first);
    expect(buildDepthOcclusion(field, 0.51, 0.08)).not.toBe(first);
    expect(buildDepthOcclusion({ ...field }, 0.5, 0.08)).not.toBe(first); // another field
    // In use all along, so never the one to go.
    for (let i = 0; i < 40; i += 1) {
      buildDepthOcclusion(field, i / 100, 0.2);
      expect(buildDepthOcclusion(field, 0.5, 0.08)).toBe(first);
    }
    const second = buildDepthOcclusion(field, 0.1, 0.1);
    for (let i = 0; i < 40; i += 1) buildDepthOcclusion(field, i / 100, 0.3);
    expect(buildDepthOcclusion(field, 0.1, 0.1)).not.toBe(second);
  });
});

// Four depths, and the alpha each leaves of a layer at 0.5 with a feather of
// 0.5 (the ramp goes from 0.25 to 0.75): [top-left, top-right, bottom-left,
// bottom-right] of the photo.
const QUADRANTS = [10, 100, 160, 250];
const LEFT_OF = [255, 183, 63, 0];
const Z = 0.5;
const FEATHER = 0.5;
const quadrant = (u, v) => (v < 0.5 ? 0 : 2) + (u < 0.5 ? 0 : 1);

// Every px of `mask` (alpha) against the photo point under its middle. px near
// where two quadrants, or the content and what is around it, meet are blends:
// skipped, as are those at the photo's edge and past it where it is turned
// inside the box. Returns how many px of each quadrant were looked at.
function checkQuadrants(mask, contentRect, state, label) {
  const seen = [0, 0, 0, 0];
  const frames = framesOf(state);
  const kx = frames.s3.w / contentRect.width;
  const ky = frames.s3.h / contentRect.height;
  // Field px are 1/64 of the photo at most, mask px are about as big.
  const blend = 0.03;
  for (let y = 0; y < mask.height; y += 1) {
    for (let x = 0; x < mask.width; x += 1) {
      const alpha = mask.at(x, y)[3];
      const inX = x + 0.5 - contentRect.x;
      const inY = y + 0.5 - contentRect.y;
      const edge = Math.min(inX, contentRect.width - inX, inY, contentRect.height - inY);
      if (edge < -1) {
        if (alpha !== 255) throw new Error(`${label}: ${alpha} at ${x},${y}, off the photo`);
        continue;
      }
      if (edge < 1) continue;
      const [u, v] = photoPoint(inX * kx, inY * ky, state);
      const past = state.freeAngle ? blend : 0; // a straightened photo's whole box is more than the photo
      if (Math.min(u, v, 1 - u, 1 - v) < past || Math.abs(u - 0.5) < blend || Math.abs(v - 0.5) < blend) continue;
      const q = quadrant(u, v);
      if (Math.abs(alpha - LEFT_OF[q]) > 2) throw new Error(`${label}: ${alpha} at ${x},${y}, not ${LEFT_OF[q]}`);
      seen[q] += 1;
    }
  }
  return seen;
}

describe("the mask's pixels", () => {
  const fields = FIELD_SIZES.map(([fw, fh]) => makeField(fw, fh, (u, v) => QUADRANTS[quadrant(u, v)]));
  const shapes = { landscape: { w: 1600, h: 1000 }, portrait: { w: 900, h: 1400 } };

  for (const [shape, s1] of Object.entries(shapes)) {
    for (const field of fields) {
      it(`show a layer where the photo under it is far, ${shape}, a ${field.fw} × ${field.fh} field: turns, mirrors, angles, crops, margins`, () => {
        const occlusion = buildDepthOcclusion(field, Z, FEATHER);
        const placement = depthPlacement(field, s1);
        let cases = 0;
        for (const orient of EIGHT) {
          for (const freeAngle of ANGLES) {
            for (const normalizedCrop of [CROPS[0], CROPS[1]]) {
              for (const name of ["no margins", "margins", "camera, stacked"]) {
                const state = { s1, ...orient, freeAngle, normalizedCrop };
                const frames = framesOf(state);
                const full = framed(FRAMINGS[name], frames);
                // Small enough to be quick; a fraction of a px is what it comes to.
                const k = 72 / Math.max(full.width, full.height);
                const contentRect = Object.fromEntries(Object.entries(full.contentRect).map(([side, n]) => [side, n * k]));
                const size = { width: Math.round(full.width * k), height: Math.round(full.height * k) };
                const mask = projectDepthMask(
                  occlusion, placement, depthMatrixForOutput({ frames, contentRect }), size,
                  name === "no margins" ? null : contentRect,
                );
                const label = `${JSON.stringify(state)} ${name}`;
                const seen = checkQuadrants(mask, contentRect, state, label);
                if (seen.some((n) => n < 12)) throw new Error(`${label}: too few px to tell, ${seen}`);
                cases += 1;
              }
            }
          }
        }
        expect(cases).toBe(8 * 3 * 2 * 3);
      });
    }
  }

  // An edge along a diagonal of the photo, straightened: a field that is not
  // the photo's shape used to shear it (review F3).
  it("keep a straightened edge straight: the same direction for every field shape", () => {
    const s1 = { w: 1600, h: 1000 };
    const state = { s1, freeAngle: 12, normalizedCrop: { x: 0.2, y: 0.2, width: 0.6, height: 0.6 } };
    const frames = framesOf(state);
    const size = { width: 192, height: 120 };
    const contentRect = { x: 0, y: 0, ...size };
    for (const [fw, fh] of FIELD_SIZES) {
      const field = makeField(fw, fh, (u) => (u < 0.5 ? 0 : 255));
      const mask = projectDepthMask(
        buildDepthOcclusion(field, 0.5, 0), depthPlacement(field, s1), depthMatrixForOutput({ frames, contentRect }), size,
      );
      // How far along a row the layer shows, the pixel it ends in included.
      const end = (y) => Array.from({ length: size.width }, (_, x) => mask.at(x, y)[3] / 255).reduce((a, b) => a + b, 0);
      const lean = Math.atan((end(10) - end(110)) / 100) * (180 / Math.PI);
      expect(Math.abs(lean - 12), `${fw} × ${fh}: ${lean}°`).toBeLessThan(0.3);
    }
  });

  it("leave everything that is not the content as it was, to the bit, and no seam along its edge", () => {
    const s1 = { w: 1600, h: 1000 };
    const near = makeField(64, 64, () => 255);
    const far = makeField(64, 64, () => 0);
    for (const freeAngle of ANGLES) {
      for (const normalizedCrop of CROPS) {
        const frames = framesOf({ s1, freeAngle, normalizedCrop });
        const size = { width: 90, height: 70 };
        // Its edges are not on whole px.
        const contentRect = { x: 11.3, y: 9.6, width: 61.45, height: (61.45 * frames.s3.h) / frames.s3.w };
        const matrix = depthMatrixForOutput({ frames, contentRect });
        const pastThePhoto = freeAngle !== 0 && normalizedCrop === CROPS[0]; // in its corners
        for (const field of [near, far]) {
          const layer = new SoftCanvas(size.width, size.height);
          const ctx = layer.getContext("2d");
          ctx.setTransform(2, 0, 0, 2, 5, 5); // whatever the layer was drawn with
          for (let i = 0; i < layer.pixels.length; i += 4) layer.pixels.set([200, 30, 10, (i / 4) % 256], i);
          const before = layer.pixels.slice();
          applyDepthOcclusion(ctx, buildDepthOcclusion(field, 0.5, 0.08), depthPlacement(field, s1), matrix, contentRect);
          for (let y = 0; y < size.height; y += 1) {
            for (let x = 0; x < size.width; x += 1) {
              const i = (y * size.width + x) * 4;
              const was = before.subarray(i, i + 4);
              const now = layer.pixels.subarray(i, i + 4);
              const cover = (from, length, n) => Math.max(0, Math.min(n + 1, from + length) - Math.max(n, from));
              const share = cover(contentRect.x, contentRect.width, x) * cover(contentRect.y, contentRect.height, y);
              let ok;
              if (field === far || share === 0) ok = now.every((n, c) => n === was[c]);
              else if (pastThePhoto) continue;
              else if (share === 1) ok = now[3] === 0;
              else ok = Math.abs(now[3] - was[3] * (1 - share)) < 45; // the edge's 4 × 4 samples
              if (!ok) throw new Error(`${x},${y} (${freeAngle}°, ${share} of it content): ${now} from ${was}`);
            }
          }
          // The context is the caller's again.
          expect(ctx.globalCompositeOperation).toBe("source-over");
          expect(ctx.matrix).toEqual([2, 0, 0, 2, 5, 5]);
          expect(ctx.clips).toEqual([]);
        }
      }
    }
  });

  it("hide nothing past the photo's edge, where a crop reaches over it", () => {
    const s1 = { w: 100, h: 100 };
    const state = { s1, normalizedCrop: { x: -0.5, y: 0, width: 1.5, height: 1 } };
    const field = makeField(8, 8, () => 255);
    const mask = projectDepthMask(
      buildDepthOcclusion(field, 0.5, 0), depthPlacement(field, s1),
      depthMatrixForOutput({ frames: framesOf(state), contentRect: { x: 0, y: 0, width: 150, height: 100 } }),
      { width: 150, height: 100 },
    );
    // The repeated edge is one field px (12.5) wide.
    for (const x of [0, 20, 36]) expect(mask.at(x, 50)).toEqual([255, 255, 255, 255]);
    for (const x of [51, 100, 149]) expect(mask.at(x, 50)[3]).toBe(0);
  });

  it("are read without waiting for the GPU", () => {
    const field = makeField(8, 8, () => 0);
    const mask = projectDepthMask(buildDepthOcclusion(field, 0.5, 0), affine.identity(), affine.identity(), { width: 5, height: 5 });
    expect(mask.options).toEqual({ willReadFrequently: true });
  });

  it("are drawn the cheaper way in a preview's mask, which a slider makes over and over, and the best way on a save", () => {
    const occlusion = buildDepthOcclusion(makeField(8, 8, () => 0), 0.5, 0);
    const ctx = new SoftCanvas(5, 5).getContext("2d");
    const smoothing = [];
    const drawn = vi.spyOn(Object.getPrototypeOf(ctx), "drawImage").mockImplementation(function draw() {
      smoothing.push(this.imageSmoothingQuality);
    });
    projectDepthMask(occlusion, affine.identity(), affine.identity(), { width: 5, height: 5 });
    applyDepthOcclusion(ctx, occlusion, affine.identity(), affine.identity());
    drawn.mockRestore();
    expect(smoothing).toEqual(["medium", "high"]);
  });
});

describe("depthMaskForView", () => {
  const s1 = { w: 1600, h: 1000 };
  const field = { fw: 518, fh: 392 };
  const base = { s1, quarterTurns: 0, freeAngle: 0, normalizedCrop: { x: 0, y: 0, width: 1, height: 1 } };
  // The content on screen, `scale` screen px per photo px, with margins around.
  function viewOf(state, { scale = 0.5, x = 40, y = 25, pad = null } = {}) {
    const { s3 } = framesOf(state);
    const contentRect = { x, y, width: s3.w * scale, height: s3.h * scale };
    const p = pad || { top: 0, right: 0, bottom: 0, left: 0 };
    return {
      contentRect,
      rect: {
        x: x - p.left * scale, y: y - p.top * scale,
        width: contentRect.width + (p.left + p.right) * scale,
        height: contentRect.height + (p.top + p.bottom) * scale,
      },
    };
  }
  const maskOf = (state, view = viewOf(state)) => depthMaskForView({ ...plannedOf(state), view, field });
  const margins = { top: 100, right: 60, bottom: 300, left: 60 };
  const none = { top: 0, right: 0, bottom: 0, left: 0 };

  it("has as many px as show all of the field, 1024 at most on either side, and is the view's shape", () => {
    const whole = maskOf(base);
    expect([whole.width, whole.height]).toEqual([1024, 640]);
    expect(whole.clip).toBe(null);
    // A tenth of the photo holds 52 of the field's px across: twice that.
    const tight = maskOf({ ...base, normalizedCrop: { x: 0.4, y: 0.4, width: 0.1, height: 0.1 } });
    expect([tight.width, tight.height]).toEqual([125, 78]); // 392 across 1000 px is the denser way
    expect(maskOf({ ...base, quarterTurns: 1 })).toMatchObject({ width: 640, height: 1024 });
    // Of a portrait photo, 518 across 1000 px is.
    const portrait = { ...base, s1: { w: 1000, h: 1600 }, normalizedCrop: { x: 0.4, y: 0.4, width: 0.1, height: 0.1 } };
    expect(maskOf(portrait)).toMatchObject({ width: 104, height: 166 });
    // Less than half a px high.
    expect(maskOf({ ...base, normalizedCrop: { x: 0, y: 0.5, width: 1, height: 0.0004 } })).toMatchObject({ width: 1024, height: 1 });
    const framed_ = maskOf(base, viewOf(base, { pad: margins }));
    expect([framed_.width, framed_.height]).toEqual([1024, 833]); // 1720 × 1400
  });

  it("is not smaller for a tight crop with a margin, whose edge is sharp in the file", () => {
    const tight = { ...base, normalizedCrop: { x: 0.4, y: 0.4, width: 0.1, height: 0.1 } };
    for (const side of ["top", "right", "bottom", "left"]) {
      const mask = maskOf(tight, viewOf(tight, { pad: { ...none, [side]: 12 } }));
      expect(Math.max(mask.width, mask.height), side).toBe(1024);
    }
    // And so on screen: the margin in front, the near photo hiding, to within
    // a px of where they meet, shown 900 px wide.
    const near = makeField(64, 64, () => 255);
    const view = viewOf(tight, { scale: 900 / 160, pad: { top: 10, right: 10, bottom: 25, left: 10 } });
    const mask = depthMaskForView({ ...plannedOf(tight), view, field: near });
    const shown = projectDepthMask(buildDepthOcclusion(near, 0.5, 0.08), mask.placement, mask.matrix, mask, mask.clip);
    const at = (x) => shown.sample((x * mask.width) / view.rect.width, mask.height / 2)[3]; // as CSS stretches it
    const edge = view.contentRect.x - view.rect.x;
    expect([at(edge - 1.5), at(edge + 1.5)]).toEqual([255, 0]);
  });

  it("clips a margin on any one side, and does not take float noise for one", () => {
    const tight = { ...base, normalizedCrop: { x: 0.4, y: 0.4, width: 0.1, height: 0.1 } };
    for (const side of ["top", "right", "bottom", "left"]) {
      for (const px of [300, 1]) expect(maskOf(base, viewOf(base, { pad: { ...none, [side]: px } })).clip, side).not.toBe(null);
      const noise = maskOf(tight, viewOf(tight, { pad: { ...none, [side]: 1e-9 } }));
      expect(noise, side).toMatchObject({ width: 125, height: 78, clip: null });
    }
  });

  it("puts the photo where the view shows it, in the mask's px", () => {
    for (const orient of ORIENTS) {
      for (const freeAngle of ANGLES) {
        for (const normalizedCrop of CROPS) {
          for (const pad of [null, margins]) {
            const state = { s1, ...orient, freeAngle, normalizedCrop };
            const view = viewOf(state, { scale: 0.37, pad });
            const mask = maskOf(state, view);
            const back = affine.invert(mask.matrix);
            for (const [fx, fy] of [[0.1, 0.2], [0.8, 0.3], [0.45, 0.95]]) {
              // The same point of the view, as a fraction of its rect.
              const shown = [view.contentRect.x + fx * view.contentRect.width, view.contentRect.y + fy * view.contentRect.height];
              const onMask = [
                ((shown[0] - view.rect.x) / view.rect.width) * mask.width,
                ((shown[1] - view.rect.y) / view.rect.height) * mask.height,
              ];
              const [x, y] = affine.apply(back, onMask);
              const [u, v] = photoPoint((fx * view.contentRect.width) / 0.37, (fy * view.contentRect.height) / 0.37, state);
              expect(x / s1.w).toBeCloseTo(u, 9);
              expect(y / s1.h).toBeCloseTo(v, 9);
            }
            if (!pad) expect(mask.clip).toBe(null);
            else {
              expect(mask.clip.x / mask.width).toBeCloseTo((view.contentRect.x - view.rect.x) / view.rect.width, 9);
              expect(mask.clip.y / mask.height).toBeCloseTo((view.contentRect.y - view.rect.y) / view.rect.height, 9);
              expect(mask.clip.width / mask.width).toBeCloseTo(view.contentRect.width / view.rect.width, 9);
              expect(mask.clip.height / mask.height).toBeCloseTo(view.contentRect.height / view.rect.height, 9);
            }
            expect(mask.placement).toEqual(depthPlacement(field, s1));
          }
        }
      }
    }
  });

  // Margins as wide as what the crop took off.
  it("takes a view that is more than the content", () => {
    const state = { ...base, normalizedCrop: { x: 0.25, y: 0.1, width: 0.5, height: 0.8 } };
    const view = {
      rect: { x: 10, y: 20, width: 800, height: 500 },
      contentRect: { x: 10 + 200, y: 20 + 50, width: 400, height: 400 },
    };
    const mask = maskOf(state, view);
    // Nothing is turned, so the photo is the whole rect.
    expect(affine.apply(mask.matrix, [0, 0]).map((n) => Math.abs(n) < 1e-9)).toEqual([true, true]);
    const [x, y] = affine.apply(mask.matrix, [s1.w, s1.h]);
    expect([x, y].map((n) => Math.round(n * 1e6) / 1e6)).toEqual([mask.width, mask.height]);
    expect(mask.clip.width).toBeCloseTo(mask.width / 2, 9);
  });

  it("takes the editor's own output view, crop and margins, however it is panned and scaled", () => {
    const viewport = { width: 1440, height: 860 };
    const preview = { width: 1600, height: 1000 };
    const placement = getBasePlacement(viewport, preview);
    // Cropped to `box` (fractions of the photo).
    const maskIn = (box, canvas, transform) => {
      const crop = { cx: box.x + box.width / 2, cy: box.y + box.height / 2, w: box.width, h: box.height };
      const { outputView: view } = placeEdit({ crop, freeAngle: 0, canvas }, 1, preview, placement);
      return maskOf({ ...base, normalizedCrop: crop }, transform ? transformOutputView(view, transform) : view);
    };
    const WHOLE = CROPS[0];
    const LEFT_HALF = { x: 0, y: 0, width: 0.5, height: 1 };
    // Where the photo is, as fractions of the mask.
    const photoIn = (mask) => {
      const [x, y] = affine.apply(mask.matrix, [0, 0]);
      const [x1, y1] = affine.apply(mask.matrix, [s1.w, s1.h]);
      return [x / mask.width, y / mask.height, (x1 - x) / mask.width, (y1 - y) / mask.height];
    };
    const close = (got, expected) => expected.forEach((n, i) => expect(got[i]).toBeCloseTo(n, 9));

    close(photoIn(maskIn(WHOLE, null)), [0, 0, 1, 1]);
    close(photoIn(maskIn(LEFT_HALF, null)), [0, 0, 2, 1]);
    close(photoIn(maskIn({ x: 0.2, y: 0.1, width: 0.4, height: 0.5 }, null)), [-0.5, -0.2, 2.5, 2]);
    for (const box of [WHOLE, LEFT_HALF]) expect(maskIn(box, null).clip).toBe(null);
    const canvas = { pad: { top: 0.1, right: 0.2, bottom: 0.3, left: 0.2 } };
    // 1600 × 1000 in margins of 100, 200, 300 and 200 px; then 800 × 1000, the short edge 800.
    close(photoIn(maskIn(WHOLE, canvas)), [0.1, 100 / 1400, 0.8, 1000 / 1400]);
    close(photoIn(maskIn(LEFT_HALF, canvas)), [160 / 1120, 80 / 1320, 1600 / 1120, 1000 / 1320]);
    const { clip, width, height } = maskIn(LEFT_HALF, canvas);
    close([clip.x / width, clip.y / height, clip.width / width, clip.height / height], [160 / 1120, 80 / 1320, 800 / 1120, 1000 / 1320]);
    for (const box of [WHOLE, LEFT_HALF]) {
      expect(maskIn(box, canvas, { scale: 1.7, x: 33, y: -12 }).key).toBe(maskIn(box, canvas).key);
    }
  });

  it("has a key that stays while the view is moved, zoomed or resized, and changes with the geometry", () => {
    const state = { ...base, freeAngle: 12, quarterTurns: 1, normalizedCrop: { x: 0.2, y: 0.25, width: 0.55, height: 0.5 } };
    const keys = new Set();
    for (const pad of [null, margins]) {
      const key = maskOf(state, viewOf(state, { pad })).key;
      expect(key).not.toMatch(/NaN|undefined/);
      keys.add(key);
      for (const [scale, x, y] of [[0.5, -900.123, 33.3], [0.317, 40, 25], [1.7, 12.001, -5], [0.1234567, 1 / 3, 2 / 7]]) {
        expect(maskOf(state, viewOf(state, { scale, x, y, pad })).key).toBe(key);
      }
      // Drawn again from a smaller picture of the same photo.
      const small = { ...state, s1: { w: 800, h: 500 } };
      expect(depthMaskForView({ ...plannedOf(small), view: viewOf(small, { scale: 1, pad: pad && Object.fromEntries(Object.entries(pad).map(([side, n]) => [side, n / 2])) }), field }).key).toBe(key);
    }
    for (const change of [
      { freeAngle: 12.1 }, { quarterTurns: 3 }, { flipX: true }, { flipY: true }, { quarterTurns: 0 },
      { normalizedCrop: { ...state.normalizedCrop, x: 0.201 } },
    ]) keys.add(maskOf({ ...state, ...change }).key);
    keys.add(maskOf(state, viewOf(state, { pad: { ...margins, left: 61 } })).key);
    keys.add(depthMaskForView({ ...plannedOf(state), view: viewOf(state), field, maxEdge: 300 }).key);
    expect(keys.size).toBe(2 + 6 + 1 + 1);
  });

  it("keeps its size where half a px is left over, zoomed to any size", () => {
    const state = { ...base, s1: { w: 2048, h: 1281 } }; // 1024 × 640.5
    const keys = new Set();
    for (let i = 1; i <= 500; i += 1) keys.add(maskOf(state, viewOf(state, { scale: i / 701, x: i / 3, y: i / 7 })).key);
    expect(keys.size).toBe(1);
  });

  it("keeps its key where a number in it is half of the last digit: 3024 × 4032 on 4:5 has 25.59375 px beside it", () => {
    const portrait = { ...base, s1: { w: 3024, h: 4032 } };
    for (const state of [portrait, { ...base, s1: { w: 4032, h: 3024 }, quarterTurns: 1 }]) {
      const keys = new Set();
      for (let i = 1; i <= 500; i += 1) {
        keys.add(maskOf(state, viewOf(state, { scale: i / 701, x: i / 3, y: i / 7, pad: { ...none, right: 100.8, left: 100.8 } })).key);
      }
      expect([...keys]).toHaveLength(1);
    }
  });

  it("has another key for a crop moved or stretched one way only", () => {
    const at = (x, y) => maskOf({ ...base, normalizedCrop: { x, y, width: 0.5, height: 0.5 } }).key;
    expect(new Set([at(0.25, 0.25), at(0.251, 0.25), at(0.25, 0.251)]).size).toBe(3);
    // By less than makes the mask a px bigger.
    for (const quarterTurns of [0, 1, 2, 3]) {
      const of = ([width, height]) => maskOf({ ...base, quarterTurns, normalizedCrop: { x: 0, y: 0, width, height } });
      const masks = [[0.5, 0.5], [0.5001, 0.5], [0.5, 0.5001]].map(of);
      for (const { width, height } of masks) expect([width, height]).toEqual([masks[0].width, masks[0].height]);
      expect(new Set(masks.map(({ key }) => key)).size).toBe(3);
    }
    // By just what makes it bigger: all that is in both is in the same place.
    const square = { ...base, s1: { w: 1000, h: 1000 } };
    const sizes = [[0.25, 0.25], [0.5, 0.25], [0.25, 0.5]].map(([width, height]) => {
      const state = { ...square, normalizedCrop: { x: 0.25, y: 0.25, width, height } };
      return depthMaskForView({ ...plannedOf(state), view: viewOf(state), field: { fw: 500, fh: 500 } });
    });
    for (const { matrix } of sizes) matrix.forEach((n, i) => expect(n).toBeCloseTo(sizes[0].matrix[i], 9));
    expect(new Set(sizes.map(({ key }) => key)).size).toBe(3);
  });

  it("tells a margin from the photo it took the place of, on any side and however much", () => {
    const whole = maskOf(base);
    const keys = new Set([whole.key]);
    for (const share of [0.25, 0.5]) {
      for (const [side, normalizedCrop] of Object.entries({
        top: { x: 0, y: share, width: 1, height: 1 - share },
        right: { x: 0, y: 0, width: 1 - share, height: 1 },
        bottom: { x: 0, y: 0, width: 1, height: 1 - share },
        left: { x: share, y: 0, width: 1 - share, height: 1 },
      })) {
        const cropped = { ...base, normalizedCrop };
        const across = side === "left" || side === "right" ? s1.w : s1.h;
        const bordered = maskOf(cropped, viewOf(cropped, { pad: { ...none, [side]: share * across } }));
        expect([bordered.width, bordered.height]).toEqual([whole.width, whole.height]);
        bordered.matrix.forEach((n, i) => expect(n).toBeCloseTo(whole.matrix[i], 9));
        keys.add(bordered.key);
      }
    }
    expect(keys.size).toBe(1 + 2 * 4);
  });

  it("tells two crops of a big photo apart that are half a mask px from each other", () => {
    const big = { ...base, s1: { w: 11648, h: 8736 }, normalizedCrop: { x: 0.1, y: 0.1, width: 0.5, height: 0.5 } };
    const moved = { ...big, normalizedCrop: { ...big.normalizedCrop, x: 0.1 + 0.25 / 1024 } };
    expect(maskOf(big).key).not.toBe(maskOf(moved).key);
  });

  it("makes what the save before the plan made, of a photo drawn box for box: the same mask at the mask's size", () => {
    const quads = makeField(64, 64, (u, v) => QUADRANTS[quadrant(u, v)]);
    const state = { ...base, quarterTurns: 1, flipX: true, freeAngle: 12.5, normalizedCrop: { x: 0.25, y: 0.3, width: 0.5, height: 0.4 } };
    const view = viewOf(state, { pad: margins });
    const mask = depthMaskForView({ ...plannedOf(state), view, field: quads, maxEdge: 110 });
    const occlusion = buildDepthOcclusion(quads, Z, FEATHER);
    const shown = projectDepthMask(occlusion, mask.placement, mask.matrix, mask, mask.clip);
    expect(checkQuadrants(shown, mask.clip, state, "preview").every((n) => n >= 20)).toBe(true);
    const saved = projectDepthMask(
      occlusion, depthPlacement(quads, s1), depthMatrixForOutput({ frames: framesOf(state), contentRect: mask.clip }), mask, mask.clip,
    );
    expect(saved.pixels).toEqual(shown.pixels);
  });
});

// The editor's mask is of the document's own plan, a view at scale 1 (EditorOverlay's
// depthMask), which is the export at the photo's own size: the depth on the lattice the
// file's pixels are on (R4's C7).
describe("depthMaskForView, of the document's plan", () => {
  const field = { fw: 518, fh: 392 };
  const entries = new Map();
  function planned(name, target) {
    if (!entries.size) for (const one of corpusGroups()["layers/depth"]()) entries.set(one.name, one);
    const entry = entries.get(name);
    const transition = createTransition({ s1: entry.s1, blobs: entry.blobs, env: () => corpusEnv(entry.exif) });
    const sources = { [photoOf(entry.doc).source.sid]: entry.s1 };
    const plan = planDocument(entry.doc, transition.layoutOf(entry.doc), target, { sources });
    return { s1: entry.s1, plan, image: imageOf(plan) };
  }
  // The artboard shown `k` view px to a px of the plan, at (x, y).
  function shownAt({ plan, image }, k, x = 33, y = 21) {
    const { place } = image;
    return {
      rect: { x, y, width: plan.size.w * k, height: plan.size.h * k },
      contentRect: { x: x + place.x * k, y: y + place.y * k, width: place.w * k, height: place.h * k },
    };
  }
  const corners = ({ w, h }) => [[0, 0], [w, 0], [0, h], [w, h], [0.3 * w, 0.6 * h]];

  it("has the depth where the export draws the photo's pixels, put on the output view: straightened and cropped", () => {
    const view = planned("layers/depth-behind-straight", { kind: "view", scale: 1 });
    const exported = planned("layers/depth-behind-straight", { kind: "export", native: true });
    const { s1 } = view;
    // The save masks where it draws the photo.
    expect(exported.image.masks.depth.matrix).toEqual(exported.image.source.matrix);
    const shown = shownAt(view, 0.41);
    expect(shown.rect).toEqual(shown.contentRect); // no margins
    const mask = depthMaskForView({ matrix: view.image.source.matrix, place: view.image.place, s1, view: shown, field });
    expect(mask.clip).toBe(null);
    const { place } = exported.image;
    for (const point of corners(s1)) {
      const [fx, fy] = affine.apply(exported.image.source.matrix, point);
      const onView = [
        shown.contentRect.x + ((fx - place.x) * shown.contentRect.width) / place.w,
        shown.contentRect.y + ((fy - place.y) * shown.contentRect.height) / place.h,
      ];
      const onMask = [
        ((onView[0] - shown.rect.x) * mask.width) / shown.rect.width,
        ((onView[1] - shown.rect.y) * mask.height) / shown.rect.height,
      ];
      const [mx, my] = affine.apply(mask.matrix, point);
      expect(Math.abs(mx - onMask[0]) + Math.abs(my - onMask[1]), String(point)).toBeLessThan(1e-9);
    }
    // Where the save before the plan put it, by the crop's corner: over a px off on the file.
    const before = depthMatrixForOutput({
      frames: makeFrames(exported.image.geometry, { s1 }), contentRect: { x: place.x, y: place.y, width: place.w, height: place.h },
    });
    const off = Math.max(...corners(s1).map((point) => {
      const [ax, ay] = affine.apply(before, point);
      const [bx, by] = affine.apply(exported.image.source.matrix, point);
      return Math.hypot(ax - bx, ay - by);
    }));
    expect(off).toBeGreaterThan(1);
  });

  it("makes what the save makes, in margins: the same mask at the mask's size", () => {
    const quads = makeField(64, 64, (u, v) => QUADRANTS[quadrant(u, v)]);
    const name = "layers/depth-behind-fractional-margins";
    const view = planned(name, { kind: "view", scale: 1 });
    const exported = planned(name, { kind: "export", native: true });
    const shown = shownAt(view, 0.23);
    const mask = depthMaskForView({ matrix: view.image.source.matrix, place: view.image.place, s1: view.s1, view: shown, field: quads, maxEdge: 128 });
    expect(mask.clip).not.toBe(null);
    const occlusion = buildDepthOcclusion(quads, Z, FEATHER);
    const preview = projectDepthMask(occlusion, mask.placement, mask.matrix, mask, mask.clip);
    // The file's mask, made at the mask's size: its px to the mask's by the photo's box.
    const { place, masks: { depth } } = exported.image;
    expect(depth.clip).toEqual({ x: place.x, y: place.y, width: place.w, height: place.h });
    const toMask = affine.mul(
      affine.translate(mask.clip.x, mask.clip.y), affine.scale(mask.clip.width / place.w, mask.clip.height / place.h), affine.translate(-place.x, -place.y),
    );
    const saved = projectDepthMask(occlusion, depthPlacement(quads, view.s1), affine.mul(toMask, depth.matrix), mask, mask.clip);
    expect(saved.pixels).toEqual(preview.pixels);
    // And it hides what the field says, where it says.
    const near = [...preview.pixels].filter((_, i) => i % 4 === 3 && preview.pixels[i] < 128).length;
    expect(near).toBeGreaterThan(0);
  });
});

describe("drawDepthField", () => {
  it("draws the field where the masks have it: on the turned photo, the debug map's basis", () => {
    const s1 = { w: 1600, h: 1000 };
    for (const [fw, fh] of FIELD_SIZES) {
      const field = makeField(fw, fh, (u, v) => QUADRANTS[quadrant(u, v)]);
      for (const orient of ORIENTS) {
        // The crop and the angle are not in it: the map is in the box that turns.
        const state = { s1, ...orient, freeAngle: 12, normalizedCrop: CROPS[1] };
        const frames = framesOf(state);
        const k = 0.06;
        const map = new SoftCanvas(frames.s2.w * k, frames.s2.h * k);
        const ctx = map.getContext("2d");
        drawDepthField(ctx, field, depthPlacement(field, s1), affine.mul(affine.scale(k), frames.M("S1", "S2")));
        for (let y = 1; y < map.height - 1; y += 1) {
          for (let x = 1; x < map.width - 1; x += 1) {
            const [u, v] = photoPoint((x + 0.5) / k, (y + 0.5) / k, { s1, ...orient, normalizedCrop: CROPS[0] });
            if (Math.abs(u - 0.5) < 0.03 || Math.abs(v - 0.5) < 0.03) continue;
            const depth = QUADRANTS[quadrant(u, v)];
            const at = map.at(x, y);
            if (Math.abs(at[0] - depth) > 1 || at[3] !== 255) throw new Error(`${JSON.stringify(orient)} ${x},${y}: ${at}, not ${depth}`);
          }
        }
        expect(ctx.matrix).toEqual([1, 0, 0, 1, 0, 0]);
      }
    }
  });
});

// ── Where the depth lies on a file, against the photo (R4) ──────────────────

// What the plan is told of a layer behind the subject: one attached to the photo, behind.
function withLayerBehind(doc) {
  const photo = photoOf(doc);
  const behind = { id: "r4-c7-behind", type: "text", visible: true, occlusion: { mask: "depth", invert: false, z: 0.5 } };
  const seen = { ...photo, children: [...photo.children, behind] };
  return { ...doc, artboards: doc.artboards.map((board) => ({ ...board, children: board.children.map((node) => (node === photo ? seen : node)) })) };
}

// A save draws the photo with the plan's own matrix (image.source.matrix), and since R4's
// C7 the depth with it too (masks.depth.matrix). On R4's C0 the depth was drawn with frames
// made of the edit as the save before the plan had it, its crop by the corner
// (depthMatrixForOutput), and was off the photo by up to a px and a quarter over the corpus
// (testing/saveCorpus.js, its documents; the agent's recipes are made into documents by the
// save and are left out), measured at the corners of the photo's box: 117 of 373 by 0.1 px
// or more, at most 0.747 px not straightened and 1.159 px straightened
// ("layers/depth-behind-straight"). Now none, to 1e-9. Each document is planned with a
// layer behind the subject, so that every one has its depth drawn.
describe("the depth's place in a file against the photo's, over the corpus", () => {
  it("is where the photo is: off by nothing", () => {
    const most = { straight: 0, straightened: 0 };
    let measured = 0, off = 0;
    const ofDepth = {};
    for (const make of Object.values({ ...corpusGroups(), ...marginGroups() })) {
      for (const entry of make()) {
        if (entry.throws) continue;
        const transition = createTransition({ s1: entry.s1, blobs: entry.blobs, env: () => corpusEnv(entry.exif) });
        const photo = photoOf(entry.doc);
        const doc = entry.depth ? entry.doc : withLayerBehind(entry.doc);
        const sources = { [photo.source.sid]: { ...entry.s1, downsampled: entry.source === "downsampled" } };
        const image = imageOf(planDocument(doc, transition.layoutOf(entry.doc), { kind: "export" }, { sources }));
        if (!image?.source.matrix || !image.place) continue;
        const depth = image.masks.depth.matrix;
        const { x, y, w, h } = image.place;
        const apart = affine.mul(depth, affine.invert(image.source.matrix));
        const by = Math.max(...[[x, y], [x + w, y], [x, y + h], [x + w, y + h]].map((p) => {
          const [px, py] = affine.apply(apart, p);
          return Math.hypot(px - p[0], py - p[1]);
        }));
        const kind = image.source.edit.freeAngle ? "straightened" : "straight";
        most[kind] = Math.max(most[kind], by);
        if (entry.depth) ofDepth[entry.name] = by;
        measured += 1;
        if (by > 1e-9) off += 1;
      }
    }
    expect({ measured, off }).toEqual({ measured: 373, off: 0 });
    expect(most.straight).toBeLessThanOrEqual(1e-9);
    expect(most.straightened).toBeLessThanOrEqual(1e-9);
    expect(Object.keys(ofDepth)).toEqual([
      "layers/depth-behind", "layers/depth-behind-margins", "layers/depth-behind-fractional",
      "layers/depth-behind-straight", "layers/depth-behind-fractional-margins",
    ]);
    for (const by of Object.values(ofDepth)) expect(by).toBeLessThanOrEqual(1e-9);
  });
});
