import { walkNodes } from "../../../shared/editDocument.mjs";
import { normalizeScrim } from "./render/canvasHelpers";

let nextId = 1;
// How many documents of another session were opened (skipIdsOf).
let opened = 0;

// An id made here. One of more digits is no app's, and is never come to.
const OWN_ID = /^(?:text|sticker|overlay|group)-(\d{1,9})$/;

/** No layer made from now on has an id of this document's. For one that is opened, before it
 *  is edited: it was made in another session, and the ids start again at 1 with the app.
 *  Once for each opening: what waits for a layer of the one before is nothing any more
 *  (layerKeyOf). */
export function skipIdsOf(doc) {
  opened += 1;
  walkNodes(doc, ({ id }) => {
    const [, n] = OWN_ID.exec(id) ?? [];
    if (n) nextId = Math.max(nextId, Number(n) + 1);
  });
}

/** The id of a new node of each kind; a logo and handwriting are pictures too. One made here is
 *  no other's, so it is asked for once for each: before the command that makes the node, which
 *  can be run twice. */
export const newTextId = () => `text-${nextId++}`;
export const newPictureId = () => `sticker-${nextId++}`;
export const newWashId = () => `overlay-${nextId++}`;
export const newGroupId = () => `group-${nextId++}`;

/** Which layer an id is of, for what is written to it only later: a document opened
 *  meanwhile can have the same id for another. */
export const layerKeyOf = (id) => `${opened}|${id}`;

// A text's gradient's angle (its fill's, stroke's and background's) where it says none, as
// a new text has it (CSS's: 90deg, to the right): one name for the panel's, the stage's and
// the save's (R5's C4b, audit CR-2).
export const GRADIENT_ANGLE = 90;

// The weight a text is drawn in: its own, or bold's 700 and else 400 where it says none (a
// text from before weights): one rule for the panel, the hit boxes, the stage's pictures and
// the save (R5's C4b, audit R5D-15).
export const fontWeightOf = (layer) => layer.fontWeight ?? (layer.bold ? 700 : 400);

// Measure a text run's width as the page lays it out (a hidden DOM element, styled as
// TextCanvas's hit boxes and editor: white-space pre; the line height does not change a
// width): what alignment snapping and preset placement go by, the hit boxes' width. Not
// what the words are drawn by: from R5's C4 the layer canvas draws them (render/
// layerRaster.js, canvas measureText), and from its C5 the transparent editor they are typed
// in is laid out over that drawing. The two lay a line out alike (R5's 甲1, B: within about
// 0.015 css px) but are two measures (audit R5D-5): while a web font loads, the page lays the
// words out in the face standing in, as the canvas draws them until it has loaded (the
// compositor's provisional pictures).
//
// The words go into the element's one text node, never a new one (textContent would take the
// old one out of the page): the browser ends the typing its ⌘Z takes back whole when any node
// is taken out of the page (Chromium's FrameSelection::NodeWillBeRemoved), and this is asked
// while a text is typed in: at each key for one pinned to its left or right (EditorOverlay's
// draftTyped), and for any text measured before its font had loaded once one does.
let _measureEl = null;
let _measureText = null;
export function measureTextWidthDOM(text, { fontPx, weight = 400, italic = false, family = "sans-serif", tracking = 0 } = {}) {
  if (typeof document === "undefined" || !document.body) return 0;
  if (!_measureEl) {
    _measureEl = document.createElement("div");
    _measureEl.setAttribute("aria-hidden", "true");
    // white-space:pre — preserve \n so a multi-line layer measures as its
    // widest line (the block width), matching the rendered <div>.
    _measureEl.style.cssText =
      "position:absolute;left:-99999px;top:-99999px;visibility:hidden;pointer-events:none;white-space:pre;line-height:1.2;margin:0;padding:0;";
    _measureText = document.createTextNode(" ");
    _measureEl.appendChild(_measureText);
    document.body.appendChild(_measureEl);
  }
  _measureEl.style.font = `${italic ? "italic " : ""}${weight} ${fontPx}px "${family}", sans-serif`;
  _measureEl.style.letterSpacing = `${(tracking || 0) * fontPx}px`;
  _measureText.data = text || " ";
  return _measureEl.getBoundingClientRect().width;
}

