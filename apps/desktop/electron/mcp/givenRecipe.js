// What an agent hands edit_asset as a recipe: one get_edit_recipe gave it, changed or not, or
// a document of its own (docs/edit-document.md, section 9). None of it is trusted: not its
// ids, nor what it says of the photo, and above all not where it says a picture is. What can't
// be drawn as it says is refused, with where in it that is, before a photo is read.
//
// What a document is, shared/editRecipe.mjs says (readRecipe); here is what an agent may have
// otherwise put right, and what has to be asked of this computer.

const fs = require("node:fs");
const path = require("node:path");
const { migrateDoc, validateDoc, walkNodes } = require("../../shared/editDocument.mjs");
const {
  FRAME_ID, MAX_RECIPE_BYTES, PHOTO_ID, SOURCE_ID, isAnyBehind, mapLuts, mapPictures, readRecipe,
} = require("../../shared/editRecipe.mjs");
const { findLuts, isWhole, placedIn, withLuts } = require("../editRecipes");
const { withTypedWords } = require("./boundWords");
const { said, refused } = require("./recipeWords");
const { undrawnIn } = require("./undrawnRecipe");

// A document's own values are about a dozen deep. Whatever reads one goes down it by calling
// itself, and one that is all brackets would take more stack than there is.
const MAX_NESTING = 64;

const isObject = (value) => value !== null && typeof value === "object";

// Where it goes deeper than a document does, or null.
function tooDeepIn(value) {
  let level = [{ value, at: "" }];
  for (let depth = 0; level.length; depth += 1) {
    if (depth > MAX_NESTING) return level[0].at;
    level = level.flatMap((from) => (isObject(from.value)
      ? Object.entries(from.value).map(([key, item]) => ({ value: item, at: from.at ? `${from.at}.${key}` : key })) : []));
  }
  return null;
}

// As it is stored, a recipe is no larger: refused before it is drawn, and not kept after.
function checkSize(value) {
  let bytes;
  try {
    bytes = Buffer.byteLength(JSON.stringify(value));
  } catch {
    throw refused("", "it is nested too deep to be read");
  }
  if (bytes > MAX_RECIPE_BYTES) throw refused("", `it is ${bytes} bytes, and a recipe has at most ${MAX_RECIPE_BYTES} (too-large)`);
  const at = tooDeepIn(value);
  if (at) throw refused(at.length > 80 ? `${at.slice(0, 80)}…` : at, "it is nested too deep (too-deep)");
}

// ── Its names ────────────────────────────────────────────────────────────────

// A sound document's nodes and sources by other ids, with all that refers to them: `name(id)`,
// `nameOf(sid)`.
function withNames(doc, nameOf, name) {
  const [board] = doc.artboards;
  const ofSource = (source) => {
    if (source?.kind === "source") return { ...source, sid: nameOf(source.sid) };
    return typeof source?.bind === "string" ? { ...source, bind: name(source.bind) } : source;
  };
  const ofBind = (bind) => (typeof bind?.from === "string" ? { ...bind, from: name(bind.from) } : bind);
  const ofPart = (part) => ({
    ...part,
    ...(part?.source ? { source: ofSource(part.source) } : null),
    ...(part?.bind ? { bind: ofBind(part.bind) } : null),
  });
  const ofNode = (node) => ({
    ...ofPart(node),
    id: name(node.id),
    ...(node.children ? { children: node.children.map(ofNode) } : null),
    ...(node.slots?.photo ? { slots: { ...node.slots, photo: name(node.slots.photo) } } : null),
    ...(node.overrides ? { overrides: Object.fromEntries(Object.entries(node.overrides).map(([key, own]) => [key, ofPart(own)])) } : null),
  });
  return {
    ...doc,
    sources: Object.fromEntries(Object.entries(doc.sources).map(([sid, source]) => [nameOf(sid), source])),
    artboards: [{
      ...board,
      driver: name(board.driver),
      size: { ...board.size, target: name(board.size.target) },
      fill: typeof board.fill?.from === "string" ? { ...board.fill, from: name(board.fill.from) } : board.fill,
      children: board.children.map(ofNode),
    }],
  };
}

