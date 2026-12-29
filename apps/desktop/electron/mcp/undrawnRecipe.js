// What of an agent's recipe the save would leave out, or draw otherwise than it says, and not
// say so: found here, for it to be refused (givenRecipe.js). It is all sound, as a document
// may have what this app has no use for. A recipe of the app's own has none of it. What the
// page alone can tell, a colour and a camera, src/agent/checkDocument.js has.

const { BUILTIN_FRAME_FORMAT, USER_FRAME_FORMAT, isAddedPicture, isLine, isShape, isWash, walkNodes } = require("../../shared/editDocument.mjs");
const { PHOTO_ID } = require("../../shared/editRecipe.mjs");
const { FILL, NESTED } = require("./recipeWords");

const WHERE = "a layer is put there by its anchor on the photo, by its place on the artboard";
const SOURCE = "a picture is its source: { kind: \"file\", path }";
// By the names edit_asset's `layers` and the app itself have for them.
const OTHER_NAMES = {
  content: "the words are its text", size: "the size of a text is its fontSize, of a picture its scale on the photo, its width or height on the artboard",
  color: "the colour of a text is its fillColor", font: "the font is its fontFamily", x: WHERE, y: WHERE,
  path: SOURCE, src: SOURCE, stickerPath: SOURCE,
  outline: "the outline of a text is strokeEnabled, strokeColor and strokeWidth",
};
// Here they are true or false, with what they look like in fields of their own.
const SWITCHES = {
  glow: "a glow is glow: true, with glowColor, glowBlur and glowOpacity",
  shadow: "a shadow is shadow: true, with shadowColor, shadowX, shadowY, shadowBlur and shadowOpacity",
};
const LOGOS = ["brand-logo", "personal-logo"];
const LUT_OF = "a LUT is of the photo or of a picture added to it";
// Where all is that is on the photo, in a group too: the photo is the first on the artboard.
const ON_PHOTO = "artboards[0].children[0].children";
// All a group has. Where it is, how large and how it looks is what is in it.
const OF_A_GROUP = ["id", "type", "kind", "name", "visible", "locked", "opacity", "blend", "children"];

const isOf = (holder, key) => holder[key] !== undefined && holder[key] !== null;

// Of a layer, or of what a frame has otherwise of an element: { field, why }, or null.
function fieldUndrawn(holder, { isWash = false } = {}) {
  const other = Object.keys(OTHER_NAMES).find((key) => isOf(holder, key) && !(isWash && key === "color"));
  if (other) return { field: other, why: OTHER_NAMES[other] };
  const parted = Object.keys(SWITCHES).find((key) => isOf(holder, key) && typeof holder[key] === "object");
  if (parted) return { field: parted, why: SWITCHES[parted] };
  const faint = Object.keys(holder).find((key) => /opacity$/i.test(key) && isOf(holder, key) && !isPercent(holder[key]));
  if (faint) return { field: faint, why: `an opacity is a number from 0 to 100, and this is ${JSON.stringify(holder[faint])}` };
  const camera = holder.source?.kind === "brand-logo" && ["id", "brand"].find((key) => isOf(holder.source.logoRef ?? {}, key));
  if (camera) return { field: `source.logoRef.${camera}`, why: "a brand-logo is the logo of the camera that took the photo, and no other can be named" };
  const [field, from] = isOf(holder, "bind") ? ["bind.from", holder.bind.from] : ["source.bind", holder.source?.bind];
  return (from ?? "driver") === "driver" || from === PHOTO_ID ? null : { field, why: "what is read of the photo is read of \"driver\", or of the photo by its id" };
}

// Between 0 and 1 it is a fraction, as edit_asset's `layers` have them.
const isPercent = (value) => typeof value === "number" && (value === 0 || value >= 1) && value <= 100;

// The photo has one LUT, over all of it, and so has a picture added to it: a logo and
// handwriting have none.
function lutUndrawn(node) {
  const isPhoto = node.id === PHOTO_ID;
  const mayHave = isPhoto || isAddedPicture(node);
  const extra = node.adjustments.findIndex((item, i) => !mayHave || i > 0 || item.mask);
  if (extra < 0) return null;
  return {
    field: `adjustments[${extra}]`,
    why: mayHave ? `a ${isPhoto ? "photo" : "picture"} has one LUT, over all of it` : `${LUT_OF}: a logo and handwriting have none`,
  };
}