// The words of a text, for title case: split where the page's CSS `capitalize` splits them
// (ICU's word breaks, as Intl.Segmenter has them), in one locale whatever the computer's, so
// that a save is the same anywhere. Without Intl.Segmenter (Firefox before 125), at spaces.
const WORDS = typeof Intl !== "undefined" && Intl.Segmenter ? new Intl.Segmenter("en", { granularity: "word" }) : null;
// The letters whose title case is not their upper case (Unicode's simple mappings): the
// digraphs DŽ, LJ, NJ, DZ in each case; Georgian's Mkhedruli, which is its own; Greek's
// letters with a ypogegrammeni, which go to the prosgegrammeni.
const TITLE = new Map([
  [0x1c4, 0x1c5], [0x1c5, 0x1c5], [0x1c6, 0x1c5], [0x1c7, 0x1c8], [0x1c8, 0x1c8], [0x1c9, 0x1c8],
  [0x1ca, 0x1cb], [0x1cb, 0x1cb], [0x1cc, 0x1cb], [0x1f1, 0x1f2], [0x1f2, 0x1f2], [0x1f3, 0x1f2],
  [0x1fb3, 0x1fbc], [0x1fc3, 0x1fcc], [0x1ff3, 0x1ffc],
]);
function titleOf(letter) {
  const code = letter.codePointAt(0);
  if (TITLE.has(code)) return String.fromCodePoint(TITLE.get(code));
  if ((code >= 0x10d0 && code <= 0x10fa) || (code >= 0x10fd && code <= 0x10ff)) return letter;
  if ((code >= 0x1f80 && code <= 0x1f87) || (code >= 0x1f90 && code <= 0x1f97) || (code >= 0x1fa0 && code <= 0x1fa7)) return String.fromCodePoint(code + 8);
  // One letter to one: ß, ﬁ, ŉ and the like, whose upper case is two, are left as they are.
  const upper = letter.toUpperCase();
  return [...upper].length === 1 ? upper : letter;
}
const titled = (word) => {
  const first = String.fromCodePoint(word.codePointAt(0));
  return titleOf(first) + word.slice(first.length);
};

// Apply a layer's text-case transform: the string the canvas draws (the stage's layer canvas
// and the save) and the hit boxes lay out. The editor a text is typed in holds the text as it
// is and shows it with CSS's text-transform (TextCanvas), which gives this same string (R5's
// C5, its probe T1: upper and lower case are toUpperCase and toLowerCase; title case is CSS's
// `capitalize`, the first letter of each word as Intl.Segmenter splits them put in title case).
export function applyTextCase(text, textCase) {
  const s = text || "";
  if (textCase === "upper") return s.toUpperCase();
  if (textCase === "lower") return s.toLowerCase();
  if (textCase === "title") {
    if (!WORDS) return s.replace(/\S+/g, titled);
    let out = "";
    for (const { segment } of WORDS.segment(s)) out += titled(segment);
    return out;
  }
  return s;
}

export function getDisplayText(layer) {
  return applyTextCase(layer.text, layer.textCase);
}

export const FONT_OPTIONS = [
  { family: "Plus Jakarta Sans", label: "Plus Jakarta Sans" },
  { family: "Inter", label: "Inter" },
  { family: "Noto Sans SC", label: "Noto Sans SC" },
  { family: "Playfair Display", label: "Playfair Display" },
  { family: "Space Mono", label: "Space Mono" },
  { family: "Caveat", label: "Caveat" },
];

export const COLOR_SWATCHES = [
  "#ffffff", "#111111", "#f55b5b", "#f5d45b",
  "#d2a05a", "#5bf59c", "#f55bb8", "#f5a05b",
];

