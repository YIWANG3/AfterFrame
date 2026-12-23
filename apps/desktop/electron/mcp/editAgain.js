// An asset that was saved with its edit (docs/edit-document.md, section 9): for the tools that
// draw that edit again on its original, and those that say why it isn't.
//
// The one reading of a stored recipe is ../editRecipes.js's (deps.getEditRecipe); what it means
// for opening it, and for putting another frame on it, the renderer says, by the editor's own
// rule (src/components/editor/openRecipe.js, src/agent/reframe.js), in a word each.

const { DEFAULT_QUALITY, qualityOf } = require("../../shared/saveQuality.mjs");
const { EXPORT_FORMATS } = require("../../shared/formats.mjs");
const { fingerprintOf, isUnchanged, lutOf } = require("../editRecipes");

// Those words as an agent is told them: what is so, for a sentence to go on with.
const WHY = {
  newer: "a later version of AfterFrame saved its edit",
  unsupported: "this computer can't draw all of its edit",
  unreadable: "its edit can't be read",
  notInLibrary: "its original is not in the library",
  missing: "its original is missing from the disk",
  offline: "its original is on a drive or a share that is not connected",
  sourceChanged: "its original has changed since it was saved",
  outputChanged: "the file has changed since it was saved",
  pictures: "a picture its edit was drawn with is gone",
  lut: "the LUT its edit was drawn with is gone or is another one now",
  ownMargins: "its margins, or what is placed beside the photo, are not a template's, and are kept",
  framedOriginal: "the photo it was made from has a frame of its own",
};
const whyOf = (word) => WHY[word] ?? word;

const idOf = (value) => (value === null || value === undefined ? null : String(value));

const CHANGED = "The original has changed since the recipe was stored: it is drawn on it as it is now.";

// Whether a photo's file is another by now than the recipe's fingerprint is of. One that can't
// be read, or that the recipe says nothing of, is not said to be.
async function hasChanged(fingerprint, file) {
  return !!fingerprint && !!(await fingerprintOf(file, { quick: false })) && !(await isUnchanged(fingerprint, file));
}

/**
 * Whether a RAW is to be the neutral render: the one the edit was made on, or what a LUT is
 * for that is new to the edit. One that was saved on the camera's own picture with its LUT (the
 * render had failed, or not come yet) is drawn on that again, as the editor and apply_frame do.
 * @param {object} given  readGivenRecipe's
 * @param {boolean} isOwn  whether it goes on the photo it says it is of
 * @param {object|null} stored  the document its file was saved with, where that was read
 */
function needsNeutral({ photo, lut }, isOwn, stored = null) {
  if (photo.rendition === "raw-neutral") return true;
  return !!lut && !(isOwn && (stored ? !!lutOf(stored) : lut.isStored));
}

// Whether a stored recipe has a frame template on, by its text: one this version can't read
// is asked too.
function hasFrame(text) {
  try {
    return JSON.parse(text).doc.artboards[0].children.some(({ type }) => type === "instance");
  } catch {
    return false;
  }
}

/** The format and quality of a file drawn by a recipe: those asked for, else the ones the
 *  recipe was saved at, else a JPEG of 92. */
function encodeOf(args, { format, quality } = {}) {
  const known = (value) => (Object.hasOwn(EXPORT_FORMATS, String(value)) ? value : null);
  const kept = Number.isInteger(quality) && quality >= 1 && quality <= 100 ? quality : DEFAULT_QUALITY;
  return { format: known(args.format) ?? known(format) ?? "jpeg", quality: qualityOf(args.quality ?? kept) };
}

module.exports = { WHY, whyOf, encodeOf, createEditAgain };

/**
 * @param {object} deps
 *   commands: the sidecar's (assetDetail, getEditRecipe); deps: the tools' (server.js), of
 *   which getEditRecipe and askRenderer
 */
