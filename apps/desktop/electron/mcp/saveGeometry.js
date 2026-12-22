// crop_assets' cut: the geometry its arguments ask for (./cropGeometry.js) cut at
// full resolution by ../ipc/saveFile.js processAndSave (sharp), from the
// original — or, for an original sharp cannot decode, from a full-size JPEG of
// it (../media/protocol.js): a HEIC (sharp's libvips has no HEVC decoder) or a
// PSD, whose JPEG media:// shows in its place, or a BMP, which Chromium shows
// itself. Of the formats the registry renders for the browser, only TIFF sharp
// reads itself.
//
// The render is not a stand-in picked for convenience: it is what the editor
// works on, so the crop rect and the turns an agent passes are expressed in
// it. Its own orientation tag is what to turn by, never the original's: for a
// HEIC, ImageIO writes the container's irot into the render's tag, while the
// HEIC's EXIF orientation is a note viewers ignore. The EXIF still comes from
// the original, as the Pillow render (Windows, Linux) keeps only that tag.
//
// So the box is worked out of the size of the file that is cut, for each file
// tried: only that one's is right, and which file it is isn't known until
// sharp has tried.

const { familyOf, needsBrowserTranscode } = require("../../shared/formats.mjs");
const { uprightSize } = require("../ipc/saveFile");
const { cropBox } = require("./cropGeometry");

// processAndSave(options) → { path, width, height }; sizeOf(path) → { w, h }, the
// picture upright, or sharp's error; transcodeToJpeg(path) → the render's path
// or null (it logs its own failure); readSourceExif(path) → the original's EXIF
// for sharp's withExif, or null (../exif.js). `request` is cropRequest's,
// `options` the rest of processAndSave's: the files and the quality. What comes
// of it is processAndSave's, with `source: "transcode"` where it was cut from
// the render: crop_assets says so. `cut` is what it was, for its recipe
// (./cropRecipe.js): what processAndSave was given and the size of the file it cut.
async function saveGeometry({ processAndSave, sizeOf = uprightSize, transcodeToJpeg, readSourceExif }, options, request) {
  const { quarterTurns, freeAngle, flipX, flipY } = request;
  const cut = async (file) => {
    const s1 = await sizeOf(file.sourcePath);
    const given = { ...options, ...file, quarterTurns, freeAngle, flipX, flipY, crop: cropBox(request, s1).crop };
    return { ...(await processAndSave(given)), cut: { options: given, s1 } };
  };
  const { sourcePath } = options;
  try {
    return await cut({ sourcePath });
  } catch (error) {
    if (error instanceof RangeError) throw error; // cropBox's: no other file of it has more
    if (!transcodeToJpeg || !(needsBrowserTranscode(sourcePath) || familyOf(sourcePath) === "bmp")) throw error;
    const render = await transcodeToJpeg(sourcePath);
    if (!render) throw error;
    console.warn(`[crop-assets] sharp cannot read ${sourcePath}; cutting from its render`);
    const exif = await Promise.resolve()
      .then(() => readSourceExif?.(sourcePath))
      .catch((exifError) => {
        console.warn("[crop-assets] failed to read the original's EXIF:", exifError?.message || exifError);
        return null;
      });
    return { ...(await cut({ sourcePath: render, exif: exif || undefined })), source: "transcode" };
  }
}

module.exports = { saveGeometry };
