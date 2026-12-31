// Where everything on an artboard is (docs/edit-document.md, 4.7): its size, the
// photo's place on it, what its template draws on this photo, and every node's
// box. A pure function of the document and of what it is given beside it, and
// the same for the same photo at any size: only how big it is exported (`R3`,
// `pxPerR`) is of the photo's own pixels.
//
// Every length is in R. The artboard is the plane (0, 0) to (size.w, size.h).

import { aspectRatioOf } from "../../../../shared/aspectRatios.mjs";
import { DEFAULT_GEOMETRY, LEAST, isWash, walkNodes } from "../../../../shared/editDocument.mjs";
import { affine, makeFrames, placeBox, placeDriver, rasterize, stableHash } from "../../../../shared/editGeometry.mjs";
import { resolveCanvasPad } from "../imageMath";
import { mockupById, resolveMockupSpec } from "../mockups";
import { logoHeightFactor } from "../render/frameLogos";
import { mockupBodyPad, mockupLayout, mockupOutputScale } from "../render/mockupLayout";
import { isPersonalLogoRef, personalLogoKey } from "../render/personalLogos";
import { boundWords, exifOf, inFont, isLogoUnread, logoImage, logoNeed, naturalSize } from "./bindings";
import { boxAbout, boxOf, boxOfRect, nodeSize, placedCentre } from "./boxes";
import { isHandwriting, logoRefOfPicture } from "./pictures";
import { projectAttached } from "./projectLayers";
import { instanceNeeds, resolveInstance, wantedLogos } from "./resolveInstance";

export { resolveInstance };

const EDGES = ["top", "right", "bottom", "left"];
const NO_MARGINS = Object.freeze({ top: 0, right: 0, bottom: 0, left: 0 });

/** Is this background made from the photo? */
export const isSampledFill = (fill) => fill?.kind === "derived";

/** The camera's spec (canvas.mockup) that is drawn, as a layout has it settled; null
 *  without one, or where its instance is hidden. A frame is one instance, and the camera
 *  is its. */
export const cameraOf = (layout) => layout.camera ?? null;

/** The shape { w, h } of a picture that is neither a photo nor a logo (a sticker's): of
 *  the picture as decoded (env.pictureSize), and while there is none, the `natural` it
 *  was put there with, which is a hint (3.5). Handwriting's is its `natural` whatever is
 *  decoded: that is the size of its ink, which is what is drawn, and its source is the
 *  file the ink was cut out of. The layout's, the stage's and what is written back of a
 *  size go by it. */
export const pictureShapeOf = (node, env) => (isHandwriting(node) ? null : env?.pictureSize?.(node.source)) ?? node.natural;

// A shape of no size is a square.
const soundSize = (size) => (size?.w >= LEAST && size.h >= LEAST ? { w: size.w, h: size.h } : { w: 1, h: 1 });
const ratioOf = ({ w, h }) => w / h;

/** How wide to its height a picture is seen that is itself of the shape `size` { w, h }: as
 *  its node has it turned and cropped. */
export const seenAspect = (node, size) => ratioOf(makeFrames(node.geometry ?? DEFAULT_GEOMETRY, { s1: soundSize(size) }).s3);

