import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { URL } from "node:url";
import sharp from "sharp";
import {
  D4_ID, FLIP_X, FLIP_Y, TURN_CCW, TURN_CW,
  affine,
  boxToPx,
  constrainCrop,
  cropExtent,
  cropFits,
  d4Compose, d4Det, d4Dims, d4FromExif, d4FromLegacy, d4Invert, d4MapNorm, d4Matrix, d4SwapsAxes, d4ToLegacy, d4ToSharp,
  geometryFromLegacy,
  geometryKey,
  legacyFromGeometry,
  makeFrames,
  mirrorGeometry,
  placeAttached, placeBox, placeCell, placeDriver,
  placementForField,
  rasterize,
  rotatedBounds,
  sharpLattice,
  stableHash,
  turnGeometry,
} from "./editGeometry.mjs";

const EXIF_TAGS = [1, 2, 3, 4, 5, 6, 7, 8];
const FLAGS = [false, true];
const D4 = [0, 1, 2, 3].flatMap((q) => FLAGS.map((flop) => ({ q, flop })));
const ANGLES = [0, 0.1, 12.5, -7, 30, -45];

// Today's transform states: every turn × flip.
const LEGACY = [0, 1, 2, 3].flatMap((quarterTurns) => FLAGS.flatMap(
  (flipX) => FLAGS.map((flipY) => ({ quarterTurns, flipX, flipY })),
));

function geometry(patch = {}) {
  return {
    orient: { q: 0, flop: false },
    angle: 0,
    crop: { cx: 0.5, cy: 0.5, w: 1, h: 1 },
    aspect: "free",
    customAspect: null,
    overflow: false,
    warp: null,
    ...patch,
  };
}

// Off-centre on both axes, so a mixed-up axis or sign shows.
const CROP = { cx: 0.4375, cy: 0.5625, w: 0.5, h: 0.25 };

function assertNear(actual, expected, eps, message) {
  const a = [actual].flat(3);
  const e = [expected].flat(3);
  assert.equal(a.length, e.length, message);
  a.forEach((value, i) => {
    assert.ok(Math.abs(value - e[i]) <= eps, `${message}: ${JSON.stringify(actual)} is not ${JSON.stringify(expected)}`);
  });
}

function assertSameMatrix(actual, expected, message, eps = 1e-9) {
  assertNear(actual, expected, eps, message);
}

const gridPoints = (w, h) => [0, 0.2, 0.5, 1].flatMap((u) => [0, 0.3, 0.5, 1].map((v) => [u * w, v * h]));

// ── A canvas that only keeps its transform ───────────────────────────────────
// What the canvas is told, not what this module thinks it is told: translate,
// rotate and scale multiply on the right of the current transform, and
// drawImage maps the source's px through it.

function fakeContext() {
  let [a, b, c, d, e, f] = [1, 0, 0, 1, 0, 0];
  let drawn = null;
  return {
    translate(x, y) {
      e += a * x + c * y;
      f += b * x + d * y;
    },
    rotate(rad) {
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      [a, b, c, d] = [a * cos + c * sin, b * cos + d * sin, c * cos - a * sin, d * cos - b * sin];
    },
    scale(sx, sy) {
      [a, b, c, d] = [a * sx, b * sx, c * sy, d * sy];
    },
    setTransform(...six) {
      [a, b, c, d, e, f] = six;
    },
    drawImage(dx, dy) {
      drawn = { dx, dy };
    },
    // Source px → canvas px, for the image just drawn at its own size.
    map([x, y]) {
      const px = x + drawn.dx;
      const py = y + drawn.dy;
      return [a * px + c * py + e, b * px + d * py + f];
    },
  };
}

// How the canvas was told before there was a d4Matrix, call for call: the
// reference, not canvasHelpers.buildTransformedCanvas itself, which is now told
// the matrix. canvasHelpers.test.js checks the real one against the same calls.
function transformedCanvas(width, height, rotationDeg, flipX, flipY) {
  const radians = (rotationDeg * Math.PI) / 180;
  const absCos = Math.abs(Math.cos(radians));
  const absSin = Math.abs(Math.sin(radians));
  const context = fakeContext();
  const canvas = {
    width: Math.max(1, Math.round(width * absCos + height * absSin)),
    height: Math.max(1, Math.round(width * absSin + height * absCos)),
  };
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate(radians);
  context.scale(flipX ? -1 : 1, flipY ? -1 : 1);
  context.drawImage(-width / 2, -height / 2);
  return { ...canvas, map: context.map };
}

// The calls of canvasHelpers.cutRotatedCrop's straightened branch
// (canvasHelpers.test.js has the real one).
function rotatedCrop(rect, angleDeg) {
  const w = Math.max(1, Math.round(rect.width));
  const h = Math.max(1, Math.round(rect.height));
  const context = fakeContext();
  context.translate(w / 2, h / 2);
  context.rotate((angleDeg * Math.PI) / 180);
  context.drawImage(-(rect.x + rect.width / 2), -(rect.y + rect.height / 2));
  return { width: w, height: h, map: context.map };
}

// ── Small rasters through sharp (electron/ipc/saveFile.test.js's reference) ──

// 2x3 grayscale ramp — asymmetric on both axes, so every one of the eight
// orientations produces a distinct result.
const RAW_PIXELS = Buffer.from([1, 2, 3, 4, 5, 6]);
const RAMP = { width: 2, height: 3, rows: [[1, 2], [3, 4], [5, 6]] };

async function grayGrid(source) {
  const { data, info } = await sharp(source).raw().toBuffer({ resolveWithObject: true });
  const rows = [];
  for (let y = 0; y < info.height; y += 1) {
    const row = [];
    for (let x = 0; x < info.width; x += 1) row.push(data[(y * info.width + x) * info.channels]);
    rows.push(row);
  }
  return { width: info.width, height: info.height, rows };
}

function orientedJpeg(orientation) {
  return sharp(RAW_PIXELS, { raw: { width: 2, height: 3, channels: 1 } })
    .withMetadata({ orientation })
    .jpeg({ quality: 100 })
    .toBuffer();
}

// One operation per pipeline, so nothing can be reordered: EXIF, then the
// flips, then the turns.
async function previewReference(source, { quarterTurns, flipX, flipY }) {
  let buffer = await sharp(source).rotate().png().toBuffer();
  if (flipX || flipY) {
    let mirrored = sharp(buffer);
    if (flipX) mirrored = mirrored.flop();
    if (flipY) mirrored = mirrored.flip();
    buffer = await mirrored.png().toBuffer();
  }
  if (quarterTurns % 4 !== 0) {
    buffer = await sharp(buffer).rotate(((quarterTurns % 4) + 4) % 4 * 90).png().toBuffer();
  }
  return grayGrid(buffer);
}

// The same turn, done by moving each pixel's centre with d4Matrix.
function turnGrid(grid, g) {
  const { w, h } = d4Dims(g, grid.width, grid.height);
  const m = d4Matrix(g, grid.width, grid.height);
  const rows = Array.from({ length: h }, () => new Array(w).fill(null));
  grid.rows.forEach((row, y) => row.forEach((value, x) => {
    const [tx, ty] = affine.apply(m, [x + 0.5, y + 0.5]);
    rows[ty - 0.5][tx - 0.5] = value;
  }));
  return { width: w, height: h, rows };
}

// ── D4 ───────────────────────────────────────────────────────────────────────

