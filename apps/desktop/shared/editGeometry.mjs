// The editor's geometry: one definition of how a photo is turned, mirrored,
// straightened, cropped and placed, which BOTH processes are moving to, as every
// copy of this math rounds and composes a little differently. The renderer's is
// here: what a crop takes up (cropExtent), and the pixels cut (sharpLattice, by the
// render plan for the preview and the file). The main process shares the orientation
// algebra, rotatedBounds and the lattice a plan's save has it cut
// (ipc/saveFile.js); what comes to it without one it still rounds by itself.
//
// Plain ESM with no imports and no DOM, for the same reason as
// splitGeometry.mjs: Vite bundles it into the renderer and the main process
// loads it with require(). Keep it dependency-free.
//
// Spaces (continuous coordinates, y down, pixel edges at integers):
//   S0   the raster as stored in the file, EXIF not applied (main process only)
//   S1   the photo upright, i.e. what Chromium decodes
//   S2   S1 after the user's turns and mirrors; the crop box lives here
//   S3   the content: the crop box, the photo turned under it by `angle`
//   A    the artboard, in units of R (the content's short edge)
//   W    the crop tool's workspace: S2 turned about the crop box's centre, uncut
// A trailing n (S1n, S2n, S3n) is the same space normalized to 0..1.

// ── Orientation algebra (D4) ─────────────────────────────────────────────────
// Every combination of quarter turns and mirrors is an element of the dihedral
// group D4, and each one has exactly one normal form `rotate(q × 90°) ∘ flop^n`
// — mirror FIRST, then rotate clockwise: { q, flop }. That is precisely what
// sharp does: inside a single pipeline flip/flop always runs before rotate,
// whatever order the calls appear in (`.rotate(90).flop()` and
// `.flop().rotate(90)` produce the same image). Canvas agrees: translate →
// rotate → scale → drawImage applies the scale (the mirror) first.
//
// Composing by hand does NOT work, because rotations and mirrors don't commute
// (R_θ ∘ F = F ∘ R_−θ). Merging the EXIF mirror with the user's flip via XOR
// and adding the angles silently drops that sign flip and lands 180° off for
// mirrored EXIF orientations. Compose here instead, with the real group law.

function d4(q, flop) {
  return Object.freeze({ q, flop });
}

export const D4_ID = d4(0, false);
export const FLIP_X = d4(0, true); // left-right mirror
export const FLIP_Y = d4(2, true); // top-bottom mirror = flop, then 180°
export const TURN_CW = d4(1, false);
export const TURN_CCW = d4(3, false);

// EXIF orientation → the transform a viewer applies (S0 → S1), in normal form.
const EXIF_ORIENTATION = {
  1: D4_ID,
  2: FLIP_X,
  3: d4(2, false),
  4: FLIP_Y,
  5: d4(3, true),
  6: TURN_CW,
  7: d4(1, true),
  8: TURN_CCW,
};

// Into [0, 4), never -0. Deliberately does not round: a fraction of a turn (an
// agent's unvalidated argument) stays one, and d4ToSharp gives its angle, to
// within float rounding. That includes a fraction a hair off a whole turn, which
// sharp then turns by an arbitrary angle.
function mod4(q) {
  const r = q % 4;
  return (r < 0 ? r + 4 : r) + 0;
}

// `after ∘ before`: apply `before` first. With both in normal form
// (R_a ∘ F^m) ∘ (R_b ∘ F^n) = R_(a ± b) ∘ F^(m xor n), the sign coming from
// F ∘ R_b = R_−b ∘ F.
export function d4Compose(after, before) {
  return {
    q: mod4(after.q + (after.flop ? -before.q : before.q)),
    flop: after.flop !== before.flop,
  };
}

// A mirrored element is its own inverse; a plain turn is undone by the
// opposite turn.
export function d4Invert(g) {
  return { q: g.flop ? mod4(g.q) : mod4(-g.q), flop: g.flop };
}

export function d4Det(g) {
  return g.flop ? -1 : 1;
}

export function d4SwapsAxes(g) {
  return g.q === 1 || g.q === 3;
}

// A missing or unknown tag is upright.
export function d4FromExif(tag) {
  return EXIF_ORIENTATION[tag] || D4_ID;
}

// The editor's { quarterTurns, flipX, flipY }: flips in S1's axes first, then
// the turns (canvasHelpers.buildTransformedCanvas).
export function d4FromLegacy({ quarterTurns = 0, flipX = false, flipY = false } = {}) {
  const flips = d4Compose(flipY ? FLIP_Y : D4_ID, flipX ? FLIP_X : D4_ID);
  return d4Compose({ q: mod4(quarterTurns), flop: false }, flips);
}

