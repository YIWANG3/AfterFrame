// Rendering in the app's own pipeline, inside the renderer (agentBridge.askRenderer).
// Shape and ctx: see tools/index.js.

const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { TRANSCODE_RE, exportExtension } = require("../../../shared/formats.mjs");
const { thumbnailUrl } = require("./shared");

// A JPEG's quality as an agent asks for it, 92 where it does not: checked before the
// renderer is asked.
function qualityOf(args) {
  const quality = args.quality ?? 92;
  if (!Number.isInteger(quality) || quality < 1 || quality > 100) {
    throw new Error(`quality is a whole number from 1 to 100, not ${JSON.stringify(args.quality)}.`);
  }
  return quality;
}

// What the renderer refuses of an edit_asset recipe (src/components/editor/doc/agentRecipe.js,
// in its words), refused before the pixels are read: a RAW's first render takes seconds.
function recipeError({ geometry, layers }) {
  const turns = Number(geometry?.quarter_turns) || 0;
  if (!Number.isInteger(turns)) return `quarter_turns must be a whole number: ${turns}`;
  for (const layer of layers || []) {
    if (layer?.type !== "text" && layer?.type !== "sticker") return `unsupported layer type: ${layer?.type} (supported: text, sticker)`;
    if (layer.type === "text" && !layer.text) return "text layer requires text";
    if (layer.type === "sticker" && !layer.path) return "sticker layer requires path (absolute file path of a PNG)";
  }
  return null;
}

// Past what a canvas draws the renderer saves the result as large as one draws, the same
// shape (saveDocument's `smaller`), and the result says so.
const smallerOf = (out) => (out?.smaller ? { smaller: { width: out.smaller.w, height: out.smaller.h } } : null);

// The renderer's answer for a file it is to write at `savePath`. A file written but not
// in the catalog is a version of nothing that nothing reaches (delete_assets, the
// derived files' trash): it is removed, and the error says so. Only then: a renderer
// that did not answer in time may still put its file in the catalog.
async function inCatalogOrRemoved(savePath, ask) {
  try {
    return await ask();
  } catch (error) {
    if (String(error?.message).startsWith(`${savePath} was written but is not in the catalog`)) {
      await fs.promises.rm(savePath, { force: true });
      throw new Error(`${error.message}; the file was removed`, { cause: error });
    }
    throw error;
  }
}

