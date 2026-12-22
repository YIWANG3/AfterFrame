// Built-in frame templates. A template = canvas treatment (padding + bg, with an
// optional on-photo scrim) + a list of anchored elements instantiated as layers
// at render time. ONE template renders ANY brand: the logo element resolves to
// the brand matched from EXIF (symbol / wordmark / roundel), so these presets are
// brand-agnostic. Verified against Hasselblad, Leica, Canon, Fujifilm.
//
// Units: the canvas pad, an anchor's inset, dx and dy, and a text's or logo's
// `size` are fractions of the layout unit, 1.5 × the photo's short edge
// (frameRender.layoutRef); around a camera, the bigger of that and 1.5 × the
// camera's short edge (frameRender.geometry). A scrim's `height` is a fraction
// of the photo's height; `photo` radius and shadow and `bg.blur` are 0-100, as
// on the editor's sliders.
//   text  `size`  = the font size
//   logo  `size`  = the logo's HEIGHT, then × the variant's `h` multiplier
//                   (normalizes tall square symbols vs short wide wordmarks) —
//                   so one size looks right across logo types.
// anchor: { region: top|bottom|full, h: left|center|right,
//           v: top|center|bottom | <number 0..1 within the band>,
//           inset: <frac>, dy: <frac> }.
// exif: set `labeled` for the "Aperture | f/8" style; otherwise pipe-joined values.
// logo: `variant` picks symbol|wordmark; `strict` skips (vs. falls back) when a
//   brand lacks that variant; `color` tints a mono mark; `rotation` for side text.
//
// Identity: an element's `key` says which of its template's elements a node of
// an edit is (its id is the instance's and the key: "frame/model"; a v1 layer
// says it as `presetKey`, beside the template's id).
// Unique within its template; never renamed, and never given to another
// element later. "scrim" is taken: the key of the canvas scrim's layer.
// `version` is raised by any change to a template's layout (an element added
// or taken out, an anchor, a style, the canvas). frameTemplates.test.js holds
// every version's table (fixtures/frameTemplates.json).

import { mockupsAvailable } from "./mockups";

const INK = "#1a1a1a", SUB = "#9a9a9a", WHITE = "#f4f4f4";

export const MOCKUP_TEMPLATE_ID = "camera-screen";

// ───────────────────────── 机模 Camera screen ─────────────────────────
// The photo played back on a camera's display (frame-mockups/): the photo's
// own camera when there is a picture of it, the photo filling the display, a
// signature line under the camera. The margins go around the camera; its body
// around the photo is added by the mockup itself. Sizes are of the bigger of
// the camera and the photo (frameRender.geometry).
const MOCKUP_SIGNATURE = [
  { key: "model", type: "text", content: "{camera_model}", group: "sig",
    anchor: { region: "bottom", h: "center", v: "center" },
    style: { font: "grotesk", weight: 500, size: 0.028, color: INK, tracking: 0.02 } },
  { key: "exif", type: "exif", fields: ["focal", "aperture", "shutter", "iso"], group: "sig",
    anchor: { region: "bottom", h: "center", v: "center" },
    style: { font: "grotesk", weight: 400, size: 0.019, color: SUB, tracking: 0.04 } },
];
const MOCKUP_BG = { type: "solid", color: "#f4f3ef" };
const MOCKUP_TEMPLATE = {
  id: MOCKUP_TEMPLATE_ID, version: 1, name: "机模 · 相机屏幕", family: "mockup",
  canvas: {
    mockup: { id: "auto", fit: "fill", rotation: "auto", layout: "screen", reflection: false },
    pad: { top: 0.06, left: 0.06, right: 0.06, bottom: 0.15 },
    bg: MOCKUP_BG,
  },
  elements: MOCKUP_SIGNATURE,
};
// The same without the signature: the camera alone, even margins.
const MOCKUP_PLAIN_TEMPLATE = {
  id: "camera-screen-plain", version: 1, name: "机模 · 无字", family: "mockup",
  canvas: { ...MOCKUP_TEMPLATE.canvas, mockup: { ...MOCKUP_TEMPLATE.canvas.mockup }, pad: { top: 0.06, left: 0.06, right: 0.06, bottom: 0.06 } },
  elements: [],
};
// The camera above the photo, the photo on its display too.
const MOCKUP_STACK_TEMPLATE = {
  id: "camera-screen-stack", version: 1, name: "机模 · 上下", family: "mockup",
  canvas: {
    mockup: { id: "auto", fit: "fill", rotation: "auto", layout: "stack", reflection: false },
    pad: { top: 0.07, left: 0.07, right: 0.07, bottom: 0.15 },
    bg: MOCKUP_BG,
  },
  elements: MOCKUP_SIGNATURE,
};
// No border: the photo runs to the canvas's sides and bottom, room only above
// the camera; the photo square-cornered, no shadow.
const MOCKUP_STACK_PLAIN_TEMPLATE = {
  id: "camera-screen-stack-plain", version: 1, name: "机模 · 上下无字", family: "mockup",
  canvas: {
    ...MOCKUP_STACK_TEMPLATE.canvas, mockup: { ...MOCKUP_STACK_TEMPLATE.canvas.mockup },
    pad: { top: 0.06, left: 0, right: 0, bottom: 0 }, photo: null,
  },
  elements: [],
};