// Every preset spreads PRESET_BASE so switching presets fully resets the
// previous one's look (no leftover bg blocks / strokes / shadows). Field
// semantics match TEXT_LOOK. Designed from a movie-poster /
// photo-typography survey — see docs history: DUNE, Blade Runner 2049,
// 花样年华 (vertical + red), international one-sheets, billing blocks, noir.
const PRESET_BASE = {
  fontFamily: "Plus Jakarta Sans",
  fontWeight: 400,
  bold: false,
  italic: false,
  underline: false,
  strikethrough: false,
  textCase: "none",
  tracking: 0,
  lineHeight: 1.2,
  fillEnabled: true,
  fillMode: "solid",
  fillColor: "#ffffff",
  fillOpacity: 100,
  opacity: 100,
  strokeEnabled: false,
  bgMode: "none",
  shadow: false,
};
const preset = (name, style) => ({ name, style: { ...PRESET_BASE, ...style } });

export const PRESETS = [
  // ── 电影海报 ──────────────────────────────────────────────
  preset("Dune", {
    fontWeight: 300, fontSize: 200, textCase: "upper", tracking: 0.55, opacity: 96,
  }),
  preset("2049", {
    fontWeight: 800, bold: true, fontSize: 130, textCase: "upper", tracking: 0.02,
    fillMode: "gradient", gradientFrom: "#ffa24d", gradientTo: "#d43f24", gradientAngle: 175,
    shadow: true, shadowX: 0, shadowY: 4, shadowBlur: 0, shadowColor: "#1a0a06", shadowOpacity: 80,
  }),
  preset("Vertical", {
    fontFamily: "Noto Sans SC", fontWeight: 700, bold: true, fontSize: 96, lineHeight: 1.12,
    fillColor: "#e3b96f",
  }),
  preset("Stacked", {
    fontFamily: "Playfair Display", fontWeight: 700, bold: true, fontSize: 120,
    textCase: "upper", lineHeight: 1.02, tracking: 0.05, fillColor: "#f0e3c8",
  }),
  preset("Billing", {
    fontWeight: 500, fontSize: 34, textCase: "upper", tracking: 0.18, lineHeight: 2.0, opacity: 80,
  }),
  preset("Noir", {
    fontFamily: "Playfair Display", fontWeight: 600, bold: true, italic: true, fontSize: 130,
    tracking: 0.02, fillColor: "#efe8da",
    shadow: true, shadowY: 3, shadowBlur: 10, shadowColor: "#000000", shadowOpacity: 60,
  }),
  // ── 标题 ──────────────────────────────────────────────────
  preset("Cinema", {
    fontFamily: "Noto Sans SC", fontWeight: 500, fontSize: 66, tracking: 0.12, lineHeight: 1.75,
    shadow: true, shadowX: 0, shadowY: 2, shadowBlur: 14, shadowColor: "#000000", shadowOpacity: 55,
  }),
  preset("Ghost", {
    fontWeight: 800, bold: true, fontSize: 170, textCase: "upper", tracking: 0.18,
    fillEnabled: false, strokeEnabled: true, strokeColor: "#ffffff", strokeWidth: 2,
  }),
  preset("Gold Foil", {
    fontFamily: "Playfair Display", fontWeight: 700, bold: true, fontSize: 150, tracking: 0.04,
    fillMode: "gradient", gradientFrom: "#f6e3a8", gradientTo: "#b97f2e", gradientAngle: 170,
    shadow: true, shadowY: 2, shadowBlur: 18, shadowColor: "#d8a648", shadowOpacity: 35,
  }),
  preset("Neon", {
    fontWeight: 800, bold: true, italic: true, fontSize: 150, tracking: 0.03,
    fillMode: "gradient", gradientFrom: "#7de3ff", gradientTo: "#ff5ad0", gradientAngle: 100,
    shadow: true, shadowBlur: 30, shadowColor: "#8f5aff", shadowOpacity: 65,
  }),
  // ── 小字排版 ──────────────────────────────────────────────
  preset("Editorial", {
    fontSize: 52, textCase: "upper", tracking: 0.42, opacity: 92,
  }),
  preset("Whisper", {
    fontWeight: 300, fontSize: 46, textCase: "lower", tracking: 0.6, opacity: 45,
  }),
  preset("Typewriter", {
    fontFamily: "Space Mono", fontSize: 48, textCase: "lower", tracking: 0.02, lineHeight: 1.7,
    fillColor: "#f5efe4", opacity: 88, align: "left",
  }),
  // ── 色块 ──────────────────────────────────────────────────
  preset("Label", {
    fontWeight: 700, bold: true, fontSize: 54, textCase: "upper", tracking: 0.28,
    fillColor: "#111111", bgMode: "solid", bgColor: "#f2efe8", bgOpacity: 95,
    bgPadTop: 22, bgPadBottom: 22, bgPadLeft: 45, bgPadRight: 45,
  }),
  preset("Red Seal", {
    fontFamily: "Noto Sans SC", fontWeight: 900, bold: true, fontSize: 72, tracking: 0.14,
    bgMode: "solid", bgColor: "#c8102e", bgOpacity: 96,
    bgPadTop: 22, bgPadBottom: 22, bgPadLeft: 40, bgPadRight: 40,
  }),
  // ── 装饰 ──────────────────────────────────────────────────
  preset("Riso", {
    fontWeight: 800, bold: true, fontSize: 130, textCase: "upper", tracking: 0.06,
    fillColor: "#fffdf5",
    shadow: true, shadowX: 5, shadowY: 5, shadowBlur: 0, shadowColor: "#e03616", shadowOpacity: 90,
  }),
  preset("Scribble", {
    fontFamily: "Caveat", fontWeight: 700, bold: true, fontSize: 150, rotation: -4,
    shadow: true, shadowY: 4, shadowBlur: 12, shadowColor: "#000000", shadowOpacity: 40,
  }),
];

