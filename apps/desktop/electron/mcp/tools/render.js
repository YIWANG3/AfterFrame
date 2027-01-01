// Rendering in the app's own pipeline, inside the renderer (agentBridge.askRenderer).
// Shape and ctx: see tools/index.js.

const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { TRANSCODE_RE, exportExtension } = require("../../../shared/formats.mjs");
const { DEFAULT_QUALITY, qualityOf, recipeError } = require("../../../shared/saveQuality.mjs");
const { createEditAgain, encodeOf } = require("../editAgain");
const { refused } = require("../recipeWords");
const { nameSuffix, recipeErrorOf, thumbnailUrl } = require("./shared");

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

// What of an edit its file is without, as sentences: the layers nothing is seen of, by the
// renderer's word for why (src/agent/checkDocument.js unseenIn), and the pictures and the
// frame's logos that could not be drawn.
const UNSEEN = { empty: "there are no words in it on this photo", outside: "it is outside the picture", noLogo: "the photo's camera has no logo" };
function notSeenOn({ unseen = [], missing = 0, missingLogos = 0 }) {
  const layers = Object.entries(UNSEEN).flatMap(([why, words]) => {
    const ids = unseen.filter((layer) => layer.why === why).map(({ id }) => `"${id}"`);
    return ids.length ? [`Nothing is seen of layer ${ids.join(", ")}: ${words}.`] : [];
  });
  if (missing) layers.push(`${missing} of the pictures could not be drawn, and ${missing > 1 ? "are" : "is"} not on the file.`);
  if (missingLogos) layers.push(`${missingLogos > 1 ? `${missingLogos} logos` : "The logo"} could not be drawn.`);
  return layers;
}
const noteOf = (sentences) => (sentences.some(Boolean) ? { note: sentences.filter(Boolean).join(" ") } : null);

// What a frame's words are read from.
const exifItemOf = (detail) => ({ image_metadata: detail.image_metadata, raw_metadata: detail.raw_metadata });

