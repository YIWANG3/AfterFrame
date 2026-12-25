// A fixed set of edits to save, for the test that keeps every call a save makes
// (saveDocument.calls.test.js) and for the before-and-after run of the built app that
// compares the files' pixels: every template on three shapes of photo and on
// its cameras, the turns, mirrors, angles and crops, the ratios, what is on the photo
// and on the artboard, hidden things, the depth, a LUT, the sources a save reads from,
// Overwrite, and the agent's recipes. Only tests import this.
//
// An entry is plain data and a document; what it is saved with (pictures, the API) is
// the test's. `e2e`: whether the built app can be given it as it is (a document of a
// plain JPEG, saved with Save As, nothing in it the app does not have).

import { constrainCrop, d4Dims, geometryFromLegacy } from "../../../../../shared/editGeometry.mjs";
import { FRAME_TEMPLATES } from "../../frameTemplates";
import { createDefaultLayer, createOverlayLayer, createStickerLayer } from "../../textState";
import { createBlobStore } from "../../doc/blobStore";
import { boardOf, patchBoard, patchPhoto, photoOf, setGeometry, setNodeFields } from "../../doc/commands";
import { componentFromBuiltin, componentFromUserTemplate } from "../../doc/components";
import { addPlaced, applyTemplate, fillOfBg, frameOf, setHidden, setMockup } from "../../doc/frameCommands";
import { setShown } from "../../doc/layerCommands";
import { EXIF, envOf, savedTemplate } from "../../doc/testing/todaysFrame";
import { BASE_STATE, adjustmentsFromLegacy, docFromLegacy } from "../../doc/testing/v1Edit";

export const CAMERA_EXIF = EXIF["Canon R5"];
/** What a corpus document is laid out with: the env of doc/testing/todaysFrame.js. */
export const corpusEnv = (exif = CAMERA_EXIF) => ({ ...envOf(exif), version: 1 });

// Pictures that are files, not pixels in the document: the built app is given files of
// these sizes at these paths (the e2e run writes them).
export const STICKERS = {
  cat: { path: "/r2-corpus/stickers/cat.png", w: 900, h: 600 },
  dot: { path: "/r2-corpus/stickers/dot.png", w: 300, h: 300 },
};
// A handwriting's two pictures: the square page it was generated as, and the ink cut out
// of it, a line of words, which is what is drawn. Of two shapes, as they always are.
export const HANDWRITING = {
  page: { path: "/r2-corpus/stickers/page.png", w: 1024, h: 1024 },
  ink: { path: "/r2-corpus/stickers/ink.png", w: 760, h: 220 },
};

const PAD0 = { top: 0, right: 0, bottom: 0, left: 0 };

// ── Building one ─────────────────────────────────────────────────────────────

/**
 * An entry.
 * @param {string} name   unique, a path's characters only
 * @param {object} made   { doc, blobs }
 * @param {object} more
 *   s1: the photo's size as the editor has it (upright, of the picture it decoded)
 *   orientation: the file's EXIF orientation (only the built app reads it)
 *   source: how the photo is read: "file" (what the editor loaded), "downsampled" (a
 *     smaller picture of it, the file whole), "changed" (another program wrote the file
 *     since), "web" (no main process), "sharp-fails" (the main process cannot read it)
 *   format: of the file saved, "png", "jpg" or "webp"
 *   overwrite: null, or { restore } (every edit undone: the photo as it was)
 *   depth: the photo has a depth field
 *   throws: the error the save ends in, where it ends in one
 *   camera: "loaded", or "missing" where a camera's picture cannot be loaded
 *   canvasArea: the most pixels a canvas of the document's save has, where it is not
 *     Chromium's (canvasLimit.js): a save past it without so large a document
 *   e2e: false where the built app cannot be given it
 */
function entry(name, { doc, blobs }, more = {}) {
  const {
    s1, orientation = 1, source = "file", format = "png", overwrite = null, depth = false, throws = null, exif = CAMERA_EXIF,
    camera = "loaded", canvasArea = null,
  } = more;
  const plain = source === "file" && !overwrite && !depth && !throws && !photoOf(doc).adjustments.length;
  return {
    name, doc, blobs, s1, exif, orientation, source, format, overwrite, depth, throws, camera, canvasArea,
    e2e: more.e2e ?? (plain && camera === "loaded" && !canvasArea && !usesBlobs(doc)),
  };
}

const usesBlobs = (doc) => JSON.stringify(doc).includes('"kind":"blob"');

/** A document from a v1 state and layers, as docFromLegacy makes it. */
function fromLegacy({ s1, state = {}, layers = [], depth = null, exif = CAMERA_EXIF }) {
  const blobs = createBlobStore();
  const editorState = { ...BASE_STATE, ...state, canvas: { ...BASE_STATE.canvas, ...state.canvas } };
  const doc = docFromLegacy({ editorState, layers, depth }, { s1, blobs, env: corpusEnv(exif), normalizedCrop: state.normalizedCrop ?? null });
  return { doc, blobs };
}

/** A geometry the editor could have: the crop fits the photo as it is straightened. */
function fitted(s1, legacy) {
  const geometry = geometryFromLegacy(legacy);
  return constrainCrop(geometry, d4Dims(geometry.orient, s1.w, s1.h));
}

const withGeometry = ({ doc, blobs }, geometry) => ({ doc: setGeometry(doc, geometry), blobs });

