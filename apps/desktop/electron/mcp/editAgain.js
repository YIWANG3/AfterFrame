// An asset that was saved with its edit (docs/edit-document.md, section 9): for the tools that
// draw that edit again on its original, and those that say why it isn't.
//
// The one reading of a stored recipe is ../editRecipes.js's (deps.getEditRecipe); what it means
// for opening it, and for putting another frame on it, the renderer says, by the editor's own
// rule (src/components/editor/openRecipe.js, src/agent/reframe.js), in a word each.

const { DEFAULT_QUALITY, qualityOf } = require("../../shared/saveQuality.mjs");
const { SOURCE_ID, sourceIdOf, versionsOf, viaOf } = require("../../shared/editRecipe.mjs");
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
// Where the edit is on a picture made of its original, what is said there of the original is
// said of that one, by how it was made (editRecipe.mjs viaOf).
const MADE = { repaint: "the AI repaint its edit is on", flatten: "the new version its edit is on" };
const whyOf = (word, via = null) => (MADE[via] ? WHY[word]?.replace("its original", MADE[via]) : WHY[word]) ?? word;

const idOf = (value) => (value === null || value === undefined ? null : String(value));

const capital = (text) => `${text[0].toUpperCase()}${text.slice(1)}`;
const changedNote = (via = null) => `${capital(MADE[via] ?? "the original")} has changed since the recipe was stored: it is drawn on it as it is now.`;

// Neither file that has it is there: not the photo's, not the one that was saved.
const NO_METADATA = "The photo's own file can't be read now, nor can the saved one: nothing of the camera, date or place is in the new file.";

// Why a picture is not drawn on, by what became of it (editRecipes.js).
const goneWord = ({ state }) => (["notInLibrary", "missing"].includes(state) ? state : "offline");

// Whether a photo's file is another by now than the recipe's fingerprint is of. One that can't
// be read, or that the recipe says nothing of, is not said to be.
async function hasChanged(fingerprint, file) {
  return !!fingerprint && !!(await fingerprintOf(file, { quick: false })) && !(await isUnchanged(fingerprint, file));
}

/**
 * Whether a RAW is to be the neutral render: the one the edit was made on, or what a LUT is
 * for that is new to the photo. One that was saved on the camera's own picture with its LUT (the
 * render had failed, or not come yet) is drawn on that again, as the editor and apply_frame do.
 * @param {object} given  readGivenRecipe's
 * @param {boolean} isOwn  whether it goes on the photo it says it is of
 * @param {object|null} stored  the document its file was saved with, where that was read. A LUT
 *   on a picture made of the photo was never on the photo itself
 */