// ── What a new one looks like ────────────────────────────────────────────────
// One table for each kind, for the layers made here and the nodes made of them
// (doc/newNodes.js). Sizes are in 1/1920 of the width they are shown against.

/** A text, but for what it says and where it is. */
export const TEXT_LOOK = Object.freeze({
  fontFamily: "Plus Jakarta Sans",
  fontSize: 120,
  bold: false,
  fontWeight: 400,
  italic: false,
  underline: false,
  strikethrough: false,
  // Tracking is an em fraction (0.05 = 5% of font size); lineHeight is a
  // multiplier. Both match what drawLayers/frameRender already consume.
  tracking: 0,
  lineHeight: 1.2,
  textCase: "none",
  align: "center",
  fillEnabled: true,
  fillMode: "solid",
  fillColor: "#ffffff",
  fillOpacity: 100,
  gradientFrom: "#ffffff",
  gradientFromOpacity: 100,
  gradientTo: "#d2a05a",
  gradientToOpacity: 100,
  gradientAngle: GRADIENT_ANGLE,
  opacity: 100,
  strokeEnabled: false,
  strokeColor: "#000000",
  strokeWidth: 0,
  bgMode: "none",
  bgColor: "#000000",
  bgOpacity: 80,
  bgPadTop: 15,
  bgPadRight: 25,
  bgPadBottom: 15,
  bgPadLeft: 25,
  shadow: false,
  shadowX: 0,
  shadowY: 4,
  shadowBlur: 8,
  shadowColor: "#000000",
  shadowOpacity: 60,
  // Outer glow — zero-offset colored blur stacked `glowIntensity` times.
  glow: false,
  glowColor: "#ffd76a",
  glowBlur: 24,
  glowOpacity: 80,
  glowIntensity: 2,
  rotation: 0,
  preset: null,
});