/**
 * @param {object} doc  as normalizeDoc gives it, and validateDoc has nothing against.
 *   One that is read-only (3.11) is laid out as far as it is known: a size of
 *   another mode hugs the photo, a node of another type has no box, a template of
 *   another format no nodes
 * @param {object} env  what the layout reads and the document does not hold; every one but `measure` may be left out
 *   measure(text, { fontPx, weight, italic, family, tracking }) → px: a text's width (the editor's DOM measure)
 *   renditions: { [sid]: { w, h } } each photo's pixels, upright: the export's size
 *   exif: { [sid]: object } with the camera's name in the app (useFrameTool.labelledExif)
 *   profile: the watermark profile { author }
 *   registry: the camera logos (frameLogos.buildLogoRegistry, withBrandLogos); another one is another `version`
 *   logoImage(need | ref) → { src, naturalWidth, naturalHeight } | null: a camera's logo (frameRender.collectLogoNeeds) or one of mine (a logoRef)
 *   logoError(need | ref) → Error | null: why it could not be had; null where it was, or may still be
 *   areLogosUnread: whether the registry has none because the list of them could not be read
 *   label: { [sid]: string } what a camera's logo is called
 *   pictureSize(source) → { w, h } | null: a sticker's
 *   hasGlyph(family, char) → boolean (frameGlyphs)
 *   sampleBase({ x, y, w, h }) → 0..1 | null: how light the artboard is there (the fill, the photo, the scrim), for text over a photo
 *   version: changes with the registry, and when one of the functions would answer differently
 * @returns {object} Layout, plain data:
 *   size { w, h }, pad, bands: the margins as resolved, and those outside the camera's body
 *   boxes: { [nodeId]: { quad, matrix } }, resolved nodes' too; the matrix takes the unit square to the artboard
 *   resolved: { [instanceId]: nodes } (resolveInstance)
 *   texts: { [nodeId]: words } of the stored texts that have a binding
 *   logos: { [nodeId]: { src, natural, height } | null } of the stored logos of a camera that are on the artboard: what
 *     this photo's camera has, null where it has none and there is nothing. `src` is undefined until it is loaded: it is
 *     as it is stored until then, and has no entry where the photo's EXIF or the logos are not at hand
 *   wantedLogos: { [id]: need } what the logos of a template, and the camera's beside the photo, that are shown are drawn of
 *     (bindings.logoNeed's); null: nobody knows, as the list of them could not be read. Which could not be had is lostLogosOf's.
 *     Another logo is a layer drawn of its own pixels, as any picture: that is there
 *   mockups: { [instanceId]: mockupLayout on the artboard, and its settled `spec` }, shown or not
 *   camera: the settled spec of the one that is drawn: of the first instance that is shown, or null
 *   driver, photo: the driver's id, and its { sid, box, toS1n, unit }: its content, M(artboard → S1n), and its width (S1) in R; null on a fixed artboard
 *   sids: { [imageId]: sid }, derivedFill: is the artboard's background made from the photo
 *   R3, pxPerR: px of the driver's photo to the R, and of the export; null when the rendition is not known
 *   exportScale: the export's scale as it is saved (effectiveScale); as it is asked when the rendition is not known
 *   key: layoutKey(doc, env)
 */
export function resolveArtboard(doc, env) {
  const [board] = doc.artboards;
  const context = contextOf(doc, env);
  const base = context.isFixed ? fixed(context) : hug(board, context);
  const layout = { ...base, ...context.ids, derivedFill: isSampledFill(board.fill), key: layoutKey(doc, env) };
  return { ...layout, ...layOut(board, layout, context), ...scaleOf(board, layout, context) };
}

// ── The artboard ─────────────────────────────────────────────────────────────

function fixed({ size: { aspect } }) {
  const ratio = aspectRatioOf(aspect) ?? 1;
  return { size: { w: Math.max(1, ratio), h: Math.max(1, 1 / ratio) }, pad: NO_MARGINS, bands: NO_MARGINS, mockups: {}, camera: null, photo: null };
}

// The artboard is the photo, or the camera around it, and the margins.
function hug(board, context) {
  const driver = context.find(board.driver);
  const { s3 } = context.framesOf(driver);
  const content = contentOf(board, context);
  const mockups = mockupsOf(board, content, context);
  const camera = cameraAround(mockups, context);
  const pad = resolvePad(context.size, content, camera?.spec);
  const body = camera ? mockupBodyPad(camera.asset, camera.spec, content.w, content.h) : NO_MARGINS;
  const frames = context.framesOf(driver, placeDriver({ s3, padTopLeft: pad }));
  const box = { x: pad.left, y: pad.top, ...content };
  return {
    size: { w: content.w + pad.left + pad.right, h: content.h + pad.top + pad.bottom },
    pad,
    bands: Object.fromEntries(EDGES.map((edge) => [edge, pad[edge] - body[edge]])),
    mockups: Object.fromEntries(Object.entries(mockups).map(([id, { spec, asset }]) => [
      id, { spec, ...mockupLayout(asset, spec, { x: box.x, y: box.y, width: box.w, height: box.h }) },
    ])),
    camera: Object.entries(mockups).find(([id]) => context.isShown(id))?.[1].spec ?? null,
    photo: { sid: context.ids.sids[driver.id] ?? null, box, toS1n: frames.M("A", "S1n"), unit: frames.unit.attached / Math.min(s3.w, s3.h) },
  };
}

