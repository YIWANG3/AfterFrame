// What a recipe has to do with files (shared/editRecipe.mjs has its rules, and touches none):
// the fingerprint of a file that was written or edited from, the file a recipe is handed to
// the sidecar in, and a stored recipe read with all it needs looked up. The pictures it
// keeps are ./ipc/editAssets.js's.

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { d4Dims, d4FromExif } = require("../shared/editGeometry.mjs");
const { PHOTO_ID, SOURCE_ID, assetPathOf, mapPictures, picturesToKeep, readRecipe, sameFile } = require("../shared/editRecipe.mjs");
const { imageHeader } = require("./ipc/renditionInfo");
const { removeLeftovers } = require("./leftovers");
const originals = require("./media/originalFiles");
const { within } = require("./within");

// ── Fingerprints ─────────────────────────────────────────────────────────────

const QUICK_BYTES = 64 * 1024; // of each end of the file

async function readAt(handle, position, length) {
  const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, position);
  return buffer.subarray(0, bytesRead);
}

/** { size, mtimeMs, quick } of a file as it is now, all three of one opening of it, or null
 *  where it cannot be read. Without `quick` that is left out, and nothing is read. */
async function fingerprintOf(file, { quick = true } = {}) {
  const handle = await fs.promises.open(file, "r").catch(() => null);
  if (!handle) return null;
  try {
    // Whole nanoseconds: the ms of a plain stat are rounded, and the sidecar's would differ.
    const stat = await handle.stat({ bigint: true });
    const size = Number(stat.size);
    const known = { size, mtimeMs: Number(stat.mtimeNs / 1_000_000n) };
    if (!quick) return known;
    const hash = crypto.createHash("sha1").update(String(size));
    hash.update(await readAt(handle, 0, Math.min(size, QUICK_BYTES)));
    hash.update(await readAt(handle, Math.max(0, size - QUICK_BYTES), Math.min(size, QUICK_BYTES)));
    return { ...known, quick: hash.digest("hex") };
  } catch {
    return null;
  } finally {
    await handle.close();
  }
}

/** Is the file still the one the fingerprint is of (sameFile)? It is read only where its date
 *  is another. */
async function isUnchanged(was, file) {
  return sameFile(was, await fingerprintOf(file, { quick: false })) ?? sameFile(was, await fingerprintOf(file));
}

/** What a save says of the file it has just written: asked for at once, as a file another
 *  program puts there before the catalog hears of it is not the one the recipe is of.
 *  `size`: { width, height }, read off its header where it is not known. */
async function writtenAs(file, size = null) {
  const fingerprint = await fingerprintOf(file);
  if (size) return { fingerprint, width: size.width, height: size.height };
  const header = await imageHeader(file);
  if (!header) return { fingerprint, width: null, height: null };
  const { w, h } = d4Dims(d4FromExif(header.orientation), header.width, header.height);
  return { fingerprint, width: w, height: h };
}

// ── The files in edit-assets ─────────────────────────────────────────────────

/** Is a picture there, all of it? Its name is the hash of its bytes, and a part of it has
 *  that name too: after a power loss, or while another computer's sync is bringing it. */
async function isWhole(file, { sha1 }) {
  const bytes = await fs.promises.readFile(file).catch(() => null);
  return !!bytes && crypto.createHash("sha1").update(bytes).digest("hex") === sha1;
}

// ── On its way to the sidecar ────────────────────────────────────────────────

/** A recipe in a file of its own, for as long as a command reads it: on a command line it
 *  would be in the log, and may be longer than one takes. `dir`: where they go, a folder for
 *  each running app, as they have the user's words in them. */