test("D4 is a group: closed, associative, with an identity and inverses", () => {
  const normal = (g) => D4.some((other) => other.q === g.q && other.flop === g.flop);
  for (const a of D4) {
    assert.deepEqual(d4Compose(a, D4_ID), a);
    assert.deepEqual(d4Compose(D4_ID, a), a);
    assert.ok(normal(d4Invert(a)));
    assert.deepEqual(d4Compose(a, d4Invert(a)), { ...D4_ID });
    assert.deepEqual(d4Compose(d4Invert(a), a), { ...D4_ID });
    for (const b of D4) {
      assert.ok(normal(d4Compose(a, b)));
      assert.equal(d4Det(d4Compose(a, b)), d4Det(a) * d4Det(b));
      for (const c of D4) {
        assert.deepEqual(d4Compose(d4Compose(a, b), c), d4Compose(a, d4Compose(b, c)));
      }
    }
  }
});

test("composing elements is multiplying their matrices", () => {
  for (const [w, h] of [[600, 400], [601, 399]]) {
    for (const after of D4) {
      for (const before of D4) {
        const mid = d4Dims(before, w, h);
        assert.deepEqual(
          d4Matrix(d4Compose(after, before), w, h),
          affine.mul(d4Matrix(after, mid.w, mid.h), d4Matrix(before, w, h)),
        );
      }
      assert.deepEqual(d4Matrix(d4Invert(after), ...Object.values(d4Dims(after, w, h))), affine.invert(d4Matrix(after, w, h)));
    }
  }
});

test("the named elements do what they are called", () => {
  // Top-left corner of a 3 × 2 raster: where it lands.
  const corner = (g) => affine.apply(d4Matrix(g, 3, 2), [0, 0]);
  assert.deepEqual(corner(D4_ID), [0, 0]);
  assert.deepEqual(corner(FLIP_X), [3, 0]);
  assert.deepEqual(corner(FLIP_Y), [0, 2]);
  assert.deepEqual(corner(TURN_CW), [2, 0]);
  assert.deepEqual(corner(TURN_CCW), [0, 3]);
  assert.deepEqual(d4Compose(TURN_CW, TURN_CCW), { ...D4_ID });
  assert.deepEqual(D4.filter(d4SwapsAxes).map((g) => g.q), [1, 1, 3, 3]);
});

test("a D4 matrix of whole pixels is whole numbers, never -0", () => {
  for (const g of D4) {
    for (const value of d4Matrix(g, 1201, 800)) {
      assert.ok(Number.isInteger(value) && !Object.is(value, -0), `${JSON.stringify(g)}: ${value}`);
    }
  }
  assert.deepEqual(affine.toCanvas(d4Matrix(TURN_CW, 1200, 801)), [0, 1, -1, 0, 801, 0]);
  assert.throws(() => d4Matrix({ q: 0.5, flop: false }, 4, 3), RangeError);
});

test("d4MapNorm is the matrix on the unit square", () => {
  for (const g of D4) {
    for (const [u, v] of gridPoints(1, 1)) {
      assertNear(d4MapNorm(g, u, v), affine.apply(d4Matrix(g, 1, 1), [u, v]), 1e-15, JSON.stringify(g));
    }
  }
  assert.throws(() => d4MapNorm({ q: 0.5, flop: false }, 0, 0), RangeError);
});

test("d4FromExif is the table the saves have always used", () => {
  const table = {
    1: { angle: 0, flop: false },
    2: { angle: 0, flop: true },
    3: { angle: 180, flop: false },
    4: { angle: 180, flop: true },
    5: { angle: 270, flop: true },
    6: { angle: 90, flop: false },
    7: { angle: 90, flop: true },
    8: { angle: 270, flop: false },
  };
  for (const tag of EXIF_TAGS) assert.deepEqual(d4ToSharp(d4FromExif(tag)), table[tag], `tag ${tag}`);
  for (const tag of [undefined, null, 0, 9]) assert.deepEqual(d4FromExif(tag), D4_ID);
});

test("orientation × turn × flip matches the preview, as a matrix and as a sharp pipeline", async () => {
  for (const tag of EXIF_TAGS) {
    const source = await orientedJpeg(tag);
    assert.deepEqual(turnGrid(RAMP, d4FromExif(tag)), await grayGrid(await sharp(source).rotate().png().toBuffer()), `tag ${tag}`);
    for (const legacy of LEGACY) {
      const label = `tag ${tag} ${JSON.stringify(legacy)}`;
      const g = d4Compose(d4FromLegacy(legacy), d4FromExif(tag));
      const expected = await previewReference(source, legacy);
      assert.deepEqual(turnGrid(RAMP, g), expected, label);
      const { angle, flop } = d4ToSharp(g);
      let pipeline = sharp(source).rotate(angle);
      if (flop) pipeline = pipeline.flop();
      assert.deepEqual(await grayGrid(await pipeline.png().toBuffer()), expected, label);
    }
  }
});

test("d4Matrix is the canvas's translate, rotate, scale and drawImage in one", () => {
  for (const [w0, h0] of [[60, 40], [61, 39]]) {
    for (const tag of EXIF_TAGS) {
      const E = d4FromExif(tag);
      const s1 = d4Dims(E, w0, h0);
      for (const legacy of LEGACY) {
        const label = `${w0}×${h0} tag ${tag} ${JSON.stringify(legacy)}`;
        const G = d4FromLegacy(legacy);
        const canvas = transformedCanvas(s1.w, s1.h, legacy.quarterTurns * 90, legacy.flipX, legacy.flipY);
        assert.deepEqual(d4Dims(G, s1.w, s1.h), { w: canvas.width, h: canvas.height }, label);
        const matrix = d4Matrix(G, s1.w, s1.h);
        // The file's own raster (S0) to the turned photo, as the native save goes.
        const fromFile = d4Matrix(d4Compose(G, E), w0, h0);
        for (const point of gridPoints(w0, h0)) {
          const upright = affine.apply(d4Matrix(E, w0, h0), point);
          assertNear(affine.apply(matrix, upright), canvas.map(upright), 1e-9, label);
          assertNear(affine.apply(fromFile, point), canvas.map(upright), 1e-9, label);
        }
      }
    }
  }
});

test("legacy turns: any whole number is taken round the circle, and the normal form comes back the same", () => {
  for (const legacy of LEGACY) {
    const g = d4FromLegacy(legacy);
    assert.deepEqual(d4FromLegacy(d4ToLegacy(g)), g);
    for (const turns of [-4, -8, 4, 8]) {
      assert.deepEqual(d4FromLegacy({ ...legacy, quarterTurns: legacy.quarterTurns + turns }), g);
    }
  }
  assert.deepEqual(d4FromLegacy({ quarterTurns: -1 }), { ...TURN_CCW });
  assert.deepEqual(d4FromLegacy(), { ...D4_ID });
  // An agent's unvalidated part of a turn reaches sharp as its angle, not rounded
  // to a turn, however close to one.
  assert.deepEqual(d4ToSharp(d4FromLegacy({ quarterTurns: 0.5 })), { angle: 45, flop: false });
  assert.deepEqual(d4ToSharp(d4FromLegacy({ quarterTurns: 1.5 })), { angle: 135, flop: false });
  assertNear([d4ToSharp(d4FromLegacy({ quarterTurns: -1 / 3 })).angle], [330], 1e-12, "a third of a turn");
  const almost = d4FromLegacy({ quarterTurns: 0.1 * 3 / 0.1 });
  assert.notEqual(almost.q, 3);
  assert.equal(d4SwapsAxes(almost), false);
});

// ── Matrices ─────────────────────────────────────────────────────────────────