// The driver's content, its short edge one R.
function contentOf(board, context) {
  const { s3 } = context.framesOf(context.find(board.driver));
  const short = Math.min(s3.w, s3.h);
  return { w: s3.w / short, h: s3.h / short };
}

// The margins, widened on the narrow axis to the artboard's ratio. The rule takes
// content within a pixel of the ratio as having it, which is said of a photo this
// big: a document has no pixels of its own.
export const NOMINAL_SHORT_EDGE = 2000;

function resolvePad({ pad, aspect }, content, mockup) {
  return resolveCanvasPad({ pad, aspect, mockup }, content.w * NOMINAL_SHORT_EDGE, content.h * NOMINAL_SHORT_EDGE);
}

// The cameras of the instances that have one: { spec, asset } by instance.
function mockupsOf(board, content, context) {
  const mockups = {};
  for (const node of context.instances) {
    if (!node.params.mockup || (node.slots.photo ?? board.driver) !== board.driver) continue;
    const spec = resolveMockupSpec(node.params.mockup, exifOf(context.env, context.ids.sids[board.driver]), content.w, content.h);
    const asset = spec && mockupById(spec.id);
    if (asset) mockups[node.id] = { spec, asset };
  }
  return mockups;
}

// The one the artboard goes around, if it is shown.
function cameraAround(mockups, context) {
  const { target } = context.size;
  return Object.hasOwn(mockups, target) && context.isShown(target) ? mockups[target] : null;
}

// ── The export ───────────────────────────────────────────────────────────────

function scaleOf(board, { size, mockups }, context) {
  const native = nativeSize(board, mockups, context);
  const { scale } = board.export;
  return { R3: native.R3, pxPerR: exportPxPerR(scale, size, native.pxPerR), exportScale: effectiveScale(scale, size, native.pxPerR) };
}

const NATIVE = Object.freeze({ mode: "native" });

/** Is an export scale the photo's own size: what the main process saves at (sharpRoute),
 *  and what Overwrite writes over the photo (saveDocument)? */
export const isNativeScale = ({ mode, k }) => mode === "native" || (mode === "factor" && k === 1);

/**
 * The export's scale as it is saved (U2): the one asked, but a width or a long edge that
 * would make the photo larger than its own pixels is the photo's own size. `native`: its own
 * px to the R, under a camera's limit (nativeScale); null where it is not known, and then
 * nothing is capped. Not to the last bit: the very size typed in (a margin of 0.1 on a
 * 3000 px photo is 3400) is a little short of it in R. A factor is not capped: only an
 * agent writes one. In R, as near as R tells it: where the photo's pixels are known, the
 * save and the header go by render/renderPlan.js savedScaleOf, which
 * tells it in whole pixels, as the artboard's export sizes are held to it.
 */
export function effectiveScale(scale, size, native) {
  const asked = scale ?? NATIVE;
  if (!native || (asked.mode !== "width" && asked.mode !== "long-edge")) return asked;
  const edge = asked.mode === "width" ? size.w : Math.max(size.w, size.h);
  return asked.px / edge >= native * (1 - 1e-9) ? NATIVE : asked;
}

/** The export's px to the R by its scale ({ mode, px, k }), of an artboard `size` (in R):
 *  a width or a long edge in px, else of the photo's own px to the R (`native`, null where
 *  it is not known), times k; never more than that for a width or a long edge
 *  (effectiveScale). The header's size goes by it too (layers/exportSize). */
export function exportPxPerR(scale, size, native) {
  const { mode, px, k } = effectiveScale(scale, size, native);
  if (mode === "width") return px / size.w;
  if (mode === "long-edge") return px / Math.max(size.w, size.h);
  return native && native * (mode === "factor" ? k : 1);
}

// Whether the layout had the photo's pixels (env.renditions): without them it still has a
// px to the R for a width or a long edge, which nothing caps.
const knowsPixels = (layout) => layout.pxPerR > 0 && layout.R3 > 0;

