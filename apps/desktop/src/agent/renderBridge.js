// Renderer side of the agent render bridge (see electron/agentBridge.js).
// Handlers run the SAME rendering code the UI uses — collageRender for
// collages, saveEditedImage for edit recipes, renderFrame for frame presets —
// so agent output is laid out and drawn as the user's own export would be. A
// collage here reads every original; the collage tool's export reads one only
// where the HD preview is too small for the cell (collageExportSources), so
// the two can differ in fine detail, never in framing.
//
// Handlers are pure with respect to UI state: they never touch React state
// except through the injected `deps` (used only by open_view).

import { localFileUrl } from "../utils/format";
import TEMPLATES from "../components/collage/collageTemplates";
import { getTemplatesForCount } from "../components/collage/collageTemplates";
import { renderCollagePage } from "../components/collage/collageRender";
import { GROUP_SIZE_OPTIONS, MAX_TEMPLATE_COUNT } from "../components/collage/collageBatch";
import { saveEditedImage } from "../components/editor/render/saveImage";
import { drawLayersOnCanvas, loadLayerFonts } from "../components/editor/render/drawLayers";
import { isTextLayer, isStickerLayer, isOverlayLayer } from "../components/editor/layerStack";
import { createDefaultLayer, createStickerLayer, FONT_OPTIONS, measureTextWidthDOM } from "../components/editor/textState";
import { FRAME_TEMPLATES } from "../components/editor/frameTemplates";
import { labelledExif, loadLogoRegistry, prepareLogoNeed } from "../components/editor/render/brandLogos";
import { renderFrame, collectLogoNeeds, frameTextLayers } from "../components/editor/render/frameRender";
import { exifFromItem } from "../components/editor/state/useFrameTool";
import { isUserTemplate, logoElementOf, renderUserTemplate, templateTextLayers } from "../components/editor/frameUserTemplates";
import { prepareMockup } from "../components/editor/render/mockupRender";
import { ensurePersonalLogos, isPersonalLogoRef, personalLogoKey } from "../components/editor/render/personalLogos";
import { FRAME_RATIOS, frameCameras, hasFrameOptions, withFrameOptions } from "./frameOptions";
import api from "../api";

function loadImage(filePath) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    // media:// is CORS-enabled; without this the canvas is tainted and
    // toBlob throws (Electron 43 gotcha — see project_electron_43 notes).
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`could not load image: ${filePath}`));
    img.src = localFileUrl(filePath);
  });
}

function canvasToBuffer(canvas, mime = "image/jpeg", quality = 0.92) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? blob.arrayBuffer().then(resolve, reject) : reject(new Error("toBlob failed"))),
      mime,
      quality,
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
  const buffer = await canvasToBuffer(canvas, "image/png");
  await api.saveImage(savePath, buffer, files[0].imagePath);
  const asset = await api.quickRegister(savePath, files[0].imagePath, sourceAssetIds);
  return { saved_path: savePath, template_id: template.id, width: canvas.width, height: canvas.height, asset };
}

