// Test backdoor — lets the e2e specs drive the editor (save to a known path,
// open a panel, read state …) without the native dialogs. The methods are
// merged into window.__afterframeTest beside App's (openEditor, closeEditor,
// getEditorOpen …) while the editor is open (src/testing/testApi.js, whose
// chunk this is in: loaded with the launchers' flag only).
//
// The methods are made once, and read the editor's bag of handles fresh on
// every call, never captured: re-installing them on every state change (the
// first shape) left gaps a polling spec could land in.

import { flushSync } from "react-dom";
import api from "../../api";
import { nextTask } from "../../utils/nextTask";
import { stickerSrc } from "../../utils/format";
import { editorToolFeatures } from "../../../features/index.js";
import { affine, d4Dims, d4FromLegacy, makeFrames } from "../../../shared/editGeometry.mjs";
import { validateDoc } from "../../../shared/editDocument.mjs";
import { docFromAgentRecipe, recipeLayers } from "./doc/agentRecipe";
import { isLayer, quadOfBox } from "./doc/boardLayers";
import { boxAbout, nodeSize } from "./doc/boxes";
import { boardOf, patchBoard, photoOf, setNodeFields, setOcclusion } from "./doc/commands";
import { componentFromBuiltin, componentFromUserTemplate } from "./doc/components";
import { applyTemplate, componentOf, frameOf } from "./doc/frameCommands";
import { deleteNodes, orderSiblings } from "./doc/layerCommands";
import { resolveArtboard } from "./doc/layout";
import { FRAME_ID, fillFromLegacy, fillToLegacy, legacyFromDoc } from "./doc/legacy";
import { childrenOf, isShownIn, leavesOf, leavesOn, placeIn } from "./doc/nodeTree";
import { photoDoc } from "./doc/photoDoc";
import { projectAttached } from "./doc/projectLayers";
import { seenLeaves } from "./doc/seenNodes";
import { aspectOf } from "./doc/sides";
import { putNodes } from "./doc/testing/givenNodes";
import { isUserTemplate } from "./frameUserTemplates";
import { mockupImageIfLoaded } from "./mockups";
import { getSourceDimensions, releaseCanvasImage } from "./render/canvasHelpers";
import { drawFramed } from "./render/drawView";
import { pickPicture } from "./render/pickPicture";
import { imageOf, pictureCutOf, planDocument, stageOwnWidthOf } from "./render/renderPlan";
import { latticeWidthOf, stagePlanOf } from "./render/stageLattice";
import { mixInto } from "./render/renderContent";
import { getBasePlacement, getStageBounds } from "./imageMath";
import { layerTreeOf } from "./layers/layerTree";
import { editOf, screenCrop } from "./state/cropGestures";
import { cameraOf } from "./state/usePlanView";
import { resolveSplitOutputDir } from "./state/useSplitExport";
import { adoptDepthField } from "./state/testing/adoptDepthField";
import { TEST_ENCODE } from "../../testing/createTestHooks";
import { lutTestApi } from "../../../features/lut/renderer/lutTestApi.js";
import { encodeCanvas } from "./render/encodeCanvas";
import { canvas2d } from "./render/executors";
import { loadLayerFonts } from "./render/drawLayers";
import { createLayerCompositor } from "./render/layerCompositor";
import { loadStickers } from "./render/stickerPictures";
import { drawablesOf } from "./render/drawables";
import { depthPlacement, projectDepthMask } from "./render/depthProjection";
import { depthOnTarget } from "./render/planOnTarget";

// An edit lands in editRef at once and is rendered a render later. A backdoor call
// runs outside React's events, so that render waits for a task of its own, and a spec
// that polled getState() (the refs) could go on a frame early: a save, which read what
// was rendered, had an undone rotation still rotated, a 1:1 crop uncropped
// (18-editor-transform on CI, 2026-11-24 and 11-27). A save reads the edit itself now
// (saveArgs.js), but the picture and its depth as they are rendered, and an effect of a
// render can be what makes the edit (useSplitTool's region). Wait until the rendered
// edit, and the crop tool's zoom, are the ones there are, on two checks in a row so a
// commit made by an effect of that render is waited for too. A text layer's font and a
// sticker's picture are waited for by the save itself. A frame that is laid out
// (useLayoutEnv) is waited for in between: what it needs loaded, the pixels under its
// text read at once instead of once the edit has been still, and laid out with.
async function renderCaughtUp(latest, caller, timeoutMs = 5000) {
  await rendered(latest, caller, timeoutMs);
  const layoutEnv = latest().layoutEnv;
  if (layoutEnv && !(await layoutEnv.settle())) {
    throw new Error(`${caller}: what the frame is laid out with had not come, or been laid out with, in time`);
  }
  await rendered(latest, caller, timeoutMs);
}

async function rendered(latest, caller, timeoutMs) {
  const caughtUp = () => {
    const h = latest();
    return h.edit === h.editRef.current && h.cropView === h.cropViewRef.current;
  };
  const deadline = performance.now() + timeoutMs;
  for (let inARow = 0; inARow < 2;) {
    inARow = caughtUp() ? inARow + 1 : 0;
    if (inARow === 2) return;
    // A save of an older state would fail the way the race did; say why.
    if (performance.now() > deadline) throw new Error(`${caller}: the editor had not rendered its latest state after ${timeoutMs} ms`);
    await nextTask();
  }
}

// A canvas on the page that is seen: shown, not hidden, with a size.
function isSeen(canvas) {
  if (!canvas?.isConnected || !canvas.width) return false;
  const { display, visibility } = getComputedStyle(canvas);
  const { width, height } = canvas.getBoundingClientRect();
  return display !== "none" && visibility === "visible" && width > 0 && height > 0;
}

// The pixel at fractions of a canvas, [r, g, b, a]. Copied to a canvas of its own
// to be read: reading one over and over would have it moved off the GPU.
function pixelAt(canvas, fx, fy) {
  const at = (f, size) => Math.min(size - 1, Math.max(0, Math.floor(f * size)));
  const sample = document.createElement("canvas");
  sample.width = 1;
  sample.height = 1;
  const context = sample.getContext("2d");
  context.drawImage(canvas, at(fx, canvas.width), at(fy, canvas.height), 1, 1, 0, 0, 1, 1);
  return [...context.getImageData(0, 0, 1, 1).data];
}

// What the stage's picture of the photo has drawn (PlanCanvas's drawn()), if it is there
// and seen, else null: not in the split tool, where it is kept hidden.
function seenPlan(h) {
  const plan = h.planCanvasRef?.current;
  return plan && isSeen(plan.canvas) ? plan.drawn() : null;
}

// The same of the artboard: null without a frame.
function seenArtboard(h) {
  const drawn = seenPlan(h);
  return drawn?.mode === "artboard" ? drawn : null;
}

// ── The photo's picture on the stage ─────────────────────────────────────────

// Which picture of the photo the stage shows: "roi" (the sharp raster) or "preview",
// null where it shows none of them (the split tool, before the photo is drawn). In a
// frame, the one the artboard was drawn from.
function planTierOf(h) {
  return seenPlan(h)?.tier ?? null;
}

// What getPlanCanvas says of it: how many times it was drawn and how long the last draw
// took (testHooks' planDraws: each PlanCanvas on the stage tells of its draws), the
// tier, what is drawn (the picture's key, the draft's in a frame), whether that is what was
// last asked of it (and of its window), the size of the canvas, and whether a plan threw and
// the last good one is drawn (usePlanView). In a frame past its caps (R5's C6) the window's
// draws apart (`windowDraws`, `lastWindowMs`), and the window, where one is: its box on the
// page (css px) and whether it is drawn for what is seen ({ x, y, width, height, settled }).
function planCanvasOf(h, { draws, lastDrawMs, windowDraws, lastWindowMs }) {
  const failed = !!h.planView?.failed;
  const drawn = seenPlan(h);
  const counts = { draws, lastDrawMs, windowDraws, lastWindowMs };
  if (!drawn) return { ...counts, tier: null, key: null, settled: false, width: null, height: null, window: null, failed };
  const { tier, key, settled, width, height } = drawn;
  return { ...counts, tier, key, settled, width, height, window: drawn.window ?? null, failed };
}

// The bytes of a file, as base64: what leaves the page as a string.
function base64Of(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const TIERS = ["auto", "preview", "roi"];

// A canvas of its own, as large, drawn on with the stage's smoothing.
function targetOf(width, height, smooth = true) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingEnabled = smooth;
  if (smooth) ctx.imageSmoothingQuality = "high";
  return { canvas, ctx };
}

// `picture` on `ctx` through `m` (its px → the target's), and with it at the LUT's
// strength the copy of it graded, as the stage mixes the two (mixInto).
function drawMixed(ctx, m, picture, graded, strength) {
  ctx.setTransform(...affine.toCanvas(m));
  mixInto(ctx, picture, graded, strength ?? 1);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
}

// The artboard of the view plan at the photo's own size, as the stage draws it
// (drawView.drawFramed): stretched to `backing`, around the stage's draft of `tier`
// (useStageDraft's: "auto" the one the stage picked), the photo where the plan puts it, the
// camera held as the stage holds it, the palette given.
function drawFramedAt(h, plan, backing, tier) {
  const draft = h.stageDraft?.at(tier);
  if (!draft?.width) {
    throw new Error(tier === "roi" ? "renderPreviewAt: there is no sharp raster for the crop to draw from" : "renderPreviewAt: the artboard has no picture of the photo yet");
  }
  const palette = plan.fill.bg?.mode === "palette" ? h.palette?.get() : undefined;
  if (palette === null) throw new Error("renderPreviewAt: the photo's colours are not read yet");
  let camera = cameraOf(plan, h.contentDims);
  if (camera) {
    const image = mockupImageIfLoaded(camera.asset.id);
    if (!image) throw new Error("renderPreviewAt: the camera's picture has not loaded");
    camera = { ...camera, image };
  }
  const { canvas, ctx } = targetOf(backing.W, backing.H);
  drawFramed(ctx, { plan, draft, camera, backing, palette });
  return canvas;
}

