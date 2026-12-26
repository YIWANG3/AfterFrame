// The canvas executor's drawing of a plan (renderPlan.js), in two halves (R4's 丙 4):
// prepare() loads what it is drawn with, paint() draws it at once. An export and a thumbnail
// are drawn as the save before the plan drew an edit: the photo cut and graded
// (renderContent), the background, the camera, the photo's style and the photo
// (composeArtboard), then each node over the photo, one that is behind the subject on a
// canvas of its own first. A view is drawn from the picture of the photo its caller picked
// (pickPicture) through the plan's matrix (drawView.paintPhoto), in a frame onto the
// artboard (drawView.drawFramed), or from the photo cut and graded as an export's is
// (cutContent: the split tool's whole photo under a LUT); a layer alone is that picture
// alone. Every number is the
// plan's; what it is given are the pictures, decoded. run() is the two, onto a canvas of
// its own, and hands on what was drawn.

import { affine, d4Matrix, makeFrames, rotatedBounds } from "../../../../../shared/editGeometry.mjs";
import { depthPlacement, occludeOn } from "../depthProjection";
import { IN_MEMORY, decodeWithin, getSourceDimensions, releaseCanvasImage } from "../canvasHelpers";
import { CANVAS_LIMIT, fitsCanvas } from "../canvasLimit";
import { composeArtboard } from "../composeArtboard";
import { drawablesOf } from "../drawables";
import { drawInGroups } from "../drawInGroups";
import { drawFramed, paintPhoto } from "../drawView";
import { loadLayerFonts } from "../drawLayers";
import { encodeOutput } from "../encodeOutput";
import { inMemoryCopy } from "../inMemoryCopy";
import { previewContent, renderContent } from "../renderContent";
import { imageOf } from "../renderPlan";

// `attrs`: its context's options, made at once where there are any (IN_MEMORY).
function canvasOf({ w, h }, attrs) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  if (attrs) canvas.getContext("2d", attrs);
  return canvas;
}

function smooth(ctx) {
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
}

// Whether every canvas renderContent makes of the photo, at its own pixels, is one a canvas
// draws (canvasLimit.js): the photo turned or mirrored whole, and the cut.
function cutsWithin(picture, { quarterTurns, flipX, flipY, freeAngle }, cut, limit) {
  const { width, height } = getSourceDimensions(picture);
  const direct = ((quarterTurns % 4) + 4) % 4 === 0 && !flipX && !flipY && !freeAngle;
  const turned = !direct && rotatedBounds(width, height, quarterTurns * 90);
  return fitsCanvas({ w: Math.max(1, Math.round(cut.width)), h: Math.max(1, Math.round(cut.height)) }, limit)
    && (!turned || fitsCanvas({ w: turned.width, h: turned.height }, limit));
}

// The photo cut and graded, at the photo's own pixels (renderContent), as the save before
// the plan made it. Where a canvas that takes would be past the canvas's limit it would draw
// nothing, and the file would have no photo: a photo whose own pixels are past it, turned or
// not, drawn smaller to fit or only cut. Then the photo is drawn into its place in one go,
// as large as it is there (M(S1 → target) less the place's corner), from the picture, which
// a canvas draws whatever its size.
async function contentOf(picture, image, { grade, trace, inMemory, attrs, limit }) {
  const { edit, cut } = image.source;
  if (cutsWithin(picture, edit, cut, limit)) {
    const { quarterTurns, flipX, flipY, freeAngle } = edit;
    const { canvas } = await renderContent({
      sourceImage: picture, quarterTurns, flipX, flipY, freeAngle, cut, gradeContent: grade, trace, inMemory,
    });
    return canvas;
  }
  const { place, s1 } = image;
  const canvas = canvasOf(place, attrs);
  paintPhoto(canvas.getContext("2d"), { base: picture, size: s1 }, image, { at: affine.translate(-place.x, -place.y) });
  trace?.("cut");
  if (!grade) return canvas;
  const graded = await grade(canvas);
  releaseCanvasImage(canvas);
  return graded;
}

