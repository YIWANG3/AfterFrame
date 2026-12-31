// What only the page can say of a recipe an agent gives edit_asset (electron/mcp/givenRecipe.js
// has checked the rest): whether its colours are any, which are read in more ways than one
// where they are drawn, and whether there is a picture of its camera; and once it is laid
// out, which of its layers nothing is seen of.

import { isShape, walkNodes } from "../../shared/editDocument.mjs";
import { PHOTO_ID } from "../../shared/editRecipe.mjs";
import { isOffBoard } from "../components/editor/doc/boardLayers";
import { frameOf } from "../components/editor/doc/frameCommands";
import { isShownIn } from "../components/editor/doc/nodeTree";
import { mockupById } from "../components/editor/mockups";

// Read by its six digits (canvasHelpers.hexToRgba): any other word is no colour there, and
// what is drawn is black, or nothing.
const isHex = (value) => value === "transparent" || /^#?[0-9a-f]{6}$/i.test(value);
// Read by the page, names and all.
const isCss = (value) => typeof value === "string" && (globalThis.CSS?.supports?.("color", value) ?? true);

const HEX_FIELDS = [
  "fillColor", "gradientFrom", "gradientTo", "strokeGradFrom", "strokeGradTo", "bgColor", "bgGradFrom", "bgGradTo",
  "shadowColor", "glowColor", "outlineColor", "innerBorderColor",
];

// The colours of a layer, of what a frame has otherwise of an element, of a photo's style or
// of a fill: [field, value, is it one]. What a wash or a fill has for its other mode is not
// drawn, and may be anything.
function colorsIn(holder) {
  const mode = holder.kind ?? holder.mode ?? "solid";
  return [
    ...HEX_FIELDS.map((field) => [field, holder[field], isHex]),
    ...(mode === "gradient" ? gradientColors(holder.gradient) : []),
    ...(mode === "solid" ? [["color", holder.color, isCss]] : []),
    ["strokeColor", holder.strokeColor, isCss],
    ["tint.color", holder.tint?.color, isCss],
  ].filter(([, value]) => value !== undefined && value !== null);
}

function gradientColors({ stops, from, to } = {}) {
  if (!Array.isArray(stops)) return [["gradient.from", from, isHex], ["gradient.to", to, isHex]];
  return stops.map((stop, i) => [`gradient.stops[${i}].color`, stop?.color, isHex]);
}

function strangeColor(doc) {
  const [{ fill }] = doc.artboards;
  const holders = fill ? [["artboards[0].fill", fill]] : [];
  walkNodes(doc, (node, { path }) => {
    holders.push([path, node]);
    if (node.style) holders.push([`${path}.style`, node.style]);
    for (const [key, override] of Object.entries(node.overrides ?? {})) if (override) holders.push([`${path}.overrides["${key}"]`, override]);
  });
  for (const [at, holder] of holders) {
    const strange = colorsIn(holder).find(([, value, isColor]) => !isColor(value));
    if (strange) return { at: `${at}.${strange[0]}`, value: strange[1] };
  }
  return null;
}

/** Throws for what of a document an agent gives can't be drawn as it says. */
export function checkDocument(doc) {
  const color = strangeColor(doc);
  if (color) throw new Error(`The recipe's ${color.at} is ${JSON.stringify(color.value)}, and a colour is #rrggbb. Nothing was saved.`);
  // Another would be drawn in its place (mockups.js resolveMockupSpec), as for "auto".
  const camera = frameOf(doc)?.params.mockup?.id;
  if (camera && camera !== "auto" && !mockupById(camera)) {
    throw new Error(`The recipe's frame is around the camera "${camera}", and there is no picture of that: get_editor_capabilities frame_cameras has those there are. Nothing was saved.`);
  }
}

/**
 * The texts, pictures and shapes of a document that are shown, as every group they are in is, and of
 * which nothing is seen. Not a logo that could not be read: the save counts those (missingLogos).
 * @param {object} layout  frameEnv.settle's
 * @returns {Array<{ id, why }>}  why: "empty", no words on this photo; "noLogo", its camera's,
 *   which has none; "outside", nowhere on the picture. electron/mcp/tools/render.js has the
 *   words for each
 */
export function unseenIn(doc, layout) {
  const unseen = [];
  walkNodes(doc, (node) => {
    const { id, type, text } = node;
    if (id === PHOTO_ID || !(type === "text" || type === "image" || isShape(node)) || !isShownIn(doc, id)) return;
    const why = type === "text" && !(layout.texts[id] ?? text).trim() ? "empty"
      : layout.logos[id] === null ? (Object.hasOwn(layout.wantedLogos ?? {}, id) ? null : "noLogo")
        : isOffBoard(layout, id) ? "outside" : null;
    if (why) unseen.push({ id, why });
  });
  return unseen;
}