test("affine: composition, inverse and the canvas's six numbers", () => {
  const m = affine.mul(affine.translate(10, 20), affine.rotateDeg(90), affine.scale(2, 3));
  assert.deepEqual(affine.apply(m, [1, 1]), [10 - 3, 20 + 2]); // scaled, turned, moved
  assert.deepEqual(affine.toCanvas(m), [0, 2, -3, 0, 10, 20]);
  assertSameMatrix(affine.mul(m, affine.invert(m)), affine.identity(), "m · m⁻¹");
  assert.ok(affine.isAffine(affine.invert(affine.mul(m, affine.rotateDeg(12.5)))));
  assert.throws(() => affine.invert(affine.scale(0)), RangeError);

  for (const deg of [-270, -90, 0, 90, 180, 360, 450]) {
    assert.ok(affine.rotateDeg(deg).every(Number.isInteger), `${deg}`);
  }
  assertSameMatrix(affine.rotateDeg(37), affine.invert(affine.rotateDeg(-37)), "37°");

  assert.deepEqual(affine.quad(affine.rotateDeg(90), { x: 0, y: 0, w: 4, h: 2 }), [[0, 0], [0, 4], [-2, 4], [-2, 0]]);
  assert.deepEqual(affine.bbox([[0, 0], [0, 4], [-2, 4], [-2, 0]]), { x: -2, y: 0, w: 2, h: 4 });
});

test("affine: how far a matrix turns, and that its last digits are no turn", () => {
  for (const deg of [-179, -90, -0.001, 0, 1e-6, 30, 90, 180]) {
    assertNear([affine.turnOf(affine.mul(affine.translate(5, 7), affine.rotateDeg(deg), affine.scale(3)))], [deg], 1e-9, `${deg}`);
  }
  // A photo straightened by each tenth of a degree up to 45 and drawn as it is seen, at a
  // scale: turned one way and back the other. A third of them are not 0 to the last digit.
  let dusty = 0;
  for (let i = -450; i <= 450; i += 1) {
    const m = affine.mul(affine.scale(0.4512, 0.4513), affine.rotateDeg(i / 10), affine.rotateDeg(-i / 10));
    if (m[3] !== 0) dusty += 1;
    assert.equal(affine.turnOf(m), 0, `${i / 10}°`);
  }
  assert.ok(dusty > 100, `${dusty} of them have a last digit`);
});

test("affine: axis alignment, and a perspective matrix is divided but never drawn", () => {
  for (const g of D4) assert.ok(affine.isAxisAligned(d4Matrix(g, 4000, 3000)));
  assert.ok(affine.isAxisAligned(affine.mul(affine.rotateDeg(30), affine.scale(2), affine.rotateDeg(60))));
  assert.ok(!affine.isAxisAligned(affine.rotateDeg(0.1)));
  // A shear keeps one pair of edges upright, not both.
  for (const shear of [[1, 0.5, 0, 0, 1, 0], [1, 0, 0, 0.5, 1, 0], [0, 1, 0, 1, 0.5, 0], [0.5, 1, 0, 1, 0, 0]]) {
    assert.ok(!affine.isAxisAligned([...shear, 0, 0, 1]), `${shear}`);
  }

  const perspective = [1, 0, 0, 0, 1, 0, 0.5, 0, 1];
  assert.ok(!affine.isAffine(perspective));
  assert.ok(!affine.isAxisAligned(perspective));
  assert.deepEqual(affine.apply(perspective, [2, 4]), [1, 2]);
  assertNear(affine.apply(affine.invert(perspective), [1, 2]), [2, 4], 1e-12, "inverse");
  assert.throws(() => affine.toCanvas(perspective), RangeError);
});

// ── Geometry ─────────────────────────────────────────────────────────────────

test("a legacy state comes back as the same edit", () => {
  for (const legacy of LEGACY) {
    const state = {
      ...legacy,
      aspectKey: "3:2",
      freeAngle: -7.5,
      normalizedCrop: { x: 0.1, y: 0.2, width: 0.6, height: 0.3 },
      cropRect: { x: 300, y: 200, width: 500, height: 400 },
    };
    const g = geometryFromLegacy(state);
    assert.deepEqual(g, {
      orient: d4FromLegacy(legacy),
      angle: -7.5,
      crop: { cx: 0.4, cy: 0.35, w: 0.6, h: 0.3 },
      aspect: "3:2",
      customAspect: null,
      overflow: false,
      warp: null,
    });
    const back = legacyFromGeometry(g);
    assert.deepEqual(d4FromLegacy(back), d4FromLegacy(legacy));
    assert.equal(back.freeAngle, -7.5);
    assert.equal(back.aspectKey, "3:2");
    assertNear(Object.values(back.normalizedCrop), [0.1, 0.2, 0.6, 0.3], 1e-15, "crop");
    assert.deepEqual(Object.keys(back.normalizedCrop), ["x", "y", "width", "height"]);
  }
});

test("a legacy state without a crop is the whole photo", () => {
  const whole = geometry();
  assert.deepEqual(geometryFromLegacy({ quarterTurns: 0 }), whole);
  assert.deepEqual(geometryFromLegacy({ normalizedCrop: null, crop: CROP }), whole);
  assert.deepEqual(geometryFromLegacy({ freeAngle: -0 }), whole); // -0 would be another key
  // Screen pixels say nothing of it.
  assert.deepEqual(geometryFromLegacy({ cropRect: { x: 1, y: 1, width: 9, height: 9 } }), whole);
  // The save options' name for the box.
  assert.deepEqual(geometryFromLegacy({ crop: { x: 0, y: 0.5, width: 1, height: 0.5 } }).crop, { cx: 0.5, cy: 0.75, w: 1, h: 0.5 });
});

test("a ratio of its own goes there and back, and is none without the pair", () => {
  const custom = { aspect: "custom", customAspect: { w: 1, h: 2.35 } };
  const read = legacyFromGeometry(geometry(custom));
  assert.deepEqual({ aspect: read.aspectKey, customAspect: read.customAspect }, custom);
  assert.deepEqual(geometryFromLegacy(read), geometry(custom));
  assert.equal(legacyFromGeometry(geometry({ aspect: "1:1" })).customAspect, null);
  // A crop that may leave the photo says so both ways, and only such a one.
  const past = geometry({ crop: { cx: 0.2, cy: 0.5, w: 0.6, h: 0.5 }, overflow: true });
  assert.deepEqual(geometryFromLegacy(legacyFromGeometry(past)), past);
  assert.ok(!("overflow" in legacyFromGeometry(geometry())));
  for (const given of [{ aspectKey: "custom" }, { aspectKey: "custom", customAspect: null }, {}]) {
    assert.deepEqual(geometryFromLegacy(given), geometry());
  }
  // A pair that was left behind says nothing of another ratio.
  assert.deepEqual(geometryFromLegacy({ aspectKey: "1:1", customAspect: custom.customAspect }), geometry({ aspect: "1:1" }));
});

test("a crop by its centre is taken as it is, to the bit", () => {
  // By way of the corner its centre would be another number.
  const crop = { cx: 0.45, cy: 0.1 + 0.2, w: 1 / 3, h: 0.7 };
  assert.notEqual(crop.cx - crop.w / 2 + crop.w / 2, crop.cx);
  for (const given of [{ crop }, { normalizedCrop: crop }, { crop: CROP, normalizedCrop: crop }]) {
    const geo = geometryFromLegacy({ quarterTurns: 1, freeAngle: 3, ...given });
    assert.deepEqual(geo.crop, crop);
    assert.notEqual(geo.crop, crop); // the caller's own object is not kept
  }
  assert.deepEqual(geometryFromLegacy({ crop: { ...crop, also: 1 } }).crop, crop);
});

test("four turns and two mirrors give the geometry back", () => {
  for (const orient of D4) {
    for (const angle of ANGLES) {
      const g = geometry({ orient, angle, crop: CROP, aspect: "16:9" });
      for (const dir of [1, -1]) {
        let turned = g;
        for (let i = 0; i < 4; i += 1) turned = turnGeometry(turned, dir);
        assert.deepEqual(turned, g);
      }
      assert.deepEqual(turnGeometry(turnGeometry(g, 1), -1), g);
      for (const axis of ["h", "v"]) assert.deepEqual(mirrorGeometry(mirrorGeometry(g, axis), axis), g);
    }
  }
});