export function d4ToLegacy(g) {
  return { quarterTurns: g.q, flipX: g.flop, flipY: false };
}

// What a sharp pipeline is told: .rotate(angle), then .flop() if set (sharp
// runs the flop first either way).
export function d4ToSharp(g) {
  return { angle: g.q * 90, flop: g.flop };
}

export function d4Dims(g, w, h) {
  return d4SwapsAxes(g) ? { w: h, h: w } : { w, h };
}

const COS_Q = [1, 0, -1, 0];
const SIN_Q = [0, 1, 0, -1];

// w × h px → the turned raster's px:
// T(W2/2, H2/2) · R(90°·q) · S(flop ? -1 : 1, 1) · T(-w/2, -h/2), which is the
// translate → rotate → scale → drawImage a canvas is told otherwise
// (canvasHelpers.buildTransformedCanvas still is, for a fraction of a turn).
// Built from exact integers rather than Math.cos, so for integer sizes every
// entry is an integer and a canvas draws it without resampling.
export function d4Matrix(g, w, h) {
  const cos = COS_Q[g.q];
  const sin = SIN_Q[g.q];
  if (cos === undefined) throw new RangeError(`Not a quarter turn: ${g.q}`);
  const mirror = g.flop ? -1 : 1;
  const a = cos * mirror;
  const b = sin * mirror;
  const c = -sin;
  const d = cos;
  const out = d4Dims(g, w, h);
  return matrix(
    a, c, out.w / 2 - (a * w) / 2 - (c * h) / 2,
    b, d, out.h / 2 - (b * w) / 2 - (d * h) / 2,
  );
}

// The same map on the unit square, [u, v] → [u', v'].
export function d4MapNorm(g, u, v) {
  const x = g.flop ? 1 - u : u;
  switch (g.q) {
    case 0: return [x, v];
    case 1: return [1 - v, x];
    case 2: return [1 - x, 1 - v];
    case 3: return [v, 1 - x];
    default: throw new RangeError(`Not a quarter turn: ${g.q}`);
  }
}

// ── 3×3 homogeneous matrices ─────────────────────────────────────────────────
// Row-major, nine numbers: [a, c, e,  b, d, f,  g, h, i] in the canvas's
// letters. Column vectors, so mul(A, B) applies B first. Points are [x, y],
// rectangles { x, y, w, h }.

// Adding 0 turns -0 into 0, so equal matrices also compare equal.
function matrix(a, c, e, b, d, f, g = 0, h = 0, i = 1) {
  return [a + 0, c + 0, e + 0, b + 0, d + 0, f + 0, g + 0, h + 0, i + 0];
}

function mulPair(m, n) {
  return matrix(
    m[0] * n[0] + m[1] * n[3] + m[2] * n[6], m[0] * n[1] + m[1] * n[4] + m[2] * n[7], m[0] * n[2] + m[1] * n[5] + m[2] * n[8],
    m[3] * n[0] + m[4] * n[3] + m[5] * n[6], m[3] * n[1] + m[4] * n[4] + m[5] * n[7], m[3] * n[2] + m[4] * n[5] + m[5] * n[8],
    m[6] * n[0] + m[7] * n[3] + m[8] * n[6], m[6] * n[1] + m[7] * n[4] + m[8] * n[7], m[6] * n[2] + m[7] * n[5] + m[8] * n[8],
  );
}

// How much of a matrix's scale counts as no turn: over the longest canvas there is
// (65,535 px) it is a ten-millionth of a pixel.
const NO_TURN = 1e-12;

