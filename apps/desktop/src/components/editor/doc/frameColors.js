// The colours the app gives what is in a frame by itself, for it to read on what is
// behind it. They are made with every layout and are in no document: on another
// background, and back on the first, a thing is as if it had never been elsewhere.
//
// They start from the colour the template, or the node, has. One the user chose stays,
// and a text of their own says whether its colour is the app's to give (`autoColor`). A
// camera's logo says it only where it is not: false, of one that was on the photo (sides.js)
// or was a template's in a colour of its own (keepColors, frameCommands.detachElement).

import { BUILTIN_FRAME_FORMAT, valueEquals, walkNodes } from "../../../../shared/editDocument.mjs";
import { affine } from "../../../../shared/editGeometry.mjs";
import { backgroundLightness, readableLogoColor, readableTextColor } from "../logoPlacement";
import { isLogoLost, logoImage, logoNeed } from "./bindings";
import { setNodeFields } from "./commands";
import { resolveArtboard } from "./layout";
import { isShownIn, placeIn } from "./nodeTree";
import { logoRefOfPicture } from "./pictures";
import { isOverPhoto } from "./resolveInstance";

/**
 * A layout with the colours in it.
 *
 * What a built-in template has in a margin goes by the background, also where it was
 * moved onto the photo. Everything else does where its middle is off the photo: on it,
 * a colour was picked for the photo. Text that is over the photo's pixels
 * (resolveInstance) is black or white by them already; off the photo it goes by a
 * background that is not made from it.
 * @param {object} doc, layout, env  resolveArtboard's, and of `env`
 *   marginLight({ x, y, w, h }, { fill, layout }) → 0..1 | null: how light a background made from the photo is there;
 *     a box turned about its middle is given as it is before that. Null leaves what is there as it is
 *   logoImage: a logo in another colour is another picture, and the logo is as it was until that is there. Where that
 *     can't be had (logoError) it stays so, which does not read there, and is one of `lostLogos`
 * @returns {object} the layout: in `resolved` what a template draws with its colours, the very nodes where there are
 *   none to give, and
 *   colors: { [nodeId]: { fillColor, shadowColor } | { tint, src } } of the stored nodes
 */
export function withColors(doc, layout, env) {
  const colors = {};
  const lost = []; // the logos that can't be had in their colour
  if (!layout.photo) return { ...layout, colors };
  const [{ fill }] = doc.artboards;
  const { photo: { box: photo }, derivedFill } = layout;
  const flat = derivedFill ? null : lightOfFlat(fill);

  function lightBehind(id, { alsoOnPhoto = false } = {}) {
    const box = boxBeforeTurning(layout.boxes[id]);
    if (!box || (isOn(photo, box) && !alsoOnPhoto)) return null;
    return derivedFill ? env.marginLight?.(box, { fill, layout }) ?? null : flat;
  }

  function logoColors(node, light) {
    if (light === null) return null;
    const ref = logoRefOfPicture(node);
    const color = readableLogoColor(ref.color, light);
    if (!color) return null;
    const sid = sidOf(node.source.bind);
    const need = logoNeed({ ...ref, color }, env, sid);
    const image = logoImage(need, env);
    if (!image && isLogoLost(need, env, sid) && isShownIn(doc, node.id)) lost.push(node.id);
    return image ? { tint: { color }, src: image.src } : null;
  }
  const sidOf = (from) => layout.sids[(from ?? "driver") === "driver" ? layout.driver : from];

  function ofPart(part, override, template) {
    const inMargin = { alsoOnPhoto: !!template && !!part.place };
    if (isCameraLogo(part)) return override?.tint ? null : logoColors(part, lightBehind(part.id, inMargin));
    if (part.type !== "text" || override?.fillColor != null || override?.autoColor === false) return null;
    if (template && derivedFill && isOverPhoto(template, derivedFill)) return null;
    return textColors(part, lightBehind(part.id, inMargin), override);
  }

  function ofOwn(node) {
    if (!node.place) return null; // attached to a photo
    if (isCameraLogo(node)) return node.autoColor === false || node.tint?.own ? null : logoColors(node, lightBehind(node.id));
    return node.type === "text" && node.autoColor ? textColors(node, lightBehind(node.id)) : null;
  }

  const resolved = {};
  walkNodes(doc, (node) => {
    const parts = Object.hasOwn(layout.resolved, node.id) ? layout.resolved[node.id] : null;
    if (parts) {
      const { format, def } = doc.components[node.component] ?? {};
      const template = format === BUILTIN_FRAME_FORMAT ? def : null;
      const colored = parts.map((part) => {
        const override = Object.hasOwn(node.overrides, part.element) ? node.overrides[part.element] : null;
        const given = ofPart(part, override, template);
        return given ? { ...part, ...given } : part;
      });
      resolved[node.id] = colored.some((part, i) => part !== parts[i]) ? colored : parts;
      return;
    }
    const given = ofOwn(node);
    if (given) colors[node.id] = given;
  });
  // One that has a picture in its colour is there, whatever became of the one it is stored in.
  const before = layout.lostLogos.filter((id) => !colors[id]?.src && !lost.includes(id));
  return { ...layout, resolved, colors, lostLogos: lost.length || before.length < layout.lostLogos.length ? [...before, ...lost] : layout.lostLogos };
}