/**
 * The export's px to the R: the layout's, and where the layout was made without the photo's
 * pixels (nothing but the photo on the artboard, useLayoutEnv), worked out here by the same
 * rule (exportPxPerR, nativeScale) of `s1`, the photo's own pixels (the rendition edited), as
 * it is cropped and turned and under the camera the layout has. Null where neither is known.
 */
export function exportScaleOf(doc, layout, s1) {
  if (knowsPixels(layout)) return layout.pxPerR;
  const native = nativePxPerROf(doc, layout, s1);
  if (!native) return layout.pxPerR || null;
  return exportPxPerR(doc.artboards[0].export.scale, layout.size, native) || null;
}

/** The export's scale as it is saved (effectiveScale): as the layout's px to the R has it
 *  where the layout knows the photo's pixels, else of its pixels `s1` (the rendition
 *  edited, or the picture saved from) as exportScaleOf works it out. What is asked where
 *  neither is known. */
export function savedScaleOf(doc, layout, s1) {
  if (knowsPixels(layout) && layout.exportScale) return layout.exportScale;
  const asked = doc.artboards[0].export?.scale ?? NATIVE;
  return layout?.size ? effectiveScale(asked, layout.size, nativePxPerROf(doc, layout, s1)) : asked;
}

/** The photo's own px to the R of its pixels `s1` (the rendition edited), under the
 *  layout's camera: the export's at the photo's own size, whatever its scale asks. Null
 *  where they are not known. */
export function nativePxPerROf(doc, layout, s1) {
  if (!(s1?.w > 0 && s1?.h > 0)) return null;
  const [board] = doc.artboards;
  const driver = board.children.find(({ id }) => id === board.driver);
  return driver?.geometry ? nativeScale(driver.geometry, s1, layout.camera).pxPerR : null;
}

/** The photo as it is cropped and turned, of its pixels `s1` (the rendition edited): R3,
 *  the px of its short side there; `saved`, its size saved at 1×; and pxPerR, the px to
 *  the R that is, without a camera. */
export function photoScale(geometry, s1) {
  const frames = makeFrames(geometry, { s1 });
  const saved = rasterize(frames, 1).size;
  return { R3: Math.min(frames.s3.w, frames.s3.h), saved, pxPerR: Math.min(saved.w, saved.h) };
}

/** photoScale, and its px to the R under a camera (`spec`, canvas.mockup, settled; null
 *  for none), which the camera's picture may not be blown up to. */
export function nativeScale(geometry, s1, spec) {
  const { R3, saved, pxPerR } = photoScale(geometry, s1);
  const limit = spec ? mockupOutputScale(mockupById(spec.id), spec, saved.w, saved.h) : 1;
  return { R3, saved, pxPerR: pxPerR * limit };
}

// The photo's own size, which a camera's picture may not be blown up to.
function nativeSize(board, mockups, context) {
  const driver = context.isFixed ? null : context.find(board.driver);
  const rendition = driver && context.env.renditions?.[context.ids.sids[driver.id]];
  if (!rendition) return { R3: null, pxPerR: null };
  const { R3, pxPerR } = nativeScale(driver.geometry, rendition, cameraAround(mockups, context)?.spec);
  return { R3, pxPerR };
}

// ── The nodes ────────────────────────────────────────────────────────────────