/** A picture: a sticker, handwriting, a logo, a cut-out. */
export const PICTURE_LOOK = Object.freeze({
  // Its width, a fraction of what it is shown against: one added to a 4000px photo starts at
  // 4000 * scale wide, whatever its own picture's size.
  scale: 0.4,
  rotation: 0,
  opacity: 100,
  shadow: false,
  shadowX: 0,
  shadowY: 8,
  shadowBlur: 20,
  shadowColor: "#000000",
  shadowOpacity: 60,
  // Runtime outline — stacks on top of whatever was baked into the PNG.
  // 0 = no extra outline.
  outlineWidth: 0,
  outlineColor: "#ffffff",
  outlineOpacity: 100,
  // Outer glow — zero-offset colored blur stacked `glowIntensity` times.
  glow: false,
  glowColor: "#ffd76a",
  glowBlur: 24,
  glowOpacity: 80,
  glowIntensity: 2,
});

/** A wash: what normalizeScrim makes of one that says nothing. */
export const WASH_LOOK = Object.freeze(normalizeScrim({}));

export function createDefaultLayer(overrides = {}) {
  return {
    id: newTextId(),
    type: "text",
    text: "New Text",
    x: 0.5,
    y: 0.5,
    ...TEXT_LOOK,
    // Depth occlusion: 1.0 = always in front (no occlusion); lower = sits deeper
    // in the scene. Pixels with depth > zPosition occlude the text.
    zPosition: 1.0,
    ...overrides,
  };
}

// A text layer's look, without what it says, where it sits or how deep in the
// scene: what is remembered from the text the user last styled and given to
// the next one put on the photo (text/textStyleMemory.js). Sizes are in the display basis the
// panel edits in, so a remembered size looks the same on the next photo.
export const TEXT_STYLE_KEYS = [
  "fontFamily", "fontSize", "fontWeight", "bold", "italic", "underline", "strikethrough",
  "tracking", "lineHeight", "textCase", "align",
  "fillEnabled", "fillMode", "fillColor", "fillOpacity",
  "gradientFrom", "gradientFromOpacity", "gradientTo", "gradientToOpacity", "gradientAngle",
  "opacity",
  "strokeEnabled", "strokeMode", "strokeColor", "strokeWidth",
  "strokeGradFrom", "strokeGradFromOpacity", "strokeGradTo", "strokeGradToOpacity", "strokeGradAngle",
  "bgMode", "bgColor", "bgOpacity",
  "bgGradFrom", "bgGradFromOpacity", "bgGradTo", "bgGradToOpacity", "bgGradAngle",
  "bgPadTop", "bgPadRight", "bgPadBottom", "bgPadLeft", "bgRadius",
  "shadow", "shadowX", "shadowY", "shadowBlur", "shadowColor", "shadowOpacity",
  "glow", "glowColor", "glowBlur", "glowOpacity", "glowIntensity",
];

// A colour the picker made of one it could not read, "#nannannan" (until 2026-12-21): not a
// colour, and a look with it would go on to every new text.
const isBrokenHex = (value) => /^#.*nan/i.test(value);

const isStyleValue = (value) => (typeof value === "string" && value.length <= 200 && !isBrokenHex(value))
  || (typeof value === "number" && Number.isFinite(value))
  || typeof value === "boolean";

// Only the style keys, and only plain values: also the check on a stored style.
export function pickTextStyle(layer) {
  const style = {};
  if (!layer || typeof layer !== "object") return style;
  for (const key of TEXT_STYLE_KEYS) {
    if (isStyleValue(layer[key])) style[key] = layer[key];
  }
  if (style.fontSize !== undefined && !(style.fontSize > 0)) delete style.fontSize;
  return style;
}

