// The editor's transform state — the snapshot that crop/rotate/flip edits mutate
// and that the undo/redo history stores. Nothing of the window is in it: how the
// edit is looked at is useEditorView's. Kept as a plain, cloneable
// object with value-equality helpers. Extracted from EditorOverlay (Phase 1b).

export const BASE_STATE = {
  aspectKey: "free",
  // The ratio where `aspectKey` is "custom", { w, h }: one that is no preset, as 2.35:1
  // is on its side.
  customAspect: null,
  freeAngle: 0,
  quarterTurns: 0,
  flipX: false,
  flipY: false,
  // The crop box, its centre and size as fractions of the turned photo
  // (geometry.crop of shared/editGeometry.mjs).
  crop: { cx: 0.5, cy: 0.5, w: 1, h: 1 },
  // Canvas expansion: the (cropped) photo becomes a sub-rect of an output
  // canvas padded by `pad` (fractions of the content short edge), filled with
  // `bg`, with an optional `scrim` gradient over the photo (overlay presets).
  // All zero / null by default → output === the (cropped) photo. Consumed by
  // the unified canvas/layer model (docs/unified-canvas-plan.md).
  // `aspect` ("9:16"…, null = the photo's shape) widens the margins until the
  // output has that ratio; `photo` rounds the photo's corners and gives it a
  // drop shadow ({ radius, shadow }, 0..100 each; null = neither).
  // `mockup` plays the photo back on a camera's display ({ id, fit, rotation,
  // reflection }, see render/mockupLayout.js; null = no camera): the camera's
  // body is margin the pad goes around.
  canvas: { pad: { top: 0, right: 0, bottom: 0, left: 0 }, bg: null, scrim: null, aspect: null, photo: null, mockup: null },
  // The LUT graded over the photo (docs/lut-plan.md): { id, name, strength }
  // with strength 0..1, or null. In the history, so choosing one, clearing it
  // and each strength change undo like any other edit. Applied last, to the
  // photo only — after the crop, before margins and layers.
  lut: null,
};

export function lutEquals(a, b) {
  if (!a || !b) return (a ?? null) === (b ?? null);
  return a.id === b.id && a.strength === b.strength;
}

// To the bit: a gesture that changes nothing gives back the crop it had
// (cropGestures.js).
export function cropEquals(a, b) {
  return a.cx === b.cx && a.cy === b.cy && a.w === b.w && a.h === b.h;
}

export function padEquals(a, b) {
  if (!a || !b) return a === b;
  return a.top === b.top && a.right === b.right && a.bottom === b.bottom && a.left === b.left;
}

// Field-wise (no JSON.stringify: stateEquals runs in per-frame drag paths).
function stopsEqual(a, b) {
  if (!a || !b) return (a ?? null) === (b ?? null);
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].pos !== b[i].pos || a[i].color !== b[i].color || a[i].opacity !== b[i].opacity) return false;
  }
  return true;
}

function gradientEquals(a, b) {
  if (!a || !b) return a === b;
  return a.from === b.from && a.to === b.to && a.fromOpacity === b.fromOpacity &&
    a.toOpacity === b.toOpacity && a.angle === b.angle && stopsEqual(a.stops ?? null, b.stops ?? null);
}

export function bgEquals(a, b) {
  if (!a || !b) return (a ?? null) === (b ?? null);
  return a.mode === b.mode && a.color === b.color && a.blur === b.blur && a.angle === b.angle &&
    gradientEquals(a.gradient ?? null, b.gradient ?? null);
}

export function photoStyleEquals(a, b) {
  if (!a || !b) return (a ?? null) === (b ?? null);
  return a.radius === b.radius && a.shadow === b.shadow;
}

// canvas.scrim is a LEGACY slot: since overlay layers landed, frame presets
// emit their wash as an overlay layer and set scrim to null, so nothing in the
// current app produces a non-null scrim. The plumbing (equals/clone/save) is
// kept deliberately so any state that still carries one keeps rendering.
function scrimEquals(a, b) {
  if (!a || !b) return (a ?? null) === (b ?? null);
  return a.mode === b.mode && a.color === b.color && a.opacity === b.opacity &&
    a.edge === b.edge && a.coverage === b.coverage &&
    a.height === b.height && a.from === b.from && a.to === b.to &&
    gradientEquals(a.gradient ?? null, b.gradient ?? null);
}

function mockupEquals(a, b) {
  if (!a || !b) return (a ?? null) === (b ?? null);
  return a.id === b.id && a.fit === b.fit && a.rotation === b.rotation &&
    (a.layout || "screen") === (b.layout || "screen") && !!a.reflection === !!b.reflection &&
    (a.exposure || 0) === (b.exposure || 0) && (a.radius || 0) === (b.radius || 0);
}

function canvasEquals(a, b) {
  if (!a || !b) return a === b;
  return bgEquals(a.bg ?? null, b.bg ?? null) && padEquals(a.pad, b.pad) &&
    scrimEquals(a.scrim ?? null, b.scrim ?? null) && (a.aspect ?? null) === (b.aspect ?? null) &&
    photoStyleEquals(a.photo ?? null, b.photo ?? null) && mockupEquals(a.mockup ?? null, b.mockup ?? null);
}

function cloneCanvas(canvas) {
  if (!canvas) return { pad: { top: 0, right: 0, bottom: 0, left: 0 }, bg: null, scrim: null, aspect: null, photo: null, mockup: null };
  const cloneGradient = (g) => (g ? { ...g, ...(g.stops ? { stops: g.stops.map((s) => ({ ...s })) } : {}) } : g);
  const bg = canvas.bg
    ? { ...canvas.bg, ...(canvas.bg.gradient ? { gradient: cloneGradient(canvas.bg.gradient) } : {}) }
    : null;
  const scrim = canvas.scrim
    ? { ...canvas.scrim, ...(canvas.scrim.gradient ? { gradient: cloneGradient(canvas.scrim.gradient) } : {}) }
    : null;
  return {
    pad: { ...canvas.pad }, bg, scrim, aspect: canvas.aspect ?? null,
    photo: canvas.photo ? { ...canvas.photo } : null,
    mockup: canvas.mockup ? { ...canvas.mockup } : null,
  };
}

export function cloneState(state) {
  return {
    ...state,
    customAspect: state.customAspect ? { ...state.customAspect } : null,
    crop: { ...state.crop },
    canvas: cloneCanvas(state.canvas),
    lut: state.lut ? { ...state.lut } : null,
  };
}

function ratioEquals(a, b) {
  return a.aspectKey === b.aspectKey && a.customAspect?.w === b.customAspect?.w && a.customAspect?.h === b.customAspect?.h;
}

export function stateEquals(a, b) {
  return (
    ratioEquals(a, b) &&
    a.freeAngle === b.freeAngle &&
    a.quarterTurns === b.quarterTurns &&
    a.flipX === b.flipX &&
    a.flipY === b.flipY &&
    cropEquals(a.crop, b.crop) &&
    canvasEquals(a.canvas, b.canvas) &&
    lutEquals(a.lut, b.lut)
  );
}

// The state with the geometry of another: the ratio, the angle, the turns, the mirrors and
// the crop. All else is the same objects, and it is the state itself where none of that
// is different.
export function withGeometryOf(state, { aspectKey, customAspect, freeAngle, quarterTurns, flipX, flipY, crop }) {
  const next = { ...state, aspectKey, customAspect, freeAngle, quarterTurns, flipX, flipY, crop };
  return stateEquals(state, next) ? state : next;
}