test("turns and mirrors move the content as a whole, on screen", () => {
  const s1 = { w: 600, h: 400 };
  const commands = [
    [TURN_CW, (g) => turnGeometry(g, 1)],
    [TURN_CCW, (g) => turnGeometry(g, -1)],
    [FLIP_X, (g) => mirrorGeometry(g, "h")],
    [FLIP_Y, (g) => mirrorGeometry(g, "v")],
  ];
  for (const orient of D4) {
    for (const angle of ANGLES) {
      const g = geometry({ orient, angle, crop: CROP });
      const before = makeFrames(g, { s1 });
      for (const [element, command] of commands) {
        const after = makeFrames(command(g), { s1 });
        assertNear(Object.values(after.s3), Object.values(d4Dims(element, before.s3.w, before.s3.h)), 1e-9, "s3");
        assertSameMatrix(
          after.M("S1", "S3"),
          affine.mul(d4Matrix(element, before.s3.w, before.s3.h), before.M("S1", "S3")),
          `${JSON.stringify(orient)} ${angle} ${JSON.stringify(element)}`,
        );
      }
    }
  }
});

test("a turn keeps the angle and swaps the ratio; a mirror negates the angle and keeps it", () => {
  const g = geometry({ angle: 12.5, aspect: "3:2" });
  assert.equal(turnGeometry(g, 1).angle, 12.5);
  assert.equal(turnGeometry(g, 1).aspect, "2:3");
  assert.equal(mirrorGeometry(g, "h").angle, -12.5);
  assert.equal(mirrorGeometry(g, "v").aspect, "3:2");
  assert.ok(Object.is(mirrorGeometry(geometry(), "h").angle, 0));
  for (const aspect of ["free", "original", "1:1"]) assert.equal(turnGeometry(geometry({ aspect }), 1).aspect, aspect);
});

test("every ratio of the crop tool survives a turn; 2.35:1 waits as a custom pair", () => {
  const source = fs.readFileSync(new URL("../src/components/editor/cropMath.js", import.meta.url), "utf8");
  const keys = [...source.matchAll(/key: "([\d.]+:[\d.]+)"/g)].map((match) => match[1]);
  assert.equal(keys.length, 10);
  for (const aspect of keys) {
    const g = geometry({ aspect });
    const [w, h] = aspect.split(":").map(Number);
    const turned = turnGeometry(g, 1);
    if (keys.includes(`${h}:${w}`)) assert.equal(turned.aspect, `${h}:${w}`);
    else assert.deepEqual([turned.aspect, turned.customAspect], ["custom", { w: h, h: w }]);
    assert.deepEqual(turnGeometry(turned, 1), { ...g, orient: { q: 2, flop: false } });
  }
  // A custom pair that happens to be a preset's stays the user's pair.
  const custom = geometry({ aspect: "custom", customAspect: { w: 4, h: 5 } });
  assert.deepEqual(turnGeometry(custom, 1).customAspect, { w: 5, h: 4 });
  assert.equal(turnGeometry(custom, 1).aspect, "custom");
});

test("cropFits judges the turned box in pixels", () => {
  const s2 = { w: 600, h: 400 };
  assert.ok(cropFits(geometry(), s2));
  assert.ok(!cropFits(geometry({ angle: 5 }), s2));
  // 300 × 200 in the middle, at 45°: its extent is 353.6 high.
  assert.ok(cropFits(geometry({ angle: 45, crop: { cx: 0.5, cy: 0.5, w: 0.5, h: 0.5 } }), s2));
  assert.ok(!cropFits(geometry({ angle: 45, crop: { cx: 0.5, cy: 0.4, w: 0.5, h: 0.5 } }), s2));
  // The slack is 5e-4 of the short edge, 0.2 px here.
  const out = (px) => geometry({ crop: { cx: 0.5 + px / 600, cy: 0.5, w: 1, h: 1 } });
  assert.ok(cropFits(out(0.19), s2));
  assert.ok(!cropFits(out(0.21), s2));
  assert.ok(!cropFits(out(0.19), s2, 0.1));
  // The same answer at any scale.
  assert.ok(cropFits(out(0.19), { w: 6, h: 4 }));
  assert.ok(!cropFits(out(0.21), { w: 6, h: 4 }));
  // The short edge whichever way up: 0.2 px of 400 × 600 too, not 0.3.
  const down = (px) => geometry({ crop: { cx: 0.5, cy: 0.5 + px / 600, w: 1, h: 1 } });
  assert.ok(cropFits(down(0.19), { w: 400, h: 600 }));
  assert.ok(!cropFits(down(0.21), { w: 400, h: 600 }));
});

// The box as the photo sees it, worked out without this module's matrices: its
// four corners, turned by -angle about its centre.
function cornersOnPhoto({ angle, crop }, s2) {
  const [cx, cy, halfW, halfH] = [crop.cx * s2.w, crop.cy * s2.h, (crop.w * s2.w) / 2, (crop.h * s2.h) / 2];
  const cos = Math.cos((-angle * Math.PI) / 180);
  const sin = Math.sin((-angle * Math.PI) / 180);
  return [[-halfW, -halfH], [halfW, -halfH], [halfW, halfH], [-halfW, halfH]]
    .map(([x, y]) => [cx + x * cos - y * sin, cy + x * sin + y * cos]);
}

const cornersInside = (corners, s2, eps) => corners.every(
  ([x, y]) => x >= -eps && x <= s2.w + eps && y >= -eps && y <= s2.h + eps,
);

test("cropFits is all four turned corners inside the photo, at every edge of it, landscape and portrait", () => {
  for (const s2 of [{ w: 600, h: 400 }, { w: 400, h: 600 }]) {
    for (const angle of [0, 12.5, -12.5, 30, -45, 80, 135]) {
      for (const [w, h] of [[200, 90], [90, 200], [150, 150]]) {
        const at = (x, y) => geometry({ angle, crop: { cx: x / s2.w, cy: y / s2.h, w: w / s2.w, h: h / s2.h } });
        const xs = cornersOnPhoto(at(0, 0), s2).map(([x]) => x);
        const ys = cornersOnPhoto(at(0, 0), s2).map(([, y]) => y);
        const [reachX, reachY] = [Math.max(...xs), Math.max(...ys)];
        // Half a pixel inside and outside of each edge in turn.
        const edges = {
          left: (px) => at(reachX - px, s2.h / 2),
          right: (px) => at(s2.w - reachX + px, s2.h / 2),
          top: (px) => at(s2.w / 2, reachY - px),
          bottom: (px) => at(s2.w / 2, s2.h - reachY + px),
        };
        for (const [edge, crossing] of Object.entries(edges)) {
          for (const px of [-0.5, 0.5]) {
            const g = crossing(px);
            const label = `${s2.w}×${s2.h} ${angle}° ${w}×${h} ${edge} ${px}`;
            assert.equal(cornersInside(cornersOnPhoto(g, s2), s2, 0.1), px < 0, `${label}: the corners`);
            assert.equal(cropFits(g, s2, 0.1), px < 0, label);
          }
        }
      }
    }
  }
});

test("cropExtent is the box around the turned box, and without what the sides add across each other never more", () => {
  const px = { cx: 210, cy: 130, w: 300, h: 80 };
  const s2 = { w: 600, h: 400 };
  assert.deepEqual(cropExtent(px, 0), px);
  // 3-4-5: at the angle whose cosine is 0.8, 300 × 0.8 + 80 × 0.6 by 300 × 0.6 + 80 × 0.8.
  const angle = (Math.acos(0.8) * 180) / Math.PI;
  assertNear(Object.values(cropExtent(px, angle)), [210, 130, 288, 244], 1e-9, "3-4-5");
  assertNear(Object.values(cropExtent(px, -angle)), [210, 130, 288, 244], 1e-9, "the other way");
  assertNear(Object.values(cropExtent(px, angle, { across: 0 })), [210, 130, 240, 64], 1e-9, "each side alone");
  for (const degrees of [0.1, 12.5, -30, 45, 90, 135]) {
    const g = geometry({ angle: degrees, crop: { cx: px.cx / s2.w, cy: px.cy / s2.h, w: px.w / s2.w, h: px.h / s2.h } });
    const { x, y, w, h } = affine.bbox(cornersOnPhoto(g, s2));
    const extent = cropExtent(px, degrees);
    assertNear(Object.values(extent), [x + w / 2, y + h / 2, w, h], 1e-9, `${degrees}°`);
    const least = cropExtent(px, degrees, { across: 0 });
    assert.ok(least.w <= extent.w && least.h <= extent.h, `${degrees}°`);
  }
});