// The photo without a frame, from the picture pickPicture picks (the preview, or the sharp
// raster where it serves; `tier` that one, which must be there): cropped and straightened
// in one draw through the plan's matrix (drawView.paintPhoto, by the canvas executor's
// paint), graded as the LUT is mixed (mixInto).
async function drawPhotoAt(h, plan, tier) {
  const lut = h.lutTool ?? {};
  const image = imageOf(plan);
  const picture = pickPicture({
    preview: h.previewSource, gradedPreview: lut.gradedPreview, gradedId: lut.gradedId,
    transformedPreview: h.transformedPreview, gradedTransformed: lut.gradedTransformed,
    roi: h.roi, gradedRoi: lut.gradedRoi, lutShown: lut.shown, frames: makeFrames(image.geometry, { s1: image.s1 }),
  }, { tier });
  if (!picture) {
    throw new Error(tier === "roi" ? "renderPreviewAt: there is no sharp raster for the crop to draw from" : "renderPreviewAt: the photo is not decoded yet");
  }
  const assets = await canvas2d.prepare(plan, {}, { layers: false });
  const { canvas, ctx } = targetOf(plan.size.w, plan.size.h);
  const { fallback } = canvas2d.paint(plan, assets, ctx, { layers: false, picture, strength: lut.strength ?? 1 });
  if (fallback && tier !== "auto") {
    releaseCanvasImage(canvas);
    throw new Error(`renderPreviewAt: the ${tier} tier was let go of while it was drawn`);
  }
  return canvas;
}

// The preview graded by the LUT, where the stage shows it so (PlanCanvas's draw of the
// preview, pickPicture's).
function previewGraded(base, lut) {
  const graded = lut.shown ? lut.gradedTransformed : null;
  return graded && graded.width === base.width && graded.height === base.height ? graded : null;
}

// The preview's own pixels of what the crop keeps, as the photo's canvas holds them: no
// scaling and no smoothing, from the whole pixel the content's box begins at (the angle
// left out).
function previewPixels(h) {
  const base = h.transformedPreview;
  const own = getSourceDimensions(h.sourceImageRef.current);
  const { x, y, width, height } = pictureCutOf(
    { ...photoOf(h.editRef.current.doc).geometry, angle: 0 },
    { s1: { w: own.width, h: own.height }, size: { w: base.width, h: base.height } },
  );
  const { canvas, ctx } = targetOf(width, height, false);
  drawMixed(ctx, affine.translate(-x, -y), base, previewGraded(base, h.lutTool ?? {}), h.lutTool?.strength);
  return canvas;
}

// How long renderPreviewAt waits for what its layers are drawn with, their fonts and their
// pictures, before it says so: a sticker's picture has 10 s of its own (stickerPictures).
const LAYERS_LOADED_MS = 15_000;

// What `promise` gives, or `message` thrown once `ms` have gone by without it.
async function within(promise, ms, message) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); });
  try {
    return await Promise.race([promise, late]);
  } finally {
    clearTimeout(timer);
  }
}

// The nodes over the photo of `plan`, drawn over what `canvas` has of the plan, as a save
// draws them (R5's C0), by a layer compositor of its own (R5's C2: layerCompositor.js, the
// stage's from C4; not the stage's, nothing of it read or kept): the plan's drawables
// (drawablesOf), each made at the canvas's density and placed with the file's own calls,
// the whole canvas their target, as large as it is (the plan's size, or that stretched to
// it in a frame: their places are fractions of it, their sizes of its width). One behind the
// subject has what the photo's nearer parts hide of it taken away, as canvas2d's
// paintLayers does, by the depth field the stage has, on a canvas the node's size. The
// stickers' pictures come from a copy of the stage's (it is not added to), and what is
// missing of them and the text's fonts are waited for. Not the stage's drawing: the stage's
// layer canvas (R5's C4, PlanCanvas's LayerCanvas) has the editor's compositor, kept.
// `view`: where on the canvas the target is, { x, y, width, height } (a part of a px and
// all: renderPreviewAt's `at`); all of the canvas by default.
async function drawLayersAt(h, plan, canvas, view = { x: 0, y: 0, width: canvas.width, height: canvas.height }) {
  const nodes = drawablesOf(plan, { blobs: h.blobs ?? null });
  if (!nodes.length) return;
  const layers = nodes.map(({ layer }) => layer);
  const pictures = new Map(h.stickerImageCache ?? []);
  await within(
    Promise.all([loadLayerFonts(layers), loadStickers(layers, pictures)]),
    LAYERS_LOADED_MS, `renderPreviewAt: the layers' fonts and pictures had not loaded after ${LAYERS_LOADED_MS} ms`,
  );
  const image = imageOf(plan);
  const behind = image.masks?.depth;
  const field = h.depthField ?? null;
  // The plan's px → the target's.
  const depth = field && behind ? {
    field, feather: behind.feather, placement: depthPlacement(field, behind.s1 ?? image.s1), ...depthOnTarget(behind, plan.size, view.width, view.height),
  } : null;
  // All of them, at the target's density, whatever they take.
  const compositor = createLayerCompositor({ pictures, budgetMs: Infinity, maxBytes: Infinity, maxSide: Infinity, maxPixels: Infinity });
  try {
    compositor.compose(canvas.getContext("2d"), nodes, { ...view, area: { x: 0, y: 0, width: canvas.width, height: canvas.height }, depth });
  } finally {
    compositor.dispose();
  }
}

// The stage's layer `id` drawn again on a canvas of its own, `area` of the layer canvas
// ({ x, y, width, height }, its whole px), the output where the stage's layer canvas last
// composed it (getLayerCanvas's `target`), at its density, as the stage would draw it with
// all the room it wants (R5's C6: a node past its cap the whole at that density, not a
// piece): by a compositor of its own (budget and bytes Infinity, no pieces; maxSide and
// maxPixels Infinity, or the stage's with `capped`: the whole at the density it fits at,
// stretched, as before C6), let go of after. Not behind the subject (no depth), not as
// typed in (no draft). One node at a time: a whole past the cap can be 60 MP.
// { width, height, png } (base64).
async function renderStageLayers(h, area, { id, capped }) {
  const stage = h.layerCanvasRef?.current?.stats() ?? null;
  if (!stage?.target) throw new Error("renderStageLayers: the layer canvas has not drawn");
  if (stage.transformed) throw new Error("renderStageLayers: the layer canvas is stretched by CSS (a zoom not settled)");
  const nodes = (h.layerNodes ?? []).filter((node) => node.id === id);
  if (!nodes.length) throw new Error(`renderStageLayers: no layer ${id} on the stage`);
  const layers = nodes.map(({ layer }) => layer);
  const pictures = new Map(h.stickerImageCache ?? []);
  await within(
    Promise.all([loadLayerFonts(layers), loadStickers(layers, pictures)]),
    LAYERS_LOADED_MS, `renderStageLayers: the layer's font or picture had not loaded after ${LAYERS_LOADED_MS} ms`,
  );
  const canvas = document.createElement("canvas");
  canvas.width = area.width;
  canvas.height = area.height;
  try {
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    const { target } = stage;
    const compositor = createLayerCompositor({
      pictures, budgetMs: Infinity, maxBytes: Infinity, ...(capped ? {} : { maxSide: Infinity, maxPixels: Infinity }),
    });
    try {
      compositor.compose(ctx, nodes, {
        x: target.x - area.x, y: target.y - area.y, width: target.width, height: target.height,
        area: { x: 0, y: 0, width: area.width, height: area.height }, depth: null,
      });
    } finally {
      compositor.dispose();
    }
    const bytes = await encodeCanvas(canvas, "image/png", undefined, null, { by: TEST_ENCODE });
    return { width: canvas.width, height: canvas.height, png: base64Of(bytes) };
  } finally {
    releaseCanvasImage(canvas);
  }
}

