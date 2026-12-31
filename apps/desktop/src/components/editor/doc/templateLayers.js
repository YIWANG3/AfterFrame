// What is on a document's artboard in the words a frame template of the user's is stored in:
// an array of layers, each at a fraction of the turned photo (S2), its sizes in 1/1920 of that
// photo's width. Files on the user's disk have templates in them, so they are saved in no other
// (userTemplate.js, which alone reads this). resolveInstance.js makes a stored one's nodes.
//
// Each says all it is drawn with: a stored node with the words, the camera's logo and the
// colours it has on its photo.

import { aspectWords } from "../../../../shared/aspectRatios.mjs";
import { isShape, isWash } from "../../../../shared/editDocument.mjs";
import { affine, legacyFromGeometry, makeFrames } from "../../../../shared/editGeometry.mjs";
import { scaledSizes } from "../layerSizeFields";
import { isLayer } from "./boardLayers";
import { backgroundMode } from "./canvasCommands";
import { placeOfAnchor, placeOfContent, turnedWidth } from "./newNodes";
import { fadedBy, groupsAround, shownLeaves } from "./nodeTree";
import { lookOfPicture } from "../render/editedPicture";
import { drawnPath, handwritingOf, logoRefOfPicture } from "./pictures";
import { isWholeCrop } from "./slices";

// ── A node ───────────────────────────────────────────────────────────────────

function pictureFields({ source, pixels, tint, generation }, blobs) {
  const picture = { stickerPath: drawnPath({ source, pixels }, blobs) };
  if (generation) picture.handwriting = handwritingOf({ generation, tint });
  const logoRef = logoRefOfPicture({ source, tint });
  if (logoRef) picture.logoRef = logoRef;
  return picture;
}

// How a picture that was put in is cropped, and its corners. Its LUT is in no template, as an
// element's could not be taken off: `isGraded` says that it has one.
function editsOf(picture) {
  const { geometry = null, radius = 0, lut = null } = lookOfPicture(picture) ?? {};
  return { ...(geometry && { geometry }), ...(radius > 0 && { style: { radius } }), ...(lut && { isGraded: true }) };
}

// All but where it is and its sizes.
function layerFields({ type, name, visible: _visible, locked: _locked, blend: _blend, ...rest }, blobs) {
  if (isShape({ type, shape: rest.shape })) return { ...rest, type, ...(name == null ? null : { sourceLabel: name }) };
  if (type === "shape") {
    const { shape: _shape, rotation: _rotation, ...wash } = rest;
    return { ...wash, type: "overlay", sourceLabel: name };
  }
  if (type === "image") {
    const {
      source, sourceVersions: _versions, geometry: _geometry, fit: _fit, process: _process, adjustments: _adjustments,
      masks: _masks, style: _photoStyle, tint, matte: _matte, generation, pixels, natural, autoColor: _auto, ...style
    } = rest;
    return {
      ...style,
      type: "sticker",
      sourceLabel: name,
      naturalWidth: natural?.w ?? 0,
      naturalHeight: natural?.h ?? 0,
      ...pictureFields({ source, pixels, tint, generation }, blobs),
      ...editsOf(rest),
    };
  }
  const { bind, autoColor: _auto, ...style } = rest;
  const layer = { ...style, type: "text", ...(name == null ? null : { sourceLabel: name }) };
  if (!bind) return layer;
  const { from: _from, resolved: _resolved, ...tokenSource } = bind;
  return { ...layer, tokenSource };
}

// An element the template has on the photo.
function onPhoto({ anchor, occlusion: _occlusion, ...node }, frames, blobs) {
  const fields = layerFields(node, blobs);
  if (isWash(node)) return fields;
  const layer = { ...fields, ...placeOfAnchor(anchor, frames), zPosition: 1 };
  const k = 1 / turnedWidth(frames);
  return k === 1 ? layer : { ...layer, ...scaledSizes(layer, k) };
}

