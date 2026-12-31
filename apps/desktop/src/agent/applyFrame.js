// apply_frame saved as a document (R2's C8): the photo's document, the template put on as
// the editor puts it on and the options given as the commands of the artboard's panel
// (doc/frameDocument.js), laid out with an env made as the editor's is
// (state/frameEnv.js) once everything it is drawn with has come, and saved by
// saveDocument, the editor's own save. What it draws is the editor's of the same frame
// (e2e 159).

import { createBlobStore } from "../components/editor/doc/blobStore";
import { docFromAgentRecipe } from "../components/editor/doc/agentRecipe";
import { photoOf } from "../components/editor/doc/commands";
import { frameOf } from "../components/editor/doc/frameCommands";
import { framedDocument } from "../components/editor/doc/frameDocument";
import { FRAME_TEMPLATES } from "../components/editor/frameTemplates";
import { buildPreviewSource, getSourceDimensions, releaseCanvasImage } from "../components/editor/render/canvasHelpers";
import { layerDrawer } from "../components/editor/render/drawLayers";
import { previewContent } from "../components/editor/render/renderContent";
import { saveDocument } from "../components/editor/render/saveDocument";
import { envFor } from "../components/editor/state/frameEnv";
import { exifFromItem } from "../components/editor/state/useFrameResources";
import { hasFrameOptions } from "./frameOptions";
import { recipeOfAgent } from "./savedRecipe";

/** The template a payload names: a built-in, or one the user saved (`mine`). Throws on
 *  none, and on options for one of the user's. */
export function frameTemplateOf({ templateId, options }, mine = []) {
  const builtIn = FRAME_TEMPLATES.find((tpl) => tpl.id === templateId);
  const found = builtIn ?? mine.find((tpl) => tpl.id === templateId);
  if (!found) {
    const valid = [...FRAME_TEMPLATES, ...mine].map((tpl) => tpl.id).join(", ");
    throw new Error(`unknown frame template '${templateId}' — valid: ${valid}`);
  }
  // A template the user saved is the look they made: it is applied as it is.
  if (hasFrameOptions(options) && !builtIn) {
    throw new Error(`'${templateId}' is a template the user saved: it is applied as saved, without background, ratio, photo or camera options.`);
  }
  return found;
}

/** What apply_frame refuses of a template and its options before any photo is read: the
 *  template (frameTemplateOf), and its options put on a photo of no size in particular as
 *  the commands of the artboard's panel. Throws as saveFrame would; else the template. */
export function checkFrame(payload, mine = []) {
  const template = frameTemplateOf(payload, mine);
  const base = docFromAgentRecipe({}, { s1: { w: 1200, h: 800 }, source: { assetId: null, path: null }, blobs: createBlobStore() });
  framedDocument(base, template, { options: payload.options, exif: exifFromItem({}) });
  return template;
}

/**
 * Saves a photo in a frame template: a new file, a version of `originPath`'s with its EXIF,
 * registered in the catalog or an error. Nothing is written where what the frame is drawn
 * with has not come within `limit`.
 * @param {object} payload  the bridge's: { pixelPath, originPath, assetId, templateId,
 *   exifItem, savePath, options, quality }. pixelPath: the file the photo's pixels are read
 *   from (a RAW's rendition); originPath: the asset's own file; source, version: what
 *   pixelPath is of it, for the recipe (savedRecipe.js)
 * @param {object} context
 *   picture: pixelPath's picture, loaded
 *   mine: the user's saved templates; profile: the watermark profile; logos:
 *     loadLogoRegistry()'s
 *   limit: frameEnv.settle's; api: the bridge, src/api by default
 * @returns {Promise<object>} saveDocument's, with the template and the camera it settled on
 */
export async function saveFrame(payload, { picture, mine = [], profile = {}, logos = null, limit, api }) {
  const { pixelPath, originPath = pixelPath, assetId = null, exifItem, savePath, options, quality } = payload;
  const template = frameTemplateOf(payload, mine);
  const { width, height } = getSourceDimensions(picture);
  const blobs = createBlobStore();
  const base = docFromAgentRecipe({}, { s1: { w: width, h: height }, source: { assetId, path: originPath }, blobs });
  const { sid } = photoOf(base).source;
  // The photo as the editor sees it while nothing of it is edited: its preview, uncut.
  const preview = buildPreviewSource(picture);
  try {
    const frame = envFor({
      sid, source: picture, photoKey: pixelPath, exif: exifFromItem(exifItem || {}), profile, logos, blobs,
      cut: () => previewContent({ base: preview, rect: { x: 0, y: 0, width: preview.width, height: preview.height } }),
    });
    const doc = framedDocument(base, template, { options, exif: frame.exif });
    const layout = await frame.settle(doc, limit ? { limit } : undefined);
    const saved = await saveDocument(doc, {
      layout,
      sources: { [sid]: { picture, pixelPath, version: null } },
      blobs,
      pictures: layerDrawer(frame.pictures),
      logoError: frame.env.logoError,
      ...(api ? { api } : null),
    }, { savePath, originPath, metadataPath: originPath, register: "required", recipe: recipeOfAgent(doc, payload), format: "jpeg", quality });
    // The camera a mockup settled on ("auto" became the photo's own).
    return { ...saved, template, camera: frameOf(doc)?.params.mockup?.id };
  } finally {
    releaseCanvasImage(preview);
  }
}
