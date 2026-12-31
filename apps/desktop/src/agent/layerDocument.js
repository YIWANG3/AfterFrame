// A document of layers drawn on a photo outside the editor: a recipe an agent gives
// edit_asset (electron/mcp/givenRecipe.js has checked it), or one that was stored with a file
// apply_frame puts another frame on (reframe.js). It is laid out and saved as the editor's own
// is, with all it is drawn with: the pictures, the LUT, the photo's depth. What can't be had is
// an error, and nothing is written: a layer is never left out and not said.

import api from "../api";
import { fullSizeParallelism, gradeCanvas } from "../../features/lut/renderer/lut/lutPool";
import { PROCESS_VERSION, walkNodes } from "../../shared/editDocument.mjs";
import { constrainCrop, d4Dims, legacyFromGeometry } from "../../shared/editGeometry.mjs";
import { isAnyBehind, mapPictures } from "../../shared/editRecipe.mjs";
import { exifOf, isLogoUnread, logoImage, logoNeed, naturalSize } from "../components/editor/doc/bindings";
import { createBlobStore } from "../components/editor/doc/blobStore";
import { lutOf } from "../components/editor/doc/canvasCommands";
import { patchPhoto, photoOf, setNodeFields } from "../components/editor/doc/commands";
import { isShownIn, leavesOn } from "../components/editor/doc/nodeTree";
import { processOfPicture } from "../components/editor/doc/pictureEdits";
import { drawnPath, logoRefOfPicture, pictureRef } from "../components/editor/doc/pictures";
import { buildPreviewSource, buildTransformedCanvas, getSourceDimensions, releaseCanvasImage } from "../components/editor/render/canvasHelpers";
import { layerDrawer } from "../components/editor/render/drawLayers";
import { EditedPicture, editedSrc, lookOfPicture } from "../components/editor/render/editedPicture";
import { logoHeightFactor } from "../components/editor/render/frameLogos";
import { previewContent } from "../components/editor/render/renderContent";
import { pictureCutOf } from "../components/editor/render/renderPlan";
import { saveDocument } from "../components/editor/render/saveDocument";
import { envFor } from "../components/editor/state/frameEnv";
import { frameLoaders } from "../components/editor/state/frameLoaders";
import { depthFieldOf, sameShape } from "../components/editor/state/sceneDepthModel";
import { cameraLabel, exifFromItem } from "../components/editor/state/useFrameResources";
import { decodeField, depthAvailable } from "../components/editor/state/useSceneDepth";
import { unseenIn } from "./checkDocument";
import { recipeOfAgent } from "./savedRecipe";

/** What a text is drawn with where an agent's leaves it out: a new one's of the editor
 *  (createDefaultLayer). These alone have no default where a text is drawn; filling in the
 *  others would only make another document of one that is handed back as it was read. */
export const TEXT_DEFAULTS = Object.freeze({
  fontFamily: "Plus Jakarta Sans", fontSize: 120, align: "center", fillColor: "#ffffff", strokeColor: "#000000", bgColor: "#000000",
});

function withTextDefaults(doc) {
  const texts = [];
  walkNodes(doc, (node) => { if (node.type === "text") texts.push(node); });
  return texts.reduce((next, node) => {
    const left = Object.fromEntries(Object.entries(TEXT_DEFAULTS).filter(([field]) => node[field] === undefined));
    return Object.keys(left).length ? setNodeFields(next, node.id, left) : next;
  }, doc);
}

const isAdded = ({ type, source }) => type === "image" && source.kind !== "source";

// A picture that is cropped, graded or rounded says which version of those fields it is of
// (doc/pictureEdits.js), whoever put them there: an app that draws none of them opens the file
// to look at, and not as if it did.
function withProcesses(doc) {
  const edited = [];
  walkNodes(doc, (node) => { if (isAdded(node) && processOfPicture(node) !== PROCESS_VERSION) edited.push(node); });
  return edited.reduce((next, node) => setNodeFields(next, node.id, { process: processOfPicture(node) }), doc);
}

const ratioOf = ({ w, h }) => (w / h).toFixed(3);

// The document on this picture: its shape is the picture's, and the crop is held to it where
// the two are a hair apart (a RAW's preview and its render). On one of another shape the crop
// and all that is placed by it would be somewhere else.
function onPicture(doc, { w, h }) {
  const photo = photoOf(doc);
  const { sid } = photo.source;
  const { s1Aspect } = doc.sources[sid];
  if (!sameShape({ w: s1Aspect, h: 1 }, { w, h })) {
    throw new Error(`The recipe is of a photo ${ratioOf({ w: s1Aspect, h: 1 })} wide to its height, and this one is ${ratioOf({ w, h })} (${w} × ${h}). Nothing was saved.`);
  }
  const size = d4Dims(photo.geometry.orient, w, h);
  const source = { ...doc.sources[sid], s1Aspect: w / h };
  return patchPhoto({ ...doc, sources: { ...doc.sources, [sid]: source } }, { geometry: constrainCrop(photo.geometry, size) });
}