export const affine = {
  identity() {
    return matrix(1, 0, 0, 0, 1, 0);
  },

  // mul(A, B, C) = A · B · C: C is applied first.
  mul(...matrices) {
    return matrices.reduce(mulPair);
  },

  invert(m) {
    const [a, c, e, b, d, f, g, h, i] = m;
    const A = d * i - f * h;
    const B = f * g - b * i;
    const C = b * h - d * g;
    const det = a * A + c * B + e * C;
    if (!det) throw new RangeError("Matrix has no inverse");
    const inverse = matrix(
      A / det, (e * h - c * i) / det, (c * f - e * d) / det,
      B / det, (a * i - e * g) / det, (e * b - a * f) / det,
      C / det, (c * g - a * h) / det, (a * d - c * b) / det,
    );
    // The last row of an affine inverse is exactly 0 0 1, whatever the
    // division made of it.
    return affine.isAffine(m) ? matrix(...inverse.slice(0, 6)) : inverse;
  },

  // With the homogeneous divide, so a perspective matrix works too.
  apply(m, [x, y]) {
    const k = m[6] * x + m[7] * y + m[8];
    return [(m[0] * x + m[1] * y + m[2]) / k, (m[3] * x + m[4] * y + m[5]) / k];
  },

  translate(x, y) {
    return matrix(1, 0, x, 0, 1, y);
  },

  scale(sx, sy = sx) {
    return matrix(sx, 0, 0, 0, sy, 0);
  },

  /** The degrees a matrix turns what it draws, clockwise as rotateDeg's. Exactly 0 where
   *  that is only the last digits: a straightened photo turned one way and back the other
   *  leaves some 1e-17 of its scale, and who asks whether anything is turned is to hear no
   *  (a text that is not is put on whole pixels, render/layerRaster.js finishLayer). */
  turnOf([a, , , b]) {
    return Math.abs(b) <= NO_TURN * a ? 0 : (Math.atan2(b, a) * 180) / Math.PI;
  },

  // Clockwise, like CSS rotate and canvas rotate. Exact for quarter turns.
  rotateDeg(deg) {
    const q = mod4(deg / 90);
    const rad = (deg * Math.PI) / 180;
    const cos = COS_Q[q] ?? Math.cos(rad);
    const sin = SIN_Q[q] ?? Math.sin(rad);
    return matrix(cos, -sin, 0, sin, cos, 0);
  },

  // A rectangle's corners through `m`: top-left, top-right, bottom-right,
  // bottom-left as they were before it.
  quad(m, { x, y, w, h }) {
    return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]].map((point) => affine.apply(m, point));
  },

  // The box around a set of points.
  bbox(points) {
    const xs = points.map((point) => point[0]);
    const ys = points.map((point) => point[1]);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  },

  // Does an upright rectangle stay upright (quarter turns included)?
  isAxisAligned(m, eps = 1e-9) {
    if (!affine.isAffine(m)) return false;
    const [a, c, , b, d] = m.map(Math.abs);
    const limit = eps * Math.max(a, b, c, d);
    return (b <= limit && c <= limit) || (a <= limit && d <= limit);
  },

  isAffine(m) {
    return m[6] === 0 && m[7] === 0 && m[8] === 1;
  },

  // [a, b, c, d, e, f], the order setTransform takes them in.
  toCanvas(m) {
    if (!affine.isAffine(m)) throw new RangeError("A canvas cannot draw a perspective matrix");
    return [m[0], m[3], m[1], m[4], m[2], m[5]];
  },
};

// ── One image layer's geometry ───────────────────────────────────────────────
// { orient: { q, flop },            S1 → S2
//   angle,                          straighten, degrees clockwise; the photo
//                                   turns under the box about the box's centre
//   crop: { cx, cy, w, h },         S2n: the box's centre and size
//   aspect, customAspect,           the crop tool's constraint
//   overflow,                       the box may leave the photo (agents only)
//   warp }                          reserved, null

const FULL_CROP = { cx: 0.5, cy: 0.5, w: 1, h: 1 };

function cropFromLegacy(box) {
  if (!box) return { ...FULL_CROP };
  // Its four numbers as they are: by way of the corner the last digit can go.
  if ("cx" in box) return { cx: box.cx, cy: box.cy, w: box.w, h: box.h };
  return { cx: box.x + box.width / 2, cy: box.y + box.height / 2, w: box.width, h: box.height };
}

// Today's transform state, or what else has its turns, mirrors and angle. The crop
// box is its `crop`, as the state and the save options call it, or `normalizedCrop`
// where that is given: the centre and size { cx, cy, w, h } of it, or the corner and
// size { x, y, width, height }, as fractions of the turned photo. Null is the whole
// photo. `overflow` is said only where the box may leave the photo.
export function geometryFromLegacy(state = {}) {
  const box = state.normalizedCrop === undefined ? state.crop : state.normalizedCrop;
  return {
    orient: d4FromLegacy(state),
    angle: (state.freeAngle || 0) + 0,
    crop: cropFromLegacy(box),
    ...aspectFromLegacy(state),
    overflow: !!state.overflow,
    warp: null,
  };
}