export const FRAME_TEMPLATES = [
  // ───────────────────────── 信息条 Bar ─────────────────────────
  {
    id: "bar-id", version: 1, name: "信息条 · 机型", family: "bar",
    canvas: { pad: { bottom: 0.122 }, bg: { type: "solid", color: "#ffffff" } },
    elements: [
      { key: "model", type: "text", content: "{camera_model}", group: "info",
        anchor: { region: "bottom", h: "left", v: "center", inset: 0.05 },
        style: { font: "grotesk", weight: 400, size: 0.024, color: INK } },
      { key: "lens", type: "text", content: "{lens_model}", group: "info",
        anchor: { region: "bottom", h: "left", v: "center", inset: 0.05 },
        style: { font: "grotesk", weight: 400, size: 0.0165, color: SUB } },
      { key: "logo", type: "logo", variant: "symbol",
        anchor: { region: "bottom", h: "right", v: "center", inset: 0.05 },
        style: { size: 0.062 } },
    ],
  },
  {
    id: "bar-dark", version: 1, name: "信息条 · 黑", family: "bar",
    canvas: { pad: { bottom: 0.122 }, bg: { type: "solid", color: "#0c0c0c" } },
    elements: [
      { key: "model", type: "text", content: "{camera_model}", group: "info",
        anchor: { region: "bottom", h: "left", v: "center", inset: 0.05 },
        style: { font: "grotesk", weight: 400, size: 0.024, color: WHITE } },
      { key: "lens", type: "text", content: "{lens_model}", group: "info",
        anchor: { region: "bottom", h: "left", v: "center", inset: 0.05 },
        style: { font: "grotesk", weight: 400, size: 0.0165, color: "#8a8a8a" } },
      { key: "logo", type: "logo", variant: "symbol", color: WHITE,
        anchor: { region: "bottom", h: "right", v: "center", inset: 0.05 },
        style: { size: 0.062 } },
    ],
  },
  {
    id: "bar-inner-gold", version: 1, name: "信息条 · 金色内描边", family: "bar",
    canvas: {
      pad: { bottom: 0.122 },
      bg: { type: "solid", color: "#0c0c0c" },
      photo: { radius: 0, shadow: 0, innerBorderWidth: 18, innerBorderColor: "#f5d45b", innerBorderSides: ["bottom"] },
    },
    elements: [
      { key: "model", type: "text", content: "{camera_model}",
        anchor: { region: "bottom", h: "left", v: "center", inset: 0.05, dy: -0.0132 },
        style: { font: "grotesk", weight: 400, size: 0.024, color: WHITE } },
      { key: "lens", type: "text", content: "{lens_model}",
        anchor: { region: "bottom", h: "left", v: "center", inset: 0.05, dy: 0.0192 },
        style: { font: "grotesk", weight: 400, size: 0.0165, color: "#8a8a8a" } },
      { key: "logo", type: "logo", variant: "symbol", color: WHITE,
        anchor: { region: "bottom", h: "right", v: "center", inset: 0.05 },
        style: { size: 0.062 } },
    ],
  },
  {
    id: "bar-exif", version: 1, name: "信息条 · 参数", family: "bar",
    canvas: { pad: { bottom: 0.118 }, bg: { type: "solid", color: "#ffffff" } },
    elements: [
      { key: "logo", type: "logo", variant: "symbol",
        anchor: { region: "bottom", h: "left", v: "center", inset: 0.05 },
        style: { size: 0.055 } },
      { key: "exif", type: "exif", labeled: true, fields: ["aperture", "shutter", "iso"],
        anchor: { region: "bottom", h: "right", v: "center", inset: 0.05 },
        style: { font: "grotesk", weight: 400, size: 0.0165, color: "#4a4a4a" } },
    ],
  },
  {
    id: "bar-full", version: 1, name: "信息条 · 全信息", family: "bar",
    canvas: { pad: { bottom: 0.138 }, bg: { type: "solid", color: "#ffffff" } },
    elements: [
      { key: "model", type: "text", content: "{camera_model}", group: "info",
        anchor: { region: "bottom", h: "left", v: "center", inset: 0.05 },
        style: { font: "grotesk", weight: 400, size: 0.022, color: INK } },
      { key: "lens", type: "text", content: "{lens_model}", group: "info",
        anchor: { region: "bottom", h: "left", v: "center", inset: 0.05 },
        style: { font: "grotesk", weight: 400, size: 0.0155, color: SUB } },
      { key: "logo", type: "logo", variant: "symbol",
        anchor: { region: "bottom", h: "right", v: "top", inset: 0.05 },
        style: { size: 0.05 } },
      { key: "exif", type: "exif", fields: ["focal", "aperture", "shutter", "iso"],
        anchor: { region: "bottom", h: "right", v: "bottom", inset: 0.05 },
        style: { font: "grotesk", weight: 400, size: 0.0145, color: "#8a8a8a" } },
    ],
  },

  // Without frame-mockups/ (deleted) there is no camera to offer.
  ...(mockupsAvailable ? [MOCKUP_TEMPLATE, MOCKUP_PLAIN_TEMPLATE, MOCKUP_STACK_TEMPLATE, MOCKUP_STACK_PLAIN_TEMPLATE] : []),

  // ───────────────────────── 照片底色 Photo backgrounds ─────────────────────────
  // The margin is the photo blurred or the photo's own colours (bg in the
  // editor's own form), the photo a card on it with soft corners and a shadow
  // (`photo`, 0..100 as on the sliders); a few set a canvas ratio. Text over
  // those pixels goes black or white by what is behind it (resolveInstance.isOverPhoto).
  {
    id: "blur-card", version: 1, name: "虚化 · 卡片", family: "photo-bg",
    canvas: {
      pad: { top: 0.055, left: 0.055, right: 0.055, bottom: 0.15 },
      bg: { mode: "blur", blur: 60 }, photo: { radius: 15, shadow: 45 },
    },
    elements: [
      { key: "logo", type: "logo", variant: "symbol", color: WHITE,
        anchor: { region: "bottom", h: "center", v: "center", inset: 0.05, dy: -0.02 },
        style: { size: 0.05 } },
      { key: "exif", type: "exif", labeled: true, fields: ["aperture", "shutter", "iso"],
        anchor: { region: "bottom", h: "center", v: "center", inset: 0.05, dy: 0.03 },
        style: { font: "grotesk", weight: 400, size: 0.015, color: WHITE } },
    ],
  },
  {
    id: "palette-card", version: 1, name: "照片取色 · 卡片", family: "photo-bg",
    canvas: {
      pad: { top: 0.055, left: 0.055, right: 0.055, bottom: 0.14 },
      bg: { mode: "palette" }, photo: { radius: 10, shadow: 35 },
    },
    elements: [
      { key: "model", type: "text", content: "{camera_model}", group: "info",
        anchor: { region: "bottom", h: "center", v: "center", inset: 0.05 },
        style: { font: "grotesk", weight: 400, size: 0.022, color: WHITE } },
      { key: "exif", type: "exif", fields: ["focal", "aperture", "shutter", "iso"], group: "info",
        anchor: { region: "bottom", h: "center", v: "center", inset: 0.05 },
        style: { font: "grotesk", weight: 400, size: 0.0145, color: WHITE, tracking: 0.04 } },
    ],
  },
  {
    id: "blur-story", version: 1, name: "虚化 · 9:16", family: "photo-bg",
    canvas: {
      pad: { top: 0.045, left: 0.045, right: 0.045, bottom: 0.045 }, aspect: "9:16",
      bg: { mode: "blur", blur: 70 }, photo: { radius: 12, shadow: 50 },
    },
    elements: [
      { key: "logo", type: "logo", variant: "wordmark", color: WHITE,
        anchor: { region: "bottom", h: "center", v: "center", inset: 0.05, dy: -0.03 },
        style: { size: 0.1 } },
      { key: "exif", type: "exif", fields: ["focal", "aperture", "shutter", "iso"],
        anchor: { region: "bottom", h: "center", v: "center", inset: 0.05, dy: 0.045 },
        style: { font: "grotesk", weight: 400, size: 0.024, color: WHITE, tracking: 0.05 } },
    ],
  },
  {
    id: "palette-45", version: 1, name: "照片取色 · 4:5", family: "photo-bg",
    canvas: {
      pad: { top: 0.05, left: 0.05, right: 0.05, bottom: 0.14 }, aspect: "4:5",
      bg: { mode: "palette" }, photo: { radius: 8, shadow: 30 },
    },
    elements: [
      { key: "logo", type: "logo", variant: "symbol", color: WHITE,
        anchor: { region: "bottom", h: "center", v: "center", inset: 0.05, dy: -0.022 },
        style: { size: 0.08 } },
      { key: "model", type: "text", content: "{camera_model}",
        anchor: { region: "bottom", h: "center", v: "center", inset: 0.05, dy: 0.034 },
        style: { font: "grotesk", weight: 400, size: 0.024, color: WHITE } },
    ],
  },

  // ───────────────────────── 留白 Margin ─────────────────────────
  {
    id: "margin-logo", version: 1, name: "留白 · 标志居中", family: "margin",
    canvas: { pad: { top: 0.05, left: 0.05, right: 0.05, bottom: 0.14 }, bg: { type: "solid", color: "#ffffff" } },
    elements: [
      { key: "logo", type: "logo", variant: "wordmark",
        anchor: { region: "bottom", h: "center", v: "center", inset: 0.05, dy: -0.012 },
        style: { size: 0.085 } },
      { key: "exif", type: "exif", labeled: true, fields: ["aperture", "shutter", "iso"],
        anchor: { region: "bottom", h: "center", v: "center", inset: 0.05, dy: 0.037 },
        style: { font: "grotesk", weight: 400, size: 0.0155, color: "#6e6e6e" } },
    ],
  },
  {
    id: "margin-gold", version: 1, name: "留白 · 金标", family: "margin",
    canvas: { pad: { top: 0.05, left: 0.05, right: 0.05, bottom: 0.125 }, bg: { type: "solid", color: "#fbfaf7" } },
    elements: [
      { key: "logo", type: "logo", variant: "wordmark", color: "#b08d4c",
        anchor: { region: "bottom", h: "center", v: "center", inset: 0.05 },
        style: { size: 0.085 } },
    ],
  },
  {
    id: "border-stack", version: 1, name: "白边 · 居中", family: "margin",
    canvas: { pad: { top: 0.045, left: 0.045, right: 0.045, bottom: 0.19 }, bg: { type: "solid", color: "#ffffff" } },
    elements: [
      { key: "logo", type: "logo", variant: "symbol",
        anchor: { region: "bottom", h: "center", v: "center", inset: 0.05, dy: -0.048 },
        style: { size: 0.06 } },
      { key: "model", type: "text", content: "{camera_model}", group: "info",
        anchor: { region: "bottom", h: "center", v: "center", inset: 0.05, dy: 0.032 },
        style: { font: "grotesk", weight: 400, size: 0.022, color: INK } },
      { key: "lens", type: "text", content: "{lens_model}", group: "info",
        anchor: { region: "bottom", h: "center", v: "center", inset: 0.05, dy: 0.032 },
        style: { font: "grotesk", weight: 400, size: 0.016, color: "#a0a0a0" } },
    ],
  },
  {
    id: "gallery-split", version: 1, name: "画廊 · 两端对齐", family: "margin",
    canvas: { pad: { top: 0.05, left: 0.05, right: 0.05, bottom: 0.12 }, bg: { type: "solid", color: "#ffffff" } },
    elements: [
      { key: "model", type: "text", content: "{camera_model}", group: "info",
        anchor: { region: "bottom", h: "left", v: "center", inset: 0.055 },
        style: { font: "grotesk", weight: 400, size: 0.02, color: INK } },
      { key: "lens", type: "text", content: "{lens_model}", group: "info",
        anchor: { region: "bottom", h: "left", v: "center", inset: 0.055 },
        style: { font: "grotesk", weight: 400, size: 0.0145, color: SUB } },
      { key: "exif", type: "exif", fields: ["focal", "aperture", "shutter", "iso"],
        anchor: { region: "bottom", h: "right", v: "center", inset: 0.055 },
        style: { font: "grotesk", weight: 400, size: 0.0145, color: "#8a8a8a" } },
    ],
  },
  {
    id: "border-inner-white", version: 1, name: "白边 · 黑色内描边", family: "margin",
    canvas: {
      pad: { top: 0.075, right: 0.075, bottom: 0.18, left: 0.075 },
      bg: { type: "solid", color: "#ffffff" },
      photo: { radius: 0, shadow: 0, innerBorderWidth: 22 },
    },
    elements: [
      { key: "model", type: "text", content: "{camera_model}",
        anchor: { region: "bottom", h: "left", v: "center", inset: 0.055, dy: -0.0116 },
        style: { font: "grotesk", weight: 400, size: 0.02, color: INK } },
      { key: "lens", type: "text", content: "{lens_model}",
        anchor: { region: "bottom", h: "left", v: "center", inset: 0.055, dy: 0.016 },
        style: { font: "grotesk", weight: 400, size: 0.0145, color: "#6e6e6e" } },
      { key: "exif", type: "exif", fields: ["focal", "aperture", "shutter", "iso"],
        anchor: { region: "bottom", h: "right", v: "center", inset: 0.055 },
        style: { font: "grotesk", weight: 400, size: 0.0145, color: "#8a8a8a" } },
    ],
  },
  {
    id: "margin-tb", version: 1, name: "留白 · 上下分置", family: "margin",
    canvas: { pad: { top: 0.09, left: 0.05, right: 0.05, bottom: 0.09 }, bg: { type: "solid", color: "#ffffff" } },
    elements: [
      { key: "logo", type: "logo", variant: "wordmark",
        anchor: { region: "top", h: "center", v: "center", inset: 0.05 },
        style: { size: 0.07 } },
      { key: "exif", type: "exif", fields: ["focal", "aperture", "shutter", "iso"],
        anchor: { region: "bottom", h: "center", v: "center", inset: 0.05 },
        style: { font: "grotesk", weight: 400, size: 0.015, color: "#6e6e6e", tracking: 0.06 } },
    ],
  },
  {
    id: "text-margin", version: 1, name: "留白 · 仅机型", family: "margin",
    canvas: { pad: { top: 0.05, left: 0.05, right: 0.05, bottom: 0.12 }, bg: { type: "solid", color: "#ffffff" } },
    elements: [
      { key: "model", type: "text", content: "{camera_model}", group: "info",
        anchor: { region: "bottom", h: "center", v: "center", inset: 0.05 },
        style: { font: "grotesk", weight: 400, size: 0.022, color: INK } },
      { key: "exif", type: "exif", fields: ["focal", "aperture", "shutter", "iso"], group: "info",
        anchor: { region: "bottom", h: "center", v: "center", inset: 0.05 },
        style: { font: "grotesk", weight: 400, size: 0.0135, color: SUB, tracking: 0.05 } },
    ],
  },
  {
    id: "mag-cover", version: 1, name: "杂志封面", family: "editorial",
    canvas: { pad: { top: 0.05, left: 0.05, right: 0.05, bottom: 0.145 }, bg: { type: "solid", color: "#ffffff" } },
    elements: [
      { key: "model", type: "text", content: "{camera_model}",
        anchor: { region: "bottom", h: "left", v: "center", inset: 0.055, dy: -0.012 },
        style: { font: "grotesk", weight: 300, size: 0.034, color: INK } },
      { key: "exif", type: "exif", fields: ["focal", "aperture", "shutter", "iso"],
        anchor: { region: "bottom", h: "left", v: "center", inset: 0.055, dy: 0.034 },
        style: { font: "grotesk", weight: 400, size: 0.0125, color: SUB, tracking: 0.04 } },
      { key: "logo", type: "logo", variant: "symbol",
        anchor: { region: "bottom", h: "right", v: "center", inset: 0.055 },
        style: { size: 0.072 } },
    ],
  },

  // ───────────────────────── 图内叠加 Overlay ─────────────────────────
  {
    id: "overlay-exif", version: 1, name: "图内叠加 · 居中", family: "overlay",
    canvas: { pad: {}, bg: { type: "solid", color: "#000000" },
      scrim: { from: "rgba(0,0,0,0)", to: "rgba(0,0,0,0.5)", height: 0.32 } },
    elements: [
      { key: "logo", type: "logo", variant: "symbol", color: "#ffffff",
        anchor: { region: "full", h: "center", v: 0.86 }, style: { size: 0.05, opacity: 95 } },
      { key: "exif", type: "exif", labeled: true, fields: ["aperture", "shutter", "iso"],
        anchor: { region: "full", h: "center", v: 0.94 },
        style: { font: "grotesk", weight: 400, size: 0.016, color: "#ffffff", tracking: 0.02, opacity: 92 } },
    ],
  },
  {
    id: "overlay-stack", version: 1, name: "图内叠加 · 左下", family: "overlay",
    canvas: { pad: {}, bg: { type: "solid", color: "#000000" },
      scrim: { from: "rgba(0,0,0,0)", to: "rgba(0,0,0,0.55)", height: 0.42 } },
    elements: [
      { key: "logo", type: "logo", variant: "symbol", color: "#ffffff",
        anchor: { region: "full", h: "left", v: 0.78, inset: 0.055 }, style: { size: 0.06, opacity: 95 } },
      { key: "model", type: "text", content: "{camera_model}",
        anchor: { region: "full", h: "left", v: 0.89, inset: 0.055 },
        style: { font: "grotesk", weight: 400, size: 0.022, color: "#ffffff" } },
      { key: "exif", type: "exif", fields: ["focal", "aperture", "shutter", "iso"],
        anchor: { region: "full", h: "left", v: 0.95, inset: 0.055 },
        style: { font: "grotesk", weight: 400, size: 0.014, color: "rgba(255,255,255,0.85)" } },
    ],
  },
  {
    id: "overlay-corners", version: 1, name: "图内叠加 · 四角", family: "overlay",
    canvas: { pad: {}, bg: { type: "solid", color: "#000000" },
      scrim: { from: "rgba(0,0,0,0)", to: "rgba(0,0,0,0.45)", height: 0.4 } },
    elements: [
      { key: "date", type: "text", content: "{date}",
        anchor: { region: "full", h: "left", v: 0.07, inset: 0.05 },
        style: { font: "grotesk", weight: 400, size: 0.014, color: "rgba(255,255,255,0.92)" } },
      { key: "logo", type: "logo", variant: "symbol", color: "#ffffff",
        anchor: { region: "full", h: "right", v: 0.075, inset: 0.05 }, style: { size: 0.045, opacity: 95 } },
      { key: "model", type: "text", content: "{camera_model}",
        anchor: { region: "full", h: "left", v: 0.93, inset: 0.05 },
        style: { font: "grotesk", weight: 400, size: 0.02, color: "#ffffff" } },
      { key: "exif", type: "exif", fields: ["aperture", "shutter", "iso"],
        anchor: { region: "full", h: "right", v: 0.93, inset: 0.05 },
        style: { font: "grotesk", weight: 400, size: 0.014, color: "rgba(255,255,255,0.85)" } },
    ],
  },
  {
    id: "overlay-top", version: 1, name: "图内叠加 · 顶标", family: "overlay",
    canvas: { pad: {}, bg: { type: "solid", color: "#000000" },
      scrim: { edge: "top", from: "rgba(0,0,0,0)", to: "rgba(0,0,0,0.45)", height: 0.3 } },
    elements: [
      { key: "logo", type: "logo", variant: "wordmark", color: "#ffffff",
        anchor: { region: "full", h: "center", v: 0.08 }, style: { size: 0.05, opacity: 95 } },
    ],
  },
  {
    id: "overlay-min", version: 1, name: "图内叠加 · 仅参数", family: "overlay",
    canvas: { pad: {}, bg: { type: "solid", color: "#000000" },
      scrim: { from: "rgba(0,0,0,0)", to: "rgba(0,0,0,0.5)", height: 0.28 } },
    elements: [
      { key: "exif", type: "exif", labeled: true, fields: ["aperture", "shutter", "iso"],
        anchor: { region: "full", h: "center", v: 0.93 },
        style: { font: "grotesk", weight: 400, size: 0.016, color: "#ffffff", tracking: 0.02, opacity: 92 } },
    ],
  },
  {
    id: "corner-logo", version: 1, name: "图内叠加 · 角标", family: "overlay",
    canvas: { pad: {}, bg: { type: "solid", color: "#000000" },
      scrim: { from: "rgba(0,0,0,0)", to: "rgba(0,0,0,0.4)", height: 0.24 } },
    elements: [
      { key: "logo", type: "logo", variant: "symbol", color: "#ffffff",
        anchor: { region: "full", h: "right", v: 0.9, inset: 0.05 }, style: { size: 0.07, opacity: 96 } },
    ],
  },

  // ───────────────────────── 双标 Dual ─────────────────────────
  {
    id: "dual-stack", version: 1, name: "双标 · 居中", family: "dual",
    canvas: { pad: { top: 0.05, left: 0.05, right: 0.05, bottom: 0.15 }, bg: { type: "solid", color: "#ffffff" } },
    elements: [
      { key: "symbol", type: "logo", variant: "symbol", strict: true,
        anchor: { region: "bottom", h: "center", v: "center", inset: 0.05, dy: -0.022 },
        soloAnchor: { dy: 0 },
        style: { size: 0.062 } },
      { key: "wordmark", type: "logo", variant: "wordmark", strict: true,
        anchor: { region: "bottom", h: "center", v: "center", inset: 0.05, dy: 0.03 },
        soloAnchor: { dy: 0 },
        style: { size: 0.06 } },
    ],
  },
  {
    id: "dual-bar", version: 1, name: "双标 · 信息条", family: "dual",
    canvas: { pad: { bottom: 0.122 }, bg: { type: "solid", color: "#ffffff" } },
    elements: [
      { key: "wordmark", type: "logo", variant: "wordmark", strict: true,
        anchor: { region: "bottom", h: "left", v: "center", inset: 0.05 },
        style: { size: 0.05 } },
      { key: "symbol", type: "logo", variant: "symbol", strict: true,
        anchor: { region: "bottom", h: "right", v: "top", inset: 0.05 },
        soloAnchor: { h: "left", v: "center" },
        style: { size: 0.05 } },
      { key: "exif", type: "exif", fields: ["focal", "aperture", "shutter", "iso"],
        anchor: { region: "bottom", h: "right", v: "bottom", inset: 0.05 },
        soloAnchor: { v: "center" },
        style: { font: "grotesk", weight: 400, size: 0.0145, color: "#8a8a8a" } },
    ],
  },

  // ───────────────────────── 竖排 Vertical ─────────────────────────
  // A solid strip beside the photo holds the logo + rotated (vertical) text.
  {
    id: "vbar-right", version: 1, name: "竖排 · 右侧条", family: "vertical",
    canvas: { pad: { right: 0.12 }, bg: { type: "solid", color: "#ffffff" } },
    elements: [
      { key: "logo", type: "logo", variant: "symbol",
        anchor: { region: "right", h: "center", v: 0.1 }, style: { size: 0.05 } },
      { key: "exif", type: "exif", fields: ["focal", "aperture", "shutter", "iso"],
        anchor: { region: "right", h: "center", v: 0.58 },
        style: { font: "grotesk", weight: 400, size: 0.013, color: "#8a8a8a", tracking: 0.08, rotation: 90 } },
    ],
  },
  {
    id: "vbar-left", version: 1, name: "竖排 · 左侧条", family: "vertical",
    canvas: { pad: { left: 0.11 }, bg: { type: "solid", color: "#ffffff" } },
    elements: [
      { key: "logo", type: "logo", variant: "symbol",
        anchor: { region: "left", h: "center", v: 0.1 }, style: { size: 0.05 } },
      { key: "model", type: "text", content: "{camera_model}",
        anchor: { region: "left", h: "center", v: 0.6 },
        style: { font: "grotesk", weight: 400, size: 0.016, color: "#1a1a1a", rotation: 90 } },
    ],
  },
  {
    id: "corner-vert", version: 1, name: "大留白 · 角标竖参数", family: "vertical",
    canvas: { pad: { top: 0.07, left: 0.06, right: 0.1, bottom: 0.06 }, bg: { type: "solid", color: "#ffffff" } },
    elements: [
      { key: "logo", type: "logo", variant: "symbol",
        anchor: { region: "top", h: "left", v: "center", inset: 0.05 }, style: { size: 0.05 } },
      { key: "exif", type: "exif", fields: ["focal", "aperture", "shutter", "iso"],
        anchor: { region: "right", h: "center", v: 0.5 },
        style: { font: "grotesk", weight: 400, size: 0.0125, color: "#8a8a8a", tracking: 0.06, rotation: 90 } },
    ],
  },
];

// Logical font name -> a loaded font-family. Outfit (bundled, OFL) is the
// geometric sans Hasselblad & Leica use; see plan "字体".
export const FRAME_FONTS = {
  grotesk: "Outfit",
  mono: "Space Mono",
  serif: "Playfair Display",
  hand: "Caveat",
};