function createRecipeFiles({ dir, pid = process.pid }) {
  const own = path.join(dir, String(pid));
  return {
    async write(recipe) {
      await fs.promises.mkdir(own, { recursive: true });
      const file = path.join(own, `${crypto.randomUUID()}.json`);
      await fs.promises.writeFile(file, JSON.stringify(recipe)); // the text checkRecipe measured
      return file;
    },
    remove: (file) => fs.promises.rm(file, { force: true, maxRetries: 3 }).catch(() => {}), // the next start does it
    removeLeftovers: () => removeLeftovers(dir, pid),
  };
}

// ── A photo's LUT ────────────────────────────────────────────────────────────

const isLut = ({ kind, lut }) => kind === "lut" && !!lut;

/** The LUT of a document's photo ({ id, name, hash, … }), or null. */
function lutOf(doc) {
  const photo = doc.artboards[0]?.children.find(({ id }) => id === PHOTO_ID);
  return photo?.adjustments?.find(isLut)?.lut ?? null;
}

/** The document with that LUT changed. */
function withLut(doc, members) {
  const ofPhoto = (photo) => ({ ...photo, adjustments: photo.adjustments.map((item) => (isLut(item) ? { ...item, lut: { ...item.lut, ...members } } : item)) });
  const [board, ...others] = doc.artboards;
  return { ...doc, artboards: [{ ...board, children: board.children.map((node) => (node.id === PHOTO_ID ? ofPhoto(node) : node)) }, ...others] };
}

/** Which LUT of the library a document's is, { id, hash, isAnother }, null where there is
 *  none: by its id, which is its path's; where that is gone, by what is in it, among the
 *  app's own. `isAnother`: the id's file is not the one the recipe was made with. */
async function findLut(library, { id, hash: was }) {
  const { hash } = (await library?.read(id)) ?? {};
  if (hash) return { id, hash, isAnother: !!was && was !== hash };
  const moved = typeof was === "string" ? await library?.idOfHash(was) : null;
  return moved ? { id: moved, hash: was, isAnother: false } : null;
}

/** A document with the path of each picture kept in the catalog's folder `root`. */
const placedIn = (root, doc) => mapPictures(doc, ({ ref }) => (ref.kind === "asset" ? { ...ref, path: path.join(root, ...assetPathOf(ref)) } : undefined));

// ── A stored recipe ──────────────────────────────────────────────────────────

const SOURCE_LIMIT_MS = 2000; // as long as the sidecar asks a drive (source_presence.py)

/**
 * getEditRecipe(assetId), the one reading of a stored recipe, for the editor and for agents.
 * @param {object} deps
 *   commands: the sidecar's (getEditRecipe, checkSources); catalogPath() → the open library
 *   versionOf(file) → which version of it this is (heldOriginals.js)
 *   luts() → the LUT library (features/lut/electron/lutLibrary.js), null where there is none
 *   personalLogos() → the user's logos ([{ id }]); sourceLimitMs: for the tests
 */