// "custom" is the ratio of the pair { w, h } that comes with it: without one it is none.
function aspectFromLegacy({ aspectKey, customAspect }) {
  if (aspectKey === "custom" && customAspect) return { aspect: "custom", customAspect };
  return { aspect: aspectKey && aspectKey !== "custom" ? aspectKey : "free", customAspect: null };
}

// The other way.
export function legacyFromGeometry(geometry) {
  const { crop } = geometry;
  return {
    ...d4ToLegacy(geometry.orient),
    freeAngle: geometry.angle,
    normalizedCrop: { x: crop.cx - crop.w / 2, y: crop.cy - crop.h / 2, width: crop.w, height: crop.h },
    aspectKey: geometry.aspect,
    customAspect: geometry.customAspect,
    ...(geometry.overflow ? { overflow: true } : null),
  };
}

// The W:H keys of the crop tool (cropMath.js ASPECT_PRESETS; the test keeps
// the two lists the same).
const RATIO_PRESETS = new Set(["1:1", "3:2", "2:3", "4:3", "3:4", "5:4", "4:5", "16:9", "9:16", "2.35:1"]);

// A quarter turn swaps the ratio: 3:2 → 2:3. A preset whose inverse is not one
// (2.35:1) becomes a custom pair, and turning that pair again gives the preset
// back; any other custom pair stays custom. "free" and "original" hold for the
// turned photo as they are.
function swapAspect(aspect, customAspect) {
  if (aspect === "custom" && customAspect) {
    const { w, h } = customAspect;
    const swapped = `${h}:${w}`;
    if (RATIO_PRESETS.has(swapped) && !RATIO_PRESETS.has(`${w}:${h}`)) return { aspect: swapped, customAspect: null };
    return { aspect, customAspect: { w: h, h: w } };
  }
  const pair = /^([\d.]+):([\d.]+)$/.exec(aspect || "");
  if (!pair) return { aspect, customAspect };
  const swapped = `${pair[2]}:${pair[1]}`;
  if (RATIO_PRESETS.has(swapped)) return { aspect: swapped, customAspect };
  return { aspect: "custom", customAspect: { w: Number(pair[2]), h: Number(pair[1]) } };
}

// A turn or mirror of what is on screen (S2's axes). The crop box goes with it,
// so the content is the same picture, turned or mirrored.
function transformGeometry(geometry, g) {
  const { crop } = geometry;
  const [cx, cy] = d4MapNorm(g, crop.cx, crop.cy);
  const swaps = d4SwapsAxes(g);
  return {
    ...geometry,
    orient: d4Compose(g, geometry.orient),
    angle: geometry.angle * d4Det(g) + 0,
    crop: { cx, cy, w: swaps ? crop.h : crop.w, h: swaps ? crop.w : crop.h },
    ...(swaps ? swapAspect(geometry.aspect, geometry.customAspect) : null),
  };
}

// dir: +1 clockwise, -1 counter-clockwise. Keeps the crop box and the angle.
export function turnGeometry(geometry, dir) {
  return transformGeometry(geometry, dir < 0 ? TURN_CCW : TURN_CW);
}

// axis: "h" mirrors left-right, "v" top-bottom, as seen on screen. The
// straighten angle changes sign.
export function mirrorGeometry(geometry, axis) {
  return transformGeometry(geometry, axis === "v" ? FLIP_Y : FLIP_X);
}

function cropToPx({ cx, cy, w, h }, s2) {
  return { cx: cx * s2.w, cy: cy * s2.h, w: w * s2.w, h: h * s2.h };
}

/**
 * What of the photo a crop box takes up: the photo turns under the box, so seen from the
 * photo the box is turned by -angle, and what must stay inside the photo is the box around
 * that. The one place it is worked out; how far inside it has to be, or how far out it may
 * go, is a parameter of each who asks: cropFits' and constrainCrop's `eps`, rasterize's
 * slack, the gestures' `edge` (state/cropGestures.js).
 * @param {{ cx, cy, w, h }} box  in px of any scale, the same across and down
 * @param {number} angle  degrees
 * @param {object} [o]  across: how much is counted of what each side adds across the other:
 *   all of it, or 0 where the photo's shape is not known and nothing can be said of it
 *   (editDocument.mjs, leastExtent)
 */
export function cropExtent({ cx, cy, w, h }, angle, { across = 1 } = {}) {
  const [cos, , , sin] = affine.rotateDeg(angle).map(Math.abs);
  return { cx, cy, w: w * cos + h * sin * across, h: w * sin * across + h * cos };
}

function defaultSlack(s2) {
  return 5e-4 * Math.min(s2.w, s2.h);
}