/** A built-in template or one of the user's on a document, as Frame puts it on. */
function framed(made, component, exif = CAMERA_EXIF) {
  return { ...made, doc: applyTemplate(made.doc, component, { exif }) };
}

// ── What is put on a photo ───────────────────────────────────────────────────

const text = (more) => createDefaultLayer({ text: "Afterframe", fontSize: 90, fillColor: "#ffcc00", x: 0.45, y: 0.4, ...more });
const TEXTS = {
  plain: () => text(),
  styled: () => text({
    text: "Two lines\nand a stroke", align: "left", rotation: -8, strokeEnabled: true, strokeWidth: 3, strokeColor: "#102030",
    shadow: true, shadowBlur: 12, shadowX: 3, shadowY: 5, underline: true, tracking: 0.08, x: 0.3, y: 0.55,
  }),
  gradient: () => text({
    fillMode: "gradient", gradientFrom: "#ff0000", gradientTo: "#0000ff", gradientAngle: 30, bgMode: "solid", bgColor: "#000000",
    bgOpacity: 60, bgRadius: 20, glow: true, glowBlur: 18, textCase: "upper", italic: true, bold: true, fontWeight: 700, x: 0.6, y: 0.7,
  }),
};
const sticker = (which, more) => createStickerLayer(
  { stickerPath: STICKERS[which].path, naturalWidth: STICKERS[which].w, naturalHeight: STICKERS[which].h, sourceLabel: which },
  { x: 0.7, y: 0.3, scale: 0.2, rotation: 12, ...more },
);
// The modal's (HandwritingModal), its ink a file, where the modal's is pixels the session
// keeps: the built app is then given it as it is.
const handwriting = (more) => createStickerLayer(
  { stickerPath: HANDWRITING.ink.path, naturalWidth: HANDWRITING.ink.w, naturalHeight: HANDWRITING.ink.h, sourceLabel: "by hand" },
  {
    x: 0.5, y: 0.35, scale: 0.35, rotation: -6,
    handwriting: {
      rawPath: HANDWRITING.page.path, text: "by hand", prompt: "", styleId: "brush", refImagePath: null, provider: "mock", model: null,
      fill: { mode: "solid", color: "#203080" },
    },
    ...more,
  },
);
const wash = (more) => createOverlayLayer({ mode: "gradient", edge: "bottom", coverage: 0.45, opacity: 70, ...more });

// ── The groups ───────────────────────────────────────────────────────────────

export const SHAPE_PHOTOS = { "3x2": { w: 1200, h: 800 }, "2x3": { w: 800, h: 1200 }, "1x1": { w: 1000, h: 1000 } };

/** The user's templates: one of everything, on a 4:5 canvas with a style, and with a camera. */
export const USER_TEMPLATES = {
  mine: () => savedTemplate({}),
  "mine-4x5": () => ({ ...savedTemplate({ aspect: "4:5", bg: { color: "#101010" }, photo: { radius: 30, shadow: 40 } }), id: "user:2" }),
  "mine-camera": () => ({ ...savedTemplate({ mockup: { id: "auto", fit: "fill", rotation: "auto", layout: "screen", reflection: false } }), id: "user:3" }),
};

/** Every built-in template on three shapes, those with a camera on its screen and in a
 *  stack, and the user's: grouped by template, a group a test. */
export function frameGroups() {
  const groups = {};
  for (const tpl of FRAME_TEMPLATES) {
    const layouts = tpl.canvas?.mockup ? ["screen", "stack"] : [null];
    groups[tpl.id] = () => Object.entries(SHAPE_PHOTOS).flatMap(([shape, s1]) => layouts.map((layout) => {
      let made = framed(fromLegacy({ s1 }), componentFromBuiltin(tpl));
      if (layout) made = { ...made, doc: setMockup(made.doc, { layout }, { exif: CAMERA_EXIF }) };
      return entry(`frame/${tpl.id}/${shape}${layout ? `/${layout}` : ""}`, made, { s1 });
    }));
  }
  for (const [id, template] of Object.entries(USER_TEMPLATES)) {
    groups[`user/${id}`] = () => Object.entries(SHAPE_PHOTOS).map(([shape, s1]) => (
      entry(`frame/user-${id}/${shape}`, framed(fromLegacy({ s1 }), componentFromUserTemplate(template())), { s1 })
    ));
  }
  return groups;
}

const TURNS = [0, 1, 2, 3];
const ANGLES = [0, 7, -12.5];
const CROPS = {
  none: null,
  centre: { x: 0.15, y: 0.1, width: 0.6, height: 0.7 },
  fraction: { x: 0.1013, y: 0.0721, width: 0.7777, height: 0.8123 },
};
const geometryName = ({ quarterTurns, flipX, freeAngle, crop }) => `q${quarterTurns}${flipX ? "-flip" : ""}-a${freeAngle}-${crop}`;

/** The turns, mirrors, angles and crops, of photos the four EXIF orientations give, with
 *  nothing else (saved by the main process) and with a text (on a canvas). */