/**
 * A document in which elements of a template were made nodes of the user's own, each in the
 * colours it was seen in. A template has what the app gives by rules of its own (withColors:
 * a line in a margin moved onto the photo, a colour the user chose), and a node of the user's
 * by theirs. Where the two come to the same, on this background, the app goes on giving it,
 * on another one too; where they do not, the colour it was seen in is the node's from here on.
 * @param {object} doc  with the nodes in it
 * @param {Map<string, string>} made  the ids of the elements ("frame/model") and of what each became
 * @param {object} seen  withColors' of the document before that, with `env`
 * @param {object} env  what `doc` is laid out with
 */
export function keepColors(doc, made, seen, env) {
  const { colors } = withColors(doc, resolveArtboard(doc, env), env);
  const shown = new Map(Object.values(seen.resolved).flat().map((part) => [part.id, part]));
  let out = doc;
  for (const [elementId, id] of made) {
    const { node } = placeIn(doc, id);
    const was = colorsOf(shown.get(elementId));
    if (!valueEquals(was, colorsOf({ ...node, ...colors[id] }))) out = setNodeFields(out, id, { ...was, autoColor: false });
  }
  return out;
}

// The fields the app gives a colour in.
function colorsOf({ type, fillColor, shadowColor, tint }) {
  if (type === "text") return { fillColor, shadowColor };
  return type === "image" ? { tint } : {};
}

function textColors({ fillColor, shadow }, light, override) {
  // No colour to read by: a fill that is off (textState's hasFill), and stays so.
  if (fillColor === "transparent") return null;
  const color = light === null ? null : readableTextColor(inWords(fillColor), light);
  if (!color) return null;
  // Its shadow is for it to stand out from what is behind it.
  const isShadowGiven = shadow && override?.shadowColor == null;
  return { fillColor: color, ...(isShadowGiven ? { shadowColor: light < 0.55 ? "#000000" : "#ffffff" } : null) };
}

const isCameraLogo = ({ type, source }) => type === "image" && source?.kind === "brand-logo";

// No background is a white one (composeArtboard).
function lightOfFlat(fill) {
  if (fill?.kind !== "gradient" || !fill.gradient) return backgroundLightness({ color: inWords(fill?.color) });
  const { from, to, stops } = fill.gradient;
  const colors = Array.isArray(stops) && stops.length ? stops.map((stop) => stop?.color) : [from, to];
  return backgroundLightness({ kind: "gradient", gradient: { stops: colors.map((color) => ({ color: inWords(color) })) } });
}

// A document may have anything for a colour (a logo's tint is checked).
const inWords = (color) => (typeof color === "string" ? color : null);

function boxBeforeTurning(box) {
  if (!box) return null;
  const [x, y] = affine.apply(box.matrix, [0.5, 0.5]);
  const [a, c, , b, d] = box.matrix;
  const w = Math.hypot(a, b);
  const h = Math.hypot(c, d);
  return { x: x - w / 2, y: y - h / 2, w, h };
}

const isOn = (photo, { x, y, w, h }) => isWithin(x + w / 2, photo.x, photo.w) && isWithin(y + h / 2, photo.y, photo.h);
const isWithin = (at, from, length) => at >= from && at <= from + length;