// The photo's depth where a layer is behind its subject: { [sid]: field }. null, drawn in
// front, only for who says that will do (`needsDepth`).
async function depthFor(doc, { pixelPath, size, needsDepth }) {
  if (!isAnyBehind(doc)) return {};
  const { sid } = photoOf(doc).source;
  if (!needsDepth) return { [sid]: null };
  const cannot = "A layer is behind the photo's subject, and how deep the photo is cannot be worked out";
  if (!depthAvailable()) throw new Error(`${cannot} on this computer. Nothing was saved.`);
  const answer = await api.computeDepth({ sourcePath: pixelPath }).catch((error) => { throw new Error(`${cannot}: ${error?.message || error}`); });
  if (!answer?.outputPath || !sameShape({ w: answer.srcW, h: answer.srcH }, size)) throw new Error(`${cannot}. Nothing was saved.`);
  return { [sid]: depthFieldOf(await decodeField(answer.outputPath), answer) };
}

// The loaders of what the document is laid out with: its pictures are the ones already loaded
// (path → picture). By its path alone one that was loaded before comes from Chromium's memory,
// as its file was then (renderBridge.js loadImage).
function loadersWith(pictures, { logos, blobs }) {
  const loaders = frameLoaders({ logos: async () => logos, blobs: () => blobs });
  return { ...loaders, stickers: async (source) => pictures.get(source.path) ?? loaders.stickers(source) };
}

// Those of them that are cropped, graded or rounded, by what they are drawn by (editedPicture.js):
// of the same loaded pictures.
function editedPictures(doc, pictures, blobs) {
  const edited = new Map();
  walkNodes(doc, (node) => {
    const look = isAdded(node) ? lookOfPicture(node) : null;
    const path = look && drawnPath(node, blobs);
    if (pictures.has(path)) edited.set(editedSrc(path, look), new EditedPicture(pictures.get(path), look, async () => true));
  });
  return edited;
}

// The LUT's file as it is now, as the editor's save grades with it (useLutTool's grader).
const grader = ({ id, strength }) => (strength > 0
  ? (canvas) => gradeCanvas(canvas, id, strength, { parallel: fullSizeParallelism(), save: true })
  : null);

// The photo as the editor's preview has it, turned, cut and graded: what a frame's colours
// and backdrop are worked out from. `cut()` a canvas of it; release() lets go of the rest.
async function previewOf(picture, photo, size) {
  const { quarterTurns, flipX, flipY, freeAngle } = legacyFromGeometry(photo.geometry);
  const turned = (canvas) => buildTransformedCanvas(canvas, canvas.width, canvas.height, quarterTurns * 90, flipX, flipY);
  const made = [];
  const kept = (canvas) => { made.push(canvas); return canvas; };
  const release = () => made.splice(0).forEach(releaseCanvasImage);
  try {
    const preview = kept(buildPreviewSource(picture));
    const base = kept(turned(preview));
    const lut = lutOf(photo.adjustments);
    const graded = lut?.strength > 0 ? kept(turned(kept(await gradeCanvas(preview, lut.id, 1)))) : null;
    const rect = pictureCutOf(photo.geometry, { s1: size, size: { w: base.width, h: base.height } });
    return { cut: () => previewContent({ base, graded, strength: lut?.strength, rect, freeAngle }), release };
  } catch (error) {
    release();
    throw error;
  }
}

// A camera's logo beside the photo is found when it is laid out (doc/layout.js withLogo); one on
// the photo is a picture, of the logo of the camera that took the photo it was put on. Drawn on
// another photo it is the logo of the camera that took this one, of the same weight as beside the
// photo, with its middle where it was, in the colour it is asked for in, and called by this camera
// where it was called by the other; one this camera has none for is hidden, as there is nothing of
// it beside the photo. All stay as they are where the camera is the same, or the photo does not
// say. `exif`: this photo's; `madeOn`: the other's, {} where nobody knows which that was; pictures:
// what is loaded, by its path. → { doc, without, lost }: the ids of those there is none for, and of
// those whose picture could not be had, which were to be seen
function withThisCamerasLogos(doc, { env, exif, madeOn, logos: marks, pictures, blobs }) {
  const { sid } = photoOf(doc).source;
  const without = [];
  const lost = [];
  if (!env.registry || !exifOf(env, sid).make) return { doc, without, lost };
  const { make, camera_model: model } = exifOf(env, sid);
  // Where the list of them could not be read nothing is known of either camera's: it is the same
  // of the same camera only, as a model may have its own.
  const isSame = (need, there) => (env.areLogosUnread ? make === madeOn.make && model === madeOn.camera_model : need?.key === there?.key);
  const logos = leavesOn(doc, "photo").filter(({ source }) => source?.kind === "brand-logo");
  const own = logos.reduce((next, { id, name, pixels, scale, ...node }) => {
    const ref = logoRefOfPicture(node);
    const need = logoNeed(ref, env, sid);
    if (madeOn.make && isSame(need, logoNeed(ref, { ...env, exif: { [sid]: madeOn } }, sid))) return next;
    const image = logoImage(need, env);
    const natural = naturalSize(image);
    if (!natural) {
      if (isShownIn(doc, id)) ((need ? env.logoError(need) : isLogoUnread(env, sid)) ? lost : without).push(id);
      return setNodeFields(next, id, { visible: false });
    }
    const was = naturalSize(pictures.get(pixels.path));
    const [aspect, aspectWas] = [natural, was].map(({ w, h }) => w / h);
    return setNodeFields(next, id, {
      ...(madeOn.make && name === cameraLabel(madeOn, marks, ref.scope) ? { name: cameraLabel(exif, marks, ref.scope) } : null),
      pixels: pictureRef(image.src, blobs),
      natural,
      scale: scale * (aspect / aspectWas) * (logoHeightFactor(aspect) / logoHeightFactor(aspectWas)),
    });
  }, doc);
  return { doc: own, without, lost };
}