// What is drawn of the artboard's nodes over the photo (drawablesOf): none of a layer alone.
const layersOf = (plan, blobs) => (plan.target.kind === "layer" ? [] : drawablesOf(plan, { blobs }));

// The background, the camera and the photo are drawn at once (composeArtboard): what a
// document that is not sound (driver-order) has under the photo has nowhere to go.
function cameraOf(plan, image) {
  if (plan.ops.slice(0, plan.ops.indexOf(image)).some(({ op }) => op === "node")) {
    throw new RangeError("canvas2d: nothing is drawn under the photo");
  }
  return plan.ops.find(({ op }) => op === "camera") ?? null;
}

const drawsContent = (plan) => plan.target.kind === "export" || plan.target.kind === "thumbnail";

/**
 * What a plan is drawn with, loaded: the text's fonts, the pictures of what is on it, the
 * camera's picture; for an export and a thumbnail the photo decoded, cut and graded at its
 * own pixels too (renderContent). A view loads what is on it only where its layers are
 * drawn (`layers`: the split tool's, not the stage's, whose camera is its own to load), and
 * a layer alone nothing: the picture it is drawn from is its caller's (pickPicture).
 * @param {object} plan  planDocument's, of a photo whose picture is known
 * @param {object} res  the pictures it is drawn with, and how to load what is not yet
 *   picture: the photo's (sourceImage), of the size the plan was made for: what an export
 *     and a thumbnail are cut from
 *   grade: the LUT's step, async (canvas) => graded canvas, or null
 *   depth: the photo's depth field { canvas, fw, fh }, or null
 *   pictures: { loadLayerPictures, drawLayersToCtx } (drawLayers.layerDrawer)
 *   mockupImage: (id) => Promise of a camera's picture
 *   blobs: the document's pixels; trace: (step) => void, or null
 *   inMemory: every canvas it makes kept in memory (IN_MEMORY), for pictures that are
 *     (a template's thumbnail): nothing of it is read back from the GPU
 *   limit: how large a canvas draws (canvasLimit.takeCanvasLimit), Chromium's by default:
 *     no canvas it makes is larger
 * @param {object} [o]  layers: whether the nodes over the photo are drawn (paint's)
 * @returns {Promise<object>} the assets: { layers, cameraImage, content, graded, depth,
 *   pictures, attrs, limit, trace }; `layers` drawablesOf's; `content` the photo cut and
 *   graded, an export's and a thumbnail's, which paint() lets go of (`graded`: whether a
 *   LUT's step graded it)
 */
export async function prepare(plan, res, { layers: withLayers = true } = {}) {
  const { picture, grade = null, depth = null, pictures, mockupImage, blobs, trace = null, inMemory = false, limit = CANVAS_LIMIT } = res;
  const attrs = inMemory ? IN_MEMORY : undefined;
  const image = imageOf(plan);
  const camera = cameraOf(plan, image);
  const assets = { layers: [], cameraImage: null, content: null, graded: !!grade, depth, pictures, attrs, limit, trace };
  if (!drawsContent(plan)) {
    if (!withLayers || plan.target.kind === "layer") return assets;
    const layers = layersOf(plan, blobs);
    const toLoad = layers.map(({ layer }) => layer);
    const [, , cameraImage] = await Promise.all([
      loadLayerFonts(toLoad),
      pictures?.loadLayerPictures?.(toLoad),
      camera && mockupImage?.(camera.spec.id),
    ]);
    return { ...assets, layers, cameraImage: cameraImage ?? null };
  }

  // Text in its own font, not the fallback a canvas draws while the font loads, and every
  // picture there is to draw: nothing on screen may have loaded them.
  const layers = layersOf(plan, blobs);
  const toLoad = layers.map(({ layer }) => layer);
  const [, , cameraImage] = await Promise.all([
    loadLayerFonts(toLoad),
    pictures.loadLayerPictures?.(toLoad),
    camera && mockupImage(camera.spec.id),
  ]);
  trace?.("fonts loaded");

  // By a save the browser has usually dropped the full-size photo's decoded pixels, which
  // the first draw would decode again on the main thread; decode() does it off it.
  if (typeof HTMLImageElement !== "undefined" && picture instanceof HTMLImageElement) {
    await decodeWithin(picture, "saveImage");
  }
  trace?.("decoded");
  const content = await contentOf(picture, image, { grade, trace, inMemory, attrs, limit });
  return { ...assets, layers, cameraImage, content };
}

