// crop_assets' rect / turn / flip mode: the geometry cut at full resolution
// by ../ipc/saveFile.js processAndSave (sharp), from the original — or, for an
// original sharp cannot decode, from the full-size JPEG media:// shows in its
// place (../media/protocol.js): a HEIC (sharp's libvips has no HEVC decoder)
// or a PSD. Of the formats the registry renders for the browser, only TIFF
// sharp reads itself.
//
// The render is not a stand-in picked for convenience: it is what the editor
// works on, so the crop rect and the turns an agent passes are expressed in
// it. Its own orientation tag is what to turn by, never the original's: for a
// HEIC, ImageIO writes the container's irot into the render's tag, while the
// HEIC's EXIF orientation is a note viewers ignore. The EXIF still comes from
// the original, as the Pillow render (Windows, Linux) keeps only that tag.
//
// No geometry is worked out here: the arguments go to processAndSave as they
// are, and it takes the orientation (../../shared/editGeometry.mjs) and the crop
// from the tag and size of the file it was handed. Only that file's are right,
// and which file it is isn't known until sharp has tried.

const { TRANSCODE_RE } = require("../../shared/formats.mjs");

// processAndSave(options) → { path, width, height }; transcodeToJpeg(path) →
// the render's path or null (it logs its own failure); readSourceExif(path) →
// the original's EXIF for sharp's withExif, or null (../exif.js). What came of
// it is processAndSave's, with `source: "transcode"` where it was cut from the
// render: crop_assets says so.
async function saveGeometry({ processAndSave, transcodeToJpeg, readSourceExif }, options) {
  try {
    return await processAndSave(options);
  } catch (error) {
    if (!transcodeToJpeg || !TRANSCODE_RE.test(String(options.sourcePath))) throw error;
    const render = await transcodeToJpeg(options.sourcePath);
    if (!render) throw error;
    console.warn(`[crop-assets] sharp cannot read ${options.sourcePath}; cutting from its render`);
    const exif = await Promise.resolve()
      .then(() => readSourceExif?.(options.sourcePath))
      .catch((exifError) => {
        console.warn("[crop-assets] failed to read the original's EXIF:", exifError?.message || exifError);
        return null;
      });
    return { ...(await processAndSave({ ...options, sourcePath: render, exif: exif || undefined })), source: "transcode" };
  }
}

module.exports = { saveGeometry };
