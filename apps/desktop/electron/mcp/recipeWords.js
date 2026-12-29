// What is wrong with a recipe an agent gives, in words it can put it right by. The codes are
// shared/editDocument.mjs's (validateDoc, normalizeDoc) and shared/editRecipe.mjs's, made for
// the app's own documents: few of them say what should have been there.

const { BIND_EXIF_FIELDS, BIND_TOKENS, MAX_GLOWS, SHAPE_CORNERS, SHAPE_KINDS } = require("../../shared/editDocument.mjs");

const WHAT_ONE_IS = "a recipe is get_edit_recipe's `recipe`, or the `doc` in it alone";
const PHOTO = "the artboard hugs one photo, its driver, whose source is { kind: \"source\", sid }";
const VERSIONS = "the photo's sourceVersions are the pictures made of it, each once and as it was read; s1, the photo itself, is none of them";
const SHAPES = SHAPE_KINDS.filter((kind) => kind !== "wash").map((kind) => `"${kind}"`).join(", ");
const LAYER = `a layer is a text, an image (a sticker is one), a shape (its shape one of ${SHAPES}) or a group of them; on the photo, a wash too`;
const NESTED = "only the photo and a group have layers in them";
const GROUP = "a group's kind is \"group\": it is as large as what is in it, and cuts nothing off";
const PICTURE = "a picture is { kind: \"file\", path } or { kind: \"asset\", sha1, ext }";
const TEMPLATE = "a frame, its slots and its template stay as they were read: what is changed of an element is in the frame's overrides";
const NAMED = "an adjustment or a mask has an id of its own, and v: 1";
const DEPTH = "only a layer on the photo can be behind its subject; of a group each layer in it can, not the group: occlusion is null or { mask, z }, the id of one of the photo's masks, and from 0, the farthest, to 1, before everything";
const RATIO = "a ratio is \"W:H\", or null for the photo's own shape";
const SLICES = "how the picture is split stays as it was read, or is null";
const LATER = "a later version of AfterFrame made it";
const NOT_HERE = "AfterFrame doesn't draw this";
const FILL = "a fill is null, { kind: \"solid\", color } or { kind: \"gradient\", gradient: { angle, stops: [{ pos, color }, …] } }; one made from the photo stays as it was read";