// The stage's picture of the photo drawn again on a canvas of its own (renderPreviewAt). In
// a frame, as the stage draws it: the document's view plan at the photo's own size (scale
// 1), stretched to `scale` of it (a plan at `scale` puts each margin and the photo on whole
// pixels at that size, a camera up to a pixel from where the file has it). Without one,
// the view plan at `scale` (the export at the photo's own size times it), drawn through its
// matrix. `tier` "auto" is the one the stage shows; another is drawn as asked, framed or
// not, where there is one.
// `raw`: the preview's own pixels (previewPixels), `scale` not used.
// `layers`: the plan's nodes over the photo drawn on it too, as a save draws them
// (drawLayersAt); none by default.
// `width` (in a frame, `scale` null; R5's C5b): the stage at that width on the screen's px, as
// it draws it: the export's lattice at that width (stagePlanOf, the plan a save at it makes),
// its px one to one, with the layers drawn on that plan, past the canvas's caps too (R5's
// C6b-2); at or past the photo's own width (latticeWidthOf), the plan at the photo's own size
// stretched to that width, as `scale` is.
// `at` (no frame): { x, y, width, height }, the output where the stage has it on the
// screen's px (R5's C4b, audit R5H-1): its corner a part of a px past the canvas's, x and y
// in [0, 1), its size of the screen's px. The canvas is as large as reaches its far edge, the
// photo stretched over that box, and the layers drawn for a target there, as the stage's
// layer canvas draws them for its output; `scale` is the photo's plan's, width over the
// photo's own. The layers are the stage's own nodes, the view plan's at the photo's own size
// (usePlanView's, scale 1), their sizes fractions of the target's width: the plan at `scale`
// sizes them for a target of round(at.width) px, at.width / round(at.width) apart from the
// stage's, and a CPU canvas's blur (Skia's box blur, its width a whole px) turns that into a
// glow one px narrower (184 #3 on CI's Windows: 1.19 against the stage).
async function previewAt(h, asked, { tier, raw, layers = false, at = null, width: wide = null }) {
  if (!TIERS.includes(tier)) throw new Error(`renderPreviewAt: tier is ${TIERS.join(", ")}, not ${JSON.stringify(tier)}`);
  if (!h.transformedPreview || !h.previewSource) throw new Error("renderPreviewAt: the photo is not decoded yet");
  const framed = !!h.docFramed;
  if (raw) {
    if (framed || tier === "roi") throw new Error("renderPreviewAt: raw is the preview's own pixels, of a photo without a frame");
    if (layers) throw new Error("renderPreviewAt: raw is the preview's own pixels, without the layers");
    return previewPixels(h);
  }
  if (wide !== null && (asked !== null || at !== null || !framed || !(Number.isInteger(wide) && wide >= 1))) {
    throw new Error(`renderPreviewAt: a width is whole px, 1 or more, of a framed photo, with the scale and at null, not ${JSON.stringify({ scale: asked, width: wide, at })}`);
  }
  const { width, height } = getSourceDimensions(h.sourceImageRef.current);
  const doc = h.editRef.current.doc;
  const layout = h.layoutRef.current;
  const sources = width && height ? { [photoOf(doc).source.sid]: { w: width, h: height } } : null;
  const planAt = (k) => (sources && layout?.photo ? planDocument(doc, layout, { kind: "view", scale: k }, { sources }) : null);
  // The stage's own plan at that width (usePlanView's): the lattice there, one to one; else
  // the plan at the photo's own size, stretched to it.
  if (wide !== null) {
    if (!sources || !layout?.photo) throw new Error("renderPreviewAt: the artboard has no size yet");
    const ownW = stageOwnWidthOf(doc, layout, sources[photoOf(doc).source.sid]);
    const plan = stagePlanOf(doc, layout, { sources, W: latticeWidthOf(wide, { ownW }) });
    if (plan.size.w !== wide) return previewAt(h, wide / plan.size.w, { tier, raw, layers, at });
    const canvas = drawFramedAt(h, plan, { W: plan.size.w, H: plan.size.h }, tier);
    if (!layers) return canvas;
    try {
      await drawLayersAt(h, plan, canvas);
    } catch (error) {
      releaseCanvasImage(canvas);
      throw error;
    }
    return canvas;
  }
  const scale = asked;
  if (!(scale > 0)) throw new Error(`renderPreviewAt: scale is a number above 0, not ${JSON.stringify(scale)}`);
  if (at && (framed || ![at.x, at.y].every((v) => v >= 0 && v < 1) || !(at.width > 0 && at.height > 0))) {
    throw new Error(`renderPreviewAt: at is { x, y } in [0, 1) and a width and height above 0, of a photo without a frame, not ${JSON.stringify(at)}`);
  }
  const plan = planAt(framed ? 1 : scale);
  if (!plan?.size) throw new Error("renderPreviewAt: the artboard has no size yet");
  let canvas = framed
    ? drawFramedAt(h, plan, { W: Math.max(1, Math.round(plan.size.w * scale)), H: Math.max(1, Math.round(plan.size.h * scale)) }, tier)
    : await drawPhotoAt(h, plan, tier);
  if (at) {
    const photo = canvas;
    const target = targetOf(Math.ceil(at.x + at.width), Math.ceil(at.y + at.height));
    target.ctx.drawImage(photo, at.x, at.y, at.width, at.height);
    canvas = target.canvas;
    releaseCanvasImage(photo);
  }
  if (!layers) return canvas;
  try {
    await drawLayersAt(h, at ? planAt(1) : plan, canvas, at ?? undefined);
  } catch (error) {
    releaseCanvasImage(canvas);
    throw error;
  }
  return canvas;
}

// A palette background's colours are read in a worker (usePlainLayer) a moment after the
// photo, its cut or its LUT changes, and the stage waits for them before it draws: so does
// a drawing of the stage, up to the time rendered() gives the editor.
async function paletteRead(latest, caller, timeoutMs = 5000) {
  const deadline = performance.now() + timeoutMs;
  for (;;) {
    const h = latest();
    const fill = h.docFramed ? fillToLegacy(boardOf(h.editRef.current.doc).fill) : null;
    if (fill?.mode !== "palette" || !h.palette || h.palette.ready) return;
    if (performance.now() > deadline) throw new Error(`${caller}: the photo's colours had not been read after ${timeoutMs} ms`);
    await nextTask();
  }
}

async function renderPreviewAt(latest, scale, options) {
  await renderCaughtUp(latest, "renderPreviewAt");
  await paletteRead(latest, "renderPreviewAt");
  const canvas = await previewAt(latest(), scale, options);
  try {
    // Not a save: the count of the saves encoded (getLastEncode) stays as it is.
    const bytes = await encodeCanvas(canvas, "image/png", undefined, null, { by: TEST_ENCODE });
    return { width: canvas.width, height: canvas.height, png: base64Of(bytes) };
  } finally {
    releaseCanvasImage(canvas);
  }
}

// ── What is on the artboard ──────────────────────────────────────────────────

/**
 * What is on the artboard of `doc` as `layout` (the history's) has it, in the order it is
 * drawn: a template's elements (`kind` "element", `element` its key), then what the user
 * put there ("own"), what is in a group with the group's id (`parent`, else null). Hidden
 * ones too (`shown` false: the node, a group it is in, its template's instance or the
 * element's override is), as the layers panel lists them. `box`: where it is, in
 * fractions of the artboard, of its box as it is turned; null for what is not drawn. A
 * logo the camera has none of is not drawn, and not here: that is the layout's doing.
 */
export function artboardLayersOf(doc, layout) {
  const entry = (kind, id, element, shown, parent = null) => {
    const { x, y, w, h } = affine.bbox(layout.boxes[id].quad);
    const { w: W, h: H } = layout.size;
    return { id, kind, element, parent, shown, box: shown ? { x: x / W, y: y / H, w: w / W, h: h / H } : null };
  };
  return leavesOf(boardOf(doc).children).flatMap((node) => {
    if (node.type === "instance") {
      return (layout.resolved[node.id] ?? []).filter(({ id }) => layout.boxes[id])
        .map(({ id, element, visible }) => entry("element", id, element, !!node.visible && visible !== false));
    }
    if (!isLayer(node) || layout.logos[node.id] === null || !layout.boxes[node.id]) return [];
    return [entry("own", node.id, null, isShownIn(doc, node.id), placeIn(doc, node.id).groups.at(-1) ?? null)];
  });
}

/**
 * Every node of `doc`, in the order they are drawn, the artboard first and each before what
 * is in it: [{ id, type, parentId, opacity, visible, locked, quad }], of its own what it says
 * of itself, null for what it has none of. `quad`: the corners of its box, [[x, y], …], a
 * group's around all that is in it and a template's instance's the whole artboard's, in
 * fractions of the artboard as `env` lays it out (resolveArtboard's); null for one that is
 * nowhere (a group with nothing in it), and the artboard's own.
 */
export function nodesOf(doc, env) {
  const { boxes, size } = resolveArtboard(doc, env);
  const entry = (node, parentId) => {
    const { id, type = "artboard", opacity = null, visible = null, locked = null } = node;
    const quad = boxes[id]?.quad.map(([x, y]) => [x / size.w, y / size.h]) ?? null;
    return [{ id, type, parentId, opacity, visible, locked, quad }, ...(childrenOf(doc, id) ?? []).flatMap((child) => entry(child, id))];
  };
  return entry(boardOf(doc), null);
}

// Where a node attached to the photo is on the artboard: the history's layout has no box of
// it. A wash covers the photo.
function attachedQuad(node, { frames, layout, measure, pictureSize }) {
  const { box } = layout.photo;
  if (node.type === "shape") return quadOfBox(box);
  const { s3 } = frames;
  const toTarget = affine.mul(affine.translate(box.x, box.y), affine.scale(1 / Math.min(s3.w, s3.h)));
  const { x, y, ...shown } = projectAttached(node, { frames, toTarget, target: { w: 1, h: 1 } });
  return boxAbout({ x, y }, nodeSize(shown, { measure, aspect: aspectOf(node, { pictureSize }) }), shown.rotation).quad;
}

// The picture a node is drawn of, as the renderer has it: a path or a data: URL, or null.
function pictureOf({ type, src, source, pixels = source }, blobs) {
  if (type !== "image") return null;
  return src ?? (pixels.kind === "blob" ? blobs.get(pixels.sha1) : pixels.path) ?? null;
}
const isData = (path) => path.startsWith("data:");

/**
 * What is drawn on the photo and on the artboard of `doc`, the lowest first (doc/seenNodes.js):
 * each its node with the words, the logo and the colours it is seen with, and besides
 *   kind: "element" (a template's), "own" (the user's on the artboard) or "attached" (on the photo)
 *   element, template: which of which template (a component's id) it is; null for the user's own
 *   picture: "data" or "path", what kind of picture it is drawn of; null for none
 *   box: where it is, { x, y, w, h } in fractions of the artboard, of its box as it is turned
 * A data: URL is megabytes, and none of it is here.
 * @param {object} ctx  boardTransition.contextOf's
 */
export function drawnLeavesOf(doc, ctx) {
  const { layout, blobs } = ctx;
  const { w: W, h: H } = layout.size;
  const frame = frameOf(doc);
  const template = frame ? componentOf(doc, frame).id : null;
  return seenLeaves(doc, layout).map((node) => {
    const { src: _src, pixels: _pixels, source, ...fields } = node;
    const path = pictureOf(node, blobs);
    const { x, y, w, h } = affine.bbox(layout.boxes[node.id]?.quad ?? attachedQuad(node, ctx));
    return {
      ...fields,
      ...(source && { source: source.path && isData(source.path) ? { ...source, path: null } : source }),
      kind: node.element ? "element" : node.place ? "own" : "attached",
      element: node.element ?? null,
      template: node.element ? template : null,
      picture: path && (isData(path) ? "data" : "path"),
      box: { x: x / W, y: y / H, w: w / W, h: h / H },
    };
  });
}