export function geometryGroups() {
  const groups = {};
  const photo = { 1: { w: 1200, h: 800 }, 3: { w: 1200, h: 800 }, 6: { w: 800, h: 1200 }, 8: { w: 800, h: 1200 } };
  for (const orientation of [1, 3, 6, 8]) {
    const s1 = photo[orientation];
    const all = orientation === 1;
    const cases = [];
    for (const quarterTurns of all ? TURNS : [0, 1]) {
      for (const flipX of all ? [false, true] : [false]) {
        for (const freeAngle of all ? ANGLES : [0, 7]) {
          for (const crop of all ? Object.keys(CROPS) : ["centre"]) cases.push({ quarterTurns, flipX, freeAngle, crop });
        }
      }
    }
    groups[`exif${orientation}`] = () => cases.flatMap((at) => {
      const geometry = fitted(s1, { quarterTurns: at.quarterTurns, flipX: at.flipX, freeAngle: at.freeAngle, normalizedCrop: CROPS[at.crop] });
      const name = `geometry/o${orientation}/${geometryName(at)}`;
      const bare = entry(name, withGeometry(fromLegacy({ s1 }), geometry), { s1, orientation, format: "jpg" });
      // A text on it sends it to the canvas: the subset with a crop, both mirrors.
      if (at.crop === "none" || (all && at.quarterTurns > 1)) return [bare];
      return [bare, entry(`${name}/text`, withGeometry(fromLegacy({ s1, layers: [TEXTS.plain()] }), geometry), { s1, orientation })];
    });
  }
  return groups;
}