function extentFits({ cx, cy, w, h }, s2, eps) {
  return cx - w / 2 >= -eps && cx + w / 2 <= s2.w + eps && cy - h / 2 >= -eps && cy + h / 2 <= s2.h + eps;
}

// Is the turned box inside the photo? Judged in S2 px (s2 may be at any scale),
// with a slack of `eps` px on every side.
export function cropFits(geometry, s2, eps = defaultSlack(s2)) {
  return extentFits(cropExtent(cropToPx(geometry.crop, s2), geometry.angle), s2, eps);
}

// The nearest box that fits: shrunk about its centre, keeping its shape, then
// pushed back inside. Fits exactly, without cropFits' slack. A geometry that
// already does, to `eps` px, or that is allowed to overflow, comes back as it is.
export function constrainCrop(geometry, s2, eps = 1e-9 * Math.min(s2.w, s2.h)) {
  if (geometry.overflow || cropFits(geometry, s2, eps)) return geometry;
  const box = cropExtent(cropToPx(geometry.crop, s2), geometry.angle);
  const factor = Math.min(1, s2.w / box.w, s2.h / box.h);
  const push = (centre, extent, size) => Math.min(Math.max(centre, extent / 2), size - extent / 2);
  return {
    ...geometry,
    crop: {
      cx: push(box.cx, box.w * factor, s2.w) / s2.w,
      cy: push(box.cy, box.h * factor, s2.h) / s2.h,
      w: geometry.crop.w * factor,
      h: geometry.crop.h * factor,
    },
  };
}

export function geometryKey(geometry) {
  return stableHash(geometry);
}

// ── Frames: a geometry evaluated for one rendition's size ────────────────────

const frameCache = new Map();
const FRAME_CACHE_SIZE = 64;

// s1: the rendition's size { w, h } (upright). place: M(S3→A) from one of the
// builders below, when the layer is on an artboard.
//
// Frames = { s1, s2, s3,               sizes { w, h }; s3 is not rounded
//            orient, angle,
//            crop: { cx, cy, w, h },   S2 px
//            unit: { attached },       the length an attached layer's scale is
//                                      a fraction of
//            M(from, to), P(from, to) }
// M is the matrix between two spaces and P the same as a function of a point
// [x, y]: "S1n" "S1" "S2n" "S2" "S3" "S3n" "W", and "A" given a place.
//
// Memoized on the exact numbers (not geometryKey, which rounds them), so the
// same geometry gives the same object and never a neighbour's. Nothing the
// caller passed is kept, so it may go on to change it.
export function makeFrames(geometry, { s1, place = null }) {
  const { orient, angle, crop } = geometry;
  const key = [orient.q, orient.flop, angle, crop.cx, crop.cy, crop.w, crop.h, s1.w, s1.h, ...(place || [])].join();
  let frames = frameCache.get(key);
  if (frames) frameCache.delete(key);
  else frames = buildFrames(geometry, s1, place);
  frameCache.set(key, frames); // most recently used last
  if (frameCache.size > FRAME_CACHE_SIZE) frameCache.delete(frameCache.keys().next().value);
  return frames;
}