// Recipe-driven edit: geometry + canvas pad/bg/scrim + text/sticker layers,
// composited by the editor's own save pipeline (saveEditedImage).
async function handleEdit(payload) {
  const { imagePath, savePath, geometry = {}, canvas = {}, layers = [], quality } = payload;
  const sourceImage = await loadImage(imagePath);

  const stickerCache = new Map();
  const builtLayers = [];
  for (const spec of layers) {
    if (spec.type === "text") {
      if (!spec.text) throw new Error("text layer requires text");
      const overrides = {
        text: String(spec.text),
        x: spec.x ?? 0.5,
        y: spec.y ?? 0.5,
        // Recipe `size` is a fraction of image width; the editor's fontSize is
        // 1920-ref px (drawLayers scales by canvasWidth/1920).
        fontSize: (spec.size ?? 0.06) * 1920,
        align: spec.align || "center",
        rotation: spec.rotation ?? 0,
        opacity: spec.opacity != null ? Math.round(spec.opacity * 100) : 100,
      };
      if (spec.font) {
        const known = FONT_OPTIONS.find((f) => f.family === spec.font || f.label === spec.font);
        overrides.fontFamily = known ? known.family : String(spec.font);
      }
      if (spec.color) overrides.fillColor = String(spec.color);
      if (spec.bold != null) { overrides.bold = !!spec.bold; overrides.fontWeight = spec.bold ? 700 : 400; }
      if (spec.italic != null) overrides.italic = !!spec.italic;
      if (spec.outline) {
        overrides.strokeEnabled = true;
        overrides.strokeColor = spec.outline.color || "#000000";
        overrides.strokeWidth = spec.outline.width ?? 2;
      }
      if (spec.glow) {
        overrides.glow = true;
        overrides.glowColor = spec.glow.color || "#ffd76a";
        overrides.glowBlur = spec.glow.radius ?? 24;
        overrides.glowOpacity = spec.glow.opacity != null ? Math.round(spec.glow.opacity * 100) : 80;
      }
      if (spec.shadow) {
        overrides.shadow = true;
        overrides.shadowX = spec.shadow.x ?? 0;
        overrides.shadowY = spec.shadow.y ?? 4;
        overrides.shadowBlur = spec.shadow.blur ?? 8;
        overrides.shadowColor = spec.shadow.color || "#000000";
        overrides.shadowOpacity = spec.shadow.opacity != null ? Math.round(spec.shadow.opacity * 100) : 60;
      }
      builtLayers.push(createDefaultLayer(overrides));
    } else if (spec.type === "sticker") {
      const path = spec.path;
      if (!path) throw new Error("sticker layer requires path (absolute file path of a PNG)");
      const img = await loadImage(path);
      const src = img.src;
      stickerCache.set(src, img);
      builtLayers.push(createStickerLayer(
        { stickerPath: src, naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight },
        {
          x: spec.x ?? 0.5, y: spec.y ?? 0.5,
          scale: spec.scale ?? 0.4,
          rotation: spec.rotation ?? 0,
          opacity: spec.opacity != null ? Math.round(spec.opacity * 100) : 100,
        },
      ));
    } else {
      throw new Error(`unsupported layer type: ${spec.type} (supported: text, sticker)`);
    }
  }

  const quarterTurns = Number(geometry.quarter_turns) || 0;
  const freeAngle = Number(geometry.free_angle) || 0;
  const rect = geometry.crop;
  const pad = canvas.pad
    ? { top: canvas.pad.top || 0, right: canvas.pad.right || 0, bottom: canvas.pad.bottom || 0, left: canvas.pad.left || 0 }
    : { top: 0, right: 0, bottom: 0, left: 0 };

  await saveEditedImage({
    savePath,
    sourcePath: imagePath,
    sourceImage,
    transformedPreview: sourceImage, // truthiness gate only in the canvas path
    rotationDeg: quarterTurns * 90 + freeAngle,
    quarterTurns,
    freeAngle,
    flipX: !!geometry.flip_x,
    flipY: !!geometry.flip_y,
    normalizedCrop: rect
      ? { x: Number(rect.x) || 0, y: Number(rect.y) || 0, width: Number(rect.w), height: Number(rect.h) }
      : null,
    canvasPad: pad,
    canvasBg: canvas.bg ? { mode: "solid", color: String(canvas.bg) } : { mode: "solid", color: "#ffffff" },
    canvasScrim: canvas.scrim || null,
    layers: builtLayers,
    depthFieldCanvas: null,
    depthFeather: 0,
    drawLayersToCtx: (ctx, w, h, ls) => drawLayersOnCanvas(ctx, w, h, ls, stickerCache),
    nativeSaveSourcePath: imagePath,
    isLayerRenderable: (layer) => isTextLayer(layer) || isStickerLayer(layer) || isOverlayLayer(layer),
    quality,
  });
  // saveEditedImage already registered the file; re-register (idempotent
  // upsert) to obtain the asset payload for the agent.
  const asset = await api.quickRegister(savePath, imagePath);
  return { saved_path: savePath, layers: builtLayers.length, asset };
}

const userFrameTemplates = async () => (await api.listFrameTemplates?.().catch(() => null)) || [];