test("constrainCrop gives the nearest box that fits, of the same shape", () => {
  const s2 = { w: 600, h: 400 };
  for (const size of [s2, { w: 400, h: 600 }]) {
    for (const angle of ANGLES) {
      for (const crop of [
        { cx: 0.5, cy: 0.5, w: 1, h: 1 }, { cx: 0.05, cy: 0.9, w: 0.3, h: 0.5 }, { cx: 1.4, cy: -0.2, w: 2, h: 0.1 }, { cx: 0.9, cy: 0.5, w: 0.1, h: 3 },
      ]) {
        const g = geometry({ angle, crop });
        const fitted = constrainCrop(g, size);
        const label = JSON.stringify({ size, angle, crop });
        const corners = cornersOnPhoto(fitted, size);
        assert.ok(cornersInside(corners, size, 1e-6), label);
        assert.ok(cropFits(fitted, size, 1e-6), label);
        assertNear(fitted.crop.w / fitted.crop.h, crop.w / crop.h, 1e-9, "shape");
        assert.equal(constrainCrop(fitted, size), fitted);
        assert.equal(fitted.angle, angle);
        // No smaller than it has to be: as it was, or as wide or as high as the photo.
        const { w, h } = affine.bbox(corners);
        if (fitted.crop.w < crop.w) assert.ok(size.w - w < 1e-6 || size.h - h < 1e-6, `${label}: smaller than it has to be`);
      }
    }
  }
  // Only moved when it is small enough.
  assertNear(
    Object.values(constrainCrop(geometry({ crop: { cx: 0.9, cy: 0.5, w: 0.5, h: 0.5 } }), s2).crop),
    [0.75, 0.5, 0.5, 0.5], 1e-12, "moved",
  );
  // Shrunk about its own centre, which is where it stays.
  const shrunk = constrainCrop(geometry({ angle: 45 }), s2).crop;
  assertNear([shrunk.cx, shrunk.cy], [0.5, 0.5], 1e-12, "centre");
  assert.ok(shrunk.w < 0.6);

  const inside = geometry({ angle: 5, crop: CROP });
  assert.equal(constrainCrop(inside, s2), inside);
  const agents = geometry({ angle: 5, overflow: true });
  assert.equal(constrainCrop(agents, s2), agents);
  // Half a pixel out: moved back, but where as much is allowed.
  const out = geometry({ crop: { cx: 0.5 + 0.5 / 600, cy: 0.5, w: 1, h: 1 } });
  assert.deepEqual(constrainCrop(out, s2).crop, { cx: 0.5, cy: 0.5, w: 1, h: 1 });
  assert.equal(constrainCrop(out, s2, 0.6), out);
});

// ── Frames ───────────────────────────────────────────────────────────────────

const S1 = { w: 600, h: 400 };
const PLACE = affine.mul(affine.translate(0.3, 0.2), affine.rotateDeg(3), affine.scale(1 / 100));
const SPACES = ["S1n", "S1", "S2n", "S2", "S3", "S3n", "W", "A"];

test("P(a→b) then P(b→a) is the identity, and paths compose, between every two spaces", () => {
  for (const orient of D4) {
    for (const angle of ANGLES) {
      const frames = makeFrames(geometry({ orient, angle, crop: CROP }), { s1: S1, place: PLACE });
      for (const from of SPACES) {
        assert.deepEqual(frames.M(from, from), affine.identity());
        for (const to of SPACES) {
          for (const point of gridPoints(1, 1)) {
            const start = frames.P("S1n", from)(point);
            const back = frames.P(to, from)(frames.P(from, to)(start));
            assertNear(back, start, 1e-9, `${from} → ${to} → ${from}`);
            // The same point, however it was reached.
            assertNear(frames.P(from, to)(start), frames.P("S1n", to)(point), 1e-9, `S1n → ${from} → ${to}`);
          }
        }
      }
    }
  }
});

test("the frames are the matrices of the spec", () => {
  for (const orient of D4) {
    for (const angle of ANGLES) {
      const frames = makeFrames(geometry({ orient, angle, crop: CROP }), { s1: S1, place: PLACE });
      const s2 = d4Dims(orient, 600, 400);
      assert.deepEqual(frames.s1, S1);
      assert.deepEqual(frames.s2, s2);
      assert.deepEqual(frames.s3, { w: 0.5 * s2.w, h: 0.25 * s2.h });
      assert.deepEqual(frames.crop, { cx: 0.4375 * s2.w, cy: 0.5625 * s2.h, w: 0.5 * s2.w, h: 0.25 * s2.h });
      assert.deepEqual([frames.orient, frames.angle, frames.unit], [orient, angle, { attached: 600 }]);

      assert.deepEqual(frames.M("S1", "S2"), d4Matrix(orient, 600, 400));
      assert.deepEqual(frames.M("S3", "A"), PLACE);
      const { cx, cy } = frames.crop;
      const { w, h } = frames.s3;
      assertSameMatrix(
        frames.M("S2", "S3"),
        affine.mul(affine.translate(w / 2, h / 2), affine.rotateDeg(angle), affine.translate(-cx, -cy)),
        "S2 → S3",
      );
      assertSameMatrix(
        frames.M("S1", "W"),
        affine.mul(affine.translate(cx, cy), affine.rotateDeg(angle), affine.translate(-cx, -cy), frames.M("S1", "S2")),
        "S1 → W",
      );
      // The workspace is the content, shifted: the crop box in it is upright.
      assert.deepEqual(affine.bbox(affine.quad(frames.M("S3", "W"), { x: 0, y: 0, w, h })), {
        x: cx - w / 2, y: cy - h / 2, w, h,
      });
      // Normalized ends.
      assertNear(frames.P("S1n", "S1")([1, 1]), [600, 400], 0, "S1n");
      assertNear(frames.P("S3", "S3n")([w, h]), [1, 1], 0, "S3n");
    }
  }
});

test("M(S2→S3) is the straightened cut's translate, rotate and drawImage in one, for an unrounded rect", () => {
  const s1 = { w: 601, h: 399 };
  for (const orient of D4) {
    for (const angle of ANGLES.filter(Boolean)) {
      for (const box of [{ x: 0.125, y: 0.25, width: 0.5, height: 0.5 }, { x: 0.31, y: 0.11, width: 0.533, height: 0.247 }]) {
        const g = { ...geometryFromLegacy({ freeAngle: angle, normalizedCrop: box }), orient };
        const frames = makeFrames(g, { s1 });
        const rect = { x: box.x * frames.s2.w, y: box.y * frames.s2.h, width: box.width * frames.s2.w, height: box.height * frames.s2.h };
        const cut = rotatedCrop(rect, angle);
        const raster = rasterize(frames, 1);
        assert.deepEqual(raster.size, { w: cut.width, h: cut.height });
        // The canvas is whole pixels, S3 is not: the same map about the two centres.
        const recentre = [cut.width / 2 - frames.s3.w / 2, cut.height / 2 - frames.s3.h / 2];
        for (const point of gridPoints(frames.s2.w, frames.s2.h)) {
          const [x, y] = frames.P("S2", "S3")(point);
          assertNear([x + recentre[0], y + recentre[1]], cut.map(point), 1e-9, "M(S2→S3)");
          assertNear(affine.apply(raster.photoMatrix, frames.P("S2", "S1")(point)), cut.map(point), 1e-9, "photoMatrix");
        }
      }
    }
  }
});