function buildFrames(geometry, size, place) {
  const { angle } = geometry;
  const toArtboard = place && Object.freeze([...place]);
  const orient = Object.freeze({ ...geometry.orient });
  const s1 = Object.freeze({ w: size.w, h: size.h });
  const s2 = Object.freeze(d4Dims(orient, s1.w, s1.h));
  const crop = Object.freeze(cropToPx(geometry.crop, s2));
  const s3 = Object.freeze({ w: crop.w, h: crop.h });

  // T(to) · R(deg) · T(-from): turn about a point of one space, landing that
  // point on one of the other.
  const turnAbout = (to, deg, from) => affine.mul(
    affine.translate(to.x, to.y), affine.rotateDeg(deg), affine.translate(-from.x, -from.y),
  );
  const boxCentre = { x: crop.cx, y: crop.cy };
  const contentCentre = { x: s3.w / 2, y: s3.h / 2 };
  const toPx = (s) => ({ up: affine.scale(s.w, s.h), down: affine.scale(1 / s.w, 1 / s.h) });

  // A tree rooted at S2: `down` goes from the parent into the space, `up` back.
  // The way between two spaces is then always the shortest.
  const fromS1 = d4Matrix(orient, s1.w, s1.h);
  const tree = {
    S2: { parent: null },
    S2n: { parent: "S2", ...toPx(s2) },
    S1: { parent: "S2", up: fromS1, down: affine.invert(fromS1) },
    S1n: { parent: "S1", ...toPx(s1) },
    S3: {
      parent: "S2",
      down: turnAbout(contentCentre, angle, boxCentre),
      up: turnAbout(boxCentre, -angle, contentCentre),
    },
    S3n: { parent: "S3", ...toPx(s3) },
    // S2 turned about the box's centre: the content, moved back to the box.
    W: {
      parent: "S3",
      down: affine.translate(crop.cx - s3.w / 2, crop.cy - s3.h / 2),
      up: affine.translate(s3.w / 2 - crop.cx, s3.h / 2 - crop.cy),
    },
    ...(toArtboard ? { A: { parent: "S3", down: toArtboard, up: affine.invert(toArtboard) } } : null),
  };

  // The space, its parent, … up to S2.
  const lineage = (space) => {
    if (!Object.hasOwn(tree, space)) throw new RangeError(`No such space: ${space}`);
    const spaces = [];
    for (let s = space; s; s = tree[s].parent) spaces.push(s);
    return spaces;
  };

  const matrices = new Map();
  function M(from, to) {
    const id = `${from}>${to}`;
    let m = matrices.get(id);
    if (!m) {
      const climb = lineage(from);
      const descend = lineage(to);
      while (climb.length && climb.at(-1) === descend.at(-1)) {
        climb.pop();
        descend.pop();
      }
      m = affine.identity();
      for (const space of climb) m = affine.mul(tree[space].up, m);
      for (const space of descend.reverse()) m = affine.mul(tree[space].down, m);
      matrices.set(id, Object.freeze(m));
    }
    return m;
  }

  return Object.freeze({
    s1, s2, s3, orient, angle, crop,
    unit: Object.freeze({ attached: s1.w }),
    M,
    P(from, to) {
      const m = M(from, to);
      return (point) => affine.apply(m, point);
    },
  });
}

// ── Placements: M(S3→A) ──────────────────────────────────────────────────────
// Where a layer's content goes on the artboard, whose lengths are in R.

// The photo the artboard hugs: its short edge is 1 R, inside the resolved
// margins ({ top, left }, in R).
export function placeDriver({ s3, padTopLeft }) {
  return affine.mul(affine.translate(padTopLeft.left, padTopLeft.top), affine.scale(1 / Math.min(s3.w, s3.h)));
}

// A layer centred on `center` ({ x, y }), sized by its width or its height.
export function placeBox({ s3, center, width, height, rotation = 0 }) {
  const k = width === undefined ? height / s3.h : width / s3.w;
  return affine.mul(
    affine.translate(center.x, center.y), affine.rotateDeg(rotation), affine.scale(k), affine.translate(-s3.w / 2, -s3.h / 2),
  );
}

// A photo filling a template's slot; its crop has the box's ratio.
export function placeCell({ s3, box }) {
  return affine.mul(affine.translate(box.x, box.y), affine.scale(box.w / s3.w));
}

// A layer attached to a point of another photo ({ u, v } in its S1n). The point
// follows that photo's turns, mirrors and angle; the layer itself only turns by
// its own rotation, so it is never mirrored. `parentFrames` needs its place.
export function placeAttached({ parentFrames, anchor, scale, rotation = 0, s3 }) {
  const [x, y] = parentFrames.P("S1n", "S3")([anchor.u, anchor.v]);
  return affine.mul(
    parentFrames.M("S3", "A"),
    affine.translate(x, y),
    affine.rotateDeg(rotation),
    affine.scale((scale * parentFrames.unit.attached) / s3.w),
    affine.translate(-s3.w / 2, -s3.h / 2),
  );
}

// ── Integers ─────────────────────────────────────────────────────────────────
// Where a size or an edge is rounded to pixels. Today's saves still round by
// their own code (see boxToPx and sharpLattice for where that differs).

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

// A normalized box { x, y, w, h } (top-left corner) as a pixel rect of a W × H
// raster: never empty, and always inside it — a box that rounds past the edge
// is moved back, not cut short. Both processes cut the split's panels on it
// (doc/slices.js and ipc/saveFile.js), so their windows agree.
export function boxToPx(box, W, H) {
  return roundBox({ x: box.x * W, y: box.y * H, w: box.w * W, h: box.h * H }, W, H);
}

function roundBox(box, W, H) {
  const w = clamp(Math.round(box.w), 1, W);
  const h = clamp(Math.round(box.h), 1, H);
  return { x: clamp(Math.round(box.x), 0, W - w), y: clamp(Math.round(box.y), 0, H - h), w, h };
}

