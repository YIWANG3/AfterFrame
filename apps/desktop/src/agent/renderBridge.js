// Renderer side of the agent render bridge (see electron/agentBridge.js).
// Handlers run the SAME rendering code the UI uses — collageRender for
// collages, the editor's document save for edit recipes (editRecipe.js) and
// frame templates (applyFrame.js) —
// so agent output is laid out and drawn as the user's own export would be. A
// collage here reads every original; the collage tool's export reads one only
// where the HD preview is too small for the cell (collageExportSources), so
// the two can differ in fine detail, never in framing.
//
// Handlers are pure with respect to UI state: they never touch React state
// except through the injected `deps` (used only by open_view).

import { ASPECTS } from "../../shared/aspectRatios.mjs";
import { localFileUrl } from "../utils/format";
import TEMPLATES from "../components/collage/collageTemplates";
import { getTemplatesForCount } from "../components/collage/collageTemplates";
import { renderCollagePage } from "../components/collage/collageRender";
import { GROUP_SIZE_OPTIONS, MAX_TEMPLATE_COUNT } from "../components/collage/collageBatch";
import { FONT_OPTIONS } from "../components/editor/textState";
import { FRAME_TEMPLATES } from "../components/editor/frameTemplates";
import { exifFromItem } from "../components/editor/state/useFrameResources";
import { frameOf } from "../components/editor/doc/frameCommands";
import { labelledExif, loadLogoRegistry } from "../components/editor/render/brandLogos";
import { checkFrame, frameTemplateOf, saveFrame } from "./applyFrame";
import { checkDocument } from "./checkDocument";
import { frameCameras } from "./frameOptions";
import { saveRecipe } from "./editRecipe";
import { readyToSave } from "./layerDocument";
import { reframeRefusal, reframed } from "./reframe";
import api from "../api";

// Each load by a URL of its own. A picture that was loaded before is answered from Chromium's
// memory, as its file was then: of a photo written over since, the edit would be drawn of the
// old one, and its recipe says that it is of the file as it is now.
let loads = Date.now();
const urlOf = (filePath) => localFileUrl(filePath, /^(data|blob):/.test(filePath) ? null : loads++);

function loadImage(filePath) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    // media:// is CORS-enabled; without this the canvas is tainted and
    // toBlob throws (Electron 43 gotcha — see project_electron_43 notes).
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`could not load image: ${filePath}`));
    img.src = urlOf(filePath);
  });
}

function canvasToPng(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? blob.arrayBuffer().then(resolve, reject) : reject(new Error("toBlob failed"))),
      "image/png",
    );
  });
}

function findCollageTemplate(count, templateId) {
  const candidates = getTemplatesForCount(count);
  if (!candidates.length) throw new Error(`no collage template supports ${count} images`);
  if (!templateId) return candidates[0];
  const match = candidates.find((t) => t.id === templateId);
  if (!match) {
    throw new Error(
      `unknown template '${templateId}' for ${count} images — valid: ${candidates.map((t) => t.id).join(", ")}`,
    );
  }
  return match;
}

// ---- Handlers ---------------------------------------------------------------

// One collage page: load sources (the original, else its preview), render
// via the shared collageRender module, save + register like CollageOverlay.
async function handleCollage(payload) {
  const { files, templateId, canvasRatio, gap, padding, borderRadius, edgeBlend, bgColor, width, savePath, sourceAssetIds } = payload;
  const images = await Promise.all(
    files.map(async (f) => {
      try { return await loadImage(f.imagePath); }
      catch (e) { if (f.previewPath) return loadImage(f.previewPath); throw e; }
    }),
  );
  const template = findCollageTemplate(images.length, templateId);
  const canvas = renderCollagePage({
    images, template,
    canvasRatio: canvasRatio || 1,
    gap: gap ?? 0,
    padding: padding ?? 0,
    borderRadius: borderRadius ?? 0,
    edgeBlend: edgeBlend ?? 0,
    bgColor: bgColor || "#000000",
    width: width || 4096,
  });
  // Lossless, like CollageOverlay's export: saveImage encodes it once.
  const buffer = await canvasToPng(canvas);
  await api.saveImage(savePath, buffer, files[0].imagePath);
  // A collage has no recipe: that of a file it is written over goes.
  const asset = await api.quickRegister(savePath, files[0].imagePath, { collageSourceIds: sourceAssetIds, editRecipe: null });
  return { saved_path: savePath, template_id: template.id, width: canvas.width, height: canvas.height, asset };
}

// What a frame, or a document that may have one, is drawn with of the app's.
async function frameContext() {
  const [profile, logos] = await Promise.all([api.getWatermarkProfile?.().catch(() => null), loadLogoRegistry()]);
  return { profile: profile || {}, logos };
}

// Recipe-driven edit: geometry + canvas pad/bg/scrim + text/sticker layers, as a
// document saved by the editor's own save (editRecipe.js); or the whole `document`, as
// get_edit_recipe gives one (layerDocument.js). The photo's pixels are
// read from `pixelPath` (a RAW's rendition); the result is a version of
// `originPath`, with its EXIF, and in the catalog, or the edit failed.
async function handleEdit(payload) {
  if (payload.document) checkDocument(payload.document);
  const picture = await loadImage(payload.pixelPath);
  const ready = payload.document && await readyToSave(payload.document, payload, { picture, loadImage, ...await frameContext() });
  const saved = await (ready ? ready.save() : saveRecipe(payload, { picture, loadImage }));
  return {
    saved_path: saved.path,
    layers: payload.textOverlay ? 1 : payload.layers?.length ?? 0,
    asset: saved.asset,
    width: saved.width,
    height: saved.height,
    route: saved.route,
    // Drawn as large as a canvas draws, past its limit: the size the edit would have had.
    smaller: saved.smaller,
    recipe: saved.recipe,
    // What of the document is not to be seen on the file (checkDocument.js unseenIn), and how
    // many of its pictures there was nothing to draw of.
    ...(ready?.unseen.length ? { unseen: ready.unseen } : null),
    ...missingOf(saved),
  };
}