// The ratios and margins on crops whose edges are fractions of a pixel, and the cases
// the pixel rules turn on (plans.local/r2/r2-plan.md, sections 8 and 17.2).
export function edgeGroups() {
  const fractional = [
    { key: "4032x3024", s1: { w: 4032, h: 3024 }, crop: { x: 0.1013, y: 0.0721, width: 0.7777, height: 0.8123 } },
    { key: "5472x3648", s1: { w: 5472, h: 3648 }, crop: { x: 0.05, y: 0.1, width: 0.6, height: 0.7 } },
  ];
  const onCrop = { "1x1": { aspect: "1:1" }, "4x5": { aspect: "4:5" }, "9x16": { aspect: "9:16" }, pad: { pad: { ...PAD0, top: 0.0333, right: 0.0333, bottom: 0.0333, left: 0.0333 } } };
  return {
    fractional: () => fractional.flatMap(({ key, s1, crop }) => [
      entry(`edge/${key}/crop`, fromLegacy({ s1, state: { normalizedCrop: crop } }), { s1, format: "jpg" }),
      entry(`edge/${key}/crop-text`, fromLegacy({ s1, state: { normalizedCrop: crop }, layers: [TEXTS.plain()] }), { s1 }),
      ...Object.entries(onCrop).map(([name, canvas]) => (
        entry(`edge/${key}/${name}`, fromLegacy({ s1, state: { normalizedCrop: crop, canvas: { ...canvas, bg: { mode: "solid", color: "#f0f0f0" } } } }), { s1 })
      )),
      entry(`edge/${key}/bar-id`, framed(fromLegacy({ s1, state: { normalizedCrop: crop } }), componentFromBuiltin({ id: "bar-id" })), { s1 }),
    ]),
    pixels: () => {
      // An odd width cut at its middle: the cut's left edge is at half a pixel, its right one the photo's.
      const odd = { w: 4001, h: 2667 };
      const right = { x: 0.5, y: 0, width: 0.5, height: 1 };
      // A length within a thousandth of half a pixel (renderContent's `steady`).
      const near = { w: 6000, h: 4000 };
      const nearCrop = { x: 0.1, y: 0.1, width: 2345.5003 / 6000, height: 0.5 };
      // A strip of a panorama in a 9:16 frame with margins: the canvas is padded the most.
      const strip = { w: 6000, h: 4000 };
      const stripCrop = { x: 0.02, y: 0.4, width: 0.96, height: 0.1234 };
      // A crop a pixel off square with no margins: not padded to the ratio.
      const square = { w: 3000, h: 2000 };
      const squareCrop = { x: 0.1, y: 0, width: 2001 / 3000, height: 1 };
      const pad5 = { ...PAD0, top: 0.05, right: 0.05, bottom: 0.05, left: 0.05 };
      const [{ s1: fourK, crop: fourKCrop }] = fractional;
      return [
        // edge/4032x3024/pad with a text whose place, moved by the photo's part of a pixel,
        // rounds to the next pixel (R5's C4b).
        entry("edge/4032x3024/pad-text", fromLegacy({
          s1: fourK, state: { normalizedCrop: fourKCrop, canvas: { pad: { ...PAD0, top: 0.0333, right: 0.0333, bottom: 0.0333, left: 0.0333 }, bg: { mode: "solid", color: "#f0f0f0" } } },
          layers: [text({ x: 0.4369, y: 0.3 })],
        }), { s1: fourK }),
        entry("edge/odd-right/crop", fromLegacy({ s1: odd, state: { normalizedCrop: right } }), { s1: odd, format: "jpg" }),
        entry("edge/odd-right/text", fromLegacy({ s1: odd, state: { normalizedCrop: right }, layers: [TEXTS.plain()] }), { s1: odd }),
        entry("edge/odd-right/pad", fromLegacy({ s1: odd, state: { normalizedCrop: right, canvas: { pad: pad5, bg: { mode: "solid", color: "#ffffff" } } } }), { s1: odd }),
        entry("edge/near-half/crop", fromLegacy({ s1: near, state: { normalizedCrop: nearCrop } }), { s1: near, format: "jpg" }),
        entry("edge/near-half/pad", fromLegacy({ s1: near, state: { normalizedCrop: nearCrop, canvas: { pad: pad5, bg: { mode: "solid", color: "#ffffff" } } } }), { s1: near }),
        entry("edge/strip/9x16-pad", fromLegacy({ s1: strip, state: { normalizedCrop: stripCrop, canvas: { pad: pad5, aspect: "9:16", bg: { mode: "solid", color: "#202020" } } } }), { s1: strip }),
        entry("edge/square-off/1x1", fromLegacy({ s1: square, state: { normalizedCrop: squareCrop, canvas: { aspect: "1:1", bg: { mode: "solid", color: "#ff0000" } } } }), { s1: square }),
        entry("edge/5472x3648/straight-7", withGeometry(fromLegacy({ s1: { w: 5472, h: 3648 } }), fitted({ w: 5472, h: 3648 }, { freeAngle: 7, normalizedCrop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 } })), { s1: { w: 5472, h: 3648 }, format: "jpg" }),
        entry("edge/5472x3648/straight-7-text", withGeometry(fromLegacy({ s1: { w: 5472, h: 3648 }, layers: [TEXTS.plain()] }), fitted({ w: 5472, h: 3648 }, { freeAngle: 7, normalizedCrop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 } })), { s1: { w: 5472, h: 3648 } }),
      ];
    },
    // What long random edits came to (docs/edit-document.md, T2), each cut down to what made
    // the save differ from the one before the plan.
    met: () => {
      const [big, whole, fourK] = [{ w: 5472, h: 3648 }, { w: 6000, h: 4000 }, { w: 4032, h: 3024 }];
      const bg = { mode: "solid", color: "#f0f0f0" };
      const inMargins = (k, more) => ({ pad: { top: k, right: k, bottom: k, left: k }, bg, ...more });
      const strip = (height) => ({ x: 0.02, y: 0.4, width: 0.96, height });
      // A text on a photo straightened by 9°, a third of it kept.
      const straight = (canvas) => withGeometry(
        fromLegacy({ s1: big, state: { canvas }, layers: [text()] }),
        fitted(big, { freeAngle: 9, normalizedCrop: { x: 0.2013, y: 0.1721, width: 0.3573, height: 0.4413 } }),
      );
      // A crop on a camera's display, in margins `pad`.
      const onCamera = (crop, template, camera, pad, { s1 = fourK, layers = [] } = {}) => {
        const made = framed(fromLegacy({ s1, state: { normalizedCrop: crop }, layers }), componentFromBuiltin({ id: template }));
        const doc = setMockup(made.doc, camera, { exif: CAMERA_EXIF });
        return { ...made, doc: patchBoard(doc, { size: { ...boardOf(doc).size, pad } }) };
      };
      // A tall narrow crop small on a camera's display, and a text at the file's other end.
      const farText = () => {
        const crop = { x: 0.3, y: 0.02, width: 0.14, height: 0.96 };
        const made = onCamera(crop, "camera-screen-plain", { id: "leica-m11-p", layout: "screen", fit: "contain" }, { ...inMargins(0.34).pad, top: 0 });
        // A text of 40 on the photo: on the artboard its sizes are against the crop's width, 0.14
        // of the photo's. It is pinned off the right side. The look is text()'s, which counts it
        // too: the layers made after it are called by that count.
        const { type, text: said, x: _x, y: _y, zPosition: _z, ...look } = text({ id: "far" });
        return { ...made, doc: addPlaced(made.doc, {
          ...look, fontSize: 285.71428571428567, shadowY: 28.57142857142857, shadowBlur: 57.14285714285714, glowBlur: 171.42857142857142,
          name: null, text: said, bind: null, type,
          place: { h: { edge: "right", d: -0.6118528895615274 }, v: { edge: "center", d: -0.12878929450722953 }, of: "parent" },
          visible: true, locked: false, blend: "normal", autoColor: true,
        }) };
      };
      return [
        entry("edge/straight-pad-text", straight(inMargins(0.05)), { s1: big }),
        entry("edge/straight-ratio-text", straight(inMargins(0.0457, { aspect: "16:9" })), { s1: big }),
        // A text on a straightened photo held in a camera's display: at a scale, whose last
        // digits are no turn of the text.
        entry("edge/straight-camera-text", withGeometry(
          onCamera({ x: 0.1, y: 0.1, width: 0.8, height: 0.8 }, "camera-screen-plain", { id: "canon-eos-r5", layout: "screen", fit: "contain" }, inMargins(0.1).pad, { s1: whole, layers: [text()] }),
          fitted(whole, { freeAngle: 7, normalizedCrop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 } }),
        ), { s1: whole }),
        entry("edge/ratio-margins", fromLegacy({
          s1: whole, state: { normalizedCrop: { x: 0.1013, y: 0.0721, width: 0.7777, height: 0.8123 }, canvas: inMargins(0.0457, { aspect: "16:9" }) },
        }), { s1: whole }),
        entry("edge/strip/9x16-blur", fromLegacy({ s1: whole, state: { normalizedCrop: strip(0.1234), canvas: inMargins(0.05, { aspect: "9:16", bg: { mode: "blur" } }) } }), { s1: whole }),
        entry("edge/strip/camera-fill", onCamera(strip(0.099), "camera-screen", { id: "canon-eos-r5", layout: "stack", fit: "fill" }, inMargins(0.18).pad), { s1: fourK }),
        entry("edge/strip/camera-far-text", farText(), { s1: fourK }),
        // A strip in a tall ratio, past the most pixels a canvas is given here.
        entry("edge/past-the-limit", fromLegacy({
          s1: whole, state: { normalizedCrop: strip(0.1234), canvas: { aspect: "9:16", bg } }, layers: [text({ x: 0.45, y: 0.45 })],
        }), { s1: whole, canvasArea: 20_000_000 }),
      ];
    },
    cameras: () => {
      // A portrait photo on a camera, and the stacked camera of the plain template straightened.
      const tall = { w: 3000, h: 4500 };
      return [
        ...["camera-screen", "camera-screen-stack"].map((id) => entry(`edge/3000x4500/${id}`, framed(fromLegacy({ s1: tall }), componentFromBuiltin({ id })), { s1: tall })),
        entry("edge/1200x800/camera-screen-stack-plain-7", withGeometry(framed(fromLegacy({ s1: { w: 1200, h: 800 } }), componentFromBuiltin({ id: "camera-screen-stack-plain" })), fitted({ w: 1200, h: 800 }, { freeAngle: 7, normalizedCrop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 } })), { s1: { w: 1200, h: 800 } }),
      ];
    },
  };
}