/**
 * The photo of a view plan cut at its picture's own pixels and graded by the LUT's step,
 * as an export's is (contentOf), for paint()'s `{ content, place }`: the split tool's photo
 * decoded whole, under a LUT, which is not graded whole (R4's C5, the exception to 乙 12).
 * The picture is decoded off the main thread first where it is an <img>.
 * @param {object} plan  a view plan of a photo whose picture is `picture`'s size
 * @param {object} picture  the photo (sourceImage)
 * @param {object} [o]  grade: the LUT's step, async (canvas) => graded canvas, or null;
 *   limit: how large a canvas draws
 * @returns {Promise<{ content, place }>} the content, the caller's to release
 */
export async function cutContent(plan, picture, { grade = null, limit = CANVAS_LIMIT } = {}) {
  const image = imageOf(plan);
  if (typeof HTMLImageElement !== "undefined" && picture instanceof HTMLImageElement) await decodeWithin(picture, "splitImage");
  const content = await contentOf(picture, image, { grade, trace: null, inMemory: false, attrs: undefined, limit });
  return { content, place: image.place };
}

/**
 * A LUT's step that grades a copy of the canvas in memory, read back in a worker
 * (inMemoryCopy), not the canvas: the step's first draw of a canvas on the GPU onto one in
 * memory would read it back on the main thread. One read a grade. The copy is let go of
 * once graded, unless it is what the step gave (a step that grades in place).
 * @param {Function} grade  the LUT's step, async (canvas) => graded canvas
 * @param {Function} [copy]  inMemoryCopy's (canvas) => Promise of a copy in memory
 */
export const gradingInMemory = (grade, copy = inMemoryCopy) => async (canvas) => {
  const inMemory = await copy(canvas);
  let graded = null;
  try {
    graded = await grade(inMemory);
    return graded;
  } finally {
    if (inMemory !== canvas && graded !== inMemory) releaseCanvasImage(inMemory);
  }
};

// The whole pixels of a picture `size` px around `box`: what a cut of it copies as they are.
function wholeAround(box, size) {
  const x = Math.max(0, Math.floor(box.x + 1e-6));
  const y = Math.max(0, Math.floor(box.y + 1e-6));
  const right = Math.min(size.width, Math.ceil(box.x + box.w - 1e-6));
  const bottom = Math.min(size.height, Math.ceil(box.y + box.h - 1e-6));
  return { x, y, width: Math.max(1, right - x), height: Math.max(1, bottom - y) };
}
const onWholePixels = (box) => [box.x, box.y, box.w, box.h].every((v) => Math.abs(v - Math.round(v)) < 1e-6);

/**
 * The photo of a view plan cut and straightened from a picture of it at that picture's own
 * pixels, then graded by the LUT's step, as an export's is cut of the photo (renderContent):
 * the split tool's picture under a LUT (#615). The picture is pickPicture's shape:
 * { base, toS1 }, base's px → the photo's (S1) px, null for the photo itself; the preview,
 * or a raster of a block of the photo (roiRaster, blockDecode). The cut, the plan's (S2 px at
 * S1), is taken to the base turned as the photo is (d4Matrix): the same part of the photo,
 * at the base's density, turned by the angle about its middle. For paint()'s
 * `{ content, rect }`, drawn into the place, of whatever plan of the same edit and cut, as large as it is there.
 * Not straightened, a cut of a smaller picture is mostly at fractions of its pixels, and a
 * straight cut copies whole ones (cutRotatedCrop): the whole pixels around it are cut and
 * graded, and they are the content; the cut is the part of them `rect` says, which paint()
 * draws into its place, so that it is where the plan's cut is, not up to half a pixel off.
 * Nothing more is resampled for it than the stage's draw (on the GPU); graded, the content
 * is in memory, and a palette background samples its part there (composeArtboard).
 * @param {object} plan  a view plan of the photo
 * @param {object} picture  { base, toS1 }
 * @param {object} [o]  grade: the LUT's step, async (canvas) => graded canvas, or null (it is
 *   given a copy in memory: gradingInMemory); copy: inMemoryCopy's, for the tests
 * @returns {Promise<{ content, rect, place }>} the content, the caller's to release; rect:
 *   the cut in the content's px, { x, y, width, height }, null where it is all of it
 */