module.exports = (ctx) => {
  const { deps, commands, port, requireCatalog, rememberPreview, withRawHdPreviews, derivedOutputDir, editSourceFor, readGivenRecipe } = ctx;
  const { photoOfRecipe, toReframe } = createEditAgain({ commands, deps });

  // First in every tool here: without a window nothing is drawn, and a RAW must not be
  // rendered for seconds before that is said. There is no other drawing to fall back on.
  function requireRenderer() {
    if (!deps.askRenderer) throw new Error("Render bridge unavailable.");
    deps.requireWindow();
  }

  // The file an edit reads the asset's pixels from (a RAW's rendition), what it is and which
  // version of the asset's own file (server.js editSourceFor), for its recipe and the
  // result: { source, source_error? }. A HEIC, PSD or TIFF drawn on a canvas is
  // drawn from the JPEG the app makes of it (media/protocol.js serves that), as
  // crop_assets says of its own: "transcode". The main process's save reads the file.
  // `neutral`: a RAW's neutral render (server.js), for an edit made on it.
  const pixelsOf = async (detail, { neutral = false } = {}) => (editSourceFor ? editSourceFor(detail, { neutral }) : { path: detail.image_path, source: "original" });
  // What the renderer is told of the photo it draws on, and of what is read of it: `edit`,
  // pixelsOf's, of that photo or of a picture made of it (editAgain.js photosOf).
  // `metadataPath`: where its EXIF is, where that is not in its own file.
  const photoFor = (detail, assetId, edit, metadataPath = null) => ({
    pixelPath: edit.path,
    source: edit.source,
    version: edit.version ?? null,
    originPath: detail.image_path,
    ...(metadataPath ? { metadataPath } : null),
    assetId: detail.asset_id ?? assetId,
    ...(edit.neutral ? { neutral: true } : null),
  });
  const sourceOf = (edit, out) => ({
    source: edit.source === "original" && TRANSCODE_RE.test(String(edit.path)) && out?.route !== "sharp" ? "transcode" : edit.source,
    ...(edit.error ? { source_error: edit.error } : null),
  });

  // `detail`: the asset's, where it is known; picture, metadataPath: editAgain.js photosOf's.
  async function renderEdit(assetId, recipe, { format, detail: known = null, picture = null, metadataPath = null, neutral = false } = {}) {
    const detail = known ?? await commands.assetDetail({ assetId });
    if (!detail?.image_path) throw new Error(`No file path for asset ${assetId}.`);
    // Resolve the pixels before the renderer's timeout starts: a RAW's
    // first render takes seconds. Register against the asset's own file.
    const edit = await pixelsOf(picture ?? detail, { neutral });
    const stem = path.parse(detail.image_path).name;
    const name = recipe.textOverlay
      ? `${stem}_text_${randomUUID().slice(0, 8)}.${exportExtension(detail.image_path)}`
      : `${stem}_edit_${nameSuffix()}.${["png", "webp"].includes(format) ? format : "jpg"}`;
    const savePath = path.join(derivedOutputDir(), name);
    const out = await inCatalogOrRemoved(savePath, () => deps.askRenderer("edit", { ...photoFor(detail, assetId, edit, metadataPath), savePath, ...recipe }));
    // add_text has always returned the catalog's canonical path, even
    // when its derived directory is reached through a symlink.
    const file = recipe.textOverlay ? out.asset?.image_path ?? out.saved_path : out.saved_path;
    const newId = out.asset?.asset_id;
    if (!newId || !file) throw new Error("No registered version returned for the edit.");
    rememberPreview(newId, null, null);
    deps.broadcastCatalogChanged?.("assets", { ids: [assetId] });
    return {
      source_asset_id: assetId,
      new_asset_id: newId,
      path: file,
      thumbnail_url: thumbnailUrl(port, newId),
      width: out.width,
      height: out.height,
      ...smallerOf(out),
      ...sourceOf(edit, out),
      ...recipeErrorOf(out.recipe),
      ...noteOf(notSeenOn(out)),
    };
  }

  // edit_asset's `recipe`: the whole edit, drawn on the asset it is given with, or on that
  // one's original where the recipe is of it (editAgain.js).
  async function renderRecipe(args) {
    const assetId = String(args.asset_id);
    const given = await readGivenRecipe(args.recipe);
    const { format, quality } = encodeOf(args, given.encode);
    const { document, detail, picture, metadataPath, isRebased, isNeutral, note, madeOn } = await photoOfRecipe(assetId, given);
    if ((picture ?? detail).asset_type === "raw" && deps.capabilities().lutRaw === false) {
      if (given.lut) throw refused(given.lut.at, "on Windows a LUT does not go on a RAW yet. Take it out, or edit a picture made of the RAW (an AI repaint, a saved version). Nothing was saved.");
      // As the editor, which opens the saved file instead (shared/editDocument.mjs).
      if (isNeutral) throw new Error("The recipe was made on macOS's rendering of the RAW (rendition raw-neutral), which Windows can't make. Edit the saved file itself, or take the rendition out of the recipe's source to draw it on the camera's own picture, where the crop can be another. Nothing was saved.");
    }
    const photoId = isRebased ? String(detail.asset_id) : assetId;
    const made = await renderEdit(photoId, {
      document,
      needsDepth: given.needsDepth,
      exifItem: exifItemOf(detail),
      ...(madeOn ? { madeOnExif: exifItemOf(madeOn) } : null),
      ...(isRebased ? { derivedFrom: assetId } : null),
      quality,
    }, { format, detail, picture, metadataPath, neutral: isNeutral });
    return {
      ...made,
      ...(isRebased ? { source_asset_id: assetId, original_asset_id: photoId, rebased: true } : null),
      ...noteOf([note, given.note, made.note]),
    };
  }

  // apply_frame on one photo: { edit, out }, the pixels it was drawn of and the renderer's
  // answer. `again`: what that is told of an edit it draws anew (editAgain.js toReframe).
  async function renderFrame(assetId, detail, edit, asked, { metadataPath = null, ...again } = {}) {
    const stem = path.basename(detail.image_path).replace(/\.[^.]+$/, "");
    const savePath = path.join(derivedOutputDir(), `${stem}_frame_${nameSuffix()}.jpg`);
    return inCatalogOrRemoved(savePath, () => deps.askRenderer("frame", {
      ...photoFor(detail, assetId, edit, metadataPath), exifItem: exifItemOf(detail), savePath, ...asked, ...again,
    }));
  }

  // The same on a file saved with its edit: on its original, in place of the frame it has.
  // { edit, out, said }, or { said } where it can't be, for the file to be framed as it is.
  async function replaceFrame(assetId, again, asked) {
    const asItIs = (why) => ({ said: { rebased: false, reason: `Framed as the picture it is, with all that is on it: ${why.replace(/\.?( Nothing was saved\.)?$/, "")}.` } });
    if (again.reason) return asItIs(again.reason);
    const { original, picture, metadataPath, neutral } = again;
    let edit;
    try {
      edit = await pixelsOf(picture ?? original, { neutral });
    } catch (error) {
      return asItIs(error.message);
    }
    const originalId = String(original.asset_id);
    const out = await renderFrame(originalId, original, edit, asked, { ...again.edit, metadataPath });
    return out.cannot ? asItIs(out.cannot) : { edit, out, said: { original_asset_id: originalId, rebased: true } };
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
        requireRenderer();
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
        requireRenderer();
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
        const batch = nameSuffix();
        const pages = [];
        for (let i = 0; i < files.length; i += perPage) pages.push(files.slice(i, i + perPage));
        // A trailing 1-photo remainder still renders (template "1-full").
        const results = [];
        for (let p = 0; p < pages.length; p++) {
          const page = pages[p];
          const savePath = path.join(derivedDir, `collage_${batch}_p${p + 1}.jpg`);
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
        "photo. Size is a fraction of its HEIGHT and stroke_width is in pixels. Drawn by edit_asset's text " +
        "renderer; a JPEG, PNG or WebP stays one, other formats are saved as JPEG. Handles CJK. " +
        "The edit is stored with the result (get_edit_recipe reads it; recipe_error says why where it could not be). To " +
        "change words that are on a file already, don't write over them: change its recipe (edit_asset recipe). " +
        "Requires the app window to be open: without one it is an error, and nothing is read.",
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
        requireRenderer();
        const text = String(args.text ?? "");
        if (!text.trim()) throw new Error("text is empty");
        if (args.align && !["left", "center", "right"].includes(args.align)) throw new Error("align must be left, center or right");
        if (args.stroke_width != null && !Number.isInteger(args.stroke_width)) throw new Error("stroke_width must be a whole number");
        const textOverlay = {
          text, x: args.x, y: args.y, size: args.size,
          color: args.color, strokeColor: args.stroke_color, strokeWidth: args.stroke_width,
          opacity: args.opacity, align: args.align,
        };
        return renderEdit(String(args.asset_id), { textOverlay, quality: 95 });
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
        "error, and removed. The edit is stored with the result, to be changed later: get_edit_recipe reads it, and " +
        "recipe_error says why where it could not be stored (the file is saved all the same). " +
        "Two ways to say the edit: geometry, canvas and layers, as above; or recipe, the whole of it. To change an edit " +
        "that was saved (its words, the crop, a layer, the frame), read it with get_edit_recipe, change what is to be " +
        "another in the recipe you got, and pass that. Which asset_id goes with it: the file you read the recipe of (it " +
        "is drawn again on that file's original, and the result says rebased: true and original_asset_id), or the original " +
        "itself; both come out the same. With another photo's asset_id the edit is put on that photo, which must be of the " +
        "same shape. A recipe with pictures made of its photo in sources (an AI repaint, a new version: get_edit_recipe " +
        "sources with a via) goes with the file you read it of only: it is drawn on the one the photo's source names, may " +
        "name another of them there (the crop and what is on the photo are then fractions of that one, whose shape may be " +
        "another), and can have none added; the result is a version of the photo and has its EXIF. What can't be drawn as " +
        "the recipe says is an error that says where in it, and nothing is saved; what of it is not to be seen on the file " +
        "(words outside the picture, a camera without a logo) is in note, and so is a logo that can't be read or drawn. " +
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
          recipe: {
            type: "object",
            description: "The whole edit, in place of geometry, canvas and layers: get_edit_recipe's `recipe` as you got it but for " +
              "what you changed, or the `doc` in it alone. Start from one that was read; don't write one from nothing. New " +
              "layers need an id of their own. A picture is { kind: 'file', path } with an absolute path in the library's " +
              "folders, or the { kind: 'asset', sha1, ext } it has. The only adjustment is a LUT the user has, { id, kind: 'lut', " +
              "v: 1, strength: 0-1, lut: { id, name } }: one on the photo, and one on a picture put on it or beside it that is no " +
              "logo and no handwriting. A recipe's names are not those of layers: a text has text, fontSize, fontFamily and fillColor; on the photo a layer is at anchor and a " +
              "picture's scale is of the photo's width, beside it a layer is at place, and none is at both. A shape, { id, type: " +
              "'shape', shape: 'rect', 'ellipse', 'triangle', 'polygon', 'star', 'line' or 'arrow', width, height, fillColor }, " +
              "is as large as it says in the unit of a fontSize; a line has a width, its length, and a strokeColor. Texts, " +
              "pictures and shapes may be in a group, { id, type: 'group', kind: 'group', name, opacity, children }, on the photo, beside it or in " +
              "another: each stays at its own anchor or place, the group's opacity is that of all of it at once, and it has no " +
              "place, size or rotation of its own. A frame and a wash are in none. Opacities are 0-100; fontSize, outlines, glows " +
              "and shadows are in 1/1920 of the photo's width, beside the photo of the cropped photo's short edge; colors are " +
              "#rrggbb. A text with bind says what the photo's data does until its text is changed. A frame's words are changed " +
              "in the frame's overrides, { [key of the element in components]: { text } }, not in its template. A brand-logo is " +
              "always that of the camera that took the photo, on the photo and beside it; one on a photo that doesn't say " +
              "which took it stays as it is",
          },
          format: { type: "string", enum: ["jpeg", "png"], description: "Default jpeg; with a recipe, what its file is" },
          quality: { type: "number", description: `JPEG quality, a whole number 1-100, default ${DEFAULT_QUALITY}, or with a recipe its file's; a PNG has none` },
        },
        required: ["asset_id"],
      },
      async handler(args) {
        requireCatalog();
        requireRenderer();
        const { geometry, canvas, layers } = args;
        if (args.recipe !== undefined) {
          if (geometry || canvas || layers) throw new Error("A recipe is the whole edit: pass it without geometry, canvas and layers.");
          return renderRecipe(args);
        }
        if (!geometry && !canvas && !layers?.length) throw new Error("Nothing to do — pass geometry, canvas and/or layers, or a recipe.");
        const quality = qualityOf(args.quality);
        // What the renderer refuses, before the pixels are read: a RAW's first render
        // takes seconds.
        const refused = recipeError(args);
        if (refused) throw new Error(refused);
        return renderEdit(String(args.asset_id), {
          geometry: geometry || {}, canvas: canvas || {}, layers: layers || [], quality,
        }, { format: args.format === "png" ? "png" : "jpeg" });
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
        "automatically. A built-in template takes options the way the editor changes it: background, " +
        "background_blur, ratio, photo_corner, photo_shadow and, for a mockup template, camera. As in the editor, a " +
        "background made from the photo ('blur', 'palette') over a template's flat one also gives the photo rounded " +
        "corners and a shadow, and a margin where the template has none; photo_corner and photo_shadow, when given, win. " +
        "The frame's text and logos are coloured by the editor's rule: in a margin they turn light or dark to read " +
        "on its background; over the photo they are black or white by the pixels behind them. A user's saved " +
        "template is applied as saved. The frame waits up to 10 seconds for its fonts, logos and camera picture; " +
        "what is not ready by then is an error, and nothing is saved. A logo that can't be read or drawn is left out, or keeps the colour it had, and note says so. " +
        "A RAW is framed from the picture the app's editor edits it from (the first call for a RAW may wait " +
        "seconds while it is rendered); each result says which (source: original, hd, full-render, or transcode where " +
        "a HEIC, PSD or TIFF was framed from the JPEG the app makes of it). " +
        "Past what a canvas can draw (16384 × 16384 pixels in all, or 65535 px along an edge) the result is drawn as " +
        "large as it can be, same shape, and says so (smaller: the width and height it saved). " +
        "Non-destructive: each result is a new derived version (a RAW's is paired with the RAW, with its EXIF); a file " +
        "that could not be registered in the catalog is an error, and removed. " +
        "On a file that was saved with its edit (get_asset edit_source), pass that file: the frame goes in place of the " +
        "one it has, drawn again on the original, or on the AI repaint or new version of it that the edit is on, with the " +
        "edit's own text and stickers, and the result, filed with the original, says rebased: true and original_asset_id. " +
        "Options not given are the new template's, not the old frame's. Where that can't be, or the margins are no " +
        "template's, the picture is framed as it is, around whatever frame it has: rebased: false, and reason. One panel of a split photo is an error that names the " +
        "original to frame. The edit is stored with each result (get_edit_recipe; recipe_error says why where it could " +
        "not be). Requires the app window to be open.",
      inputSchema: {
        type: "object",
        properties: {
          asset_ids: { type: "array", items: { type: "string" } },
          template: { type: "string", description: "Frame template id" },
          background: { type: "string", description: "The margin: 'blur' (the photo blurred), 'palette' (a gradient of the photo's colours) or a colour as #rrggbb. Default: the template's" },
          background_blur: { type: "number", description: "With background 'blur': how blurred, 0-100 as on the editor's slider (default 50, or the template's)" },
          ratio: { type: "string", description: "Canvas ratio W:H, the margins widening to fill it (the usual ones: get_editor_capabilities' frame_ratios; any W:H works), or 'none' for the photo's own shape. Default: the template's" },
          photo_corner: { type: "number", description: "The photo's corner rounding, 0-100 as on the editor's slider (0 square)" },
          photo_shadow: { type: "number", description: "The photo's drop shadow, 0-100 as on the editor's slider (0 none)" },
          camera: { type: "string", description: "Mockup templates only: the camera whose screen shows the photo, an id from get_editor_capabilities frame_cameras. Default 'auto': the photo's own camera, else its maker's" },
          quality: { type: "number", description: `JPEG quality, a whole number 1-100, default ${DEFAULT_QUALITY}` },
        },
        required: ["asset_ids", "template"],
      },
      async handler(args) {
        requireCatalog();
        requireRenderer();
        const ids = (args.asset_ids || []).map(String).filter(Boolean);
        if (!ids.length) throw new Error("asset_ids is empty.");
        const quality = qualityOf(args.quality);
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
        const asked = { templateId: String(args.template), options, quality };
        const results = [];
        for (const id of ids) {
          try {
            const detail = await commands.assetDetail({ assetId: id });
            if (!detail?.image_path) throw new Error("no file path for asset");
            const again = await toReframe(id, detail);
            let { edit, out, said } = again ? await replaceFrame(id, again, asked) : {};
            if (!out) {
              edit = await pixelsOf(detail);
              out = await renderFrame(id, detail, edit, asked);
            }
            rememberPreview(out.asset?.asset_id, null, null);
            results.push({
              source_asset_id: id,
              ...said,
              new_asset_id: out.asset?.asset_id,
              camera: out.camera,
              width: out.width,
              height: out.height,
              ...smallerOf(out),
              path: out.saved_path,
              thumbnail_url: out.asset?.asset_id ? thumbnailUrl(port, out.asset.asset_id) : undefined,
              ...sourceOf(edit, out),
              ...recipeErrorOf(out.recipe),
              ...noteOf(notSeenOn(out)),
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