module.exports = (ctx) => {
  const { deps, commands, port, requireCatalog, rememberPreview, withRawHdPreviews, derivedOutputDir, editSourceFor } = ctx;
  // The file an edit reads the asset's pixels from (a RAW's rendition), and what it is,
  // for the result: { source, source_error? }. A HEIC, PSD or TIFF drawn on a canvas is
  // drawn from the JPEG the app makes of it (media/protocol.js serves that), as
  // crop_assets says of its own: "transcode". The main process's save reads the file.
  const pixelsOf = async (detail) => (editSourceFor ? editSourceFor(detail) : { path: detail.image_path, source: "original" });
  const sourceOf = (edit, out) => ({
    source: edit.source === "original" && TRANSCODE_RE.test(String(edit.path)) && out?.route !== "sharp" ? "transcode" : edit.source,
    ...(edit.error ? { source_error: edit.error } : null),
  });

  function versionOf(assetId, newId, file) {
    if (!newId || !file) throw new Error("No registered version returned for the edit.");
    rememberPreview(newId, null, null);
    deps.broadcastCatalogChanged?.("assets", { ids: [assetId] });
    return {
      source_asset_id: assetId,
      new_asset_id: newId,
      path: file,
      thumbnail_url: thumbnailUrl(port, newId),
    };
  }

  async function renderEdit(assetId, recipe, format) {
    if (!deps.askRenderer) throw new Error("Render bridge unavailable.");
    const detail = await commands.assetDetail({ assetId });
    if (!detail?.image_path) throw new Error(`No file path for asset ${assetId}.`);
    // Resolve the pixels before the renderer's timeout starts: a RAW's
    // first render takes seconds. Register against the asset's own file.
    const edit = await pixelsOf(detail);
    const stem = path.parse(detail.image_path).name;
    const name = recipe.textOverlay
      ? `${stem}_text_${randomUUID().slice(0, 8)}.${exportExtension(detail.image_path)}`
      : `${stem}_edit_${Date.now()}.${format === "png" ? "png" : "jpg"}`;
    const savePath = path.join(derivedOutputDir(), name);
    const out = await inCatalogOrRemoved(savePath, () => deps.askRenderer("edit", {
      pixelPath: edit.path,
      originPath: detail.image_path,
      assetId: detail.asset_id ?? assetId,
      savePath,
      ...recipe,
    }));
    // add_text has always returned the catalog's canonical path, even
    // when its derived directory is reached through a symlink.
    const file = recipe.textOverlay ? out.asset?.image_path ?? out.saved_path : out.saved_path;
    return {
      ...versionOf(assetId, out.asset?.asset_id, file),
      width: out.width,
      height: out.height,
      ...smallerOf(out),
      ...sourceOf(edit, out),
    };
  }

  return [
    {
      name: "get_editor_capabilities",
      effect: "read",
      description:
        "Enumerations for the rendering tools: frame template ids, canvas ratios (frame_ratios) and the cameras a " +
        "mockup template can show (frame_cameras) for apply_frame, collage template ids per " +
        "photo count (render_collage), available fonts and layer types (edit_asset). Call before using those " +
        "tools when you need valid values.",
      inputSchema: { type: "object", properties: {} },
      async handler() {
        requireCatalog();
        if (!deps.askRenderer) throw new Error("Render bridge unavailable.");
        return await deps.askRenderer("capabilities", {}, { timeoutMs: 15_000 });
      },
    },
    {
      name: "render_collage",
      effect: "add",
      description:
        "Compose photos into collage pages with the app's collage renderer: the same layouts and drawing as its " +
        "collage tool. Each cell is drawn from the photo's original file (a RAW from its HD preview). " +
        "Without per_page: ONE page from all asset_ids (2-12). With per_page: batch mode — assets are chunked " +
        "into pages of that size. template_id (see get_editor_capabilities) must match the per-page photo " +
        "count; omit it for the default layout. Each page is saved as a new catalog asset linked to its " +
        "source photos. Requires the app window to be open.",
      inputSchema: {
        type: "object",
        properties: {
          asset_ids: { type: "array", items: { type: "string" } },
          template_id: { type: "string", description: "Collage layout id, e.g. '4-grid'; default first layout for the count" },
          per_page: { type: "number", description: "Batch mode: photos per page (2-12)" },
          ratio: { type: "number", description: "Canvas aspect ratio W/H, default 1 (square)" },
          gap: { type: "number", description: "Gap between cells in export px, default 0" },
          padding: { type: "number", description: "Outer margin in export px, default 0" },
          radius: { type: "number", description: "Cell corner radius in export px, default 0" },
          edge_blend: { type: "number", description: "Neighbouring photos cross-fade into each other across a band this many export px wide centred between their cells (corner radius then does not apply), default 0" },
          bg: { type: "string", description: "Background color, default #000000" },
          export_width: { type: "number", description: "Output width in px, default 4096" },
        },
        required: ["asset_ids"],
      },
      async handler(args) {
        requireCatalog();
        if (!deps.askRenderer) throw new Error("Render bridge unavailable.");
        const ids = (args.asset_ids || []).map(String).filter(Boolean);
        if (ids.length < 2) throw new Error("render_collage needs at least 2 asset_ids.");
        const perPage = args.per_page ? Math.max(1, Math.min(12, Math.round(args.per_page))) : ids.length;
        if (!args.per_page && ids.length > 12) throw new Error("A single page holds at most 12 photos — pass per_page for batch mode.");
        let details = [];
        for (const id of ids) {
          const detail = await commands.assetDetail({ assetId: id });
          if (!detail?.image_path) throw new Error(`No file path for asset ${id}.`);
          if (detail.asset_type === "audio") throw new Error("An audio track cannot be used in a collage.");
          details.push(detail);
        }
        // The renderer can't decode a RAW, so a RAW cell is drawn from its preview.
        details = await withRawHdPreviews(ids, details);
        const files = details.map((detail, i) => ({
          assetId: ids[i],
          imagePath: detail.image_path,
          previewPath: detail.image_preview_hd_path || detail.image_preview_path || null,
        }));
        const derivedDir = derivedOutputDir();
        const stamp = Date.now();
        const pages = [];
        for (let i = 0; i < files.length; i += perPage) pages.push(files.slice(i, i + perPage));
        // A trailing 1-photo remainder still renders (template "1-full").
        const results = [];
        for (let p = 0; p < pages.length; p++) {
          const page = pages[p];
          const savePath = path.join(derivedDir, `collage_${stamp}_p${p + 1}.jpg`);
          try {
            const out = await deps.askRenderer("collage", {
              files: page,
              templateId: page.length === perPage ? args.template_id || null : null,
              canvasRatio: args.ratio,
              gap: args.gap,
              padding: args.padding,
              borderRadius: args.radius,
              edgeBlend: args.edge_blend,
              bgColor: args.bg,
              width: args.export_width,
              savePath,
              sourceAssetIds: page.map((f) => f.assetId),
            });
            rememberPreview(out.asset?.asset_id, null, null);
            results.push({
              page: p + 1,
              new_asset_id: out.asset?.asset_id,
              template_id: out.template_id,
              width: out.width,
              height: out.height,
              path: out.saved_path,
              thumbnail_url: out.asset?.asset_id ? thumbnailUrl(port, out.asset.asset_id) : undefined,
            });
          } catch (error) {
            results.push({ page: p + 1, error: error.message });
          }
        }
        deps.broadcastCatalogChanged?.("assets", { ids });
        return { pages: results.length, results };
      },
    },
    {
      name: "add_text",
      effect: "add",
      description:
        "Add one text block to a new version of a photo. The block center (x,y) uses fractions of the upright " +
        "photo. Size is a fraction of its HEIGHT and stroke_width is in pixels. With the app window open this " +
        "uses edit_asset's text renderer, retaining JPEG, PNG or WebP and saving other formats as JPEG. " +
        "Without a window the sidecar draws the text with system fonts on supported originals. Handles CJK.",
      inputSchema: {
        type: "object",
        properties: {
          asset_id: { type: "string" },
          text: { type: "string" },
          x: { type: "number", description: "Normalized center x (0-1), default 0.5" },
          y: { type: "number", description: "Normalized center y (0-1), default 0.9" },
          size: { type: "number", description: "Font height as a fraction of image height, default 0.05" },
          color: { type: "string", description: "Hex color, default #FFFFFF" },
          stroke_color: { type: "string", description: "Outline color, default #000000" },
          stroke_width: { type: "number", description: "Outline width in px; default scales with size" },
          opacity: { type: "number", description: "0-1, default 1" },
          align: { type: "string", enum: ["left", "center", "right"] },
        },
        required: ["asset_id", "text"],
      },
      async handler(args) {
        requireCatalog();
        const assetId = String(args.asset_id);
        const text = String(args.text ?? "");
        if (!text.trim()) throw new Error("text is empty");
        if (args.align && !["left", "center", "right"].includes(args.align)) throw new Error("align must be left, center or right");
        if (args.stroke_width != null && !Number.isInteger(args.stroke_width)) throw new Error("stroke_width must be a whole number");
        const textOverlay = {
          text, x: args.x, y: args.y, size: args.size,
          color: args.color, strokeColor: args.stroke_color, strokeWidth: args.stroke_width,
          opacity: args.opacity, align: args.align,
        };
        // On macOS the last window can close while MCP stays up. Decide before
        // dispatch: a timed-out renderer could still register its version.
        if (deps.getMainWindow && !deps.getMainWindow()) {
          const saved = await commands.addText({ assetId, ...textOverlay });
          return versionOf(assetId, saved.asset_id, saved.image_path || saved.path);
        }
        return renderEdit(assetId, { textOverlay, quality: 95 });
      },
    },
    {
      name: "edit_asset",
      effect: "add",
      description:
        "Composite edit on one photo using the app's editor pipeline: geometry (crop rect / rotation / flip), " +
        "canvas margins with background color, and overlay layers (text with font/color/outline/glow/shadow, " +
        "sticker from a PNG path). Positions are fractions of the whole photo as quarter_turns and flip_x/flip_y " +
        "leave it (free_angle turns the photo under the crop, not this frame), before the crop: the crop's x, y, " +
        "w, h and each layer's x, y, which may lie outside the crop to put a layer in a margin. A text's size and " +
        "a sticker's scale are fractions of that photo's width; outline width, glow radius and shadow x, y, blur " +
        "are counted in 1/1920 of it. " +
        "Layers on the photo are drawn in the order given; a layer in a margin is drawn over every layer on the photo. " +
        "quarter_turns is a whole number (any other angle is free_angle's). A crop that reaches past the photo keeps the " +
        "size asked for: what no photo covers is black in a JPEG, transparent in a PNG, the margin colour with margins. " +
        "A RAW is edited from the picture the app's editor edits it from: its HD preview where that is the RAW's own " +
        "size, else the RAW rendered at full size, which the first time takes seconds (about one for 45 MP on an M3 " +
        "Mac; the render is kept); the result says which (source: original, hd, full-render, or transcode where a " +
        "HEIC, PSD or TIFF was drawn from the JPEG the app makes of it). " +
        "Past what a canvas can draw (16384 × 16384 pixels in all, or 65535 px along an edge) the result is drawn as " +
        "large as it can be, same shape, and says so (smaller: the width and height it saved). " +
        "Non-destructive: the result is a new derived version in the original's version stack (a RAW's is paired with " +
        "the RAW, with its EXIF, and heads a stack of its own); a file that could not be registered in the catalog is an " +
        "error, and removed. " +
        "Requires the app window to be open. For a plain crop use crop_assets; for a single text block use add_text (size relative to height).",
      inputSchema: {
        type: "object",
        properties: {
          asset_id: { type: "string" },
          geometry: {
            type: "object",
            properties: {
              crop: { type: "object", properties: { x: { type: "number" }, y: { type: "number" }, w: { type: "number" }, h: { type: "number" } } },
              quarter_turns: { type: "number" },
              free_angle: { type: "number" },
              flip_x: { type: "boolean" },
              flip_y: { type: "boolean" },
            },
          },
          canvas: {
            type: "object",
            description: "Optional margins: pad fractions of the cropped photo's short edge, bg color; and a scrim",
            properties: {
              pad: { type: "object", properties: { top: { type: "number" }, right: { type: "number" }, bottom: { type: "number" }, left: { type: "number" } } },
              bg: { type: "string", description: "Margin color, default #ffffff" },
              scrim: {
                type: "object",
                description: "A wash over the cropped photo, not over the margins, under the layers: keeps text on " +
                  "the photo legible. It covers a band of the cropped photo along one edge, or all of it",
                properties: {
                  mode: { type: "string", enum: ["solid", "gradient"], description: "Default gradient" },
                  color: { type: "string", description: "With mode solid: its color, default #000000" },
                  opacity: { type: "number", description: "Of the whole wash, 0-100, default 100" },
                  gradient: {
                    type: "object",
                    description: "With mode gradient. Default: #000000 from opacity 0 at the band's top to 0.7 at its bottom",
                    properties: {
                      angle: { type: "number", description: "The way the stops run, in degrees: 0 up, 90 right, default 180 (down)" },
                      stops: {
                        type: "array",
                        description: "Two or more",
                        items: {
                          type: "object",
                          properties: {
                            pos: { type: "number", description: "0-1, in the direction of angle" },
                            color: { type: "string", description: "#rrggbb" },
                            opacity: { type: "number", description: "0-1, default 1" },
                          },
                        },
                      },
                    },
                  },
                  edge: { type: "string", enum: ["bottom", "top", "left", "right"], description: "The side of the photo the band is on, default bottom" },
                  coverage: { type: "number", description: "How deep the band is, 0-1 of the cropped photo's height (top, bottom) or width (left, right); default 1, all of it" },
                },
              },
            },
          },
          layers: {
            type: "array",
            description: "Overlay layers: on the photo in the order given, those in a margin over them. type 'text': {text, x, y, size, font, color, align, bold, italic, rotation, opacity, outline{width,color}, glow{radius,color,opacity}, shadow{x,y,blur,color,opacity}}. type 'sticker': {path, x, y, scale, rotation, opacity}",
            items: { type: "object" },
          },
          format: { type: "string", enum: ["jpeg", "png"], description: "Default jpeg" },
          quality: { type: "number", description: "JPEG quality, a whole number 1-100, default 92; a PNG has none" },
        },
        required: ["asset_id"],
      },
      async handler(args) {
        requireCatalog();
        const { geometry, canvas, layers } = args;
        if (!geometry && !canvas && !layers?.length) throw new Error("Nothing to do — pass geometry, canvas and/or layers.");
        const quality = qualityOf(args);
        const refused = recipeError(args);
        if (refused) throw new Error(refused);
        return renderEdit(String(args.asset_id), {
          geometry: geometry || {}, canvas: canvas || {}, layers: layers || [], quality,
        }, args.format);
      },
    },
    {
      name: "apply_frame",
      effect: "add",
      description:
        "Apply a photo frame / EXIF watermark template (the app's Frame presets: borders and bars with camera, " +
        "lens and exposure text plus brand logo, polaroid, captions over the photo; margins made from the photo blurred or " +
        "its colours (family photo-bg); the photo played back on a camera's screen (family mockup)). " +
        "template ids come from get_editor_capabilities frame_templates, which also lists the user's own " +
        "templates saved in the editor (user: true); their text and logo follow each photo. EXIF is read from the photo " +
        "automatically. A built-in template takes options the way the editor's frame tool changes it: background, " +
        "background_blur, ratio, photo_corner, photo_shadow and, for a mockup template, camera. As in the editor, a " +
        "background made from the photo ('blur', 'palette') over a template's flat one also gives the photo rounded " +
        "corners and a shadow, and a margin where the template has none; photo_corner and photo_shadow, when given, win. " +
        "The frame's text and logos are coloured by the editor's rule: in a margin they turn light or dark to read " +
        "on its background; over the photo they are black or white by the pixels behind them. A user's saved " +
        "template is applied as saved. The frame waits up to 10 seconds for its fonts, logos and camera picture; " +
        "what is not ready by then is an error, and nothing is saved. " +
        "A RAW is framed from the picture the app's editor edits it from (the first call for a RAW may wait " +
        "seconds while it is rendered); each result says which (source: original, hd, full-render, or transcode where " +
        "a HEIC, PSD or TIFF was framed from the JPEG the app makes of it). " +
        "Past what a canvas can draw (16384 × 16384 pixels in all, or 65535 px along an edge) the result is drawn as " +
        "large as it can be, same shape, and says so (smaller: the width and height it saved). " +
        "Non-destructive: each result is a new derived version (a RAW's is paired with the RAW, with its EXIF); a file " +
        "that could not be registered in the catalog is an error, and removed. Requires the app window to be open.",
      inputSchema: {
        type: "object",
        properties: {
          asset_ids: { type: "array", items: { type: "string" } },
          template: { type: "string", description: "Frame template id" },
          background: { type: "string", description: "The margin: 'blur' (the photo blurred), 'palette' (a gradient of the photo's colours) or a colour as #rrggbb. Default: the template's" },
          background_blur: { type: "number", description: "With background 'blur': how blurred, 0-100 as on the editor's slider (default 50, or the template's)" },
          ratio: { type: "string", description: "Canvas ratio W:H, the margins widening to fill it (get_editor_capabilities frame_ratios: 1:1, 4:5, 3:4, 9:16; any W:H works), or 'none' for the photo's own shape. Default: the template's" },
          photo_corner: { type: "number", description: "The photo's corner rounding, 0-100 as on the editor's slider (0 square)" },
          photo_shadow: { type: "number", description: "The photo's drop shadow, 0-100 as on the editor's slider (0 none)" },
          camera: { type: "string", description: "Mockup templates only: the camera whose screen shows the photo, an id from get_editor_capabilities frame_cameras. Default 'auto': the photo's own camera, else its maker's" },
          quality: { type: "number", description: "JPEG quality, a whole number 1-100, default 92" },
        },
        required: ["asset_ids", "template"],
      },
      async handler(args) {
        requireCatalog();
        if (!deps.askRenderer) throw new Error("Render bridge unavailable.");
        const ids = (args.asset_ids || []).map(String).filter(Boolean);
        if (!ids.length) throw new Error("asset_ids is empty.");
        const quality = qualityOf(args);
        // The renderer checks them against the template (src/agent/frameOptions.js).
        const options = {
          background: args.background, backgroundBlur: args.background_blur, ratio: args.ratio,
          photoCorner: args.photo_corner, photoShadow: args.photo_shadow, camera: args.camera,
        };
        // The template and its options, once, before any photo is read: one that is
        // refused is refused for every photo, and a RAW is not rendered for it.
        const refused = await deps.askRenderer("frameCheck", { templateId: String(args.template), options })
          .then(() => null, (error) => error.message);
        if (refused) return { template: args.template, results: ids.map((id) => ({ source_asset_id: id, error: refused })) };
        const derivedDir = derivedOutputDir();
        const results = [];
        for (const id of ids) {
          try {
            const detail = await commands.assetDetail({ assetId: id });
            if (!detail?.image_path) throw new Error("no file path for asset");
            const edit = await pixelsOf(detail);
            const stem = path.basename(detail.image_path).replace(/\.[^.]+$/, "");
            const savePath = path.join(derivedDir, `${stem}_frame_${Date.now()}.jpg`);
            const out = await inCatalogOrRemoved(savePath, () => deps.askRenderer("frame", {
              pixelPath: edit.path,
              originPath: detail.image_path,
              templateId: String(args.template),
              exifItem: { image_metadata: detail.image_metadata, raw_metadata: detail.raw_metadata },
              savePath,
              options,
              quality,
            }));
            rememberPreview(out.asset?.asset_id, null, null);
            results.push({
              source_asset_id: id,
              new_asset_id: out.asset?.asset_id,
              camera: out.camera,
              width: out.width,
              height: out.height,
              ...smallerOf(out),
              path: out.saved_path,
              thumbnail_url: out.asset?.asset_id ? thumbnailUrl(port, out.asset.asset_id) : undefined,
              ...sourceOf(edit, out),
            });
          } catch (error) {
            results.push({ source_asset_id: id, error: error.message });
          }
        }
        deps.broadcastCatalogChanged?.("assets", { ids });
        return { template: args.template, results };
      },
    },
  ];
};
