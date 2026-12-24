// apply_frame's options, as the commands the editor's panels give once a template is
// on: the background (a colour, the photo's colours, the photo blurred, how blurred), a
// canvas ratio, the photo's corners and shadow, and which camera a mockup shows. A
// background made from the photo brings its margin, corners and shadow as the artboard's
// panel does (photoBgPatch). The frame's text and logos then have the colours the editor gives
// them on it: the layout's (doc/frameColors.js).

import { boardOf, patchBoard, patchPhoto, photoOf } from "../components/editor/doc/commands";
import { componentOf, frameOf, photoBgPatch, setMockup } from "../components/editor/doc/frameCommands";
import { canvasToLegacy, fillFromLegacy } from "../components/editor/doc/legacy";
import { CANVAS_ASPECTS, aspectRatioOf } from "../components/editor/imageMath";
import { MOCKUPS, mockupById } from "../components/editor/mockups";
import { DEFAULT_BG_BLUR } from "../components/editor/render/frameBackdrop";

export const FRAME_OPTION_KEYS = ["background", "backgroundBlur", "ratio", "photoCorner", "photoShadow", "camera"];

// The ratio values that take a template's own ratio away: the canvas is then
// the photo and its margins.
const NO_RATIO = new Set(["none", "photo", "original"]);
const HEX = /^#[0-9a-f]{6}$/i;

const given = (value) => value !== undefined && value !== null && value !== "";

function percent(value, name) {
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error(`${name} must be a number 0-100.`);
  return Math.max(0, Math.min(100, Math.round(n)));
}

/** Does `options` ask for any change? */
export function hasFrameOptions(options) {
  return FRAME_OPTION_KEYS.some((key) => given(options?.[key]));
}

/** The cameras a mockup template can show (get_editor_capabilities). */
export function frameCameras() {
  return MOCKUPS.map((m) => ({ id: m.id, brand: m.brand, name: m.name }));
}

export const FRAME_RATIOS = CANVAS_ASPECTS;

// The canvas as the artboard's panel has it (transition.js's state), and a change of it written
// to the document as the panel's is (transition.js's MADE).
const canvasOf = (doc) => canvasToLegacy(boardOf(doc), photoOf(doc), { mockup: null, scrim: null });

function withCanvas(doc, { bg, pad, aspect, photo }) {
  const { size } = boardOf(doc);
  let next = doc;
  if (bg !== undefined) next = patchBoard(next, { fill: fillFromLegacy(bg) });
  if (pad !== undefined || aspect !== undefined) {
    next = patchBoard(next, { size: { ...size, ...(pad !== undefined ? { pad } : null), ...(aspect !== undefined ? { aspect } : null) } });
  }
  if (photo !== undefined) next = patchPhoto(next, { style: photo });
  return next;
}

// The background the panel's buttons and slider give for `o`, of the one there is.
function backgroundOf(o, bg) {
  const mode = given(o.background) ? String(o.background).trim().toLowerCase() : bg?.mode;
  if (mode === "blur") {
    // The button keeps a blur there is, or the one a colour kept for when it comes back.
    const on = bg?.mode === "blur" ? bg : { mode: "blur", blur: bg?.blur ?? DEFAULT_BG_BLUR };
    return given(o.backgroundBlur) ? { ...on, blur: percent(o.backgroundBlur, "background_blur") } : on;
  }
  if (given(o.backgroundBlur)) {
    throw new Error("background_blur goes with background 'blur' (or a template whose background is the photo blurred).");
  }
  if (mode === "palette") return bg?.mode === "palette" ? bg : { mode: "palette" };
  if (HEX.test(mode)) return { mode: "solid", color: mode };
  throw new Error(`background must be 'blur', 'palette' or a colour as #rrggbb (got '${o.background}').`);
}

/**
 * `options` as the panels' commands on `doc`, a template on it already (applyTemplate):
 * { background: "blur" | "palette" | "#rrggbb", backgroundBlur: 0..100, ratio: "4:5" |
 * "none", photoCorner: 0..100, photoShadow: 0..100, camera: a mockup id or "auto" }. The
 * document itself when there is nothing to change. Throws on a value the template cannot
 * take, saying what it can.
 * @param {object} context  exif: the photo's, as a frame has it, for the camera "auto" is
 */
export function frameOptionsToCommands(doc, options = {}, { exif } = {}) {
  if (!hasFrameOptions(options)) return doc;
  const o = options;
  let next = doc;

  // The camera first: its margins are as many of its units as they were.
  if (given(o.camera)) {
    if (!frameOf(next)?.params.mockup) {
      throw new Error(`camera applies to the camera mockup templates (family 'mockup'); '${componentOf(next)?.def.id}' has no camera.`);
    }
    const id = String(o.camera);
    if (id !== "auto" && !mockupById(id)) {
      throw new Error(`unknown camera '${id}' — get_editor_capabilities frame_cameras lists the ids, or pass 'auto' for the photo's own.`);
    }
    next = setMockup(next, { id }, { exif });
  }

  if (given(o.background) || given(o.backgroundBlur)) {
    const canvas = canvasOf(next);
    next = withCanvas(next, photoBgPatch(canvas, backgroundOf(o, canvas.bg)));
  }

  if (given(o.ratio)) {
    const ratio = String(o.ratio).trim().toLowerCase();
    if (NO_RATIO.has(ratio)) next = withCanvas(next, { aspect: null });
    else if (aspectRatioOf(ratio) != null) next = withCanvas(next, { aspect: ratio });
    else throw new Error(`ratio must be W:H such as ${CANVAS_ASPECTS.join(", ")}, or 'none' for the photo's own shape (got '${o.ratio}').`);
  }

  // What is given wins over what the background brought; what is not stays.
  if (given(o.photoCorner) || given(o.photoShadow)) {
    const style = { radius: 0, shadow: 0, ...(canvasOf(next).photo ?? {}) };
    next = withCanvas(next, {
      photo: {
        ...style,
        ...(given(o.photoCorner) ? { radius: percent(o.photoCorner, "photo_corner") } : null),
        ...(given(o.photoShadow) ? { shadow: percent(o.photoShadow, "photo_shadow") } : null),
      },
    });
  }
  return next;
}