// The photo and the artboard, each without what is in it, and the template's instance as it is
// stored, hidden too; null for none. Copies.
function partsOf(doc) {
  const { children: _onPhoto, ...photo } = photoOf(doc);
  const { children: _onBoard, ...board } = boardOf(doc);
  return structuredClone({ photo, board, frame: frameOf(doc) });
}
const NO_PARTS = Object.freeze({ photo: null, board: null, frame: null });

// What in a node has rows of its own that can be closed: the groups and a template's instance.
const openedIn = ({ children = [] }) => children.flatMap((node) => (
  [...(["group", "instance"].includes(node.type) ? [node.id] : []), ...openedIn(node)]
));

// ── Whose a layer is, as specs read it ───────────────────────────────────────

const isElement = ({ id }) => typeof id === "string" && id.startsWith(`${FRAME_ID}/`);

/**
 * What a v1 layer said of itself (legacy.js) and the specs still read: whether it is the
 * frame's (`fromPreset`), and of a template's element which template and which element it
 * is (`presetId`, `presetKey`). The editor's layers have none of it: it is where each node
 * is in `doc`. A function of a layer.
 */
export function rolesIn(doc) {
  const frame = frameOf(doc);
  const presetId = frame ? componentOf(doc, frame).id : null;
  const placed = new Set(leavesOn(doc, "board").map(({ id }) => id));
  return (layer) => (frame && isElement(layer)
    ? { fromPreset: true, presetId, presetKey: layer.id.slice(FRAME_ID.length + 1) }
    : { fromPreset: placed.has(layer.id), presetId: null, presetKey: null });
}

/**
 * The layers a spec writes (setTestLayers), as the editor takes them: { layers, onBoard },
 * `layers` a function of those there are. What they say of whose they are (rolesIn) is
 * left out, but that a new one of the frame's goes on the artboard (`onBoard`, its id).
 * Elements of another template than the one `doc` has (`presetId`), as in an array read
 * before that one was put on or taken off, change nothing: those there are stay.
 */
export function asWritten(next, doc) {
  const frame = doc && frameOf(doc);
  const template = frame ? componentOf(doc, frame).id : null;
  const isOfAnother = next.some((layer) => isElement(layer) && layer.presetId != null && layer.presetId !== template);
  const given = (isOfAnother ? next.filter((layer) => !isElement(layer)) : next)
    .map(({ fromPreset: _frame, presetId: _template, presetKey: _key, ...layer }) => layer);
  return {
    layers: (now) => (isOfAnother ? [...now.filter(isElement), ...given] : given),
    onBoard: next.filter(({ fromPreset }) => fromPreset).map(({ id }) => id),
  };
}

/**
 * The layers a spec writes (setTestLayers), with those that came after it was last given
 * them (getState: `given`, their ids) kept where they are: a logo whose picture came
 * later is not taken away by an array that never had it. Before any were given, the
 * array is all there is.
 */
export function withUnseen(next, now, given) {
  const ids = new Set(next.map(({ id }) => id));
  const unseen = given ? now.filter(({ id }) => !ids.has(id) && !given.has(id)) : [];
  if (!unseen.length) return next;
  const out = [...next];
  for (const layer of unseen) {
    // After what is before it now, of what is written.
    const before = now.slice(0, now.indexOf(layer)).findLast(({ id }) => ids.has(id));
    out.splice(before ? out.findIndex(({ id }) => id === before.id) + 1 : 0, 0, layer);
    ids.add(layer.id);
  }
  return out;
}

// The crop as it is now (of the refs, which an edit is in at once) in the stage's
// pixels, the photo turned as it is now: { cropRect, imageZoom, imageOffsetX,
// imageOffsetY }. No box before the photo is opened and the stage measured.
function cropOnStage({ editorStateRef, cropViewRef, baseSnapshotRef, previewSource, viewportSize }) {
  const state = editorStateRef.current;
  const { zoom } = cropViewRef.current;
  if (!baseSnapshotRef.current || !previewSource || !viewportSize.width || !viewportSize.height) {
    return { cropRect: null, imageZoom: zoom, imageOffsetX: 0, imageOffsetY: 0 };
  }
  const { w: width, h: height } = d4Dims(d4FromLegacy(state), previewSource.width, previewSource.height);
  const preview = { width, height };
  return screenCrop(editOf(state, cropViewRef.current), preview, getBasePlacement(viewportSize, preview));
}

// ── A template laid out on a document ────────────────────────────────────────

/**
 * A template on the photo of `live` as today's tools put one on a photo that has no frame:
 * on a document of that photo alone, cropped, turned and graded as it is.
 * @param {object} component  doc/components.js's
 * @param {object} options
 *   exif: the photo's, with the camera's name in the app
 *   canvas: what of the canvas the user changed since ({ pad, bg } as editorState has them)
 *   board: the same as the document has it, { pad, fill }
 */
export function framedLike(live, component, { exif, canvas = null, board = null } = {}) {
  const photo = photoOf(live);
  const source = live.sources[photo.source.sid];
  let doc = applyTemplate(photoDoc({
    s1: { w: source.s1Aspect, h: 1 },
    source,
    photo: { geometry: photo.geometry, adjustments: photo.adjustments },
  }), component, { exif });
  const pad = board?.pad ?? canvas?.pad;
  const fill = board?.fill ?? (canvas?.bg ? fillFromLegacy(canvas.bg) : null);
  if (pad) doc = patchBoard(doc, { size: { ...boardOf(doc).size, pad: { top: 0, right: 0, bottom: 0, left: 0, ...pad } } });
  return fill ? patchBoard(doc, { fill }) : doc;
}

// The mean colour of what a picture covers, [r, g, b]: a logo's, which is one colour or
// tinted to one. Null when it cannot be read.
async function inkOf(path) {
  const image = new Image();
  image.src = stickerSrc(path);
  try {
    await image.decode();
  } catch {
    return null;
  }
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = Math.max(1, Math.round((64 * image.naturalHeight) / image.naturalWidth));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const sum = [0, 0, 0];
  let covered = 0;
  for (let i = 0; i < data.length; i += 4) {
    for (const c of [0, 1, 2]) sum[c] += data[i + c] * data[i + 3];
    covered += data[i + 3];
  }
  return covered ? sum.map((v) => Math.round(v / covered)) : null;
}

// The colour of what each of these seen nodes is drawn of (inkOf), by its id.
async function inksOf(nodes, blobs) {
  const inks = await Promise.all(nodes.map(async (node) => {
    const path = pictureOf(node, blobs);
    return [node.id, path && await inkOf(path)];
  }));
  return Object.fromEntries(inks);
}

// A layer of a frame as the specs compare two of them: in the STORED basis (fractions
// of the photo as it is turned; sizes in 1/1920 of its width). `picture`: a picture's is
// there to draw.
async function frameLayerOf(l, { ink = false } = {}) {
  return {
    id: l.id, type: l.type, presetId: l.presetId ?? null, presetKey: l.presetKey ?? null,
    x: l.x ?? null, y: l.y ?? null, scale: l.scale ?? null, rotation: l.rotation ?? 0,
    naturalWidth: l.naturalWidth ?? null, naturalHeight: l.naturalHeight ?? null,
    text: l.text ?? null, fontFamily: l.fontFamily ?? null, fontSize: l.fontSize ?? null, fontWeight: l.fontWeight ?? null,
    italic: !!l.italic, align: l.align ?? null, fillColor: l.fillColor ?? null, shadow: !!l.shadow, shadowColor: l.shadowColor ?? null,
    logoRef: l.logoRef ?? null, picture: !!l.stickerPath,
    ...(l.type === "overlay" ? { mode: l.mode, opacity: l.opacity, edge: l.edge, coverage: l.coverage, gradient: l.gradient ?? null } : null),
    ...(ink && l.type === "sticker" && l.stickerPath ? { ink: await inkOf(l.stickerPath) } : null),
  };
}

// ── Commands of the document ─────────────────────────────────────────────────

const COMMANDS = { setNodeFields, setOcclusion, orderSiblings, deleteNodes };

// What a command makes of the document as it is now, as a step of its own; what waited to be
// one is one first. → whether it was one: none is where nothing changes.
function isStep(h, make) {
  const headOf = () => h.historyRef.current[h.historyIndexRef.current];
  let before = null;
  h.command((doc) => {
    before = headOf();
    return make(doc);
  });
  return headOf() !== before;
}

// Until `isThere(latest())`, a task at a time.
async function until(latest, isThere, caller, timeoutMs = 5000) {
  const deadline = performance.now() + timeoutMs;
  while (!isThere(latest())) {
    if (performance.now() > deadline) throw new Error(`${caller}: not rendered after ${timeoutMs} ms`);
    await nextTask();
  }
}

// What the right card can be opened at, by key (state/useRightCard.js): its modes; Properties'
// pages; and Properties with the panel of what is selected, that being left as it is, the
// photo, or nothing. (The artboard selected has an outline on the stage as well.)
const MODES = ["crop", "split"];
const PAGES = ["lut", "cutout", "repaint", "frames", "stickers"];
const PANELS = {
  inspect: null,
  image: (doc) => [photoOf(doc).id],
  artboard: () => [],
};
// The keys of the tools there were, and what does it now.
const GONE = {
  text: "inspect, or insert-text", frame: "artboard or frames", sticker: "cutout or stickers", ai: "repaint",
};