const WORDS = {
  kind: WHAT_ONE_IS,
  schema: WHAT_ONE_IS,
  "not-a-document": WHAT_ONE_IS,
  version: "a recipe's document is of version 2",
  "bad-value": "it is not what get_edit_recipe gave",
  "newer-recipe": LATER,
  "newer-version": LATER,
  "newer-adjustment": LATER,
  "newer-process": LATER,
  "newer-mask": LATER,

  // Values of the wrong sort.
  "bad-number": "it is a number, and no larger than can be drawn",
  "not-a-string": "it is a text",
  "not-a-boolean": "it is true or false",
  "not-an-object": "it is an object",
  "not-a-list": "it is a list",
  "font-weight": "it is a number from 100 to 900, or a word CSS has for one",
  "too-deep": "it is nested too deep",
  "shape-corners": `it is a whole number from ${SHAPE_CORNERS[0]} to ${SHAPE_CORNERS[1]}`,

  // The photo, and the artboard around it.
  sources: "it is of one photo: its source s1, and beside that each picture made of it that the photo has in its sourceVersions, and no other",
  source: PHOTO,
  "source-version": VERSIONS,
  via: VERSIONS,
  photo: PHOTO,
  driver: PHOTO,
  "driver-order": "the photo is the first of the artboard's children: everything else is over it",
  "driver-fit": "the photo's fit is \"crop\"",
  "driver-rotation": "the photo is turned by its geometry, not by a rotation",
  "hug-target": PHOTO,
  "artboard-count": "it has one artboard",
  "s1-aspect": "the source has the photo's width over its height, as it was read",
  geometry: "a geometry is { orient: { q: 0 to 3, flop }, angle, crop: { cx, cy, w, h }, overflow }, the crop's in parts of the turned photo",
  "crop-fits": "the crop leaves the turned photo: make it smaller or move it, or let it with overflow: true",
  warp: NOT_HERE,
  pad: "the margins are { top, right, bottom, left }, in parts of the photo's short edge, and leave some of it",
  size: RATIO,
  "size-aspect": RATIO,
  "fixed-children": "the artboard's size.mode is \"hug\"",
  "fixed-locked": "the artboard's size.mode is \"hug\"",
  side: "innerBorderSides are of top, right, bottom and left, each once",
  "slices-aspect": SLICES,
  "slices-count": SLICES,
  "slices-legacy": SLICES,
  "slices-region": SLICES,

  // Its layers.
  "node-id": "a layer has an id, a text",
  "duplicate-id": "each layer has an id of its own",
  "unknown-node": LAYER,
  "bad-node": LAYER,
  "attached-type": LAYER,
  "unknown-group": GROUP,
  "clip-size": GROUP,
  layer: "over the photo are texts, images, shapes, groups of them (kind \"group\") and one frame; a frame is on the artboard itself and a wash on the photo itself, never in a group",
  "attached-children": `${NESTED}: leave children out, an empty list too`,
  children: NESTED,
  anchor: "a layer on the photo is at anchor: { u, v }, its middle, 0 to 1 across the photo and down it",
  place: "a layer on the artboard is at place: { h: { edge, d }, v: { edge, d }, of: \"parent\" }: how far it is, in parts of the photo's short edge, " +
    "from \"left\", \"center\" or \"right\", and from \"top\", \"center\" or \"bottom\"",
  blend: "a layer's blend is \"normal\"",
  occlusion: DEPTH,
  "mask-ref": DEPTH,
  "mask-z": DEPTH,
  "unknown-token": `a text is bound to { content } with ${BIND_TOKENS.map((token) => `{${token}}`).join(", ")} in it, or to { exif: { fields } } of ${BIND_EXIF_FIELDS.join(", ")}`,
  unsupported: NOT_HERE,

  // A frame.
  frame: "it has one frame, on the artboard",
  component: TEMPLATE,
  "unknown-format": TEMPLATE,
  "element-key": TEMPLATE,
  "slot-target": TEMPLATE,
  "slot-shared": TEMPLATE,
  "detached-key": TEMPLATE,
  "detached-duplicate": TEMPLATE,
  "detached-hidden": TEMPLATE,

  // What is done to a photo.
  "unimplemented-adjustment": "AfterFrame doesn't make this adjustment yet, only a LUT",
  "unknown-adjustment": "AfterFrame has no such adjustment, only a LUT",
  "adjustment-id": NAMED,
  "adjustment-v": NAMED,
  "mask-id": NAMED,
  "mask-v": NAMED,
  "unknown-mask": "the only mask is the photo's depth",
  "unimplemented-mask": "the only mask is the photo's depth",
  "no-executor": "this computer can't draw it",
  "mask-unavailable": "this computer can't work out how deep the photo is",

  // Its pictures.
  picture: PICTURE,
  "unknown-source": PICTURE,
  "camera-logo": "a brand-logo is the logo of the camera that took the photo; one of the user's is { kind: \"personal-logo\", key }",
  path: "a picture's path is an absolute one",
  asset: "a kept picture is named by the 40 hex digits of its sha1, and png, jpg or webp",
};

// Where a code of many values is of one there is more to say of.
const OTHERS = {
  "fill.kind": FILL, ".blend": WORDS.blend, ".opacity": "an opacity is a number from 0 to 100", "place.of": WORDS.place, "encode.format": "it is \"jpeg\", \"png\" or \"webp\"",
  ".glowIntensity": `it is how often the glow is drawn over itself, ${MAX_GLOWS} times at most`,
};

/** A code found at `at`, as an agent is told it. One without words of its own is of a part
 *  no agent has a reason to touch. */
function said(code, at = "") {
  const other = Object.keys(OTHERS).find((end) => at.endsWith(end));
  return `${OTHERS[other] ?? WORDS[code] ?? "it is not as get_edit_recipe gives it"} (${code})`;
}

/** The error for `at` of a recipe, or for all of it. */
const refused = (at, why) => new Error(`recipe${at ? `.${at}` : ""}: ${why}`);

module.exports = { FILL, NESTED, said, refused };