test("frames are shared by equal numbers, only by equal numbers, and cannot be changed", () => {
  const g = geometry({ angle: 3, crop: { ...CROP } });
  const frames = makeFrames(g, { s1: S1 });
  assert.equal(makeFrames({ ...g, crop: { ...g.crop } }, { s1: { ...S1 } }), frames);
  assert.notEqual(makeFrames(g, { s1: { w: 601, h: 400 } }), frames);
  assert.notEqual(makeFrames(g, { s1: S1, place: PLACE }), frames);
  // geometryKey rounds to 1e-6; the frames must not.
  const nudged = geometry({ angle: 3, crop: { ...CROP, cx: CROP.cx + 1e-9 } });
  assert.equal(geometryKey(nudged), geometryKey(g));
  assert.equal(makeFrames(nudged, { s1: S1 }).crop.cx, (CROP.cx + 1e-9) * 600);
  g.crop.cx = 0.1; // a caller reusing its object gets the new numbers
  assert.equal(makeFrames(g, { s1: S1 }).crop.cx, 60);
  // A place too, and what was made from its old numbers keeps them.
  const place = [...PLACE];
  const placed = makeFrames(g, { s1: S1, place });
  place[2] = 5;
  assert.deepEqual(placed.M("S3", "A"), PLACE);
  assert.equal(makeFrames(g, { s1: S1, place: PLACE }), placed);
  assert.deepEqual(makeFrames(g, { s1: S1, place }).M("S3", "A"), place);

  assert.ok([frames, frames.s1, frames.s2, frames.s3, frames.crop, frames.orient, frames.unit, frames.M("S1", "S3")].every(Object.isFrozen));
  assert.throws(() => frames.M("S1", "A"), RangeError); // no place was given
  assert.throws(() => frames.M("S4", "S1"), RangeError);
});

test("every number of a geometry, a size and a place makes frames of its own", () => {
  const base = { q: 1, flop: false, angle: 3, cx: 0.4375, cy: 0.5625, w: 0.5, h: 0.25, s1w: 600, s1h: 400 };
  const frames = ({ q, flop, angle, cx, cy, w, h, s1w, s1h }, place = PLACE) => makeFrames(
    geometry({ orient: { q, flop }, angle, crop: { cx, cy, w, h } }), { s1: { w: s1w, h: s1h }, place },
  );
  const original = frames(base);
  const others = { q: 3, flop: true, angle: 4, cx: 0.4, cy: 0.5, w: 0.4, h: 0.3, s1w: 601, s1h: 401 };
  for (const [name, value] of Object.entries(others)) {
    const n = { ...base, [name]: value };
    const other = frames(n);
    assert.notEqual(other, original, name);
    assert.deepEqual([other.orient, other.angle, other.s1], [{ q: n.q, flop: n.flop }, n.angle, { w: n.s1w, h: n.s1h }], name);
    const [w2, h2] = [n.s1h, n.s1w]; // every q here is odd
    assertNear(Object.values(other.crop), [n.cx * w2, n.cy * h2, n.w * w2, n.h * h2], 1e-12, name);
    assert.equal(frames(base), original, name);
  }
  PLACE.forEach((value, i) => {
    const place = PLACE.with(i, value + 0.25);
    const other = frames(base, place);
    assert.notEqual(other, original, `place ${i}`);
    assert.deepEqual(other.M("S3", "A"), place);
  });
});

// ── Placements ───────────────────────────────────────────────────────────────

test("placements put the content where they say, and come back", () => {
  const corners = (frames) => affine.quad(frames.M("S3", "A"), { x: 0, y: 0, ...frames.s3 });
  // CROP is wider than high turned either way; TALL is the other way about.
  const TALL = { ...CROP, w: 0.25, h: 0.6 };
  for (const [orient, crop] of D4.flatMap((element) => [[element, CROP], [element, TALL]])) {
    for (const angle of ANGLES) {
      const g = geometry({ orient, angle, crop });
      const { s3 } = makeFrames(g, { s1: S1 });
      assert.equal(s3.w < s3.h, crop === TALL);
      const ratio = s3.w / s3.h;
      const R3 = Math.min(s3.w, s3.h);
      const parentFrames = makeFrames(geometry({ orient, angle, crop }), {
        s1: S1, place: placeDriver({ s3, padTopLeft: { top: 0.1, left: 0.2 } }),
      });

      const placements = {
        driver: [placeDriver({ s3, padTopLeft: { top: 0.1, left: 0.2 } }), { x: 0.2, y: 0.1, w: s3.w / R3, h: s3.h / R3 }, 0],
        width: [placeBox({ s3, center: { x: 1, y: 2 }, width: 0.5, rotation: 20 }), { x: 0.75, y: 2 - 0.25 / ratio, w: 0.5, h: 0.5 / ratio }, 20],
        height: [placeBox({ s3, center: { x: 1, y: 2 }, height: 0.5 }), { x: 1 - 0.25 * ratio, y: 1.75, w: 0.5 * ratio, h: 0.5 }, 0],
        cell: [placeCell({ s3, box: { x: 0.3, y: 0.4, w: 0.6, h: 0.6 / ratio } }), { x: 0.3, y: 0.4, w: 0.6, h: 0.6 / ratio }, 0],
      };
      const [px, py] = parentFrames.P("S1n", "A")([0.4, 0.6]);
      const attachedW = (0.25 * 600) / R3; // a quarter of the parent's W1, in the parent's R
      placements.attached = [
        placeAttached({ parentFrames, anchor: { u: 0.4, v: 0.6 }, scale: 0.25, rotation: -10, s3 }),
        { x: px - attachedW / 2, y: py - attachedW / ratio / 2, w: attachedW, h: attachedW / ratio },
        -10,
      ];

      for (const [name, [place, box, rotation]] of Object.entries(placements)) {
        const label = `${name} ${JSON.stringify(orient)} ${angle} ${JSON.stringify(crop)}`;
        const frames = makeFrames(g, { s1: S1, place });
        const centre = [box.x + box.w / 2, box.y + box.h / 2];
        const turned = affine.mul(affine.translate(...centre), affine.rotateDeg(rotation), affine.translate(-centre[0], -centre[1]));
        assertNear(corners(frames), affine.quad(turned, box), 1e-9, label);
        // Never mirrored and never squashed, whatever the photo's own turns.
        const [a, b, c, d] = affine.toCanvas(place);
        assert.ok(a * d - b * c > 0, label);
        assertNear([a, b], [d, -c], 1e-12, label);
        for (const point of gridPoints(1, 1)) {
          const there = frames.P("S1n", "A")(point);
          assertNear(frames.P("A", "S1n")(there), point, 1e-9, label);
          assertNear(affine.apply(affine.invert(place), there), frames.P("S1n", "S3")(point), 1e-9, label);
        }
      }
    }
  }
});

test("a depth field's placement stretches it over the photo, before any rotation", () => {
  const place = placementForField({ fw: 518, fh: 392 }, { w: 6000, h: 4000 });
  assert.deepEqual(affine.apply(place, [0, 0]), [0, 0]);
  assertNear(affine.apply(place, [518, 392]), [6000, 4000], 1e-9, "far corner");
  assert.ok(affine.isAxisAligned(place));
});

// ── Integers ─────────────────────────────────────────────────────────────────