// The document with the names the editor finds its photo, its source and its frame by
// (editRecipe.mjs), or null for one that isn't sound: readRecipe says what is wrong with that.
// Two nodes that come to one name are said there too. Of more sources than one each keeps its
// name: by that it is one of the file's the recipe was read of (editAgain.js).
function withOwnNames(raw) {
  let doc;
  try {
    ({ doc } = migrateDoc(raw));
  } catch {
    return null;
  }
  if (validateDoc(doc).length) return null;
  const { children, driver } = doc.artboards[0];
  const inUse = children.find(({ id }) => id === driver)?.source?.sid;
  if (!inUse) return null;
  const isOnlyOne = Object.keys(doc.sources).length === 1;
  const names = new Map([[driver, PHOTO_ID]]);
  const frame = children.find(({ type }) => type === "instance");
  if (frame) names.set(frame.id, FRAME_ID);
  return withNames(doc, (sid) => (isOnlyOne && sid === inUse ? SOURCE_ID : sid), (id) => names.get(id) ?? id);
}

// ── What of it is drawn ──────────────────────────────────────────────────────

// The adjustments that are drawn, each a LUT (mapLuts's). One that is turned off is not, so its
// LUT need not be there.
function drawnLuts(doc) {
  const drawn = [];
  mapLuts(doc, (one) => { if (one.enabled) drawn.push(one); });
  return drawn;
}

// 1 of 100 is next to nothing: whoever writes it most likely means all of it.
const faintLayers = (doc) => {
  const ids = [];
  walkNodes(doc, ({ id, opacity }) => { if (opacity === 1) ids.push(`"${id}"`); });
  return ids;
};

/**
 * @param {object} deps
 *   catalogPath() → the open library; capabilities() → this computer's flags
 *   isAllowed(path) → media://'s check; personalLogos() → the user's logos ([{ id }])
 *   luts() → the LUT library (features/lut/electron/lutLibrary.js), null where there is none
 */