// A logo on the photo is drawn of its pixels alone: only on the artboard is one found for it.
// On the photo a picture's width and height are not looked at, and one that says no size has none.
function pictureUndrawn(node, isOnPhoto) {
  const lut = lutUndrawn(node);
  if (lut) return lut;
  if (node.id === PHOTO_ID) {
    if (node.visible && node.opacity === 100) return null;
    return { field: node.visible ? "opacity" : "visible", why: "the photo itself is always there, and drawn full" };
  }
  if (node.children?.length) return { field: "children", why: NESTED };
  if (isOnPhoto && LOGOS.includes(node.source.kind) && !node.pixels) return { field: "pixels", why: "a logo on the photo is drawn of its pixels" };
  const sizes = isOnPhoto ? [node.scale] : [node.width, node.scale, node.height];
  return sizes.some((size) => size > 0) ? null
    : { field: null, why: "a picture has a size: its scale on the photo, its width or height on the artboard" };
}

// A shape is as large as it says, and of one that says nothing there is none.
function shapeUndrawn(node) {
  const missing = (isLine(node) ? ["width"] : ["width", "height"]).find((field) => !(node[field] > 0));
  return missing ? { field: missing, why: "a shape has a width and a height, in the unit of the sizes, and a line a width, its length" } : null;
}

// Another thing it is given it would be drawn without, and one with nothing in it is nothing
// that is drawn.
function groupUndrawn(group) {
  const other = Object.keys(group).find((key) => isOf(group, key) && !OF_A_GROUP.includes(key));
  if (other) return { field: other, why: "a group has an opacity and may be hidden, and nothing else of its own: all else is said of each layer in it" };
  return group.children.length ? null : { field: "children", why: "a group has a layer in it, or there is no group" };
}

// The elements of a frame's template: { [key]: whether it is a wash } (resolveInstance.js).
function elementsOf({ format, def } = {}) {
  if (format === BUILTIN_FRAME_FORMAT) return Object.fromEntries([...(def.canvas?.scrim ? [["scrim", true]] : []), ...(def.elements ?? []).map(({ key }) => [key, false])]);
  return format === USER_FRAME_FORMAT ? Object.fromEntries((def.layers ?? []).map(({ type }, i) => [`l${i}`, type === "overlay"])) : {};
}

function overrideUndrawn({ overrides }, component) {
  const elements = elementsOf(component);
  for (const [key, override] of Object.entries(overrides)) {
    const field = `overrides["${key}"]`;
    if (!Object.hasOwn(elements, key)) return { field, why: `the frame has no such element: it has ${Object.keys(elements).join(", ") || "none"}` };
    const undrawn = override && (override.adjustments?.length ? { field: "adjustments", why: `${LUT_OF}: nothing in a frame has one` }
      : fieldUndrawn(override, { isWash: elements[key] }));
    if (undrawn) return { field: `${field}.${undrawn.field}`, why: undrawn.why };
  }
  return null;
}

// Left as it was in a layer that was taken to the other side, the save goes by the side and the
// editor in some places by the field: it can't open such a layer on the photo, nor move one
// beside it.
function placeUndrawn(node, isOnPhoto) {
  const field = isOnPhoto ? "place" : "anchor";
  return isOf(node, field) ? { field, why: `${WHERE}, and by no other` } : null;
}

/**
 * The first thing of a recipe's document that would not be drawn as it says.
 * @param {object} doc  as it is read: sound, all it leaves out filled in
 * @param {object} raw  the same as it was given: of a text without words that is not to be seen in `doc`
 * @returns {{ at, why } | null}
 */
function undrawnIn(doc, raw) {
  let found = null;
  const at = (path, undrawn) => { if (undrawn) found ??= { at: undrawn.field ? `${path}.${undrawn.field}` : path, why: undrawn.why }; };
  const [{ fill }] = doc.artboards;
  if (fill?.kind === "gradient" && !isOf(fill, "gradient")) at("artboards[0]", { field: "fill.gradient", why: FILL });
  const wordless = new Set();
  walkNodes(raw, (node, { path }) => { if (node.type === "text" && !isOf(node, "text") && !isOf(node, "bind")) wordless.add(path); });
  walkNodes(doc, (node, { path }) => {
    const isOnPhoto = path.startsWith(ON_PHOTO);
    if (node.type === "group") at(path, groupUndrawn(node));
    else at(path, placeUndrawn(node, isOnPhoto));
    at(path, fieldUndrawn(node, { isWash: isWash(node) }));
    if (wordless.has(path)) at(path, { field: "text", why: "a text has its words here" });
    if (node.type === "image") at(path, pictureUndrawn(node, isOnPhoto));
    if (isShape(node)) at(path, shapeUndrawn(node));
    if (node.type === "instance") at(path, overrideUndrawn(node, doc.components[node.component]));
  });
  return found;
}

module.exports = { undrawnIn };