test("boxToPx: whole pixels, never empty, never outside", () => {
  assert.deepEqual(boxToPx({ x: 0, y: 0, w: 1, h: 1 }, 601, 399), { x: 0, y: 0, w: 601, h: 399 });
  assert.deepEqual(boxToPx({ x: 0.1, y: 0.2, w: 0.5, h: 0.25 }, 600, 400), { x: 60, y: 80, w: 300, h: 100 });
  // Each number to its nearest, on a raster that is higher than wide.
  assert.deepEqual(boxToPx({ x: 0.1126, y: 0.3343, w: 0.25, h: 0.4 }, 399, 601), { x: 45, y: 201, w: 100, h: 240 });
  assert.deepEqual(boxToPx({ x: 0.1103, y: 0.5993, w: 0.2494, h: 0.4007 }, 399, 601), { x: 44, y: 360, w: 100, h: 241 });
  // Both halves round up, one past the edge: moved back, not cut short.
  assert.deepEqual(boxToPx({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 }, 5, 5), { x: 2, y: 2, w: 3, h: 3 });
  assert.deepEqual(boxToPx({ x: 1.2, y: -0.4, w: 0.0001, h: 3 }, 60, 40), { x: 59, y: 0, w: 1, h: 40 });
});

test("rotatedBounds gives the numbers ipc/saveFile.js has always cut by", () => {
  // Its implementation before it moved here.
  function before(width, height, angle) {
    const rad = (angle * Math.PI) / 180;
    const cos = Math.abs(Math.cos(rad));
    const sin = Math.abs(Math.sin(rad));
    return {
      width: Math.round(width * cos + height * sin),
      height: Math.round(width * sin + height * cos),
    };
  }
  for (const [w, h] of [[600, 400], [601, 399], [333, 777], [4032, 3024], [37, 53], [1000, 1]]) {
    for (let angle = -180; angle <= 180; angle += 0.7) {
      assert.deepEqual(rotatedBounds(w, h, angle), before(w, h, angle), `${w}×${h} ${angle}°`);
    }
  }
  assert.deepEqual(rotatedBounds(600, 400, 0), { width: 600, height: 400 });
  assert.deepEqual(rotatedBounds(600, 400, 30), { width: 720, height: 646 });
});

// What the main process cut until RC1, rounding by itself (ipc/saveFile.js), on a
// w0 × h0 raster: what it extracted, and where that started before it was rounded. It is
// still what a file that is not the size its header said is cut by, straightened.
function savedRegion(w0, h0, freeAngle, crop) {
  const box = { x: crop.x * w0, y: crop.y * h0, width: crop.width * w0, height: crop.height * h0 };
  const cw = Math.max(1, Math.round(box.width));
  const ch = Math.max(1, Math.round(box.height));
  if (!freeAngle) {
    const left = Math.max(0, Math.round(box.x));
    const top = Math.max(0, Math.round(box.y));
    return {
      extract: { left, top, width: Math.min(w0 - left, cw), height: Math.min(h0 - top, ch) },
      start: { left: box.x, top: box.y },
    };
  }
  const rad = (freeAngle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const { width: bw, height: bh } = rotatedBounds(w0, h0, freeAngle);
  const dx = box.x + box.width / 2 - w0 / 2;
  const dy = box.y + box.height / 2 - h0 / 2;
  const cx = bw / 2 + dx * cos - dy * sin;
  const cy = bh / 2 + dx * sin + dy * cos;
  const left = Math.max(0, Math.min(bw - cw, Math.round(cx - cw / 2)));
  const top = Math.max(0, Math.min(bh - ch, Math.round(cy - ch / 2)));
  return {
    extract: { left, top, width: Math.min(cw, bw - left), height: Math.min(ch, bh - top) },
    start: { left: cx - cw / 2, top: cy - ch / 2 },
  };
}

test("sharpLattice cuts the pixels the main process rounded to by itself, half-pixel ties apart", () => {
  const crops = [
    { x: 0, y: 0, width: 1, height: 1 },
    { x: 0.1, y: 0.1, width: 0.8, height: 0.8 },
    { x: 0.31, y: 0.17, width: 0.4, height: 0.29 },
    { x: 0.5, y: 0.25, width: 2, height: 2 },
  ];
  for (const [w, h] of [[600, 400], [601, 399], [333, 777]]) {
    for (const orient of D4) {
      for (const freeAngle of [0, 0.1, 0.5, 2.37, 5, -5, 12.5, -12.5, 30, 44.9, 45, -45]) {
        for (const normalizedCrop of crops) {
          if (!freeAngle && normalizedCrop.width > 1) continue; // past the edge: cut short then, moved back now
          const frames = makeFrames({ ...geometryFromLegacy({ freeAngle, normalizedCrop }), orient }, { s1: { w, h } });
          const { extract, bounds } = sharpLattice(frames);
          const label = JSON.stringify({ w, h, orient, freeAngle, normalizedCrop });
          assert.deepEqual(extract, savedRegion(frames.s2.w, frames.s2.h, freeAngle, normalizedCrop).extract, label);
          assert.deepEqual(bounds, rotatedBounds(frames.s2.w, frames.s2.h, freeAngle), label);
        }
      }
    }
  }
  // Without an angle: the integer cut, and the centre is the cut's own.
  const straight = makeFrames(geometryFromLegacy({ normalizedCrop: { x: 0.1, y: 0.2, width: 0.503, height: 0.25 } }), { s1: S1 });
  assert.deepEqual(sharpLattice(straight), {
    extract: { left: 60, top: 80, width: 302, height: 100 },
    bounds: { width: 600, height: 400 },
    centreS2: { x: 211, y: 130 },
  });
  // Fractions of a pixel, on a raster that is higher than wide.
  const upright = makeFrames(geometryFromLegacy({ normalizedCrop: { x: 0.1126, y: 0.3343, width: 0.25, height: 0.4 } }), { s1: { w: 399, h: 601 } });
  assert.deepEqual(sharpLattice(upright), {
    extract: { left: 45, top: 201, width: 100, height: 240 },
    bounds: { width: 399, height: 601 },
    centreS2: { x: 95, y: 321 },
  });
});

// What the straighten ruler and the ratio presets make. Where such a cut starts
// on a half pixel, float noise says which way it rounds, and the two go by
// different sums: a pixel apart there, and nowhere else.
test("a centred crop is the saves' to the pixel, or one pixel over on a half-pixel tie", () => {
  let seed = 20261202;
  const random = () => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return seed / 0x80000000;
  };
  let ties = 0;
  for (let i = 0; i < 6000; i += 1) {
    const s1 = { w: 400 + Math.floor(random() * 8000), h: 400 + Math.floor(random() * 8000) };
    const freeAngle = i % 3 ? (Math.round(random() * 900) - 450) / 10 : 0;
    const [width, height] = [0.1 + 0.8 * random(), (1 + Math.floor(random() * 9)) / 10];
    const normalizedCrop = { x: (1 - width) / 2, y: (1 - height) / 2, width, height };
    const { extract } = sharpLattice(makeFrames(geometryFromLegacy({ freeAngle, normalizedCrop }), { s1 }));
    const saved = savedRegion(s1.w, s1.h, freeAngle, normalizedCrop);
    const label = JSON.stringify({ s1, freeAngle, normalizedCrop, extract, saved });
    for (const [edge, size] of [["left", "width"], ["top", "height"]]) {
      assert.equal(extract[size], saved.extract[size], label);
      const tie = Math.abs(Math.abs(saved.start[edge] % 1) - 0.5) < 1e-6;
      ties += tie ? 1 : 0;
      assert.ok(Math.abs(extract[edge] - saved.extract[edge]) <= (tie ? 1 : 0), label);
    }
  }
  assert.ok(ties > 100, `only ${ties} ties were tried`);
});