function createGivenRecipe({ catalogPath, capabilities, isAllowed, personalLogos, luts }) {
  // Why a picture can't be used, or null. What may not be read is not told from what isn't there.
  async function problemOf({ ref, at, place }) {
    if (ref.kind === "file") {
      const file = path.isAbsolute(ref.path) && path.resolve(ref.path);
      if (!file) return said("path");
      const stat = (await isAllowed(file)) ? await fs.promises.stat(file).catch(() => null) : null;
      return stat?.isFile() ? null : `no picture this library can use: ${ref.path}`;
    }
    const isThere = (asset) => isWhole(asset.path, asset);
    // The one kept of a logo of the user's is only drawn where they have the logo no more.
    if (ref.kind === "asset") return place === "kept" || (await isThere(ref)) ? null : "this picture is not in the library any more";
    if (ref.kind !== "personal-logo" || personalLogos().some(({ id }) => id === ref.key)) return null;
    // A template's that was never kept was not drawn when it was saved, either.
    if (ref.asset ? await isThere(ref.asset) : at.startsWith("components")) return null;
    return "the user has no such logo";
  }

  // The document with today's LUTs, and `others`, the pictures of those that are another file.
  async function withLutsNow(doc, within) {
    const drawn = drawnLuts(doc);
    for (const { lut, strength, at } of drawn) {
      if (!(typeof strength === "number" && strength >= 0 && strength <= 1)) throw refused(`${within(at)}.strength`, "a LUT's strength is from 0 to 1");
      if (typeof lut?.id !== "string") throw refused(`${within(at)}.lut.id`, "a LUT is named by its id");
    }
    const found = await findLuts(luts(), drawn.map(({ lut }) => lut));
    const gone = drawn.find(({ lut }) => !found.get(lut));
    if (gone) throw refused(`${within(gone.at)}.lut`, `the user has no such LUT: ${gone.lut.name ?? gone.lut.id}`);
    return {
      doc: withLuts(doc, (lut) => { const now = found.get(lut); return now && { ...now.lut, name: String(lut.name ?? lut.id) }; }),
      others: drawn.filter(({ lut }) => found.get(lut).isAnother).map(({ node }) => node.id),
    };
  }

  /**
   * @param {object} value  edit_asset's `recipe`
   * @returns {Promise<object>}
   *   doc: the document to draw, sound, by the editor's names, its pictures by their paths; of
   *     its sources only the shape is what was given
   *   photoId: the asset it says it is of, or null
   *   photo: what else it says of that: { rendition, fingerprint }, as they were given
   *   made: { [sid]: the asset it says each picture made of that is, or null }
   *   lut: { at, isStored } of the LUT the photo is graded with, or null: where in `value` it is,
   *     and whether it has its file's hash, which one an agent puts in has not
   *   needsDepth: false where the file it was read of was drawn without: what is behind the
   *     subject goes in front, as in that file
   *   encode: { format, quality } of the file it was read of, else as the document says
   *   note: what of it is drawn otherwise than it may be taken to be, or null
   */
  return async function readGivenRecipe(value) {
    if (!isObject(value) || Array.isArray(value)) throw refused("", said("kind"));
    checkSize(value);
    const isAlone = value.kind === undefined;
    const within = (at) => (isAlone ? at : `doc.${at}`);
    const raw = isAlone ? value : value.doc;
    const named = withOwnNames(raw);
    const own = named && {
      ...withTypedWords(named),
      // What it says of the photo's files is asked of the files: only their shapes are the edit's.
      sources: Object.fromEntries(Object.entries(named.sources).map(([sid, { s1Aspect }]) => [
        sid, { assetId: null, path: null, rendition: "original", fingerprint: null, orientation: 1, s1Aspect },
      ])),
    };
    const { doc: read, readOnly } = readRecipe(own ? (isAlone ? own : { ...value, doc: own }) : value, { capabilities: capabilities(), given: true });
    if (readOnly) throw refused(readOnly.at, said(readOnly.at === "kind" ? "kind" : readOnly.code, readOnly.at));
    const undrawn = undrawnIn(read, raw);
    if (undrawn) throw refused(within(undrawn.at), undrawn.why);

    const placed = placedIn(catalogPath(), read);
    const pictures = [];
    mapPictures(placed, (picture) => { pictures.push(picture); });
    for (const picture of pictures) {
      const problem = await problemOf(picture);
      if (problem) throw refused(within(picture.at), problem);
    }
    const { doc, others } = await withLutsNow(placed, within);

    const { [SOURCE_ID]: given, ...made } = named.sources;
    const idOf = ({ assetId }) => (assetId == null ? null : String(assetId));
    const needsDepth = isAlone || value.render?.maskKeys !== null;
    const faint = faintLayers(doc);
    const graded = drawnLuts(placed).find(({ node }) => node.id === PHOTO_ID);
    const regraded = others.filter((id) => id !== PHOTO_ID).map((id) => `"${id}"`);
    const notes = [
      faint.length > 0 && `An opacity is counted from 0 to 100, and that of ${faint.join(", ")} is 1: next to nothing of it is seen.`,
      others.includes(PHOTO_ID) && "The LUT's file is another one than when the recipe was stored: it is drawn with today's.",
      regraded.length > 0 && `The file of the LUT of ${regraded.join(", ")} is another one than when the recipe was stored: it is drawn with today's.`,
      !needsDepth && isAnyBehind(doc) && "The file this recipe is of was drawn without the photo's depth, so what is behind the subject is drawn in front. Pass the recipe's doc alone to have it behind.",
      !isAlone && value.file?.slice && "The recipe is of one panel of a split photo: this is the whole picture.",
    ].filter(Boolean);
    return {
      doc,
      photoId: idOf(given),
      photo: { rendition: given.rendition, fingerprint: given.fingerprint ?? null },
      made: Object.fromEntries(Object.entries(made).map(([sid, source]) => [sid, idOf(source)])),
      lut: graded ? { at: within(graded.at), isStored: typeof graded.lut.hash === "string" } : null,
      needsDepth,
      encode: isAlone ? doc.encode : { format: value.file?.format ?? doc.encode?.format, quality: value.file?.quality ?? doc.encode?.quality },
      note: notes.join(" ") || null,
    };
  };
}

module.exports = { createGivenRecipe };
