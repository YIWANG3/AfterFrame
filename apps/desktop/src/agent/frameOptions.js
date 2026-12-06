// apply_frame's options: a built-in frame template with the canvas changed the
// way the editor's frame tool changes it — the background (a colour, the
// photo's colours, the photo blurred), a canvas ratio, the photo's corners and
// shadow, and which camera a mockup shows. The template's text and plain
// camera logos are recoloured where they would no longer read on a
// background the agent picked (a white bar's dark ink on black), the same
// rule the editor applies (logoPlacement.readableTextColor).

import { CANVAS_ASPECTS, aspectRatioOf } from "../components/editor/imageMath";
import { backgroundLightness, readableLogoColor, readableTextColor } from "../components/editor/logoPlacement";
import { DEFAULT_BG_BLUR, bgUsesPhoto } from "../components/editor/render/frameBackdrop";
import { MOCKUPS, mockupById } from "../components/editor/mockups";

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

/**
 * `template` (a built-in) with `options` applied: { background: "blur" |
 * "palette" | "#rrggbb", backgroundBlur: 0..100, ratio: "4:5" | "none",
 * photoCorner: 0..100, photoShadow: 0..100, camera: a mockup id }. The
 * template itself when there is nothing to change. Throws on a value the
 * template cannot take, saying what it can.
 */
export function withFrameOptions(template, options = {}) {
  if (!hasFrameOptions(options)) return template;
  const o = options;
  const canvas = { ...(template.canvas || {}) };
  let pickedBackground = false;

  if (given(o.background) || given(o.backgroundBlur)) {
    const mode = given(o.background) ? String(o.background).trim().toLowerCase() : canvas.bg?.mode;
    if (mode === "blur") {
      const current = canvas.bg?.mode === "blur" ? canvas.bg.blur : DEFAULT_BG_BLUR;
      canvas.bg = { mode: "blur", blur: given(o.backgroundBlur) ? percent(o.backgroundBlur, "background_blur") : current };
    } else if (given(o.backgroundBlur)) {
      throw new Error("background_blur goes with background 'blur' (or a template whose background is the photo blurred).");
    } else if (mode === "palette") {
      canvas.bg = { mode: "palette" };
    } else if (HEX.test(mode)) {
      canvas.bg = { type: "solid", color: mode };
    } else {
      throw new Error(`background must be 'blur', 'palette' or a colour as #rrggbb (got '${o.background}').`);
    }
    pickedBackground = true;
  }

  if (given(o.ratio)) {
    const ratio = String(o.ratio).trim().toLowerCase();
    if (NO_RATIO.has(ratio)) {
      delete canvas.aspect;
    } else if (aspectRatioOf(ratio) != null) {
      canvas.aspect = ratio;
    } else {
      throw new Error(`ratio must be W:H such as ${CANVAS_ASPECTS.join(", ")}, or 'none' for the photo's own shape (got '${o.ratio}').`);
    }
  }

  if (given(o.photoCorner) || given(o.photoShadow)) {
    canvas.photo = {
      ...canvas.photo,
      radius: given(o.photoCorner) ? percent(o.photoCorner, "photo_corner") : canvas.photo?.radius ?? 0,
      shadow: given(o.photoShadow) ? percent(o.photoShadow, "photo_shadow") : canvas.photo?.shadow ?? 0,
    };
  }

  if (given(o.camera)) {
    if (!canvas.mockup) {
      throw new Error(`camera applies to the camera mockup templates (family 'mockup'); '${template.id}' has no camera.`);
    }
    const id = String(o.camera);
    if (id !== "auto" && !mockupById(id)) {
      throw new Error(`unknown camera '${id}' — get_editor_capabilities frame_cameras lists the ids, or pass 'auto' for the photo's own.`);
    }
    canvas.mockup = { ...canvas.mockup, id };
  }

  let elements = template.elements || [];
  // A flat or gradient background the agent picked: the margin's text and
  // logos in colours that read on it. A colour that did not read on the
  // template's own flat background either (a bar's light grey second line) is
  // the template's choice and kept. On the photo (the overlay family, a
  // `full` anchor) and on a background made from the photo, the renderer
  // picks black or white itself (frameRender.onPhotoPixels).
  if (pickedBackground && !bgUsesPhoto(canvas.bg) && template.family !== "overlay") {
    const light = backgroundLightness(canvas.bg);
    const own = template.canvas?.bg && !bgUsesPhoto(template.canvas.bg) ? backgroundLightness(template.canvas.bg) : null;
    const readBefore = (fix) => own == null || fix(own) == null;
    elements = elements.map((el) => {
      if (el.anchor?.region === "full") return el;
      if (el.type === "logo") {
        const fix = (l) => readableLogoColor(el.color ?? null, l);
        const color = readBefore(fix) ? fix(light) : null;
        return color ? { ...el, color } : el;
      }
      const fix = (l) => readableTextColor(el.style?.color || "#141414", l);
      const color = readBefore(fix) ? fix(light) : null;
      return color ? { ...el, style: { ...el.style, color } } : el;
    });
  }

  return { ...template, canvas, elements };
}