// A bright spot at a known point of the photo, turned and cut by sharp: a
// canvas told centreS2 puts it on the same pixels. (Taking the photo's centre
// to be the middle of the turned raster is up to a pixel off.)
test("centreS2 is where sharp's turned pixels really are", async () => {
  for (const [w, h] of [[200, 134], [201, 133], [133, 260]]) {
    const spot = { x: w * 0.55 + 0.3, y: h * 0.45 - 0.2 };
    const pixels = Buffer.alloc(w * h);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        pixels[y * w + x] = Math.round(255 * Math.exp(-((x + 0.5 - spot.x) ** 2 + (y + 0.5 - spot.y) ** 2) / 18));
      }
    }
    for (const angle of [0.5, 2.37, 5, -5, 12.5, -12.5, 30, -30, 44.9, 45, -45]) {
      const frames = makeFrames(geometryFromLegacy({ freeAngle: angle, normalizedCrop: { x: 0.3, y: 0.2, width: 0.5, height: 0.5 } }), { s1: { w, h } });
      const { extract, centreS2 } = sharpLattice(frames);
      const { data, info } = await sharp(pixels, { raw: { width: w, height: h, channels: 1 } })
        .rotate(angle, { background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .extract(extract)
        .raw()
        .toBuffer({ resolveWithObject: true });
      let [sum, sumX, sumY] = [0, 0, 0];
      for (let i = 0; i < info.width * info.height; i += 1) {
        const value = data[i * info.channels];
        sum += value;
        sumX += value * ((i % info.width) + 0.5);
        sumY += value * (Math.floor(i / info.width) + 0.5);
      }
      const matrix = affine.mul(
        affine.translate(extract.width / 2, extract.height / 2),
        affine.rotateDeg(angle),
        affine.translate(-centreS2.x, -centreS2.y),
      );
      assertNear([sumX / sum, sumY / sum], affine.apply(matrix, [spot.x, spot.y]), 0.05, `${w}×${h} ${angle}°`);
    }
  }
});

test("rasterize: the saved size, and a plain cut is copied as it is", () => {
  const cut = { x: 0.1, y: 0.2, width: 0.5, height: 0.25 };
  const plain = rasterize(makeFrames(geometryFromLegacy({ normalizedCrop: cut }), { s1: S1 }), 1);
  assert.deepEqual(plain.size, { w: 300, h: 100 });
  assert.deepEqual(plain.contentPx, { x: 0, y: 0, w: 300, h: 100 });
  assert.deepEqual(plain.exactBlit, { x: 60, y: 80, w: 300, h: 100 });
  assert.deepEqual(plain.sharp, {
    orient: { q: 0, flop: false }, angle: 0, extract: { left: 60, top: 80, width: 300, height: 100 }, bounds: { width: 600, height: 400 },
  });
  assertSameMatrix(plain.photoMatrix, affine.translate(-60, -80), "plain");

  // Turned or straightened: no copy, but sharp can.
  for (const patch of [{ quarterTurns: 1 }, { flipX: true }, { freeAngle: 5 }]) {
    const frames = makeFrames(geometryFromLegacy({ ...patch, normalizedCrop: cut }), { s1: S1 });
    const raster = rasterize(frames, 1);
    assert.equal(raster.exactBlit, null);
    assert.deepEqual(raster.sharp, { orient: frames.orient, angle: frames.angle, ...pick(sharpLattice(frames), "extract", "bounds") });
  }
  // A crop past the photo's edge has no integer cut that would be it.
  for (const box of [{ x: -0.2, y: 0, width: 0.5, height: 1 }, { x: 0.5, y: 0.5, width: 2, height: 2 }]) {
    const raster = rasterize(makeFrames(geometryFromLegacy({ normalizedCrop: box }), { s1: S1 }), 1);
    assert.equal(raster.exactBlit, null);
    assert.equal(raster.sharp, null);
  }
  // Nor one hanging over by more than rounding moves it, whatever the slack of
  // cropFits (3 px on this photo).
  const right = (w, h, px) => rasterize(makeFrames(
    geometryFromLegacy({ normalizedCrop: { x: 0.5, y: 0, width: 0.5 + px / w, height: 1 } }), { s1: { w, h } },
  ));
  assert.deepEqual(right(8000, 6000, 0.4).exactBlit, { x: 4000, y: 0, w: 4000, h: 6000 });
  for (const px of [0.6, 2.8]) {
    assert.equal(right(8000, 6000, px).exactBlit, null);
    assert.equal(right(8000, 6000, px).sharp, null);
  }
  // The right half of an odd width rounds past the edge: it is still the photo's.
  assert.deepEqual(right(8001, 6000, 0).exactBlit, { x: 4000, y: 0, w: 4001, h: 6000 });
  // Straightened, the slack is cropFits': 0.2 px here, on each side.
  const tall = (px) => rasterize(makeFrames(
    geometry({ angle: 30, crop: { cx: 0.5, cy: 0.5, w: 200 / 600, h: (400 + 2 * px - 100) / Math.cos(Math.PI / 6) / 400 } }), { s1: S1 },
  ));
  assert.ok(tall(0.15).sharp);
  assert.equal(tall(0.25).sharp, null);
  // Scaled: the content's centre on the raster's, at that scale.
  for (const orient of D4) {
    for (const angle of ANGLES) {
      const frames = makeFrames(geometry({ orient, angle, crop: CROP }), { s1: S1 });
      const raster = rasterize(frames, 0.37);
      assert.deepEqual(raster.size, { w: Math.round(frames.s3.w * 0.37), h: Math.round(frames.s3.h * 0.37) });
      assert.equal(raster.sharp, null);
      assert.equal(raster.exactBlit, null);
      const centre = frames.P("S2", "S1")([frames.crop.cx, frames.crop.cy]);
      assertNear(affine.apply(raster.photoMatrix, centre), [raster.size.w / 2, raster.size.h / 2], 1e-9, "centre");
      assertNear(
        [0, 1, 3, 4].map((i) => raster.photoMatrix[i]),
        [0, 1, 3, 4].map((i) => frames.M("S1", "S3")[i] * 0.37), 1e-12, "scale",
      );
    }
  }
  assert.deepEqual(rasterize(makeFrames(geometry({ crop: { cx: 0.5, cy: 0.5, w: 1e-4, h: 1e-4 } }), { s1: S1 })).size, { w: 1, h: 1 });
});

function pick(object, ...keys) {
  return Object.fromEntries(keys.map((key) => [key, object[key]]));
}

// ── Keys ─────────────────────────────────────────────────────────────────────

test("stableHash is the SHA-1 of the canonical JSON", () => {
  const sha1 = (text) => createHash("sha1").update(text).digest("hex");
  assert.equal(stableHash("abc"), sha1('"abc"'));
  assert.equal(stableHash({ b: [1, 2.5, -0], a: null, skipped: undefined }), sha1('{"a":null,"b":[1,2.5,0]}'));
  assert.equal(stableHash([undefined, NaN, true]), sha1("[null,null,true]"));
  // Every padding length, and every UTF-8 width.
  for (let length = 0; length < 140; length += 1) {
    const text = "x".repeat(length);
    assert.equal(stableHash(text), sha1(JSON.stringify(text)), `${length} characters`);
  }
  assert.equal(stableHash("é 胶片 🎞"), sha1(JSON.stringify("é 胶片 🎞")));
});

test("keys ignore member order and float noise, and nothing else", () => {
  const g = geometry({ angle: 12.5, crop: CROP });
  const reordered = Object.fromEntries(Object.entries(g).reverse());
  assert.equal(geometryKey(reordered), geometryKey(g));
  assert.equal(geometryKey({ ...g, angle: 12.5 + 1e-9 }), geometryKey(g));
  assert.equal(geometryKey({ ...g, angle: 12.5 + 1e-5 }) === geometryKey(g), false);
  assert.notEqual(geometryKey(mirrorGeometry(g, "h")), geometryKey(g));
  assert.equal(geometryKey(mirrorGeometry(mirrorGeometry(g, "h"), "h")), geometryKey(g));
  assert.equal(geometryKey(geometry({ angle: -0 })), geometryKey(geometry()));
});