// Sticker layer — image overlay sourced from the sticker library. Shares
// position / rotation / opacity / shadow / depth with text layers; everything
// font-related is N/A.
export function createStickerLayer({ stickerPath, naturalWidth, naturalHeight, sourceLabel }, overrides = {}) {
  return {
    id: newPictureId(),
    type: "sticker",
    stickerPath,
    naturalWidth: naturalWidth || 0,
    naturalHeight: naturalHeight || 0,
    sourceLabel: sourceLabel || null,
    x: 0.5,
    y: 0.5,
    ...PICTURE_LOOK,
    zPosition: 1.0,
    ...overrides,
  };
}

// Color wash over the photo (the "蒙层"). It deliberately has no x/y/size
// transform: the photo content rect is resolved by the preview/export
// pipeline, so crop and canvas margins cannot make the overlay drift. Where it
// paints is instead described by `edge` + `coverage` (fraction of the photo
// measured from that edge; 1 = the whole photo), so ONE layer type serves both
// the user's own overlays and the edge scrim a frame preset ships with. Because
// it is a normal stack item, users can add several and interleave them with
// text/sticker layers.
//
// `overrides` may also be a template scrim in the legacy edge shape
// ({ edge, from, to, height } with rgba strings) — normalizeScrim converts it.
// It has its own fields and no others: whose it is, the photo's or the frame's, is
// where its node is in the document.
export function createOverlayLayer(overrides = {}) {
  const { id, type, sourceLabel, ...scrim } = overrides || {};
  const normalized = normalizeScrim(scrim);
  return {
    id: id || newWashId(),
    type: type || "overlay",
    sourceLabel: sourceLabel || "Overlay",
    mode: normalized.mode,
    color: normalized.color,
    opacity: normalized.opacity,
    gradient: normalized.gradient,
    edge: normalized.edge,
    coverage: normalized.coverage,
  };
}

export function isStickerLayer(layer) {
  return layer && layer.type === "sticker";
}

export function getBgPadding(layer) {
  const top = layer.bgPadTop ?? layer.bgPadV ?? 15;
  const bottom = layer.bgPadBottom ?? layer.bgPadV ?? 15;
  const left = layer.bgPadLeft ?? layer.bgPadH ?? 25;
  const right = layer.bgPadRight ?? layer.bgPadH ?? 25;
  return { top, right, bottom, left };
}

/** Whether a text's letters are filled: unless its fill is turned off (`fillEnabled`), which
 *  leaves them hollow and keeps the colour or the gradient for when it is on again. The
 *  colour "transparent" is a fill turned off too: the Ghost preset's until 2026-12-21, in
 *  edits and remembered looks from before. */
export function hasFill(layer) {
  return layer.fillEnabled !== false && (layer.fillMode === "gradient" || layer.fillColor !== "transparent");
}

/** A text's stored look (the one remembered for a new text, a saved template's) as looks are
 *  kept now: a fill of the colour "transparent" is one turned off, its colour white. Under a
 *  gradient that colour was never seen: white there too, for when the fill is made solid. */
export function withStoredFill(look) {
  if (look.fillColor !== "transparent") return look;
  return { ...look, fillColor: "#ffffff", ...(look.fillMode === "gradient" ? null : { fillEnabled: false }) };
}

/** A text as its fill is drawn: a clear one where it is turned off. What draws a text reads
 *  its fill of this. */
export function withDrawnFill(layer) {
  return hasFill(layer) ? layer : { ...layer, fillMode: "solid", fillColor: "transparent" };
}

/** What turns a text's fill off, or on with what it had: white where that is no colour. */
export function toggledFill(layer) {
  if (hasFill(layer)) return { fillEnabled: false };
  return { fillEnabled: true, ...(layer.fillColor === "transparent" ? { fillColor: "#ffffff" } : null) };
}

/** What turns a text's stroke off, or on: at 2 px, as Ghost's, where it is 0 (a new text's),
 *  which would show nothing. */
export function toggledStroke(layer) {
  if (layer.strokeEnabled) return { strokeEnabled: false };
  return { strokeEnabled: true, ...(layer.strokeWidth > 0 ? null : { strokeWidth: 2 }) };
}