// The right card at `key`, as the user's own buttons switch it. A key that is none throws, and
// so does a page this version lacks: no user gets to it. And where nothing can be switched yet,
// as the buttons do nothing there.
function switchTo(h, key, caller) {
  if (Object.hasOwn(GONE, key)) throw new Error(`${caller}: there is no tool "${key}" any more: use ${GONE[key]}`);
  const keys = [...MODES, ...PAGES, ...Object.keys(PANELS)];
  if (!keys.includes(key)) throw new Error(`${caller}: there is nothing called ${JSON.stringify(key)} to open: it is opened by its key (${keys.join(", ")})`);
  const { cap } = editorToolFeatures.find((row) => row.key === key) ?? {};
  if (cap && !api.can(cap)) throw new Error(`${caller}: this version has no ${key} (it needs ${cap})`);
  const { card } = h;
  const isDone = MODES.includes(key) ? card.openMode(key) : PAGES.includes(key) ? card.openPage(key) : card.toProperties();
  if (!isDone) throw new Error(`${caller}: ${key} can't be opened now: the edit has not begun, or something is dragged`);
  const ids = PANELS[key]?.(h.editRef.current.doc);
  if (ids) h.selectLayers(ids);
}

// Whether the right card is at `key` by now, and its panel on the page: of one with a row over
// it (TITLES) what is under the row too, which some load by themselves.
function isAt({ card: { mode, page }, panel, editRef, selectedIds }, key) {
  const parts = document.querySelector(`[data-editor-panel="${panel}"]`)?.childElementCount ?? 0;
  if (parts < (page || mode === "split" ? 2 : 1)) return false;
  if (MODES.includes(key)) return mode === key;
  if (PAGES.includes(key)) return page === key;
  const ids = PANELS[key]?.(editRef.current.doc);
  return mode === "properties" && !page && (!ids || String([...selectedIds]) === String(ids));
}

// The right card opened at `key` once the edit has begun, in the caller's own turn where it
// has, as a click does, and its panel there: { mode, page, panel }.
async function openTool(latest, key, timeoutMs = 5000) {
  if (!latest().editBegun) await until(latest, (h) => h.editBegun, "openTool, waiting for the edit to begin", timeoutMs);
  switchTo(latest(), key, "openTool");
  const deadline = performance.now() + timeoutMs;
  while (!isAt(latest(), key)) {
    if (performance.now() > deadline) {
      const { card: { mode, page }, panel } = latest();
      throw new Error(`openTool: ${key} was not there after ${timeoutMs} ms (the mode is ${mode}, the page ${page}, the panel ${panel})`);
    }
    await nextTask();
  }
  const { card: { mode, page }, panel } = latest();
  return { mode, page, panel };
}

// A whole document as one step, once rendered (the backdoor's loadDocument).
async function loadDocument(h, latest, doc) {
  const problems = validateDoc(doc);
  if (problems.length) throw new Error(`loadDocument: ${JSON.stringify(problems)}`);
  if (JSON.stringify(doc.sources) !== JSON.stringify(h.editRef.current.doc.sources)) {
    throw new Error("loadDocument: the document is of another photo (its sources are not the open one's)");
  }
  h.command(() => structuredClone(doc));
  await renderCaughtUp(latest, "loadDocument");
}

/**
 * The editor's methods, made once: each reads what it needs of the editor as it is when it is
 * called.
 * @param {() => object} latest  the bag of refs, values and callbacks of the latest render
 *   (EditorOverlay's testBagRef). A method is given it as `h`; one that awaits reads it again
 *   for what a render since then changed
 * @param {object} hooks  createTestHooks's: what a test turns on, and what is counted
 */