const missingOf = ({ missing }) => (missing ? { missing } : null);

const userFrameTemplates = async () => (await api.listFrameTemplates?.().catch(() => null)) || [];

// A frame template on a photo, as the editor puts it on, its options as its panels'
// commands, saved by the editor's own save (applyFrame.js). The photo's pixels are
// read from `pixelPath` (a RAW's rendition); the result is a version of `originPath`,
// with its EXIF, and in the catalog, or the frame failed.
// With a `document`, the edit stored with a file made of that photo, the template goes in
// place of the frame it has (reframe.js). What of it can't be drawn is no error then but the
// answer, { cannot }: the file can still be framed as it is.
async function handleFrame(payload) {
  const mine = await userFrameTemplates();
  // What is refused, before anything is loaded.
  const template = frameTemplateOf(payload, mine);
  if (payload.document) return replaceFrame(payload, template);
  const [picture, context] = await Promise.all([loadImage(payload.pixelPath), frameContext()]);
  return frameAnswer(await saveFrame(payload, { picture, mine, ...context }));
}

async function replaceFrame(payload, template) {
  let ready;
  try {
    const [picture, context] = await Promise.all([loadImage(payload.pixelPath), frameContext()]);
    const exif = labelledExif(exifFromItem(payload.exifItem || {}), context.logos);
    ready = await readyToSave(reframed(payload.document, template, { options: payload.options, exif }), payload, { picture, loadImage, ...context });
  } catch (error) {
    return { cannot: error?.message || String(error) };
  }
  return frameAnswer({ ...await ready.save(), template, camera: frameOf(ready.doc)?.params.mockup?.id });
}

// Whether the frame of a file saved with its edit can be replaced: { refusal }, null where it
// can (reframe.js). `answer`: getEditRecipe's of it.
const handleReframe = async ({ answer }) => ({ refusal: reframeRefusal(answer, { capabilities: api.capabilities }) });

function frameAnswer(saved) {
  return {
    saved_path: saved.path, template_id: saved.template.id, camera: saved.camera,
    width: saved.width, height: saved.height, asset: saved.asset, route: saved.route, smaller: saved.smaller,
    recipe: saved.recipe, ...missingOf(saved),
  };
}

// apply_frame's template and options, checked once before any photo is read (a RAW's
// first render takes seconds): throws as handleFrame would.
async function handleFrameCheck(payload) {
  checkFrame(payload, await userFrameTemplates());
  return {};
}

// What an agent can ask for — enumerations for edit_asset / apply_frame /
// render_collage parameter values. Frame templates include the user's own
// (user: true); their ids never change on rename.
async function handleCapabilities() {
  const mine = await userFrameTemplates();
  const collage = {};
  for (const [count, list] of Object.entries(TEMPLATES)) {
    collage[count] = list.map((t) => ({ id: t.id, name: t.name }));
  }
  return {
    frame_templates: [
      ...mine.map((t) => ({ id: t.id, name: t.name, family: "user", user: true })),
      ...FRAME_TEMPLATES.map((t) => ({ id: t.id, name: t.name, family: t.family })),
    ],
    fonts: FONT_OPTIONS.map((f) => f.family ?? f),
    collage_templates: collage,
    collage_group_sizes: GROUP_SIZE_OPTIONS,
    collage_max_per_page: MAX_TEMPLATE_COUNT,
    edit_layer_types: ["text", "sticker"],
    // apply_frame's options: the canvas ratios the editor offers (any W:H
    // works) and the cameras a mockup template can show.
    frame_ratios: ASPECTS,
    frame_cameras: frameCameras(),
  };
}

// ---- Registration -----------------------------------------------------------

const HANDLERS = {
  collage: handleCollage,
  edit: handleEdit,
  frame: handleFrame,
  frameCheck: handleFrameCheck,
  reframe: handleReframe,
  capabilities: handleCapabilities,
  // open_view is injected via deps at registration time
};

/**
 * Register the bridge. `deps.openView({view, assetIds})` is provided by App.jsx
 * (needs access to UI state setters). Returns a dispose function.
 */
export function registerRenderBridge(deps = {}) {
  const unsubscribe = api.onAgentRender(async ({ requestId, kind, payload }) => {
    try {
      let result;
      if (kind === "open_view") {
        if (!deps.openView) throw new Error("open_view is not available");
        result = await deps.openView(payload || {});
      } else {
        const handler = HANDLERS[kind];
        if (!handler) throw new Error(`unknown render kind: ${kind}`);
        result = await handler(payload || {});
      }
      api.sendAgentRenderResult(requestId, result ?? {});
    } catch (error) {
      console.error(`[renderBridge] ${kind} failed:`, error);
      api.sendAgentRenderResult(requestId, { error: error?.message || String(error) });
    }
  });
  return unsubscribe || (() => {});
}