// What is on the artboard around it.
function onBoard({ place: _place, children: _children, ...stored }, frames, layout, blobs) {
  const { width: _width, height: _height, ...others } = stored;
  const node = isShape(stored) ? stored : others; // a picture's is its scale here
  const { s2, s3 } = frames;
  const { matrix } = layout.boxes[node.id];
  const { box } = layout.photo;
  const R = Math.min(s3.w, s3.h);
  const [x, y] = affine.apply(matrix, [0.5, 0.5]);
  const layer = { ...layerFields(node, blobs), ...placeOfContent([(x - box.x) * R, (y - box.y) * R], frames), zPosition: 1 };
  const k = 1 / (s2.w / R);
  const [a, , , b] = matrix;
  return { ...layer, ...scaledSizes(layer, k), ...(node.type === "image" ? { scale: Math.hypot(a, b) * k } : null) };
}

/**
 * A node of the artboard's, or a template's element, as such a layer.
 * @param {object} frames  makeFrames() of the photo, at any size
 * @param {object} layout  resolveArtboard's. It may have `colors`: { [nodeId]: what else the node is
 *   shown with }, of its colours (and the `src` of a picture in them)
 */
export function layerOfNode({ element: _element, src: ownSrc, ...stored }, frames, layout, blobs) {
  const text = layout.texts[stored.id];
  const logo = layout.logos[stored.id];
  const { src = logo?.src ?? ownSrc, ...colors } = layout.colors?.[stored.id] ?? {};
  const node = {
    ...stored,
    ...(text === undefined ? null : { text }),
    ...(logo ? { natural: logo.natural, height: logo.height } : null),
    ...colors,
  };
  const layer = node.place ? onBoard(node, frames, layout, blobs) : onPhoto(node, frames, blobs);
  return src ? { ...layer, stickerPath: src } : layer;
}

// ── The artboard ─────────────────────────────────────────────────────────────

/**
 * What a template saved of a document has (frameUserTemplates.templateFromLayers).
 * @param {object} doc  with one photo on its artboard, texts, pictures and shapes beside it, and
 *   template instances. What is attached to the photo is the photo's, and in no template
 * @param {object} options
 *   s1: the photo's size { w, h }
 *   layout: resolveArtboard's
 *   blobs: { get(key) }, for the pixels a picture has (pictures.drawnPath)
 * @returns {{ canvas, normalizedCrop, layers }}
 *   canvas: the margins, the background, the ratio, the photo's style and the camera around it
 *   normalizedCrop: the crop by its corner, null when it is all of the photo
 *   layers: in the order they are drawn, what a template has on the photo first. What is hidden,
 *     and a logo this photo's camera has none of, is not in them
 */
export function templateLayersOf(doc, { s1, layout, blobs }) {
  const [board] = doc.artboards;
  const photo = board.children.find((node) => node.id === board.driver);
  const { geometry, style } = photo;
  const frames = makeFrames(geometry, { s1 });
  const others = shownLeaves(board.children).filter((node) => node !== photo);
  for (const node of others) {
    if (node.type !== "instance" && !isLayer(node)) throw new RangeError(`A template can have nothing like ${node.id}`);
  }
  const { size: { pad, aspect }, fill } = board;
  return {
    canvas: {
      pad: { ...pad },
      bg: backgroundOf(fill),
      aspect: aspectWords(aspect),
      photo: style,
      mockup: others.map(({ params }) => params?.mockup).findLast(Boolean) ?? null,
    },
    normalizedCrop: isWholeCrop(geometry.crop) ? null : legacyFromGeometry(geometry).normalizedCrop,
    layers: layersOf(others, frames, layout, blobs).map((layer) => outOfGroups(doc, layer)),
  };
}

function layersOf(nodes, frames, layout, blobs) {
  const ofPhoto = [];
  const ofBoard = [];
  for (const node of nodes) {
    if (node.type === "instance") {
      for (const part of layout.resolved[node.id]) {
        if (part.visible !== false) (part.place ? ofBoard : ofPhoto).push(layerOfNode(part, frames, layout, blobs));
      }
    } else if (layout.logos[node.id] !== null) {
      ofBoard.push(layerOfNode(node, frames, layout, blobs));
    }
  }
  return [...ofPhoto, ...ofBoard];
}

// A template has no groups: a layer in some is by itself, seen through as much as it is in them.
const outOfGroups = (doc, layer) => groupsAround(doc, layer.id).reduce((left, { opacity }) => fadedBy(left, opacity), layer);

// As frameCommands.fillOfBg reads it.
function backgroundOf(fill) {
  if (!fill) return null;
  const { kind: _kind, from: _from, mode: _mode, ...rest } = fill;
  return { ...rest, mode: backgroundMode(fill) };
}