export function createEditorTestApi(latest, hooks) {
  // What getState gave last (withUnseen), over renders and photos.
  const given = { itemKey: null, ids: null };
  const methods = {
    // The save runs the latest executeSave (executeSaveRef) once the render
    // has caught up with the edits before it (renderCaughtUp).
    // Each step goes to the log (app-logs/ on CI): a save that hangs says where.
    saveAs: async (h, path) => {
      const log = (step) => console.info(`[saveAs] ${step}`);
      log("waiting for the render");
      await renderCaughtUp(latest, "saveAs");
      log("rendered");
      hooks.traceNextSave(log);
      try {
        return await latest().executeSaveRef.current?.(path);
      } finally {
        hooks.traceNextSave(null);
        log("done");
      }
    },
    // Preview decoded. 18-editor-transform polls this while it deliberately
    // holds back viewport measurements, so it must not imply a measured stage.
    getPreviewReady: (h) => !!h.previewSource,
    // Ready to EDIT: preview decoded AND the initial snapshot is in history.
    // waitForEditor({ preview: true }) waits for this — on a slow runner the
    // viewport measures late, the base snapshot lands after the test's first
    // edit, and an undo at history index 0 is a no-op (CI 19-editor-layers,
    // 2026-09-17). And reset for this photo: a reopened editor still holds
    // the last session's preview and snapshot until its picture is decided
    // (a RAW's HD, seconds on an Intel Mac), and an edit made then is wiped.
    getEditReady: (h) => h.editBegun && !!h.previewSource && !!h.baseSnapshotRef.current,
    sampleSourcePixel: (h, fx = 0.5, fy = 0.5) => {
      const source = h.sourceImageRef.current;
      const { width, height } = getSourceDimensions(source);
      if (!source || !width || !height) return null;
      const sample = document.createElement("canvas");
      sample.width = 1;
      sample.height = 1;
      const sx = Math.min(width - 1, Math.max(0, Math.round(fx * (width - 1))));
      const sy = Math.min(height - 1, Math.max(0, Math.round(fy * (height - 1))));
      sample.getContext("2d").drawImage(source, sx, sy, 1, 1, 0, 0, 1, 1);
      return [...sample.getContext("2d").getImageData(0, 0, 1, 1).data];
    },
    addTextLayer: (h, text) => h.addTextLayer(text),
    // By id: an element of the template's (frame/<key>) is written as what the user
    // changed of it, one not there is deleted; a new one of the frame's (fromPreset) is the
    // user's own on the artboard, any other is the photo's (asWritten, boardTransition.write).
    // Missing is what getState gave and the array has not (withUnseen).
    setTestLayers: (h, next) => {
      const { layers, onBoard } = asWritten(next, h.editRef?.current.doc);
      h.commitLayers((now) => withUnseen(layers(now), now, given.itemKey === h.itemKey ? given.ids : null), { onBoard });
    },
    // One of COMMANDS on the document as it is now, by its name, done when it returns; the
    // render follows (waitForRender). → whether it was a step.
    command: (h, name, ...args) => {
      if (!Object.hasOwn(COMMANDS, name)) throw new Error(`command: there is no ${JSON.stringify(name)} (${Object.keys(COMMANDS).join(", ")})`);
      return isStep(h, (doc) => COMMANDS[name](doc, ...args));
    },
    // What the user has shown on the photo and on the artboard is these nodes, on each side in
    // the order given (doc/testing/givenNodes.js): in one step, done when it returns, as
    // command has it. `add`: with what there is, which stays where it is.
    putLayers: (h, nodes, { add = false } = {}) => (
      isStep(h, (doc) => putNodes(doc, nodes, { ...h.editRef.current.transition.contextOf(doc), add }))
    ),
    // A depth field (a file's path or a data URL) as the photo's, as if it had been
    // worked out.
    // The test's depth stands in for the depth engine, saves included, until the editor
    // closes (testHooks' setDepthEngine).
    loadTestDepth: (h, path) => {
      hooks.setDepthEngine(true);
      return adoptDepthField(h.depthAdopting, path);
    },
    // What hid a layer behind the subject on the stage, as a mask over the output's box:
    // { url, width, height } (R5's plan 丙11, its C4b): the occlusion the stage's layer
    // canvas composed it through, put on the output by the matrix and clip it used, at the
    // stage's px (the compositor's occlusionOf), white where the layer shows; also for one
    // none of which fell on the output (wholly past its edge). The same url for the same
    // depth, the photo where it is, the output as large, wherever it is panned to. Null for
    // a layer the layer canvas did not compose behind the subject (in front, none on the
    // stage, the stage without its layers).
    getLayerMask: async (h, id) => {
      const shown = h.layerCanvasRef?.current?.stats()?.nodes.find((node) => node.id === id);
      const hid = shown?.occluded ? h.layerCompositor?.occlusionOf(id) : null;
      if (!hid) return null;
      const [width, height] = [Math.max(1, Math.round(hid.width)), Math.max(1, Math.round(hid.height))];
      const { matrix, clip } = depthOnTarget(hid, { w: hid.width, h: hid.height }, width, height);
      const canvas = projectDepthMask(hid.occlusion, hid.placement, matrix, { width, height }, clip);
      const url = canvas.toDataURL();
      releaseCanvasImage(canvas);
      return { url, width, height };
    },
    getLayerCount: (h) => h.layers.length,
    // The right card at `key`: crop, split; lut, cutout, repaint, frames, stickers, the pages;
    // inspect, image, artboard, Properties with what is selected as it is, with the photo, with
    // nothing. As the user's own buttons switch it, so what waits is a step first. Any other
    // key throws, and one this version lacks. setTool does not wait for it: openTool gives
    // { mode, page, panel } once its panel is on the page.
    setTool: (h, key) => switchTo(h, key, "setTool"),
    openTool: (_h, key) => openTool(latest, key),
    // Characterization backdoor for the refactor safety-net (Phase 0).
    getState: (h) => {
      const s = h.editorStateRef.current;
      const { cropRect, imageZoom, imageOffsetX, imageOffsetY } = cropOnStage(h);
      Object.assign(given, { itemKey: h.itemKey, ids: new Set(h.layers.map(({ id }) => id)) });
      const doc = h.editRef?.current.doc;
      const layout = h.layoutRef?.current;
      const roleOf = doc ? rolesIn(doc) : () => ({ fromPreset: false, presetId: null, presetKey: null });
      const { doc: shownDoc, transition } = h.edit ?? {};
      return {
        // The edit as it is now, of its document: the photo's node and the artboard's, each
        // without what is in it, and the template's instance or null.
        ...(doc ? partsOf(doc) : NO_PARTS),
        // What was drawn on them by the last render (drawnLeavesOf).
        leaves: transition ? drawnLeavesOf(shownDoc, transition.contextOf(shownDoc)) : [],
        // What the right card is at (state/useRightCard.js): "properties", "crop" or "split",
        // and whether that was gone into from a panel, not what the photo was opened in; the
        // page open in Properties, or null; and what it shows (its data-editor-panel): the
        // mode, the page, or the panel of what is selected ("artboard", "image", "instance",
        // "layer", "group", "multi").
        mode: h.card?.mode,
        isEntered: !!h.card?.isEntered,
        page: h.card?.page ?? null,
        panel: h.panel,
        // Whether the layers are locked (useRightCard.locksLayers: in Split).
        layersLocked: !!h.layersLocked,
        aspectKey: s.aspectKey,
        quarterTurns: s.quarterTurns,
        freeAngle: s.freeAngle,
        flipX: s.flipX,
        flipY: s.flipY,
        crop: { ...s.crop },
        // The crop tool's view of it (the zoom) and where that puts the box.
        imageZoom, imageOffsetX, imageOffsetY, cropRect,
        hasCrop: !!cropRect,
        // The crop as of the latest committed render, where it is on the stage
        // before the view transform. `cropRect` above is of the ref, updated
        // synchronously by record(); polling it can pass a frame before the render
        // that shows it. And it is Crop's: in Properties this one, and imageRect, are
        // at zoom 1.
        cropRectRendered: h.cropRect,
        // `layers` is the STORED (full-photo) basis, in the order they are drawn; a
        // template's elements are of the frame (fromPreset) and say which they are
        // (presetId, presetKey), the user's own on the artboard are of the frame, what is
        // attached to the photo is not (rolesIn). `displayLayers` is the derived
        // current-basis position shown on screen, in the same order.
        layers: h.layers.map((l) => ({
          id: l.id, type: l.type, x: l.x, y: l.y, scale: l.scale,
          naturalWidth: l.naturalWidth, naturalHeight: l.naturalHeight,
          // Text styling the panel/gesture specs assert on.
          text: l.text, fontFamily: l.fontFamily, fontSize: l.fontSize, italic: l.italic, fillEnabled: l.fillEnabled, fillColor: l.fillColor, rotation: l.rotation,
          strokeEnabled: !!l.strokeEnabled, strokeWidth: l.strokeWidth, shadow: !!l.shadow, shadowX: l.shadowX, bgMode: l.bgMode,
          shadowY: l.shadowY, shadowBlur: l.shadowBlur, glow: !!l.glow, glowBlur: l.glowBlur,
          bgRadius: l.bgRadius, opacity: l.opacity, preset: l.preset, ...roleOf(l),
          // Data URLs are megabytes — expose only the kind, not the payload.
          stickerPathKind: typeof l.stickerPath === "string"
            ? (l.stickerPath.startsWith("data:") ? "data" : "path")
            : null,
          logoRef: l.logoRef || null,
          handwriting: l.handwriting
            ? { text: l.handwriting.text, provider: l.handwriting.provider, styleId: l.handwriting.styleId }
            : null,
          // Overlay (蒙层) model: paint + where it covers.
          ...(l.type === "overlay" ? {
            mode: l.mode,
            edge: l.edge, coverage: l.coverage,
            gradientStops: l.gradient?.stops?.map((st) => ({ ...st })) || null,
            gradientAngle: l.gradient?.angle,
          } : {}),
        })),
        displayLayers: h.displayLayers.map((l) => ({ id: l.id, x: l.x, y: l.y })),
        // The ids of what is attached to the photo, and what is on the artboard
        // (artboardLayersOf), of what is in groups and not the groups.
        attachedLayers: doc ? leavesOf(photoOf(doc).children).map(({ id }) => id) : [],
        artboardLayers: doc && layout ? artboardLayersOf(doc, layout) : [],
        selectedIds: [...h.selectedIds],
        historyIndex: h.historyIndexRef.current,
        historyLength: h.historyRef.current.length,
        canvasPad: s.canvas?.pad,
        canvasBg: s.canvas?.bg || null,
        canvasAspect: s.canvas?.aspect ?? null,
        canvasPhoto: s.canvas?.photo ?? null,
        canvasMockup: s.canvas?.mockup ?? null,
        imageRect: h.imageRect,
        // On screen, unlike imageRect and cropRect: what the stage shows (the whole photo
        // on the cut-out and repaint pages, the output in the rest of Properties).
        outputRect: h.screenOutputRect,
        // The photo in it (what the crop keeps), where it is drawn: in a frame by the plan.
        outputContentRect: h.photoBox,
        // Where the output is drawn on the stage (R5's C5b): in a frame on the export's lattice
        // `exact`, { x, y, width, height, W, H, exact: true }, W × H the screen's px of the
        // plan, its corner on the parent's px grid, and `windowed: true` past the canvas's caps
        // (C6b-2); else, and during a zoom, outputRect.
        stageRect: h.stageRect ?? null,
        // In a frame with the lattice on: { W, H } the stage's plan's size, `density` the
        // layer canvas's, `exact` (stageRect is), `windowed` (stageRect is past the caps),
        // `settled` (the stage's width is the box's now), `width` the width it is planned at
        // (useStageWidth's); null with it off.
        stageLattice: h.stageLattice ? { ...h.stageLattice } : null,
        viewTransform: h.viewTransform, // as it is shown
        placement: h.placement,
        // `left`: where the stage begins, right of the layers panel while it is open.
        stageBounds: { ...getStageBounds(h.viewportSize), left: h.viewportSize.left ?? 0 },
        // The layers panel: `open` as it is remembered (editor.layersPanel), `shown` as it
        // is, collapsed in a window too narrow for it unless its button opened it there.
        layersPanel: { ...h.layersPanel },
        // Which picture of the photo the stage shows: "roi", "preview", or null (planTierOf).
        planTier: planTierOf(h),
      };
    },
    // The document of the edit as it is now (shared/editDocument.mjs), a copy of it.
    getDocument: (h) => structuredClone(h.editRef.current.doc),
    // The pictures of the photo that were read since it was opened, by their names in the
    // document. One that comes while something keeps it from being used is among them first.
    getPicturesRead: (h) => Object.keys(h.knownSources()),
    // A whole document as one step, once rendered: for what no other backdoor sets to the
    // decimal (a crop, an angle, a turn or mirror, a ground, a template, in any mix). It is
    // of the photo that is open: its sources are the live ones (getDocument's), and it is
    // sound (validateDoc), or nothing is done.
    loadDocument: (h, doc) => loadDocument(h, latest, doc),
    // edit_asset's recipe (doc/agentRecipe.js) as loadDocument's document of the photo
    // that is open: what the agent's save draws, in the editor (e2e 159). Made as the
    // agent's save makes it (src/agent/editRecipe.js): the fonts loaded first, the
    // stickers for their sizes, the texts measured as the editor measures them; its
    // sources are the open photo's.
    loadRecipe: async (h, recipe) => {
      const live = h.editRef.current.doc;
      const [sid] = Object.keys(live.sources);
      const sizes = new Map();
      for (const spec of recipe.layers ?? []) {
        if (spec.type !== "sticker" || !spec.path || sizes.has(spec.path)) continue;
        const image = new Image();
        image.src = stickerSrc(spec.path);
        await image.decode();
        sizes.set(spec.path, { width: image.naturalWidth, height: image.naturalHeight });
      }
      await loadLayerFonts(recipeLayers(recipe));
      const { width, height } = getSourceDimensions(h.sourceImageRef.current);
      const made = docFromAgentRecipe(recipe, {
        s1: { w: width, h: height },
        source: { assetId: live.sources[sid].assetId, path: live.sources[sid].path },
        measure: h.layoutEnv.measure,
        stickerSize: (path) => sizes.get(path) ?? null,
        blobs: h.blobs,
      });
      const board = boardOf(made);
      const photo = photoOf(made);
      const children = board.children.map((node) => (node === photo ? { ...photo, source: { ...photo.source, sid } } : node));
      await loadDocument(h, latest, { ...made, sources: live.sources, artboards: [{ ...board, children }] });
    },
    // What is wrong with the documents that became steps since the photo was opened:
    // [{ code, path }], none unless there is a bug.
    getDocumentProblems: (h) => structuredClone(h.getDocumentProblems()),
    // How the edit is looked at, which is no part of it. The crop tool's window looks at
    // the middle of the crop, as a fraction of the photo as it is turned.
    getView: (h) => {
      const { cx, cy } = h.editorStateRef.current.crop;
      return {
        mode: h.card.mode,
        page: h.card.page,
        selection: [...h.selectedIds],
        viewport: { w: h.viewportSize.width, h: h.viewportSize.height },
        cropView: { zoom: h.cropViewRef.current.zoom, center: { x: cx, y: cy } },
        artboardView: { ...h.artboardView },
      };
    },
    // The spaces of the photo as it is edited now (makeFrames), in the px of the
    // "preview" or of the "full" picture. For in the page: M and P do not leave it.
    getFrames: (h, rendition) => {
      const source = rendition === "preview" ? h.previewSource : h.sourceImageRef.current;
      if (!source) return null;
      const { width, height } = getSourceDimensions(source);
      return makeFrames(photoOf(h.editRef.current.doc).geometry, { s1: { w: width, h: height } });
    },
    setAspect: (h, key) => h.commitAspect(key),
    // The crop tool's zoom, which is no edit.
    setView: (h, { zoom }) => h.setCropView({ zoom }),
    setPad: (h, pad) => {
      h.applyCanvasPad({ top: 0, right: 0, bottom: 0, left: 0, ...pad }, { record: true });
    },
    clearFramePreset: (h) => h.clearFramePreset(),
    // How many sets of the templates' thumbnails were made: one more each time they
    // are all made again and shown in the panel (useFrameTool).
    getFrameThumbsMade: () => hooks.thumbs().frame,
    // How many pictures the photo's row in the layers panel was drawn with (PhotoThumb):
    // one more each time the photo as it is seen changed and settled, the panel open.
    getLayerThumbsMade: () => hooks.thumbs().layer,
    applyFramePreset: (h, templateId) => {
      const tpl = h.frameToolRef.current?.templates?.find((x) => x.id === templateId);
      return tpl ? h.applyFramePreset(tpl) : undefined;
    },
    deleteLayer: (h, id) => h.deleteLayer(id),
    // In the v1 array (the order the layers were listed in of old).
    moveLayer: (h, id, dir) => h.moveLayer(id, dir),
    // Any of the rows of the layers panel (getLayerTree's ids). Rendered by the time it
    // returns, as after a click: the keys and the pointer go by the selection last rendered,
    // and React leaves one made outside its events to a task of its own, which input that
    // comes meanwhile is handled ahead of (225-groups-recipe on CI, 2026-12-24).
    selectLayers: (h, ids) => flushSync(() => h.selectLayers(ids)),
    // The layers panel's commands (doc/layerCommands.js), each a step, none where nothing
    // changes. `fields`: { visible, locked, name }, each left as it is where undefined; the
    // photo and the artboard are neither hidden nor locked.
    setLayerFields: (h, ids, fields) => h.setLayerFields(ids, fields),
    // Each one place up (1) or down (-1) among its siblings.
    stepLayers: (h, ids, by) => h.stepLayers(ids, by),
    deleteLayers: (h, ids) => h.deleteLayers(ids),
    // Its menu's Group, Attach to Photo and Detach Frame, as the user does them
    // (state/useTreeEdits.js): what each makes is selected. → whether it was a step.
    groupLayers: (h, ids) => h.groupLayers(ids),
    attachLayers: (h, ids) => h.attachLayers(ids),
    detachFrame: (h) => h.detachFrame(),
    // The box around several layers, or a group, on the stage (SelectionBox.jsx): where it is
    // in the window, { x, y, width, height }; null where there is none.
    getSelectionBox: () => {
      const box = document.querySelector("[data-selection-box]")?.getBoundingClientRect();
      return box ? { x: box.x, y: box.y, width: box.width, height: box.height } : null;
    },
    // The layers panel's rows, top to bottom (layers/layerTree.js), every group and every
    // template's instance open.
    getLayerTree: (h) => {
      const { doc } = h.editRef.current;
      const expanded = new Set(openedIn(boardOf(doc)));
      return structuredClone(layerTreeOf(doc, h.layoutRef.current, { expanded, t: h.t }));
    },
    // The layers panel opened (true) or collapsed, remembered as its buttons do, and shown
    // so at once (collapsed all the same in a window too narrow for it).
    setLayersPanel: (h, open) => h.setLayersPanel(open),
    undo: (h) => h.undo(),
    redo: (h) => h.redo(),
    // A template laid out on a document of the photo (framedLike), in place of the edit's
    // document, until another is or another photo is opened; nothing of it is an edit.
    // `board`: margins and background as the user set them, { pad, fill } (`canvas`: the
    // same as { pad, bg }); `wait`: until everything it needs has come and it is laid out with
    // it (useLayoutEnv.settle); `ink`: with the colour of each picture. → { settled, version,
    // measured: how many widths the DOM was asked for meanwhile, leaves (drawnLeavesOf),
    // photo, board, frame (as getState has them), layers (frameLayerOf), canvas (as
    // editorState has it) }
    layoutOfTemplate: async (h, id, { board = null, canvas = null, wait = true, ink = false } = {}) => {
      const tpl = h.frameToolRef.current?.templates?.find((x) => x.id === id);
      if (!tpl) throw new Error(`layoutOfTemplate: there is no template ${id}`);
      const component = isUserTemplate(tpl) ? componentFromUserTemplate(tpl) : componentFromBuiltin(tpl);
      const before = h.layoutEnv.measured();
      const make = (doc, exif) => framedLike(doc, component, { exif, canvas, board });
      h.layoutEnv.tryOn(make);
      await until(latest, (now) => now.layoutEnv.tried === make && !!now.layoutEnv.layout, "layoutOfTemplate");
      const settled = wait ? await latest().layoutEnv.settle() : null;
      const now = latest();
      const { doc, layout, env } = now.layoutEnv;
      const { width, height } = getSourceDimensions(now.sourceImageRef.current);
      const s1 = { w: width, h: height };
      const { blobs } = now;
      const { measure, pictureSize } = env;
      const measured = now.layoutEnv.measured() - before;
      const read = legacyFromDoc(doc, { s1, blobs, layout });
      const leaves = drawnLeavesOf(doc, { frames: makeFrames(photoOf(doc).geometry, { s1 }), layout, measure, pictureSize, blobs });
      const inks = ink ? await inksOf(seenLeaves(doc, layout), blobs) : {};
      return {
        settled,
        version: env.version,
        measured,
        ...partsOf(doc),
        leaves: leaves.map((leaf) => (leaf.picture && ink ? { ...leaf, ink: inks[leaf.id] } : leaf)),
        layers: await Promise.all(read.layers.map((l) => frameLayerOf(l, { ink }))),
        canvas: read.state.canvas,
      };
    },
    // The edit's document laid out again, as it was before layoutOfTemplate.
    layOutTheEdit: (h) => h.layoutEnv.tryOn(null),
    // The frame's layers of the edit (fromPreset) as layoutOfTemplate gives them.
    getFrameLayers: (h, { ink = false } = {}) => {
      const roleOf = rolesIn(h.editRef.current.doc);
      const ofFrame = h.layersRef.current.map((l) => ({ ...l, ...roleOf(l) })).filter((l) => l.fromPreset);
      return Promise.all(ofFrame.map((l) => frameLayerOf(l, { ink })));
    },
    // The mean colour of the picture each of these is drawn of, as last rendered: { [id]:
    // [r, g, b] }, a logo's that is of one colour or tinted to one; null where there is none.
    inksOf: async (h, ids) => {
      const { doc, transition } = h.edit;
      const inks = await inksOf(seenLeaves(doc, transition.layoutOf(doc)).filter(({ id }) => ids.includes(id)), h.blobs);
      return Object.fromEntries(ids.map((id) => [id, inks[id] ?? null]));
    },
    // What a frame's resource of `kind` (logos, fonts, stickers, mockups) is asked for
    // from now on comes `how` ms late, or fails ("fail"); null, as it comes again.
    holdResource: (_h, kind, how) => hooks.hold(kind, how),
    // What a frame is laid out with: its version, and whether one is laid out. `sampled`:
    // the sizes of the canvases what is under its text is read from (render/sampleBase.js),
    // the photo as it is seen and the artboard, [w, h]; null where nothing is laid out.
    getLayoutEnv: (h) => {
      const { layout, version, needed, tried } = h.layoutEnv;
      let sampled = null;
      if (layout?.photo && h.contentDims) {
        const content = [h.contentDims.width, h.contentDims.height];
        const k = Math.min(...content);
        sampled = { content, board: [Math.round(layout.size.w * k), Math.round(layout.size.h * k)] };
      }
      return { version, needed, tried: !!tried, sampled };
    },
    // For a spec that needs what a render does between two backdoor calls:
    // getState()'s cropRectRendered and imageRect are the last render's
    // (130-turn-keeps-crop).
    waitForRender: () => renderCaughtUp(latest, "waitForRender"),
    // Canvases encoded so far, and how the last one was: { count, path: "worker" |
    // "main", format } (encodeCanvas), or of those `by` asked for ("save", "sticker").
    getLastEncode: (_h, by) => hooks.lastEncode(by),
    // The stage's picture of the photo: { draws, lastDrawMs, tier, key, settled, width,
    // height } (planCanvasOf).
    getPlanCanvas: (h) => planCanvasOf(h, hooks.planDraws()),
    // The stage's canvas of the layers (R5's C4, PlanCanvas's LayerCanvas): { draws,
    // rasters, occlusionBuilds, groupComposes, settled, stillIn, width, height, dpr, density,
    // bytes, overBudget, drafts, nodes }: the compositor's counts so far (draws: nodes drawn,
    // rasters: pictures made, occlusionBuilds: pictures behind the subject made, groupComposes:
    // groups that are seen through put together), whether what is seen is
    // drawn from pictures of its density and content and nothing is held, the canvas's
    // size, the bytes of the pictures kept, how many of them were made before their font
    // had loaded (provisional); and of the last compose, each node in the order
    // drawn: { id, box, drawn, density, occluded } (box: where its block went, not turned,
    // in css px of the page, a wash's what it covers);
    // `target`, the output's box as last composed in the canvas's px (renderStageLayers's);
    // past the cap (R5's C6), pieces, pieceBytes, standIns, standInBytes (those kept),
    // margin (the smallest about a piece drawn), pieceRasters, standInRasters (made so far), and each
    // node's piece (where the piece drawn is, css px of the page), cut (drawn from one),
    // covered (one covers what is seen at its density), standIn ("made", "drawn" or null)
    // and fits (no cap at its density); and
    // `failed`, whether the plan's nodes could not be had of it (drawablesOf threw: the
    // layers go by the layout). Null while there is none (Crop, Split, a page the
    // whole photo is shown on).
    getLayerCanvas: (h) => {
      const stats = h.layerCanvasRef?.current?.stats() ?? null;
      return stats && { ...stats, failed: !!h.layersFailed };
    },
    // The picture the layer canvas draws a sticker from (the plan's node's stickerPath), as a
    // URL an <img> loads; null for none.
    getLayerPicture: (h, id) => {
      const path = h.layerNodes?.find((node) => node.id === id)?.layer.stickerPath;
      return path ? stickerSrc(path) : null;
    },
    // Each compose of the layer canvas from now (true, which returns each node's size now),
    // or until now (false, which returns them): [{ rasters, held, sizes, texts, time }], the
    // pictures made so far after it, what was held (true: all), each node's size by id (a
    // text's fontSize, a sticker's scale, on the output), the words each text was drawn
    // with (the words typed in it, R5's C5; null: left out), and when it was composed
    // (performance.now(), the clock a hold is timed by). Of the layer canvas there is
    // (testHooks' traceLayers): one put up anew in between has none; more than are kept
    // (LAYER_TRACE_MOST) throws.
    traceLayerCanvas: (h, on) => {
      const canvas = h.layerCanvasRef?.current?.canvas;
      if (!canvas) throw new Error("traceLayerCanvas: there is no layer canvas");
      if (on) {
        hooks.traceLayers(canvas);
        return {
          sizes: Object.fromEntries((h.layerNodes ?? []).map(({ id, layer }) => [id, layer.type === "sticker" ? layer.scale : layer.fontSize ?? null])),
        };
      }
      const { composes, cut } = hooks.layersTraced(canvas);
      if (cut) throw new Error(`traceLayerCanvas: more composes than the ${composes.length} kept`);
      return composes;
    },
    // The stage's picture of the photo drawn again, once the render has caught up, at
    // `scale` of the artboard's own pixels (the document's view plan, the export at the
    // photo's own size times it): { width, height, png } (base64). `tier`: "auto" (what the
    // stage shows), "preview" or "roi"; `raw`: the preview's own pixels of what the crop
    // keeps (previewAt). `layers`: with the plan's nodes over the photo drawn as a save
    // draws them (drawLayersAt), once their fonts and pictures are there; without them by
    // default. Drawn by the plan, from the picture the stage has, on a canvas of its own
    // that is let go of after: nothing on the stage changes, and no save is counted
    // (getLastEncode).
    // `width` (in a frame, the scale null): the stage at that width, as it draws it (previewAt).
    renderPreviewAt: (h, scale, { tier = "auto", raw = false, layers = false, at = null, width = null } = {}) => renderPreviewAt(latest, scale, { tier, raw, layers, at, width }),
    // The stage's layer `id` drawn again over `area` of its layer canvas, uncapped, or with
    // the stage's caps (`capped`): { width, height, png } (renderStageLayers; R5's C6).
    renderStageLayers: (h, area, { id, capped = false } = {}) => renderStageLayers(h, area, { id, capped }),
    // Copies of a canvas a worker read so far (inMemoryCopy): a read went to a worker. Of
    // those `by` asked for: "frame-thumbs", "layer-thumb", "layout-samples" (what is under a
    // frame's text), "palette" (the photo's colours), "other"; all of them without.
    getWorkerReads: (_h, by) => hooks.workerReads(by),
    // The LUT (docs/lut-plan.md): getLutState, refreshLuts, getLutThumbCount.
    ...lutTestApi,
    // Cut Out Subject: the part of the photo selected for detection ({ cx, cy, w, h } of the
    // photo as it is turned), or null.
    getStickerSelection: (h) => h.stickerTool.region,
    // The stage's picture of the whole photo as drawn (graded at the current strength),
    // 0..1 across the photo as it is turned: the preview, or the sharp raster where it is
    // drawn instead, null where that does not cover the point. Null in a frame, where the
    // artboard is drawn instead (sampleVisiblePixel).
    sampleDisplayPixel: (h, fx = 0.5, fy = 0.5) => {
      const drawn = h.planCanvasRef?.current?.drawn();
      if (drawn?.mode !== "photo") return null;
      const { canvas } = h.planCanvasRef.current;
      const { x: bx, y: by, w: bw, h: bh } = drawn.box;
      const [u, v] = [(fx - bx) / bw, (fy - by) / bh];
      if (u < -1e-9 || u > 1 + 1e-9 || v < -1e-9 || v > 1 + 1e-9) return null;
      const x = Math.min(canvas.width - 1, Math.max(0, Math.round(u * (canvas.width - 1))));
      const y = Math.min(canvas.height - 1, Math.max(0, Math.round(v * (canvas.height - 1))));
      return [...canvas.getContext("2d").getImageData(x, y, 1, 1).data];
    },
    // The sharp raster (useRoiRaster): whether it is what is seen, going by the
    // page, and the LUT it is drawn graded by then. It is over the preview, or, in a
    // frame, what the photo on the artboard is cut out of.
    getRoi: (h) => {
      const drawn = seenPlan(h);
      const shown = drawn?.tier === "roi";
      const gradedId = drawn?.lutId;
      return {
        shown,
        gradedId: shown ? gradedId ?? null : null,
        key: h.roi?.key ?? null,
        box: h.roi?.box ?? null,
        scale: h.roi?.scale ?? null,
      };
    },
    // The artboard as it is laid out (doc/layout.js), in R: its size, its margins and of them
    // the template's bands, the photo's box, and each node's bounds by id ({ x, y, w, h }
    // around the corners of its box), a template's elements by theirs.
    getLayout: (h) => {
      const layout = h.layoutRef.current;
      return {
        size: { ...layout.size }, pad: { ...layout.pad }, bands: { ...layout.bands },
        photo: layout.photo ? { ...layout.photo.box } : null,
        boxes: Object.fromEntries(Object.entries(layout.boxes).map(([id, { quad }]) => [id, affine.bbox(quad)])),
      };
    },
    // Every node of the document and where it is on the artboard, what is attached to the
    // photo and the groups too (nodesOf).
    getNodes: (h) => {
      const { env, measure, pictureSize } = h.layoutEnv;
      return nodesOf(h.editRef.current.doc, env ?? { measure, pictureSize });
    },
    // The artboard, as it is drawn (PlanCanvas): { key, tier, lutId, width, height,
    // content, settled }. Null without a frame, and before it is drawn.
    getArtboard: (h) => {
      const drawn = seenArtboard(h);
      if (!drawn) return null;
      const { mode: _mode, ...artboard } = drawn;
      return artboard;
    },
    // The photo's pixel that is seen at a point of the content, 0..1 across what
    // the crop keeps: the raster's if it is seen, else the preview's. In a frame the
    // artboard's there, which on a camera's "screen" can be the camera. Null when
    // none is, and in the tools that show the whole photo.
    sampleVisiblePixel: (h, fx = 0.5, fy = 0.5) => {
      const drawn = seenPlan(h);
      if (drawn?.mode === "artboard") {
        const { content, width, height } = drawn;
        return pixelAt(
          h.planCanvasRef.current.canvas,
          (content.x + fx * content.width) / width, (content.y + fy * content.height) / height,
        );
      }
      if (!h.frames || !drawn) return null;
      const [u, v] = h.frames.P("S3n", "S2n")([fx, fy]);
      const { box } = drawn;
      return pixelAt(h.planCanvasRef.current.canvas, (u - box.x) / box.w, (v - box.y) / box.h);
    },
    // Split tool (read through refs so the values are always current). `rect`: the region
    // as it is read (doc/slices.resolveSlices: the default one where none was dragged),
    // normalized to the artboard, { x, y, width, height }; the one stored is the
    // document's (getDocument().artboards[0].slices). `custom`: { width, height }.
    // `board`: the artboard's whole pixels at the photo's own size, which the panels are
    // cut on ({ w, h }); `windows`: each panel on it, { left, top, width, height }, as the
    // panel and the header say. `boardRect`: the artboard's box on the stage; `picture`:
    // the stage picture's { status, generation } (useSplitPicture).
    getSplitState: (h) => {
      const st = h.splitToolRef.current;
      const dest = h.splitDestRef.current;
      return {
        aspectKey: st.aspectKey, count: st.count, isAutoCount: st.isAutoCount, auto: st.auto,
        rect: st.rect, rectPx: st.rectPx, boardRect: h.splitBox ?? null,
        board: st.board, windows: st.windows,
        picture: h.splitPicture ? {
          status: h.splitPicture.status, generation: h.splitPicture.generation, from: h.splitPicture.from ?? null,
          soft: h.splitPicture.soft ? { generation: h.splitPicture.soft.generation } : null, softMs: h.splitPicture.softMs ?? null,
        } : null,
        custom: st.custom,
        outputDir: dest.outputDir, subfolder: dest.subfolder,
        resolvedOutputDir: resolveSplitOutputDir(h.originPath, dest.outputDir, dest.subfolder),
        exporting: h.splitExportingRef.current,
      };
    },
    exportSplit: (h, dir, subfolder) => h.splitExportRef.current?.(
      dir ?? h.splitDestRef.current.outputDir, subfolder ?? h.splitDestRef.current.subfolder,
    ),
    // The last split export: { route: "sharp" | "canvas", paths, windows, board, smaller }
    // (saveDocument's: the windows on the board the files were cut on), null before one
    // or while one runs.
    lastSplitExport: () => hooks.lastSplitExport(),
    // The split tool's first block of a tight crop decoded from the file off the main thread
    // (render/blockDecode.js), whatever the platform, where `on`; as the platform has it
    // (EditorOverlay's BLOCK_DECODE_PLATFORMS, none yet) where not. Kept until it is turned
    // off, across photos; what the editor renders from now on goes by it. Gives whether it is
    // on: false where blocks cannot be decoded here at all.
    setSplitBlockDecode: async (h, on) => {
      hooks.setSplitBlockDecode(on);
      return h.splitDecodesBlocks();
    },
  };
  return Object.fromEntries(Object.entries(methods).map(([name, run]) => [name, (...args) => run(latest(), ...args)]));
}