// A crop whose edges are not on the photo's px (1200 × 800: x 164.4, w 735.6 …).
const FRACTIONAL = { x: 0.137, y: 0.0713, width: 0.613, height: 0.5571 };

/** What is on the photo and on the artboard, hidden things, the depth and a LUT. */
export function layerGroups() {
  const s1 = { w: 1200, h: 800 };
  const crop = { x: 0.05, y: 0.05, width: 0.9, height: 0.85 };
  const margins = { pad: { top: 0.06, right: 0.06, bottom: 0.2, left: 0.06 }, bg: { mode: "solid", color: "#fafafa" } };
  const on = (name, layers, state = {}, more = {}) => entry(`layers/${name}`, fromLegacy({ s1, state: { normalizedCrop: crop, ...state }, layers, ...more }), { s1, ...more });
  return {
    photo: () => [
      on("text-plain", [TEXTS.plain()]),
      // Encoded by the main process on the desktop (render/encodeOutput.js).
      on("text-webp", [TEXTS.plain()], {}, { format: "webp" }),
      on("text-styled", [TEXTS.styled()]),
      on("text-gradient", [TEXTS.gradient()]),
      on("sticker", [sticker("cat")]),
      on("sticker-outline", [sticker("dot", { outlineWidth: 12, outlineColor: "#ff00ff", shadow: true, opacity: 80 })]),
      on("handwriting", [handwriting()]),
      on("wash", [wash()]),
      on("wash-solid", [wash({ mode: "solid", color: "#003300", opacity: 40 })]),
      // Draws nothing, and sends the save to the canvas (e2e 107, 111).
      on("wash-clear", [createOverlayLayer({ mode: "solid", color: "#000000", opacity: 0, coverage: 1 })]),
      on("all-three", [wash(), TEXTS.styled(), sticker("cat")]),
      on("text-turned", [TEXTS.plain()], { quarterTurns: 1, flipY: true }),
      // Straightened, the crop fitted to the photo as it is turned, as the editor keeps it.
      entry("layers/text-straight", withGeometry(fromLegacy({ s1, layers: [TEXTS.gradient()] }), fitted(s1, { freeAngle: 7, normalizedCrop: crop })), { s1 }),
    ],
    board: () => [
      // In the margin below the photo: the user's own on the artboard.
      on("margin-text", [text({ y: 1.0, fillColor: "#222222" }), TEXTS.plain()], { canvas: margins }),
      on("margin-sticker", [sticker("dot", { y: 1.02, scale: 0.08 })], { canvas: margins }),
      // Its height on the artboard is of its ink's shape. The page it was generated as is
      // not loaded for the layout, and would have no say in it (layout.test.js).
      on("handwriting-margin", [handwriting({ y: 0.985, scale: 0.3, rotation: 0 })], { canvas: margins }),
      on("margin-gradient-bg", [text({ y: 1.0 })], { canvas: { ...margins, bg: { mode: "gradient", gradient: { angle: 37, stops: [{ pos: 0, color: "#112233", opacity: 1 }, { pos: 1, color: "#ffffff", opacity: 0.5 }] } } } }),
      on("margin-blur-bg", [text({ y: 1.0 })], { canvas: { ...margins, bg: { mode: "blur", blur: 40 } } }),
      on("margin-palette-bg", [text({ y: 1.0 })], { canvas: { ...margins, bg: { mode: "palette", angle: 120 } } }),
      on("photo-style", [TEXTS.plain()], { canvas: { ...margins, photo: { radius: 35, shadow: 60 } } }),
      // A text wholly off the artboard, which it was dragged off.
      on("off-board", [text({ x: 1.9, y: 0.5 })], { canvas: margins }),
      // The same on the photo only cropped: all there is to save is the photo (R2's C6).
      on("off-board-bare", [text({ x: 1.9, y: 0.5 })]),
      // A text on the photo dragged wholly past its edge, where there is no margin: it is
      // still the photo's (e2e 141), and all there is to save is the photo, cropped.
      ((made) => {
        const [words] = photoOf(made.doc).children;
        return { ...made, doc: setNodeFields(made.doc, words.id, { anchor: { u: 1.6, v: 0.5 } }) };
      })(on("off-board-attached", [text({ x: 0.5, y: 0.5 })])),
    ],
    frame: () => {
      const bar = () => framed(fromLegacy({ s1, state: { normalizedCrop: crop } }), componentFromBuiltin({ id: "bar-id" }));
      const overlay = () => framed(fromLegacy({ s1, state: { normalizedCrop: crop }, layers: [TEXTS.plain()] }), componentFromBuiltin({ id: "overlay-exif" }));
      const edited = (made, edit) => ({ ...made, doc: edit(made.doc) });
      return [
        entry("layers/bar-id", bar(), { s1 }),
        entry("layers/overlay-exif-text", overlay(), { s1 }),
        entry("layers/hidden-element", edited(bar(), (doc) => setHidden(doc, "model", true)), { s1 }),
        entry("layers/hidden-instance", edited(bar(), (doc) => setShown(doc, [frameOf(doc).id], false)), { s1 }),
        entry("layers/hidden-camera", edited(framed(fromLegacy({ s1 }), componentFromBuiltin({ id: "camera-screen" })), (doc) => setShown(doc, [frameOf(doc).id], false)), { s1 }),
        entry("layers/hidden-attached", edited(fromLegacy({ s1, layers: [TEXTS.plain(), TEXTS.gradient()] }), (doc) => setShown(doc, [photoOf(doc).children[0].id], false)), { s1 }),
        // The camera in a stack under the photo, and the user's sticker on the photo.
        entry("layers/camera-stack-sticker", edited(
          framed(fromLegacy({ s1, layers: [sticker("cat", { x: 0.5, y: 0.6, scale: 0.3 })] }), componentFromBuiltin({ id: "camera-screen-stack" })),
          (doc) => setMockup(doc, { layout: "stack" }, { exif: CAMERA_EXIF }),
        ), { s1 }),
      ];
    },
    depth: () => {
      const depth = { feather: 0.12, modelKey: "depth-anything" };
      return [
        entry("layers/depth-behind", fromLegacy({ s1, state: { normalizedCrop: crop }, layers: [text({ zPosition: 0.4 }), TEXTS.plain()], depth }), { s1, depth: true }),
        entry("layers/depth-behind-margins", fromLegacy({ s1, state: { normalizedCrop: crop, canvas: margins }, layers: [text({ zPosition: 0.6 })], depth }), { s1, depth: true }),
        // Where the depth's place on the file is off the photo's by a part of a px today
        // (render/depthProjection.test.js, R4's C7): a crop of fractions of a px, with
        // nothing else; straightened; in margins.
        entry("layers/depth-behind-fractional", fromLegacy({ s1, state: { normalizedCrop: FRACTIONAL }, layers: [text({ zPosition: 0.5 })], depth }), { s1, depth: true }),
        entry("layers/depth-behind-straight", withGeometry(
          fromLegacy({ s1, layers: [text({ zPosition: 0.5 })], depth }),
          fitted(s1, { freeAngle: 7, normalizedCrop: FRACTIONAL }),
        ), { s1, depth: true }),
        entry("layers/depth-behind-fractional-margins", fromLegacy({ s1, state: { normalizedCrop: FRACTIONAL, canvas: margins }, layers: [text({ zPosition: 0.5 })], depth }), { s1, depth: true }),
      ];
    },
    lut: () => {
      const lut = { id: "lut-1", name: "Film", strength: 0.8 };
      const graded = (made) => ({ ...made, doc: patchPhoto(made.doc, { adjustments: adjustmentsFromLegacy(lut) }) });
      return [
        entry("layers/lut", graded(fromLegacy({ s1, state: { normalizedCrop: crop } })), { s1 }),
        entry("layers/lut-text", graded(fromLegacy({ s1, state: { normalizedCrop: crop }, layers: [TEXTS.plain()] })), { s1 }),
        entry("layers/lut-margins", graded(fromLegacy({ s1, state: { normalizedCrop: crop, canvas: margins } })), { s1 }),
      ];
    },
  };
}