export async function cutPicture(plan, picture, { grade = null, copy = inMemoryCopy } = {}) {
  const image = imageOf(plan);
  const { edit, cut } = image.source;
  const frames = makeFrames(image.geometry, { s1: image.s1 });
  const { width, height } = getSourceDimensions(picture.base);
  const toTurned = affine.mul(
    d4Matrix(frames.orient, width, height),
    affine.invert(picture.toS1 ?? affine.identity()),
    frames.M("S2", "S1"),
  );
  const box = affine.bbox(affine.quad(toTurned, { x: cut.x, y: cut.y, w: cut.width, h: cut.height }));
  const { quarterTurns, flipX, flipY, freeAngle } = edit;
  const around = !freeAngle && !onWholePixels(box) ? wholeAround(box, rotatedBounds(width, height, quarterTurns * 90)) : null;
  const { canvas } = await renderContent({
    sourceImage: picture.base, quarterTurns, flipX, flipY, freeAngle,
    cut: around ?? { x: box.x, y: box.y, width: box.w, height: box.h },
    gradeContent: grade ? gradingInMemory(grade, copy) : null,
  });
  // Taken of the graded pixels on the main thread instead, the cut cost 29 ms at 4.9 MP at
  // high quality (bicubic at a scale of 1, measured 2026-12-13), 65 at a hair above 1.
  const rect = around ? { x: box.x - around.x, y: box.y - around.y, width: box.w, height: box.h } : null;
  return { content: canvas, rect, place: image.place };
}

// The strength of the plan's LUT, 1 without one (its graded picture is then none).
const lutStrengthOf = (image) => image.adjust.find(({ kind, lut }) => kind === "lut" && lut)?.strength ?? 1;

// Whether a picture of the photo can be drawn: it, and its graded copy where it has one, have
// not been let go of. The content of an export's way (cutContent) is one canvas.
const usable = (picture) => (picture?.content
  ? !!picture.content.width
  : !!picture?.base?.width && (!picture.graded || !!picture.graded.width));

/**
 * Draws a plan on `ctx`, at once: nothing is waited for. What has not come is drawn without.
 * @param {object} plan  planDocument's
 * @param {object} assets  prepare()'s of it
 * @param {CanvasRenderingContext2D} ctx  of a canvas of the plan's size; an export's and a
 *   thumbnail's may be that of their cut, where the cut is what is saved (run)
 * @param {object} [o]
 *   layers: whether the nodes over the photo are drawn
 *   picture: what a view or a layer alone is drawn from, pickPicture's: { base, graded,
 *     toS1, turned, lower }; where it has been let go of, the one under it (`lower`), and
 *     `fallback` says so. A plain layer is cut of its `turned` picture, which is the
 *     preview's, of the size of the plan's tier: of any other it throws. A view's may be
 *     the photo cut and graded already, { content, rect, place } (cutContent, cutPicture):
 *     drawn into its place as an export's is, its LUT in it
 *   strength: the LUT's, 0..1; the plan's LUT's where not given. A layer of the geometry or
 *     before the LUT is not graded, whatever is given
 *   palette: a palette background's colours, given (R4's 丙 9): a view's, and an export's, whose
 *     stage has them read. Where there are none they are sampled from the photo drawn
 *   camera: the camera's picture, where prepare() did not load it (the stage's own)
 * @returns {{ fallback: boolean }} whether the picture under the one asked for was drawn, or
 *   none
 */