function createRecipeReader({ commands, catalogPath, versionOf, luts = () => null, personalLogos = () => [], sourceLimitMs = SOURCE_LIMIT_MS }) {
  async function stateOf({ asset_id: assetId, path: file }, states) {
    if (states[assetId]) return states[assetId].state;
    // It answers for the photos of the grid: a RAW that is only another photo's source is none.
    const isThere = await within(sourceLimitMs, originals.exists(file));
    if (isThere === null) return "unknown";
    if (isThere) return "present";
    return originals.onOtherVolume(file) ? "offline" : "missing";
  }

  // The version first: a file that is written while this compares is then another one to
  // whoever is given it, and not the one that was found to be as it was.
  async function compared(file, was) {
    const version = await versionOf(file);
    return { version, changed: !(await isUnchanged(was, file)) };
  }

  const UNREAD = { version: null, changed: null };
  async function sourceNow(record, named, states) {
    if (!record) return { assetId: null, assetType: null, path: named?.path ?? null, state: "notInLibrary", ...UNREAD };
    const { asset_id: assetId, asset_type: assetType, path: file } = record;
    const state = await stateOf(record, states);
    const now = state === "present" ? await within(sourceLimitMs, compared(file, named?.fingerprint)) : null;
    return { assetId, assetType, path: file, state: state === "present" && !now ? "unknown" : state, ...(now ?? UNREAD) };
  }

  // What became of each source, by its name: `records` are the library's of them, `named` what
  // the document says of them. The sidecar is asked once for all.
  async function sourcesNow(records, named) {
    const assetIds = [...new Set(Object.values(records).flatMap((record) => record?.asset_id ?? []))];
    const states = assetIds.length ? await commands.checkSources({ assetIds }).catch(() => ({})) : {};
    const now = await Promise.all(Object.entries(records).map(async ([sid, record]) => [sid, await sourceNow(record, named?.[sid], states)]));
    return Object.fromEntries(now);
  }

  async function lutNow(doc) {
    const lut = lutOf(doc);
    if (!lut) return { doc, lut: null };
    const found = await findLut(luts(), lut);
    if (!found) return { doc, lut: { id: lut.id, name: lut.name, state: "missing" } };
    const { id, hash, isAnother } = found;
    return { doc: withLut(doc, { id, hash }), lut: { id, name: lut.name, state: isAnother ? "changed" : "same" } };
  }

  // A logo of the user's is drawn as it is today, and as it was kept once it is deleted. One
  // that was never kept is no loss: nothing was drawn of it when the file was saved.
  async function missingFrom(doc) {
    const logos = new Set(personalLogos().map(({ id }) => id));
    const found = await Promise.all(picturesToKeep(doc).map(async (picture) => {
      const { ref } = picture;
      const kept = ref.kind === "personal-logo" ? !logos.has(ref.key) && ref.asset : ref;
      return kept && !(await isWhole(kept.path, kept)) ? picture : null;
    }));
    return found.filter(Boolean);
  }

  /**
   * @param {string} assetId  of a file that was saved
   * @returns {Promise<object|null>} null where it has no recipe, or is not in the library
   *   assetId; recipe: as it is stored, for readRecipe with what this computer can do; doc:
   *     its document with the path of each kept picture and today's LUT, null where
   *     readOnly says it is not to be opened (readRecipe's)
   *   output: { path, version, changed }: the saved file; version is of it before it was
   *     compared, null where it is not there, and what an overwrite of it is held to
   *     (hold-original)
   *   sources: { [sid]: { assetId, assetType, path, state, version, changed } }, each of the
   *     document's: the original, always, and the pictures made of it. state "present",
   *     "missing", "offline", "unknown" or "notInLibrary", version and changed null in all but
   *     the first; version as the output's (overwrite's `from`). Of one the library has not,
   *     assetId is null and path what the document says
   *   source: the original among them, null where it is not in the library
   *   missing: [{ ref, at }], the pictures that are not there whole; lut: null or { id, name, state },
   *     "same", "changed" (the id's file is another by now, and is what is used) or "missing"
   */
  return async function getEditRecipe(assetId) {
    const root = catalogPath();
    const stored = await commands.getEditRecipe(assetId);
    if (!stored?.recipe_text) return null;
    const { recipe, doc: read, readOnly } = readRecipe(stored.recipe_text);
    const placed = read && placedIn(root, read);
    const [output, sources, missing, { doc, lut }] = await Promise.all([
      compared(stored.path, recipe?.file?.fingerprint),
      sourcesNow(stored.sources, recipe?.doc?.sources),
      placed ? missingFrom(placed) : [],
      placed ? lutNow(placed) : { doc: null, lut: null },
    ]);
    const source = sources[SOURCE_ID].state === "notInLibrary" ? null : sources[SOURCE_ID];
    return { assetId, recipe, doc, readOnly, output: { path: stored.path, ...output }, source, sources, missing, lut };
  };
}

module.exports = { fingerprintOf, isUnchanged, writtenAs, isWhole, createRecipeFiles, createRecipeReader, lutOf, withLut, findLut, placedIn };
