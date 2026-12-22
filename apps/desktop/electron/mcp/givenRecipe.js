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

// A document's own values are about a dozen deep. Whatever reads one goes down it by calling
// itself, and one that is all brackets would take more stack than there is.
const MAX_NESTING = 64;

// What an agent can do about it, for the codes that don't say it.
const WORDS = {
  kind: "a recipe is get_edit_recipe's `recipe`, or the `doc` in it alone",
  schema: "a recipe is get_edit_recipe's `recipe`, or the `doc` in it alone",
  "unimplemented-adjustment": "AfterFrame doesn't make this adjustment yet, only a LUT",
  "unknown-adjustment": "AfterFrame has no such adjustment, only a LUT",
  "no-executor": "this computer can't draw it",
  "mask-unavailable": "this computer can't work out how deep the photo is",
  "duplicate-id": "each layer has an id of its own",
  sources: "it is of one photo, so it has one source",
  photo: "the artboard hugs one photo, its driver, whose source is { kind: \"source\", sid }",
  frame: "it has one frame, on the artboard",
  layer: "a layer over the photo is a text, an image or the frame",
  picture: "a picture is { kind: \"file\", path } or { kind: \"asset\", sha1, ext }",
  path: "a picture's path is an absolute one",
  asset: "a kept picture is named by the 40 hex digits of its sha1, and png, jpg or webp",
};

const isObject = (value) => value !== null && typeof value === "object";
const refused = (at, why) => new Error(`recipe${at ? `.${at}` : ""}: ${why}`);
const said = (code) => (WORDS[code] ? `${WORDS[code]} (${code})` : code);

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

const LOGOS = ["brand-logo", "personal-logo"];

// A photo has one LUT, over all of it; nothing else is graded. A logo on the photo is drawn
// of its pixels alone: only on the artboard is one found for it. And a picture that says no
// size has none. The save would leave each of these out and not say so.
function undrawnIn(doc) {
  let found = null;
  walkNodes(doc, (node, { parent, path: at }) => {
    if (found || node.type !== "image") return;
    const extra = node.adjustments.findIndex((item, i) => node.id !== PHOTO_ID || i > 0 || item.mask);
    if (extra >= 0) found = { at: `${at}.adjustments[${extra}]`, why: "a photo has one LUT, over all of it, and nothing else has any" };
    else if (parent.type === "image" && LOGOS.includes(node.source.kind) && !node.pixels) {
      found = { at: `${at}.pixels`, why: "a logo on the photo is drawn of its pixels" };
    } else if (node.id !== PHOTO_ID && ![node.width, node.scale, node.height].some((size) => size > 0)) {
      found = { at, why: "a picture has a size: its scale on the photo, its width or height on the artboard" };
    }
  });
  return found;
}

// A LUT that is turned off is not drawn, so it need not be there.
const lutAdjustmentOf = (doc) => doc.artboards[0].children[0].adjustments.find(({ enabled }) => enabled) ?? null;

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
   *   isNeutral: whether a RAW is to be the neutral render: the one it was made on, or that a
   *     LUT is for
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
    const named = withOwnNames(isAlone ? value : value.doc);
    const given = named?.sources[SOURCE_ID];
    const own = named && {
      ...named,
      // What it says of the photo's file is asked of the file: only its shape is the edit's.
      sources: { [SOURCE_ID]: { assetId: null, path: null, rendition: "original", fingerprint: null, orientation: 1, s1Aspect: given.s1Aspect } },
    };
    const { doc: read, readOnly } = readRecipe(own ? (isAlone ? own : { ...value, doc: own }) : value, { capabilities: capabilities(), given: true });
    if (readOnly) throw refused(readOnly.at, said(readOnly.at === "kind" ? "kind" : readOnly.code));
    const undrawn = undrawnIn(read);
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
    const notes = [
      isAnother && "The LUT's file is another one than when the recipe was stored: it is drawn with today's.",
      !needsDepth && isBehind(doc) && "The file this recipe is of was drawn without the photo's depth, so what is behind the subject is drawn in front. Pass the recipe's doc alone to have it behind.",
      !isAlone && value.file?.slice && "The recipe is of one panel of a split photo: this is the whole picture.",
    ].filter(Boolean);
    return {
      doc,
      photoId: given.assetId == null ? null : String(given.assetId),
      isNeutral: given.rendition === "raw-neutral" || !!lutAdjustmentOf(doc),
      needsDepth,
      encode: isAlone ? doc.encode : { format: value.file?.format ?? doc.encode?.format, quality: value.file?.quality ?? doc.encode?.quality },
      note: notes.join(" ") || null,
    };
  };
}

module.exports = { createGivenRecipe };