export function paint(plan, assets, ctx, { layers: withLayers = true, picture = null, strength, palette, camera: cameraImage } = {}) {
  const image = imageOf(plan);
  const camera = cameraOf(plan, image);
  let fallback = false;
  if (drawsContent(plan)) {
    paintContent(plan, assets, ctx, image, camera, palette);
  } else {
    const shown = usable(picture) ? picture : usable(picture?.lower) ? picture.lower : null;
    fallback = shown !== picture;
    // A layer before its LUT, or of its geometry, is not graded, whatever the picture has.
    const ungraded = plan.target.kind === "layer" && plan.target.stage !== "plain";
    const at = ungraded ? 0 : strength ?? lutStrengthOf(image);
    if (shown) {
      if (plan.target.kind === "layer" && plan.target.stage === "plain") paintPlain(ctx, plan, image, shown, at);
      else if (shown.content) paintCut(ctx, plan, image, shown, { palette, camera, cameraImage: cameraImage ?? assets.cameraImage });
      else if (plan.fill.drawn) paintFramed(ctx, plan, image, shown, { strength: at, palette, camera, cameraImage: cameraImage ?? assets.cameraImage, attrs: assets.attrs });
      else paintPhoto(ctx, shown, image, { strength: at });
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
  }
  if (withLayers) paintLayers(plan, assets, ctx, image);
  return { fallback };
}

// An export's or a thumbnail's photo, cut and graded already (prepare), as the save before
// the plan drew it: in a larger output (margins, a ratio, a camera); the cut itself, its
// context still turned as it was cut, where it is the output (run); or, graded or of another
// size, a copy of it on a canvas as an ungraded one would be, on which the layers come out
// the same. The cut is let go of where it is not the output.
function paintContent(plan, assets, ctx, image, camera, palette) {
  const { content, cameraImage, limit } = assets;
  const { size } = plan;
  const { place } = image;
  if (plan.fill.drawn) {
    smooth(ctx);
    composeArtboard(ctx, {
      W: size.w, H: size.h, contentRect: { x: place.x, y: place.y, width: place.w, height: place.h }, short: image.short, photo: content,
      fill: plan.fill.fill, photoStyle: image.style,
      mockup: camera ? { asset: camera.asset, spec: camera.spec, image: cameraImage } : null, palette, limit,
    });
    releaseCanvasImage(content);
  } else if (ctx.canvas === content) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    smooth(ctx);
  } else {
    smooth(ctx);
    ctx.drawImage(content, 0, 0, content.width, content.height, 0, 0, size.w, size.h);
    releaseCanvasImage(content);
  }
}

// A view in a frame: the photo through the plan's matrix onto a canvas of its place, then
// the artboard around it (drawView.drawFramed), as the stage draws its draft.
function paintFramed(ctx, plan, image, picture, { strength, palette, camera, cameraImage, attrs }) {
  const { place } = image;
  const draft = canvasOf(place, attrs);
  paintPhoto(draft.getContext("2d"), picture, image, { strength, at: affine.translate(-place.x, -place.y) });
  smooth(ctx);
  drawFramed(ctx, { plan, draft, palette, camera: camera ? { asset: camera.asset, spec: camera.spec, image: cameraImage ?? null } : null });
  releaseCanvasImage(draft);
}

// A view drawn from the photo cut and graded already (cutContent, cutPicture), as an export
// is: into its place, in a frame onto the artboard around it. Of the content, the part that
// is the cut (`rect`, all of it where it is not given). The content is its caller's.
function paintCut(ctx, plan, image, { content, rect = null, place = image.place }, { palette, camera, cameraImage }) {
  smooth(ctx);
  if (plan.fill.drawn) {
    drawFramed(ctx, { plan, draft: content, draftRect: rect, palette, camera: camera ? { asset: camera.asset, spec: camera.spec, image: cameraImage ?? null } : null });
    return;
  }
  const r = rect ?? { x: 0, y: 0, width: content.width, height: content.height };
  ctx.drawImage(content, r.x, r.y, r.width, r.height, place.x, place.y, place.w, place.h);
}