function layOut(board, layout, context) {
  const { env } = context;
  const boxes = {};
  const resolved = {};
  const texts = {};
  const logos = {};
  const wanted = {};
  const artboard = { x: 0, y: 0, ...layout.size };
  const driver = layout.photo && context.find(layout.driver);
  const driverFrames = driver && context.framesOf(driver, placeDriver({ s3: context.framesOf(driver).s3, padTopLeft: layout.pad }));

  // A text with its words on its photo, or the last known where that photo's EXIF
  // is not at hand.
  function withWords(node) {
    if (node.type !== "text" || !node.bind) return node;
    texts[node.id] = boundTextOf(node, context.sidOf(node.bind.from), env);
    return { ...node, text: texts[node.id] };
  }

  const weightOf = (size) => logoHeightFactor(context.ratioOf(size));

  // A camera's logo, as the photo's camera has it: the same weight, whatever its
  // shape, as the editor always kept it. Null when it has none.
  function withLogo(node) {
    if (node.source?.kind !== "brand-logo") return node;
    const sid = context.sidOf(node.source.bind);
    if (!env.registry || !env.exif?.[sid]) return node;
    const need = logoNeed(logoRefOfPicture(node), env, sid);
    const image = logoImage(need, env);
    const natural = naturalSize(image) ?? node.natural;
    const height = node.height && node.height * (weightOf(natural) / weightOf(node.natural));
    logos[node.id] = need && { src: image?.src, natural, height };
    if ((need || isLogoUnread(env, sid)) && context.isShown(node.id)) wanted[node.id] = need;
    return logos[node.id] && { ...node, natural, height };
  }

  const sizeOf = (node, aspect = node.type === "image" ? context.aspectOf(node) : undefined) => nodeSize(node, { measure: env.measure, aspect });

  // Another logo than the one it was put there as keeps the edge it is pinned to
  // along the artboard, and its middle up and down.
  function centreOf(stored, node, size, parent) {
    const centre = placedCentre(node, size, parent);
    if (node === stored) return centre;
    const asStored = sizeOf(stored, seenAspect(stored, stored.natural));
    return { ...centre, y: placedCentre(stored, asStored, parent).y };
  }

  function placedBox(node, parent) {
    const size = sizeOf(node);
    return boxAbout(placedCentre(node, size, parent), size, node.rotation);
  }

  function attachedBox(node, frames) {
    const shown = projectAttached(node, { frames, toTarget: frames.M("S3", "A"), target: { w: 1, h: 1 } });
    if (!isWash(node)) return boxAbout(shown, sizeOf(shown), shown.rotation);
    const { x, y, width: w, height: h } = shown.rect;
    return boxAbout({ x: x + w / 2, y: y + h / 2 }, { w, h }, shown.rotation);
  }

  function imageBox(stored, parent) {
    let node = stored;
    let frames = driverFrames;
    const { s3 } = context.framesOf(node);
    if (node !== driver) {
      if (!node.place) return null; // a cell's photo: its box is the cell's (collage@1)
      node = withLogo(stored);
      if (!node) return null;
      const size = sizeOf(node);
      const center = centreOf(stored, node, size, parent);
      if (!(size.w >= LEAST)) return boxOfNothing(node, boxAbout(center, size, node.rotation));
      frames = context.framesOf(node, placeBox({ s3, center, width: size.w, rotation: node.rotation }));
    }
    layOutAttached(node.children, (child) => attachedBox(withWords(child), frames));
    return boxOf(affine.mul(frames.M("S3", "A"), affine.scale(s3.w, s3.h)));
  }

  // What is attached to a photo, each thing at its own points of it, in a group too.
  function layOutAttached(nodes, boxOfLeaf) {
    for (const node of nodes) {
      if (node.type === "group") layOutAttached(node.children, boxOfLeaf);
      const box = node.type === "group" ? boxAround(node.children) : boxOfLeaf(node);
      if (box) boxes[node.id] = box;
    }
  }

  // A group is as large as what is in it; with nothing in it, it is nowhere.
  function boxAround(nodes) {
    const corners = nodes.flatMap(({ id }) => boxes[id]?.quad ?? []);
    return corners.length ? boxOfRect(affine.bbox(corners)) : null;
  }

  // A picture of no size is a point, and so is what is on it.
  function boxOfNothing(node, point) {
    layOutAttached(node.children, (child) => {
      withWords(child);
      return point;
    });
    return point;
  }

  function groupBox(node, parent) {
    if (node.kind === "clip") {
      const size = { w: node.width, h: node.height };
      const { x, y } = placedCentre(node, size, parent);
      const rect = { x: x - size.w / 2, y: y - size.h / 2, ...size };
      layOutAll(node.children, rect);
      return boxOfRect(rect);
    }
    layOutAll(node.children, parent);
    return boxAround(node.children);
  }

  function instanceBox(node) {
    resolved[node.id] = resolveInstance(node, context.component(node), layout, env);
    if (layout.photo && context.isShown(node.id)) {
      for (const [key, need] of Object.entries(wantedLogos(node, context.component(node), context.ids, env))) wanted[`${node.id}/${key}`] = need;
    }
    for (const part of resolved[node.id]) boxes[part.id] = part.place ? placedBox(part, artboard) : attachedBox(part, driverFrames);
    const camera = layout.mockups[node.id]?.camera;
    if (!camera) return boxOfRect(artboard);
    const corners = [{ x: camera.x, y: camera.y, w: camera.width, h: camera.height }, layout.photo.box].map((rect) => affine.quad(affine.identity(), rect));
    return boxOfRect(affine.bbox(corners.flat()));
  }

  const BOX_OF = new Map([
    ["image", imageBox], ["text", (node, parent) => placedBox(withWords(node), parent)],
    ["shape", (node, parent) => (isWash(node) ? boxOfRect(parent) : placedBox(node, parent))],
    ["group", groupBox], ["instance", instanceBox],
  ]);
  function layOutAll(nodes, parent) {
    for (const node of nodes) {
      const box = BOX_OF.get(node.type)?.(node, parent);
      if (box) boxes[node.id] = box;
    }
  }

  layOutAll(board.children, artboard);
  return { boxes, resolved, texts, logos, wantedLogos: wanted };
}

