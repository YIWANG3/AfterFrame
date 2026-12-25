import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  applyDepthOcclusion, buildDepthOcclusion, depthPlacement, drawDepthField, occludeOn, projectDepthMask,
} from "./depthProjection";
import { mockupById } from "../mockups";
import { mockupOutputScale } from "./mockupLayout";
import { resolveCanvasPad } from "../imageMath";
import { photoPoint } from "../../../testing/photoPoint";
import { SoftCanvas } from "../../../testing/softCanvas";
import { affine, geometryFromLegacy, makeFrames } from "../../../../shared/editGeometry.mjs";
import { depthMatrixForOutput } from "./testing/depthMatrixForOutput";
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

  // R5's C4b: a mask is what the layer canvas hid (the test api's getLayerMask), drawn as the
  // stage and a save draw it.
  it("are drawn the best way, as the layer canvas and a save draw them", () => {
    const occlusion = buildDepthOcclusion(makeField(8, 8, () => 0), 0.5, 0);
    const ctx = new SoftCanvas(5, 5).getContext("2d");
    const smoothing = [];
    const drawn = vi.spyOn(Object.getPrototypeOf(ctx), "drawImage").mockImplementation(function draw() {
      smoothing.push(this.imageSmoothingQuality);
    });
    projectDepthMask(occlusion, affine.identity(), affine.identity(), { width: 5, height: 5 });
    applyDepthOcclusion(ctx, occlusion, affine.identity(), affine.identity());
    drawn.mockRestore();
    expect(smoothing).toEqual(["high", "high"]);
  });
});

// R5's C4b (audit R5H-17): the save's and the layer canvas's one way to take away what the
// depth hides: on a target whose (0, 0) is on ctx, as given; elsewhere, moved there, the
// clip with it.
describe("occludeOn", () => {
  const calls = () => {
    const log = [];
    const ctx = new Proxy({}, {
      get: (_, key) => (...args) => log.push([key, ...args]),
      set: (_, key, value) => (log.push([key, value]), true),
    });
    return { ctx, log };
  };
  const field = makeField(4, 4, () => 100);
  const hid = { field, z: 0.5, feather: 0.08, placement: affine.scale(2, 3), matrix: affine.translate(10, 20), clip: { x: 1, y: 2, width: 30, height: 40 } };

  it("takes away what applyDepthOcclusion does, of the occlusion buildDepthOcclusion makes, where the target is", () => {
    const at0 = calls();
    const given = calls();
    occludeOn(at0.ctx, hid);
    applyDepthOcclusion(given.ctx, buildDepthOcclusion(field, 0.5, 0.08), hid.placement, hid.matrix, hid.clip);
    expect(at0.log).toEqual(given.log);
    const moved = calls();
    const there = calls();
    occludeOn(moved.ctx, hid, 5.5, -3);
    applyDepthOcclusion(there.ctx, buildDepthOcclusion(field, 0.5, 0.08), hid.placement, affine.mul(affine.translate(5.5, -3), hid.matrix), { x: 6.5, y: -1, width: 30, height: 40 });
    expect(moved.log).toEqual(there.log);
    expect(moved.log).not.toEqual(at0.log);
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
// layer behind the subject, so that every one has its depth drawn. 374 from R5's C4b: the
// corpus has edge/4032x3024/pad-text, whose text rounds to the next pixel. 388 from T2:
// eight more, what the long random edits came to (saveCorpus.js, `met`). 390 from RC1: two
// with a handwriting (`layers/handwriting`, `layers/handwriting-margin`).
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
    expect({ measured, off }).toEqual({ measured: 390, off: 0 });
    expect(most.straight).toBeLessThanOrEqual(1e-9);
    expect(most.straightened).toBeLessThanOrEqual(1e-9);
    expect(Object.keys(ofDepth)).toEqual([
      "layers/depth-behind", "layers/depth-behind-margins", "layers/depth-behind-fractional",
      "layers/depth-behind-straight", "layers/depth-behind-fractional-margins",
    ]);
    for (const by of Object.values(ofDepth)) expect(by).toBeLessThanOrEqual(1e-9);
  });
});