// A layer as it is seen: cut of the turned picture as the preview cuts it (previewContent),
// not through a matrix. The cut is in px of the turned
// preview its tier is the size of: of the raster, or of another size, it would be another
// part of the photo.
function paintPlain(ctx, plan, image, picture, strength) {
  const { base, graded } = picture.turned ?? {};
  const { tier } = plan.target;
  if (picture.tier === "roi" || base?.width !== tier.w || base?.height !== tier.h) {
    throw new RangeError("canvas2d: a plain layer is cut of the turned preview its tier is the size of");
  }
  const cut = previewContent({ base, graded, strength, rect: image.source.cut, freeAngle: image.source.edit.freeAngle });
  ctx.drawImage(cut, 0, 0);
  releaseCanvasImage(cut);
}

// In the order they are drawn, what is in a group that is seen through on a canvas of the
// group's as large as the output (drawInGroups). One behind the subject is drawn alone
// first, and what the photo's nearer parts hide of it taken away there; the margins are in
// front of it. Each by drawLayersOnCanvas (pictures.drawLayersToCtx): layerRaster's
// beginLayer, rasterLayer and finishLayer one after the other, nothing kept (R5's C2).
function paintLayers(plan, { layers, depth, pictures, attrs }, ctx, image) {
  const { size } = plan;
  const behind = image.masks?.depth;
  let placement = null;
  const discard = (_group, { canvas }) => releaseCanvasImage(canvas);
  const groups = {
    open() {
      const own = canvasOf(size, attrs).getContext("2d");
      smooth(own);
      return own;
    },
    close(group, own, target) {
      target.save();
      target.globalAlpha = group.opacity / 100;
      target.drawImage(own.canvas, 0, 0);
      target.restore();
      discard(group, own);
    },
    discard,
  };
  drawInGroups(ctx, layers, groups, ({ layer }, target) => {
    if (!(depth && behind && layer.z != null && layer.z < 1)) {
      pictures.drawLayersToCtx(target, size.w, size.h, [layer]);
      return;
    }
    const alone = canvasOf(size, attrs);
    const aloneCtx = alone.getContext("2d");
    try {
      pictures.drawLayersToCtx(aloneCtx, size.w, size.h, [layer]);
    } catch (error) {
      releaseCanvasImage(alone);
      throw error;
    }
    // A thumbnail's photo is a small picture of what is seen: the field is of the photo.
    placement ??= depthPlacement(depth, behind.s1 ?? image.s1);
    occludeOn(aloneCtx, { field: depth, z: layer.z, feather: behind.feather, placement, matrix: behind.matrix, clip: behind.clip });
    target.drawImage(alone, 0, 0);
    releaseCanvasImage(alone);
  });
}

/**
 * Draws a plan onto a canvas of its own, and hands on what was drawn: prepare(), the canvas
 * (an export's cut itself where it is what is saved: not graded, of the plan's size), paint().
 * @param {object} plan  planDocument's, of a photo whose picture is known
 * @param {object} res  prepare()'s; and `view`: paint()'s options, for a view or a layer
 *   alone { picture, strength, palette }, for an export { palette }
 * @param {object} sink  { kind: "encoded", format, quality, mainEncodes }: the file's
 *   bytes (encodeOutput), every canvas released; or { kind: "raster" }: the canvas, the
 *   caller's to release
 * @returns {Promise<{ bytes } | { canvas }>}
 */
export async function run(plan, res, sink) {
  const assets = await prepare(plan, res);
  const { content, attrs, trace } = assets;
  const { size } = plan;
  const asCut = !!content && !plan.fill.drawn && !assets.graded && content.width === size.w && content.height === size.h;
  const output = asCut ? content : canvasOf(size, attrs);
  try {
    paint(plan, assets, output.getContext("2d"), res.view);
  } catch (error) {
    // Nothing is handed on (a layer too large to draw, layerCut.js): its canvases go now,
    // not when they are collected.
    releaseCanvasImage(content);
    releaseCanvasImage(output);
    throw error;
  }
  trace?.("composed");

  // The cut is the output, or released already.
  if (sink.kind === "raster") return { canvas: output };
  // Encoded off the main thread (encodeCanvas.js); the canvases go as soon as the file's
  // bytes exist, not after the write.
  const bytes = await encodeOutput(output, sink);
  trace?.("encoded");
  releaseCanvasImage(content);
  releaseCanvasImage(output);
  return { bytes };
}
