// The recipe of a photo crop_assets cut (shared/editRecipe.mjs): the document of the photo
// turned and cut, nothing more, as it has no page to make one in. It is of the box that was
// cut, not of the one that was asked for: what leaves the turned photo is moved in and cut
// short (sharpLattice), and the document has to come out as the file is.

const path = require("node:path");
const { version: APP_VERSION } = require("../../package.json");
const { createArtboard, createDoc, createImageLayer } = require("../../shared/editDocument.mjs");
const { affine, cropFits, geometryFromLegacy, makeFrames, sharpLattice } = require("../../shared/editGeometry.mjs");
const { PHOTO_ID, SOURCE_ID, createRecipe, renditionOf } = require("../../shared/editRecipe.mjs");
const { exportFormatForTarget } = require("../../shared/formats.mjs");
const { qualityOf } = require("../../shared/saveQuality.mjs");

// The geometry of the whole pixels that processAndSave cut, given these options, of a photo
// of `s1` { w, h }.
function geometryOfCut({ quarterTurns, freeAngle, flipX, flipY, crop: asked }, s1) {
  const given = geometryFromLegacy({ quarterTurns, freeAngle, flipX, flipY, normalizedCrop: asked });
  const frames = makeFrames(given, { s1 });
  const { s2 } = frames;
  const { extract: { left, top, width, height }, bounds } = sharpLattice(frames);
  // Its centre from that of the turned photo, turned back.
  const [dx, dy] = affine.apply(affine.rotateDeg(-given.angle), [left + (width - bounds.width) / 2, top + (height - bounds.height) / 2]);
  const crop = { cx: (s2.w / 2 + dx) / s2.w, cy: (s2.h / 2 + dy) / s2.h, w: width / s2.w, h: height / s2.h };
  const geometry = { ...given, crop };
  return { ...geometry, overflow: !cropFits(geometry, s2) };
}

// As the editor makes one of a photo alone (doc/photoDoc.js).
function cropDocument(cut, s1, { assetId, path: file }) {
  return createDoc({
    sources: { [SOURCE_ID]: { assetId, path: file, rendition: "original", fingerprint: null, orientation: 1, s1Aspect: s1.w / s1.h } },
    artboards: [createArtboard({
      id: "artboard",
      name: path.basename(file),
      driver: PHOTO_ID,
      size: { mode: "hug", target: PHOTO_ID },
      children: [createImageLayer({ id: PHOTO_ID, source: { kind: "source", sid: SOURCE_ID }, geometry: geometryOfCut(cut, s1) })],
    })],
  });
}

/**
 * @param {Function} prepareEditRecipe  ../ipc/editAssets.js's
 * @param {object} made
 *   photo: { assetId, path, version }, its own file and which version of it was read
 *   saved: saveGeometry's result; source: editSourceFor's word for what it was to be cut from
 * @returns {Promise<object>} { recipe } or, where there is none, { recipe: null, reason }
 */
async function cropRecipe(prepareEditRecipe, { photo: { version, ...photo }, saved, source }) {
  const { options, s1 } = saved.cut;
  const { doc, reason } = await prepareEditRecipe({
    doc: cropDocument(options, s1, photo),
    sources: { [SOURCE_ID]: { ...photo, rendition: renditionOf({ source: saved.source ?? source }), version, pixelPath: options.sourcePath } },
  }).catch((error) => {
    // The photo is cut: that there is no recipe fails nothing.
    console.warn("[crop-assets] no recipe:", error?.message || error);
    return { doc: null, reason: "invalid" };
  });
  if (!doc) return { recipe: null, reason };
  const { width, height, fingerprint = null } = saved;
  return {
    recipe: createRecipe({
      doc,
      file: { format: exportFormatForTarget(saved.path), quality: qualityOf(options.quality), width, height, fingerprint },
      render: { route: "sharp", app: APP_VERSION },
      provenance: { via: "crop" },
    }),
  };
}

module.exports = { cropDocument, cropRecipe };