/**
 * A document made ready to be saved on a photo: all it is drawn with has come, and nothing is
 * written. Throws where something of it can't be had.
 * @param {object} doc  a sound one of one photo, each of its sources and pictures with its path
 * @param {object} payload  the bridge's: { pixelPath, originPath, metadataPath, source, version,
 *   neutral, derivedFrom, exifItem, madeOnExif, savePath, quality, needsDepth }. pixelPath: of
 *   the source the document is on; originPath: the photo's own file, whatever source that is;
 *   metadataPath: where the EXIF is read from, by default there; exifItem: the photo's
 *   { image_metadata, raw_metadata }, for the words of a frame; madeOnExif: likewise, of the
 *   photo the document was made on where that is another, for its camera's logo; needsDepth:
 *   false where a layer behind the subject may be drawn in front of it for want of the depth;
 *   the others as saveRecipe's and savedRecipe.js have them
 * @param {object} context
 *   picture: pixelPath's picture, loaded; loadImage(path) → Promise of a picture, or throws
 *   profile, logos: the watermark profile and loadLogoRegistry()'s; limit: frameEnv.settle's
 * @returns {Promise<{ doc, unseen, save }>} doc: as it will be saved; unseen: unseenIn's;
 *   save() → saveDocument's
 */
export async function readyToSave(doc, payload, { picture, loadImage, profile = {}, logos = null, limit }) {
  const { pixelPath, originPath = pixelPath, metadataPath = originPath, exifItem, madeOnExif, savePath, quality, needsDepth = true } = payload;
  const { width: w, height: h } = getSourceDimensions(picture);
  let own = withProcesses(withTextDefaults(onPicture(doc, { w, h })));
  const photo = photoOf(own);
  const { sid } = photo.source;
  // Each picture once before it is laid out: there, one that fails counts as come.
  const files = new Set();
  mapPictures(own, ({ ref, place }) => { if (ref.path && place !== "kept") files.add(ref.path); });
  const pictures = new Map(await Promise.all([...files].map(async (path) => [path, await loadImage(path)])));
  const depth = await depthFor(own, { pixelPath, size: { w, h }, needsDepth });
  const blobs = createBlobStore();
  const preview = await previewOf(picture, photo, { w, h });
  try {
    const exif = exifFromItem(exifItem || {});
    const frame = envFor({
      sid, source: picture, photoKey: pixelPath, exif, profile, logos, blobs, cut: preview.cut,
      load: loadersWith(pictures, { logos, blobs }),
    });
    const settled = () => frame.settle(own, limit ? { limit } : undefined);
    let layout = await settled();
    let without = [];
    if (madeOnExif) {
      let lost;
      ({ doc: own, without, lost } = withThisCamerasLogos(own, { env: frame.env, exif, madeOn: exifFromItem(madeOnExif), logos, pictures, blobs }));
      layout = await settled();
      layout = { ...layout, wantedLogos: { ...layout.wantedLogos, ...Object.fromEntries(lost.map((id) => [id, null])) } };
    }
    const { measure, pictureSize, logoError } = frame.env;
    return {
      doc: own,
      unseen: [...unseenIn(own, layout), ...without.map((id) => ({ id, why: "noLogo" }))],
      save: () => saveDocument(own, {
        layout,
        sources: { [sid]: { picture, pixelPath, version: null } },
        depth,
        blobs,
        pictures: layerDrawer(new Map([...pictures, ...frame.pictures, ...editedPictures(own, pictures, blobs)])),
        grade: grader,
        measure,
        pictureSize,
        logoError,
      }, { savePath, originPath, metadataPath, register: "required", recipe: recipeOfAgent(own, payload), quality }),
    };
  } finally {
    preview.release();
  }
}