// The box sharp turns a width × height raster into for a free angle: the
// photo's bounding box, rounded the way libvips rounds it (saveFile.test.js
// checks this against sharp's real output). It has to be computed —
// `metadata()` on a pipeline that rotates still reports the INPUT size, and
// cutting the crop out of a box that size put it in the wrong place.
export function rotatedBounds(width, height, angle) {
  const rad = (angle * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  return {
    width: Math.round(width * cos + height * sin),
    height: Math.round(width * sin + height * cos),
  };
}

// Half away from zero, like libvips.
function roundAway(value) {
  return value < 0 ? -Math.round(-value) : Math.round(value);
}

// The pixels sharp cuts for these frames (S2 being a real raster, whole
// pixels), and the point a canvas has to turn about to sample the same ones:
//   extract   sharp's { left, top, width, height }, out of the turned raster
//   bounds    that raster's size { width, height }
//   centreS2  { x, y } in S2 px: T(width/2, height/2) · R(angle) · T(-centreS2)
//             is the matrix from S2 to the extract
// The extract is worked out as ipc/saveFile.js does: the box's rotated centre,
// taking the photo's centre to be the middle of the bounds. libvips does not put
// it quite there: it turns pixel INDICES about the raster's first pixel and
// rounds where the box starts, up to a pixel off. centreS2 follows what it
// really does.
//
// The integers are saveFile.js's with two exceptions. It starts from the box's
// corner and this from its centre, so where the cut starts on an exact half pixel
// (a centred box often does) this can round the other way, one pixel over;
// without an angle that is a difference from boxToPx too. And without an angle a
// box that rounds past the photo's edge is moved back inside, where saveFile.js
// cuts it short.
export function sharpLattice(frames) {
  const { s2, angle, crop } = frames;
  if (!angle) {
    const box = roundBox({ x: crop.cx - crop.w / 2, y: crop.cy - crop.h / 2, w: crop.w, h: crop.h }, s2.w, s2.h);
    return {
      extract: { left: box.x, top: box.y, width: box.w, height: box.h },
      bounds: { width: s2.w, height: s2.h },
      centreS2: { x: box.x + box.w / 2, y: box.y + box.h / 2 },
    };
  }
  const bounds = rotatedBounds(s2.w, s2.h, angle);
  const turn = affine.rotateDeg(angle);
  const [dx, dy] = affine.apply(turn, [crop.cx - s2.w / 2, crop.cy - s2.h / 2]);
  const cw = Math.max(1, Math.round(crop.w));
  const ch = Math.max(1, Math.round(crop.h));
  const left = Math.max(0, Math.min(bounds.width - cw, Math.round(bounds.width / 2 + dx - cw / 2)));
  const top = Math.max(0, Math.min(bounds.height - ch, Math.round(bounds.height / 2 + dy - ch / 2)));
  const width = Math.min(cw, bounds.width - left);
  const height = Math.min(ch, bounds.height - top);

  // Pixel (i, j) of the turned raster samples index R(-angle)·(i + ox, j + oy)
  // of the photo, (ox, oy) being the turned photo's rounded top-left.
  const turned = affine.bbox(affine.quad(turn, { x: 0, y: 0, w: s2.w, h: s2.h }));
  const [x, y] = affine.apply(affine.rotateDeg(-angle), [
    left + roundAway(turned.x) + width / 2 - 0.5,
    top + roundAway(turned.y) + height / 2 - 0.5,
  ]);
  return {
    extract: { left, top, width, height },
    bounds,
    centreS2: { x: x + 0.5, y: y + 0.5 },
  };
}

// The content as a raster, `scale` pixels per S3 px:
//   size         whole pixels { w, h }; at scale 1 the photo's saved size
//   contentPx    the content's rect { x, y, w, h } in it (all of it)
//   photoMatrix  S1 px → raster px, the crop box's centre (not rounded) on the
//                raster's centre. For a straightened photo (angle not 0) it is
//                the map cutRotatedCrop draws, given this same unrounded rect;
//                the saves round the rect first, so theirs is up to about a
//                pixel off. Without an angle cutRotatedCrop copies whole
//                pixels: that is exactBlit, or sharp's extract
//   exactBlit    S1 px rect { x, y, w, h } to copy as it is, when the content
//                is an untouched cut of the photo; else null
//   sharp        { orient, angle, extract, bounds } for the native save, EXIF
//                not included; else null
// The last two only at scale 1, and only for a box inside the photo, as sharp's
// extract would move any other one back inside: without an angle to half a pixel,
// which is as much as rounding moves one anyway; straightened to cropFits' slack,
// which the turned raster has room for, except by a corner at a fraction of a
// degree: a small box hanging over there is moved by up to the slack, as it is in
// today's save.
export function rasterize(frames, scale = 1) {
  const { s2, s3, orient, angle, crop } = frames;
  const size = {
    w: Math.max(1, Math.round(s3.w * scale)),
    h: Math.max(1, Math.round(s3.h * scale)),
  };
  const photoMatrix = affine.mul(
    affine.translate(size.w / 2, size.h / 2),
    affine.rotateDeg(angle),
    affine.scale(scale),
    affine.translate(-crop.cx, -crop.cy),
    frames.M("S1", "S2"),
  );
  let sharp = null;
  let exactBlit = null;
  const slack = angle ? defaultSlack(s2) : Math.min(0.5, defaultSlack(s2));
  if (scale === 1 && extentFits(cropExtent(crop, angle), s2, slack)) {
    const { extract, bounds } = sharpLattice(frames);
    if (extract.width === size.w && extract.height === size.h) {
      sharp = { orient, angle, extract, bounds };
      if (!angle && orient.q === 0 && !orient.flop) {
        exactBlit = { x: extract.left, y: extract.top, w: extract.width, h: extract.height };
      }
    }
  }
  return { size, contentPx: { x: 0, y: 0, w: size.w, h: size.h }, photoMatrix, exactBlit, sharp };
}

// A derived raster (the depth model's fw × fh field, squashed to its own shape)
// into S1 px. The one place the two axes scale differently, always before any
// rotation.
export function placementForField({ fw, fh }, s1) {
  return affine.scale(s1.w / fw, s1.h / fh);
}

// ── Keys ─────────────────────────────────────────────────────────────────────

// SHA-1 (hex) of a value's canonical JSON: keys sorted, undefined members left
// out, numbers to 1e-6, so a round trip through a matrix keeps the key.
export function stableHash(value) {
  return sha1(canonicalJson(value));
}

function canonicalJson(value) {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "null";
    return String((Number.isInteger(value) ? value : Math.round(value * 1e6) / 1e6) + 0);
  }
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join()}]`;
  if (value && typeof value === "object") {
    const members = Object.keys(value).sort()
      .filter((key) => value[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`);
    return `{${members.join()}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function utf8(text) {
  const bytes = [];
  for (const char of text) {
    let code = char.codePointAt(0);
    if (code >= 0xd800 && code <= 0xdfff) code = 0xfffd; // a lone surrogate
    if (code < 0x80) bytes.push(code);
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 63));
    else if (code < 0x10000) bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
    else bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 63), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
  }
  return bytes;
}

// Here because it has to be synchronous and the same in both processes: the
// renderer has no node:crypto, and crypto.subtle only answers later.
function sha1(text) {
  const bytes = utf8(text);
  const bits = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  const view = new DataView(new ArrayBuffer(bytes.length + 8));
  bytes.forEach((byte, i) => view.setUint8(i, byte));
  view.setUint32(bytes.length, Math.floor(bits / 2 ** 32));
  view.setUint32(bytes.length + 4, bits >>> 0);

  const rotl = (x, n) => (x << n) | (x >>> (32 - n));
  const state = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  const words = new Int32Array(80);
  for (let block = 0; block < view.byteLength; block += 64) {
    for (let i = 0; i < 80; i += 1) {
      words[i] = i < 16
        ? view.getInt32(block + i * 4)
        : rotl(words[i - 3] ^ words[i - 8] ^ words[i - 14] ^ words[i - 16], 1);
    }
    let [a, b, c, d, e] = state;
    for (let i = 0; i < 80; i += 1) {
      let f;
      if (i < 20) f = ((b & c) | (~b & d)) + 0x5a827999;
      else if (i < 40) f = (b ^ c ^ d) + 0x6ed9eba1;
      else if (i < 60) f = ((b & c) | (b & d) | (c & d)) + 0x8f1bbcdc;
      else f = (b ^ c ^ d) + 0xca62c1d6;
      const next = (rotl(a, 5) + f + e + words[i]) | 0;
      e = d;
      d = c;
      c = rotl(b, 30);
      b = a;
      a = next;
    }
    [a, b, c, d, e].forEach((value, i) => { state[i] = (state[i] + value) | 0; });
  }
  return state.map((value) => (value >>> 0).toString(16).padStart(8, "0")).join("");
}