function needsNeutral({ photo, lut }, isOwn, stored = null) {
  if (photo.rendition === "raw-neutral") return true;
  const wasGraded = stored ? sourceIdOf(stored) === SOURCE_ID && !!lutOf(stored) : lut?.isStored;
  return !!lut && !(isOwn && wasGraded);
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

// A document's sources where the library has each now.
const placedNow = (sources, now) => Object.fromEntries(Object.entries(sources).map(([sid, source]) => (
  [sid, { ...source, assetId: idOf(now[sid].assetId) ?? source.assetId, path: now[sid].path }]
)));

// A given document with its sources as its file was saved with them. Which of them it still has,
// and which it uses, is all an agent may change there: each is one of its file's.
function withStoredSources(doc, stored, now) {
  const [board] = doc.artboards;
  const [photo, ...rest] = board.children;
  const has = (sid) => Object.hasOwn(doc.sources, sid);
  return {
    ...doc,
    sources: placedNow(Object.fromEntries(Object.entries(stored.sources).filter(([sid]) => has(sid))), now),
    artboards: [{ ...board, children: [{ ...photo, sourceVersions: versionsOf(stored).filter(({ source }) => has(source.sid)) }, ...rest] }],
  };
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

  // What an edit of `saved` (its details) is drawn on, by getEditRecipe's answer: { original,
  // picture, metadataPath }. original: whose version the new file is, and whose EXIF it has;
  // picture: the one made of the original that is drawn, null for the original itself;
  // metadataPath: the saved file, which has the same EXIF, where the original's can't be read:
  // for an edit on another picture it is enough that the original is in the library.
  async function photosOf({ source, sources }, sid, saved) {
    const [original, picture] = await Promise.all([detailOf(source), sid === SOURCE_ID ? null : detailOf(sources[sid])]);
    return { original, picture, metadataPath: source.state === "present" ? null : saved.image_path };
  }

  /**
   * The photo a recipe is drawn on where an agent names `assetId` with it: that asset; or its
   * original, where the asset is a file saved with its edit and the recipe is of the original.
   * On the file itself the edit would be there twice. One that has pictures made of its photo
   * is only drawn with those its file was saved with, whichever of them it uses.
   * @param {object} given  readGivenRecipe's (givenRecipe.js)
   * @returns {Promise<{ document, detail, picture, metadataPath, isRebased, isNeutral, note, madeOn }>}
   *   document: the recipe's, on that photo; detail: the photo's; picture, metadataPath:
   *   photosOf's; isNeutral: needsNeutral's; madeOn: the details of the photo the recipe is of,
   *   where it is drawn on another: {} where there is no telling which it is of, or that is not
   *   in the library any more
   */
  async function photoOfRecipe(assetId, given) {
    const { doc, photoId, made } = given;
    const detail = await detailOf({ assetId });
    const hasMade = Object.keys(made).length > 0;
    const on = ({ asset_id: id, image_path: file }) => ({ ...doc, sources: placedNow(doc.sources, { [SOURCE_ID]: { assetId: id ?? assetId, path: file } }) });
    if (!hasMade && photoId === assetId) {
      return {
        document: on(detail), detail, isRebased: false, isNeutral: needsNeutral(given, true),
        note: await hasChanged(given.photo.fingerprint, detail.image_path) ? changedNote() : null,
      };
    }
    const answer = detail.edit_source && (photoId || hasMade) ? await deps.getEditRecipe(assetId) : null;
    const written = answer?.recipe?.doc;
    // Each may have another id by now than when the file was saved.
    const isItsOwn = (sid, id) => id !== null && [idOf(answer?.sources[sid]?.assetId), idOf(written?.sources?.[sid]?.assetId)].includes(id);
    if (hasMade) {
      const other = Object.entries({ [SOURCE_ID]: photoId, ...made }).find(([sid, id]) => !answer?.doc || !isItsOwn(sid, id));
      if (other) {
        throw new Error(`Source ${other[0]} of the recipe is none that asset ${assetId} was saved with. A recipe with pictures made of its photo (an AI repaint, a new version) is handed back with the asset_id of the file it was read of, and with no other sources than it has there. To draw it on a photo itself, take the others out: only s1 in sources, s1 as the photo's source, and none in its sourceVersions.`);
      }
    } else if (!isItsOwn(SOURCE_ID, photoId)) {
      if (Object.keys(answer?.sources ?? {}).some((sid) => isItsOwn(sid, photoId))) {
        throw new Error(`The recipe has a picture made of the photo of asset ${assetId} as its only source. Leave s1, the photo itself, in sources beside it, and it among the photo's sourceVersions, as you read them.`);
      }
      return {
        document: on(detail), detail, isRebased: false, isNeutral: needsNeutral(given, false), note: null,
        madeOn: photoId ? await commands.assetDetail({ assetId: photoId }).catch(() => ({})) : {},
      };
    }
    const { source, sources } = answer;
    const own = hasMade ? withStoredSources(doc, answer.doc, sources) : doc;
    const inUse = sourceIdOf(own);
    const via = viaOf(own, inUse);
    const drawn = source ? sources[inUse] : sources[SOURCE_ID];
    if (drawn.state !== "present") {
      throw new Error(`The recipe is of the original of asset ${assetId}, and can't be drawn: ${whyOf(goneWord(drawn), source && via)}. On the file itself the edit would be there twice.`);
    }
    const { original, picture, metadataPath } = await photosOf(answer, inUse, detail);
    return {
      document: hasMade ? own : on(original),
      detail: original, picture, metadataPath,
      isRebased: true,
      isNeutral: !picture && needsNeutral(given, true, answer.doc),
      note: [drawn.changed && changedNote(via), metadataPath && !answer.output.version && NO_METADATA].filter(Boolean).join(" ") || null,
    };
  }

  // Whether a photo, or one it was itself made from, has a frame in its pixels: another one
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
   * @returns {Promise<null | { reason: string } | { original, picture, metadataPath, neutral, edit }>}
   *   original, picture, metadataPath: photosOf's; neutral: whether its pixels are a RAW's
   *   neutral render; edit: what the renderer is told of the edit (src/agent/renderBridge.js
   *   handleFrame's `document` …)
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
    if (refusal) return { reason: whyOf(refusal.reason, refusal.via) };
    const { doc, sources } = answer;
    const inUse = sourceIdOf(doc);
    for (const sid of new Set([inUse, SOURCE_ID])) {
      if (await isFramedUnder(sources[sid].assetId)) return { reason: whyOf("framedOriginal") };
    }
    return {
      ...await photosOf(answer, inUse, detail),
      neutral: doc.sources[inUse].rendition === "raw-neutral",
      edit: {
        document: { ...doc, sources: placedNow(doc.sources, sources) },
        needsDepth: answer.recipe.render.maskKeys !== null,
        derivedFrom: assetId,
      },
    };
  }

  return { photoOfRecipe, toReframe };
}