function createEditAgain({ commands, deps }) {
  async function detailOf({ assetId }) {
    const detail = await commands.assetDetail({ assetId });
    if (!detail?.image_path) throw new Error(`No file path for asset ${assetId}.`);
    return detail;
  }

  /**
   * The photo a recipe is drawn on where an agent names `assetId` with it: that asset; or its
   * original, where the asset is a file saved with its edit and the recipe is of the original.
   * On the file itself the edit would be there twice.
   * @param {object} given  readGivenRecipe's (givenRecipe.js)
   * @returns {Promise<{ detail, isRebased, isNeutral, note, madeOn }>} isNeutral: needsNeutral's;
   *   madeOn: the details of the photo the recipe is of, where it is drawn on another: {} where
   *   there is no telling which it is of, or that is not in the library any more
   */
  async function photoOfRecipe(assetId, given) {
    const { photoId } = given;
    const detail = await detailOf({ assetId });
    if (photoId === assetId) {
      return { detail, isRebased: false, isNeutral: needsNeutral(given, true), note: await hasChanged(given.photo.fingerprint, detail.image_path) ? CHANGED : null };
    }
    const itself = async () => ({
      detail, isRebased: false, isNeutral: needsNeutral(given, false), note: null,
      madeOn: photoId ? await commands.assetDetail({ assetId: photoId }).catch(() => ({})) : {},
    });
    if (!photoId || !detail.edit_source) return itself();
    const answer = await deps.getEditRecipe(assetId);
    const source = answer?.source;
    // Its original may have another id by now than when it was saved.
    const was = answer?.recipe?.doc?.sources?.s1?.assetId;
    if (![idOf(source?.assetId), idOf(was)].includes(photoId)) return itself();
    if (source?.state !== "present") {
      const word = !source ? "notInLibrary" : source.state === "missing" ? "missing" : "offline";
      throw new Error(`The recipe is of the original of asset ${assetId}, and can't be drawn: ${whyOf(word)}. On the file itself the edit would be there twice.`);
    }
    return {
      detail: await detailOf(source),
      isRebased: true,
      isNeutral: needsNeutral(given, true, answer.recipe.doc),
      note: source.changed ? CHANGED : null,
    };
  }

  // Whether the photo, or one it was itself made from, has a frame in its pixels: another one
  // would go around that.
  async function isFramedUnder(assetId) {
    const seen = new Set();
    for (let id = idOf(assetId); id && !seen.has(id);) {
      seen.add(id);
      const stored = await commands.getEditRecipe(id);
      if (hasFrame(stored?.recipe_text)) return true;
      id = idOf(stored?.source?.asset_id);
    }
    return false;
  }

  /**
   * How another frame goes on an asset: null for a photo, as ever; for a file saved with its
   * edit, in place of the frame that has, on its original; or why it can't, and the file is
   * framed as it is. Throws for one panel of a split photo.
   * @returns {Promise<null | { reason: string } | { original: object, edit: object }>}
   *   original: the original's details; edit: what the renderer is told of the edit
   *   (src/agent/renderBridge.js handleFrame's `document` …), `neutral` for its pixels
   */
  async function toReframe(assetId, detail) {
    if (!detail.edit_source) return null;
    const { slice, asset_id: originalId, name } = detail.edit_source;
    if (slice) {
      throw new Error(`Asset ${assetId} is panel ${slice.index + 1} of ${slice.count} of a split photo, and a frame goes on a whole one: frame its original, ${originalId ? `asset ${originalId}` : `${name}, which is not in the library`}.`);
    }
    const answer = await deps.getEditRecipe(assetId);
    if (!answer) return null; // deleted, or saved over, since
    const { refusal } = await deps.askRenderer("reframe", { answer });
    if (refusal) return { reason: whyOf(refusal) };
    if (await isFramedUnder(answer.source.assetId)) return { reason: whyOf("framedOriginal") };
    return {
      original: await detailOf(answer.source),
      edit: {
        document: answer.doc,
        neutral: answer.doc.sources.s1.rendition === "raw-neutral",
        needsDepth: answer.recipe.render.maskKeys !== null,
        derivedFrom: assetId,
      },
    };
  }

  return { photoOfRecipe, toReframe };
}