/** The sources a save reads from, and Overwrite. */
export function sourceGroups() {
  const s1 = { w: 1200, h: 800 };
  const small = { w: 660, h: 440 }; // what the editor decoded of a photo too large for it
  const crop = { x: 0.1, y: 0.05, width: 0.7, height: 0.8 };
  const bare = () => fromLegacy({ s1, state: { normalizedCrop: crop } });
  const withText = (size = s1) => fromLegacy({ s1: size, state: { normalizedCrop: crop }, layers: [TEXTS.plain()] });
  const framedBar = () => framed(fromLegacy({ s1, state: { normalizedCrop: crop } }), componentFromBuiltin({ id: "bar-id" }));
  const blank = () => fromLegacy({ s1 });
  return {
    read: () => [
      entry("source/downsampled-bare", fromLegacy({ s1: small, state: { normalizedCrop: crop } }), { s1: small, source: "downsampled" }),
      entry("source/downsampled-text", withText(small), { s1: small, source: "downsampled" }),
      entry("source/changed-bare", bare(), { s1, source: "changed" }),
      entry("source/changed-text", withText(), { s1, source: "changed" }),
      entry("source/web-bare", bare(), { s1, source: "web" }),
      entry("source/web-text", withText(), { s1, source: "web" }),
      entry("source/web-frame", framedBar(), { s1, source: "web" }),
      entry("source/sharp-fails", bare(), { s1, source: "sharp-fails" }),
    ],
    overwrite: () => [
      entry("overwrite/bare", bare(), { s1, overwrite: { restore: false }, format: "jpg" }),
      entry("overwrite/text", withText(), { s1, overwrite: { restore: false }, format: "jpg" }),
      entry("overwrite/frame", framedBar(), { s1, overwrite: { restore: false }, format: "jpg" }),
      entry("overwrite/undone", blank(), { s1, overwrite: { restore: true }, format: "jpg" }),
      entry("overwrite/downsampled-text", withText(small), { s1: small, source: "downsampled", overwrite: { restore: false }, format: "jpg", throws: "too large" }),
      entry("overwrite/changed-bare", bare(), { s1, source: "changed", overwrite: { restore: false }, format: "jpg" }),
    ],
  };
}