// ── What has to be loaded for it ─────────────────────────────────────────────

/**
 * What to load before the artboard is laid out or drawn: all of it, loaded or not.
 * @returns {{ logos: object[], fonts: object[], mockups: string[], stickers: object[] }}
 *   logos: as env.logoImage takes them; fonts: text layers as drawLayers.loadLayerFonts
 *   takes them; mockups: their ids (mockups.loadMockupImage); stickers: sources
 */
/**
 * The words a text bound to a photo's data is laid out with (`texts`): what the photo's
 * EXIF says, in the text's font, where it is at hand, else the last known. What is
 * attached to the photo is read with these too (boardLayout.js layoutOf, review N43).
 * @param {object} node  a text node with a `bind`
 * @param {string} sid  the photo's it is bound to
 */
/** The source a bound text's data is read from (`bind.from`: an image's id, or "driver",
 *  the default, for the artboard's driver, `driver`'s id): its sid of `sids`, { [imageId]:
 *  sid }. One rule for the layout's and the attached texts' (boardLayout.js). */
export const boundSidOf = (from, driver, sids) => sids?.[(from ?? "driver") === "driver" ? driver : from];

export function boundTextOf(node, sid, env) {
  const words = env.exif?.[sid] ? boundWords(node.bind, env, sid) : node.bind.resolved ?? node.text;
  return env.exif?.[sid] ? inFont(words, node.fontFamily, env) : words;
}

export function needsResources(doc, env) {
  const [board] = doc.artboards;
  const context = contextOf(doc, env);
  const logos = new Map();
  const fonts = new Map();
  const stickers = new Map();
  const addLogo = (need) => need && logos.set(isPersonalLogoRef(need) ? personalLogoKey(need) : need.key, need);
  const addSticker = (source) => stickers.set(stableHash(source), source);
  const addText = ({ text, textCase, fontFamily, fontWeight, bold, italic }) => {
    const layer = { type: "text", text, textCase, fontFamily, fontWeight, bold, italic };
    fonts.set(stableHash(layer), layer);
  };

  walkNodes(doc, (node) => {
    if (node.type === "text") {
      addText(node.bind ? { ...node, text: context.wordsOf(node) } : node);
    } else if (node.type === "image") {
      const logoRef = logoRefOfPicture(node);
      if (logoRef) addLogo(logoNeed(logoRef, env, context.sidOf(node.source.bind)));
      else if (["blob", "library", "file", "asset"].includes(node.source?.kind) && !isHandwriting(node)) addSticker(node.source); // for its shape
    } else if (node.type === "instance") {
      const needs = instanceNeeds(node, context.component(node), context.ids, env);
      needs.logos.forEach(addLogo);
      needs.texts.forEach(addText);
      needs.stickers.forEach(addSticker);
    }
  });
  const mockups = context.isFixed ? {} : mockupsOf(board, contentOf(board, context), context);
  return {
    logos: [...logos.values()], fonts: [...fonts.values()], stickers: [...stickers.values()],
    mockups: [...new Set(Object.values(mockups).map(({ asset }) => asset.id))],
  };
}