// Frame preset render — same flow as frame-lab / the editor's preset preview:
// renderFrame() composes bg + photo + scrim + generated text/logo layers. A
// user template (saved from the editor) is its layers placed on this photo
// (frameUserTemplates.renderUserTemplate), the same placement the editor uses.
async function handleFrame(payload) {
  const { imagePath, templateId, exifItem, savePath, options } = payload;
  const mine = await userFrameTemplates();
  const builtIn = FRAME_TEMPLATES.find((t) => t.id === templateId);
  const found = builtIn || mine.find((t) => t.id === templateId);
  if (!found) {
    const valid = [...FRAME_TEMPLATES, ...mine].map((t) => t.id).join(", ");
    throw new Error(`unknown frame template '${templateId}' — valid: ${valid}`);
  }
  // Options change a built-in's canvas (frameOptions.js); a template the user
  // saved is the look they made, and is applied as it is.
  if (hasFrameOptions(options) && !builtIn) {
    throw new Error(`'${templateId}' is a template the user saved: it is applied as saved, without background, ratio, photo or camera options.`);
  }
  const chosen = builtIn ? withFrameOptions(builtIn, options) : found;
  const photo = await loadImage(imagePath);
  const profile = (await api.getWatermarkProfile?.().catch(() => null)) || {};
  // Built-in marks with the user's choice of logo for each brand; frame text
  // names the camera as the app shows it.
  const logos = await loadLogoRegistry();
  const { registry, svgs } = logos;
  const exif = labelledExif(exifFromItem(exifItem || {}), logos);
  // A camera mockup: the photo's own camera, its picture loaded.
  const template = await prepareMockup(chosen, exif, photo.naturalWidth, photo.naturalHeight);
  const logoImages = new Map();
  // A user template asks for its logos by logoRef: the needs of a template
  // made of just those logo elements.
  const userLogo = (ref) => collectLogoNeeds({ elements: [logoElementOf(ref)] }, exif, registry, { outH: photo.naturalHeight })[0];
  const logoTemplate = isUserTemplate(template)
    ? { elements: template.layers.filter((l) => l.logoRef && !isPersonalLogoRef(l.logoRef)).map((l) => logoElementOf(l.logoRef)) }
    : template;
  for (const need of collectLogoNeeds(logoTemplate, exif, registry, { outH: photo.naturalHeight })) {
    const img = await prepareLogoNeed(need, svgs);
    if (img) logoImages.set(need.key, img);
  }
  // The text in its own fonts: the render measures and draws it at once, in a
  // fallback while a font loads, and a font nothing on screen has shown has
  // not started to (document.fonts.ready only waits for loads under way).
  // After the logos: a preset leaves out text a logo already says.
  await loadLayerFonts(isUserTemplate(template)
    ? templateTextLayers(template, { exif, profile })
    : frameTextLayers({ photo, exif, profile, template, registry, logoImages }));
  let canvas;
  if (isUserTemplate(template)) {
    const stickerImages = new Map();
    for (const layer of template.layers) {
      if (layer.type !== "sticker" || layer.logoRef || !layer.stickerPath || stickerImages.has(layer.stickerPath)) continue;
      try { stickerImages.set(layer.stickerPath, await loadImage(layer.stickerPath)); } catch { /* a moved sticker is left out */ }
    }
    // The user's own logos; one that is gone is left out, like a brand the
    // camera has no mark for.
    const personal = await ensurePersonalLogos(template.layers.map((l) => l.logoRef));
    canvas = renderUserTemplate({
      photo, template, exif, profile, measure: measureTextWidthDOM, stickerImages,
      logoFor: (ref) => {
        if (isPersonalLogoRef(ref)) return personal.get(personalLogoKey(ref)) || null;
        const need = userLogo(ref);
        return need ? logoImages.get(need.key) || null : null;
      },
    });
  } else {
    canvas = renderFrame({ photo, exif, profile, template, registry, logoImages });
  }
  const buffer = await canvasToBuffer(canvas);
  await api.saveImage(savePath, buffer, imagePath);
  const asset = await api.quickRegister(savePath, imagePath);
  // The camera a mockup settled on ("auto" became the photo's own).
  const camera = template.canvas?.mockup?.id || undefined;
  return { saved_path: savePath, template_id: template.id, camera, width: canvas.width, height: canvas.height, asset };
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
    // apply_frame's options: the canvas ratios the frame tool offers (any W:H
    // works) and the cameras a mockup template can show.
    frame_ratios: FRAME_RATIOS,
    frame_cameras: frameCameras(),
  };
}

// ---- Registration -----------------------------------------------------------

const HANDLERS = {
  collage: handleCollage,
  edit: handleEdit,
  frame: handleFrame,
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