// ── Margins ──────────────────────────────────────────────────────────────────

/**
 * The saves with margins composeArtboard.test.js held to the save before until R2's C10:
 * each background, the photo plain and rounded with a shadow, on a camera's screen and in
 * a stack (the camera's picture loaded, and not), a scrim, a LUT, a photo turned and
 * straightened at 9:16; on a small photo and one big enough to be brought down to the
 * camera's resolution. A group a background. Not in corpusGroups: only
 * saveDocument.calls.test.js saves them (composeArtboard.test.js holds composeArtboard
 * itself to every one).
 */
export function marginGroups() {
  const pad = { top: 0.07, right: 0.05, bottom: 0.13, left: 0.061 };
  const sizes = { small: { w: 601, h: 399 }, big: { w: 6000, h: 4000 } };
  const styles = { plain: null, rounded: { radius: 35, shadow: 60 } };
  const cameras = {
    screen: { id: "hasselblad-x2d-ii", fit: "fill", rotation: "auto", layout: "screen", reflection: true, exposure: 20, radius: 0 },
    stack: { id: "leica-m11-p", fit: "contain", rotation: "auto", layout: "stack", reflection: false, exposure: 0, radius: 30 },
  };
  const backgrounds = {
    colour: { mode: "solid", color: "#d8c7a1" },
    gradient: { mode: "gradient", gradient: { angle: 37, stops: [{ pos: 0, color: "#112233", opacity: 1 }, { pos: 1, color: "#ffffff", opacity: 0.5 }] } },
    blur: { mode: "blur", blur: 63 },
    palette: { mode: "palette", angle: 120 },
    none: undefined,
  };
  // The photo in margins, or on a camera with its background and style.
  const bare = (s1, bg, photo) => fromLegacy({ s1, state: { canvas: { pad, bg, photo } } });
  const onCamera = (s1, bg, photo, camera, state = {}) => {
    const made = framed(fromLegacy({ s1, state }), componentFromBuiltin({ id: "camera-screen-plain" }));
    let doc = setMockup(made.doc, camera, { exif: CAMERA_EXIF });
    doc = patchPhoto(patchBoard(doc, { fill: fillOfBg(bg ?? { mode: "solid", color: "#ffffff" }) }), { style: photo });
    return { ...made, doc };
  };
  const groups = {};
  for (const [b, bg] of Object.entries(backgrounds)) {
    groups[b] = () => Object.entries(sizes).flatMap(([size, s1]) => Object.entries(styles).flatMap(([style, photo]) => [
      entry(`margins/${b}/${style}/${size}`, bare(s1, bg, photo), { s1 }),
      ...Object.entries(cameras).map(([at, camera]) => entry(`margins/${b}/${style}/${at}/${size}`, onCamera(s1, bg, photo, camera), { s1 })),
    ]));
  }
  groups.more = () => {
    const s1 = sizes.small;
    const lut = { id: "lut-1", name: "Film", strength: 0.8 };
    const graded = (made) => ({ ...made, doc: patchPhoto(made.doc, { adjustments: adjustmentsFromLegacy(lut) }) });
    const crop = { x: 0.13, y: 0.07, width: 0.61, height: 0.55 };
    const scrim = { edge: "bottom", from: "rgba(0,0,0,0)", to: "rgba(0,0,0,0.6)", height: 0.4 };
    // The scrim over a camera that stands in for the photo too.
    const screened = onCamera(s1, backgrounds.colour, null, cameras.screen, { canvas: { scrim: { mode: "solid", color: "#003300", opacity: 40 } } });
    const turned = withGeometry(
      fromLegacy({ s1, state: { canvas: { pad, aspect: "9:16", bg: backgrounds.blur, photo: styles.rounded } } }),
      fitted(s1, { quarterTurns: 1, flipY: true, freeAngle: 7.3, normalizedCrop: { x: 0.2, y: 0.2, width: 0.6, height: 0.5 } }),
    );
    return [
      entry("margins/crop-lut-scrim", graded(fromLegacy({ s1, state: { normalizedCrop: crop, canvas: { pad, bg: backgrounds.palette, scrim } } })), { s1 }),
      entry("margins/scrim-on-screen", screened, { s1 }),
      entry("margins/turned-9x16", turned, { s1 }),
      ...Object.entries(cameras).flatMap(([at, camera]) => Object.entries(sizes).map(([size, size1]) => (
        entry(`margins/${at}/${size}/camera-missing`, onCamera(size1, backgrounds.colour, null, camera), { s1: size1, camera: "missing" })
      ))),
    ];
  };
  return prefixed("margins", groups);
}

// ── The agent's recipes (edit_asset) ─────────────────────────────────────────