// ── Its key ──────────────────────────────────────────────────────────────────

// What of a node has no say in where anything is. Of how a picture was generated, only
// whether it is handwriting has one (pictureShapeOf): layoutKey says that.
const NOT_LAID_OUT = new Set([
  "name", "locked", "opacity", "blend", "occlusion", "style", "process", "adjustments", "masks", "sourceVersions", "matte", "generation", "pixels",
]);

/** The same for two documents (and what they are laid out with) that have the
 *  same layout. With the ids: the boxes go by them. */
export function layoutKey(doc, env) {
  const [board] = doc.artboards;
  const laidOut = (node) => Object.fromEntries([
    ...Object.entries(node).filter(([field]) => !NOT_LAID_OUT.has(field))
      .map(([field, value]) => [field, field === "children" ? value.map(laidOut) : value]),
    ...(isHandwriting(node) ? [["handwriting", true]] : []),
  ]);
  const shapes = Object.fromEntries(Object.entries(doc.sources).map(([sid, source]) => [sid, source.s1Aspect]));
  return stableHash({
    size: board.size, scale: board.export.scale, driver: board.driver, derivedFill: isSampledFill(board.fill),
    children: board.children.map(laidOut), components: doc.components, shapes,
    renditions: env.renditions ?? null, exif: env.exif ?? null, profile: env.profile ?? null, label: env.label ?? null, version: env.version ?? null,
  });
}

// ── What it reads of the document ────────────────────────────────────────────

function contextOf(doc, env) {
  const [board] = doc.artboards;
  const nodes = new Map();
  const groups = new Map(); // what each node that is not the artboard's own is in
  walkNodes(doc, (node, { parent }) => {
    nodes.set(node.id, node);
    if (parent !== board) groups.set(node.id, parent.id);
  });
  const isShown = (id) => id === undefined || (nodes.get(id).visible !== false && isShown(groups.get(id)));
  const sids = {};
  for (const node of nodes.values()) if (node.type === "image" && node.source?.kind === "source") sids[node.id] = node.source.sid;
  const sidOf = (from) => boundSidOf(from, board.driver, sids);

  // A photo's shape is its source's: the rendition it is shown in has pixels, and
  // their ratio is rounded. A logo's or a sticker's is its picture's.
  function shapeOf(node) {
    if (node.source?.kind === "source") return { w: doc.sources[node.source.sid].s1Aspect, h: 1 };
    const logoRef = logoRefOfPicture(node);
    return soundSize(logoRef ? logoShapeOf(node, logoRef) : pictureShapeOf(node, env));
  }
  // On the artboard a logo is the one there is for it now. On the photo it is drawn of its own
  // pixels, which `natural` is the size of: another camera's stays that one.
  function logoShapeOf(node, logoRef) {
    if (!node.place && node.natural?.w >= LEAST && node.natural.h >= LEAST) return node.natural;
    return naturalSize(logoImage(logoNeed(logoRef, env, sidOf(node.source.bind)), env)) ?? node.natural;
  }
  const framesOf = (node, place = null) => makeFrames(node.geometry, { s1: shapeOf(node), place });
  return {
    env,
    ids: { driver: board.driver, sids },
    size: ["hug", "fixed"].includes(board.size.mode) ? board.size : {}, // what another mode means by its members is not known
    isFixed: board.size.mode === "fixed" || !nodes.has(board.driver),
    instances: [...nodes.values()].filter((node) => node.type === "instance"),
    isShown,
    sidOf,
    // What a bound text says of its photo, or what it last did where that photo's
    // EXIF is not at hand.
    wordsOf({ bind, text }) {
      const sid = sidOf(bind.from);
      return env.exif?.[sid] ? boundWords(bind, env, sid) : bind.resolved ?? text;
    },
    find: (id) => nodes.get(id),
    component: (node) => doc.components[node.component],
    framesOf,
    aspectOf: (node) => ratioOf(framesOf(node).s3),
    ratioOf: (size) => ratioOf(soundSize(size)),
  };
}
