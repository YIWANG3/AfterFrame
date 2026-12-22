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
  FRAME_ID, MAX_RECIPE_BYTES, PHOTO_ID, SOURCE_ID, assetPathOf, mapPictures, readRecipe,
} = require("../../shared/editRecipe.mjs");
const { isWhole, lutOf, withLut } = require("../editRecipes");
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

// A sound document's nodes by other ids, with all that refers to them: `name(id)`.
function withNames(doc, sid, name) {
  const [board] = doc.artboards;
  const ofSource = (source) => {
    if (source?.kind === "source") return { ...source, sid: source.sid === sid ? SOURCE_ID : source.sid };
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
    sources: { [SOURCE_ID]: doc.sources[sid] },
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
// (editRecipe.mjs), or null for one that isn't sound, or isn't of one photo: readRecipe says
// what is wrong with that. Two nodes that come to one name are said there too.
function withOwnNames(raw) {
  let doc;
  try {
    ({ doc } = migrateDoc(raw));
  } catch {
    return null;
  }
  if (validateDoc(doc).length || Object.keys(doc.sources).length !== 1) return null;
  const { children, driver } = doc.artboards[0];
  const sid = children.find(({ id }) => id === driver)?.source?.sid;
  if (!sid) return null;
  const names = new Map([[driver, PHOTO_ID]]);
  const frame = children.find(({ type }) => type === "instance");
  if (frame) names.set(frame.id, FRAME_ID);
  return withNames(doc, sid, (id) => names.get(id) ?? id);
}

// ── What of it is drawn ──────────────────────────────────────────────────────

// A LUT that is turned off is not drawn, so it need not be there.
const lutAdjustmentOf = (doc) => doc.artboards[0].children[0].adjustments.find(({ enabled }) => enabled) ?? null;

// 1 of 100 is next to nothing: whoever writes it most likely means all of it.
const faintLayers = (doc) => {
  const ids = [];
  walkNodes(doc, ({ id, opacity }) => { if (opacity === 1) ids.push(`"${id}"`); });
  return ids;
};

const isBehind = (doc) => doc.artboards[0].children[0].children.some(({ visible, occlusion }) => visible && occlusion && occlusion.z < 1);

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

  // By its id, as the editor finds it; else by what is in it. `isAnother`: the id's file is
  // not the one the recipe was made with.
  async function lutNow(lut) {
    const library = luts();
    const { hash } = (await library?.read(lut.id)) ?? {};
    if (hash) return { id: lut.id, hash, isAnother: !!lut.hash && lut.hash !== hash };
    const id = typeof lut.hash === "string" ? await library?.idOfHash(lut.hash) : null;
    return id ? { id, hash: lut.hash, isAnother: false } : null;
  }

  async function withLutNow(doc, within) {
    const adjustment = lutAdjustmentOf(doc);
    if (!adjustment) return { doc, isAnother: false };
    const at = within("artboards[0].children[0].adjustments[0]");
    const { strength } = adjustment;
    const lut = lutOf(doc);
    if (!(typeof strength === "number" && strength >= 0 && strength <= 1)) throw refused(`${at}.strength`, "a LUT's strength is from 0 to 1");
    if (typeof lut?.id !== "string") throw refused(`${at}.lut.id`, "a LUT is named by its id");
    const now = await lutNow(lut);
    if (!now) throw refused(`${at}.lut`, `the user has no such LUT: ${lut.name ?? lut.id}`);
    const { isAnother, ...found } = now;
    return { doc: withLut(doc, { ...found, name: String(lut.name ?? lut.id) }), isAnother };
  }

  /**
   * @param {object} value  edit_asset's `recipe`
   * @returns {Promise<object>}
   *   doc: the document to draw, sound, by the editor's names, its pictures by their paths; of
   *     its source only the shape is what was given
   *   photoId: the asset it says it is of, or null
   *   photo: what else it says of that: { rendition, fingerprint }, as they were given
   *   lut: { isStored } of the LUT it is graded with, or null: whether it has its file's
   *     hash, which one an agent puts in has not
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
    const given = named?.sources[SOURCE_ID];
    const own = named && {
      ...withTypedWords(named),
      // What it says of the photo's file is asked of the file: only its shape is the edit's.
      sources: { [SOURCE_ID]: { assetId: null, path: null, rendition: "original", fingerprint: null, orientation: 1, s1Aspect: given.s1Aspect } },
    };
    const { doc: read, readOnly } = readRecipe(own ? (isAlone ? own : { ...value, doc: own }) : value, { capabilities: capabilities(), given: true });
    if (readOnly) throw refused(readOnly.at, said(readOnly.at === "kind" ? "kind" : readOnly.code, readOnly.at));
    const undrawn = undrawnIn(read, raw);
    if (undrawn) throw refused(within(undrawn.at), undrawn.why);

    const root = catalogPath();
    const placed = mapPictures(read, ({ ref }) => (ref.kind === "asset" ? { ...ref, path: path.join(root, ...assetPathOf(ref)) } : undefined));
    const pictures = [];
    mapPictures(placed, (picture) => { pictures.push(picture); });
    for (const picture of pictures) {
      const problem = await problemOf(picture);
      if (problem) throw refused(within(picture.at), problem);
    }
    const { doc, isAnother } = await withLutNow(placed, within);

    const needsDepth = isAlone || value.render?.maskKeys !== null;
    const faint = faintLayers(doc);
    const lut = lutAdjustmentOf(placed)?.lut;
    const notes = [
      faint.length > 0 && `An opacity is counted from 0 to 100, and that of ${faint.join(", ")} is 1: next to nothing of it is seen.`,
      isAnother && "The LUT's file is another one than when the recipe was stored: it is drawn with today's.",
      !needsDepth && isBehind(doc) && "The file this recipe is of was drawn without the photo's depth, so what is behind the subject is drawn in front. Pass the recipe's doc alone to have it behind.",
      !isAlone && value.file?.slice && "The recipe is of one panel of a split photo: this is the whole picture.",
    ].filter(Boolean);
    return {
      doc,
      photoId: given.assetId == null ? null : String(given.assetId),
      photo: { rendition: given.rendition, fingerprint: given.fingerprint ?? null },
      lut: lut ? { isStored: typeof lut.hash === "string" } : null,
      needsDepth,
      encode: isAlone ? doc.encode : { format: value.file?.format ?? doc.encode?.format, quality: value.file?.quality ?? doc.encode?.quality },
      note: notes.join(" ") || null,
    };
  };
}

module.exports = { createGivenRecipe };