const AGENT_LAYERS = [
  { type: "text", text: "AfterFrame 测试", x: 0.4, y: 0.3, size: 0.05, color: "#222222", font: "Caveat", bold: true, italic: false, rotation: 12, opacity: 0.5, align: "left" },
  { type: "text", text: "bare" },
  { type: "text", text: "fx", font: "Some Other", bold: false, outline: { width: 3 }, glow: { radius: 40, opacity: 0.9 }, shadow: { x: 2, blur: 12, color: "#ff0000" } },
  { type: "sticker", path: STICKERS.cat.path, x: 0.8, y: 0.2, scale: 0.15, rotation: -8, opacity: 0.8 },
];
const EDIT = { geometry: { crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 } }, canvas: { pad: { top: 0.05, right: 0.05, bottom: 0.18, left: 0.05 }, bg: "#ffffff" } };
const CAPTION = { type: "text", text: "AFTERFRAME", x: 0.35, y: 0.93, size: 0.05, color: "#222222" };
// On the photo, its lower half over the caption in the margin under it.
const UNDER = { type: "text", text: "UNDER", x: 0.35, y: 0.84, size: 0.15, color: "#d02020" };

/** edit_asset's recipes as the bridge gets them: `payload` without its paths. */
export function agentEntries() {
  const recipe = (name, payload, { s1 = { w: 1200, h: 800 }, e2e = true } = {}) => ({ name: `agent/${name}`, s1, recipe: payload, e2e });
  return [
    recipe("geometry-only", { geometry: { quarter_turns: 1, crop: { x: 0.05, y: 0.2, w: 0.9, h: 0.5 } } }),
    recipe("layers", { layers: AGENT_LAYERS }),
    recipe("layers-turned", { geometry: { quarter_turns: 3, crop: { x: 0.05, y: 0.2, w: 0.9, h: 0.5 }, free_angle: 4 }, layers: AGENT_LAYERS }),
    recipe("mirrored", { geometry: { flip_x: true, flip_y: true }, layers: [AGENT_LAYERS[1]] }),
    recipe("e2e-28-edit", { ...EDIT, layers: [] }),
    recipe("e2e-28-caption", { ...EDIT, layers: [CAPTION] }),
    recipe("scrim", { canvas: { scrim: { mode: "gradient", edge: "bottom", coverage: 0.4, opacity: 60 } }, layers: [AGENT_LAYERS[1]] }),
    // A box out past the photo, as only an agent can ask for.
    recipe("overflow", { geometry: { crop: { x: -0.1, y: 0.2, w: 0.7, h: 0.9 } }, layers: [CAPTION] }),
    // R2's C7: a margin's text given before a text on the photo it is over; the box out
    // past the photo and nothing else; half a quarter turn, refused.
    recipe("overlap", { ...EDIT, layers: [CAPTION, UNDER] }),
    recipe("overflow-bare", { geometry: { crop: { x: -0.1, y: 0.2, w: 0.7, h: 0.9 } } }),
    // Straightened and not cropped, the photo's own size with its corners empty: by the main
    // process, and with something over it on a canvas. The second photo is where the two put
    // it furthest apart, by 1.27 px (RC1).
    recipe("straight", { geometry: { free_angle: 6 } }),
    recipe("straight-layers", { geometry: { free_angle: 6 }, layers: [AGENT_LAYERS[1]] }),
    recipe("straight-margins", { geometry: { free_angle: 6 }, canvas: EDIT.canvas }),
    recipe("straight-turned", { geometry: { quarter_turns: 1, flip_x: true, free_angle: -7.3 }, layers: [AGENT_LAYERS[1]] }),
    recipe("straight-far", { geometry: { free_angle: 43.5 } }, { s1: { w: 4032, h: 3024 } }),
    recipe("straight-far-layers", { geometry: { free_angle: 43.5 }, layers: [AGENT_LAYERS[1]] }, { s1: { w: 4032, h: 3024 } }),
    // Out past the photo's right edge, upright and straightened.
    recipe("overflow-right", { geometry: { crop: { x: 0.7, y: 0, w: 0.5, h: 1 } }, layers: [{ ...AGENT_LAYERS[1], x: 0.85 }] }),
    recipe("overflow-straight", { geometry: { free_angle: 6, crop: { x: 0.7, y: 0.2, w: 0.5, h: 0.5 } }, layers: [{ ...AGENT_LAYERS[1], x: 0.85 }] }),
    recipe("half-turn", { geometry: { quarter_turns: 1.5 } }, { e2e: false }),
  ];
}

// ── All of it ────────────────────────────────────────────────────────────────

/** Every group of documents, by name: a function that makes its entries. */
export function corpusGroups() {
  return {
    ...prefixed("frames", frameGroups()),
    ...prefixed("geometry", geometryGroups()),
    ...prefixed("edges", edgeGroups()),
    ...prefixed("layers", layerGroups()),
    ...prefixed("sources", sourceGroups()),
  };
}

const prefixed = (prefix, groups) => Object.fromEntries(Object.entries(groups).map(([name, make]) => [`${prefix}/${name}`, make]));

/** The board of a document as the e2e run puts it on the photo it opens: its artboards
 *  and templates, on the source and photo layer the editor has. */
export function graftOnto(live, doc) {
  const [sid] = Object.keys(live.sources);
  const board = boardOf(doc);
  const photo = photoOf(doc);
  const children = board.children.map((node) => (node === photo ? { ...photo, source: { ...photo.source, sid } } : node));
  return { ...doc, sources: live.sources, artboards: [{ ...board, children }, ...doc.artboards.slice(1)] };
}
