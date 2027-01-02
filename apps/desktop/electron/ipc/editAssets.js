// What a saved edit is stored as (shared/editRecipe.mjs), and read back. Its pictures are
// copied into the library, <catalog>/edit-assets/<sha1[0..1]>/<sha1>.<ext>, each once under
// the hash of its content: a handwriting is in no file of its own, a sticker's file or a
// logo may be deleted, and the library may be moved to another computer.

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const sharp = require("../sharp");
const { throughTemp } = require("../atomicReplace");
const { capabilitiesHere } = require("../capabilities");
const { createRecipeReader, fingerprintOf, isWhole, withLuts } = require("../editRecipes");
const { rendererOf } = require("../rawEditSource");
const { withCatalog } = require("./guard");
const { personalLogosIn } = require("./frameTemplates");
const { stableHash, validateDoc } = require("../../shared/editDocument.mjs");
const { PHOTO_ID, assetPathOf, checkStoredDoc, lutsIn, picturesToKeep, sourceIdOf, storedDoc } = require("../../shared/editRecipe.mjs");
const { needsBrowserTranscode } = require("../../shared/formats.mjs");

const EXTENSION_OF = { png: "png", jpeg: "jpg", webp: "webp" }; // by what is in it, not its name

function bytesOfDataUrl(url) {
  const comma = url.indexOf(",");
  const body = url.slice(comma + 1);
  return /;base64$/i.test(url.slice(0, comma)) ? Buffer.from(body, "base64") : Buffer.from(decodeURIComponent(body));
}

// As it is stored: its own bytes in a format media:// serves by its name, else a PNG. Of the
// size the picture says it is, an SVG too, though it is softer than it was drawn: a sticker's
// outline is in its picture's own pixels (render/layerRaster.js, stickerGeometry).
async function storable(bytes) {
  const { format } = await sharp(bytes, { limitInputPixels: false }).metadata();
  if (EXTENSION_OF[format]) return { bytes, ext: EXTENSION_OF[format] };
  return { bytes: await sharp(bytes, { limitInputPixels: false, autoOrient: true }).png().toBuffer(), ext: "png" };
}

// Is it there? Its date says that it is in use: gc-edit-assets leaves what a save has used
// in the last days, as its recipe is stored only once the file is written.
async function confirm(file, ref) {
  const now = new Date();
  await fs.promises.utimes(file, now, now).catch(() => {}); // another user's, on a shared drive
  return isWhole(file, ref);
}

// What was drawn of a HEIC is the JPEG media:// has of it: kept as it is, the edit comes out
// the same to the byte.
async function shownBytes(file, transcodeToJpeg) {
  const shown = needsBrowserTranscode(file) ? await transcodeToJpeg(file) : file;
  if (!shown) throw new Error(`Not a picture that can be read: ${file}`);
  return fs.promises.readFile(shown);
}

async function store(root, picture) {
  const { bytes, ext } = await storable(picture);
  const ref = { kind: "asset", sha1: crypto.createHash("sha1").update(bytes).digest("hex"), ext };
  const file = path.join(root, ...assetPathOf(ref));
  if (await confirm(file, ref)) return ref;
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  // Over whatever has its name, as that is not it. By a rename, which any disk can: a copy to
  // the name, where a disk has no links, would leave a part of it there if it were cut off.
  await throughTemp(file, (temp) => fs.promises.writeFile(temp, bytes), { bytes: bytes.length })
    .catch(async (err) => { if (!(await isWhole(file, ref))) throw err; }); // the same picture, by another save
  return ref;
}

// The version of a photo that is gone, as far as it is known (renditionInfo.js fileIdentity):
// nothing on a disk is of it, so nothing is ever the same as it.
function fingerprintOfGone(version) {
  const [, size, mtimeMs] = /\|(\d+)\|(-?\d+)$/.exec(version ?? "") ?? [];
  return size ? { size: Number(size), mtimeMs: Number(mtimeMs), quick: null, gone: true } : null;
}

/**
 * prepareEditRecipe({ doc, blobs, sources }): a session's document as a recipe stores it, all
 * that has to be asked of files done. It fails no save: why there is none is its answer.
 * @param {object} deps
 *   catalogPath() → the open library; isAllowed(path) → media://'s check; transcodeToJpeg(path)
 *   → what media:// shows of a HEIC and the like; versionOf(path) (heldOriginals.js);
 *   renditionInfo({ path }) (renditionInfo.js); personalLogos() → [{ id, path, tintable }]
 *   luts() → the LUT library (features/lut/electron/lutLibrary.js), null where there is none
 */
function createRecipePreparer({ catalogPath, isAllowed, transcodeToJpeg, versionOf, renditionInfo, personalLogos, luts = () => null }) {
  // The files the user may be shown and no others: a document an agent wrote can name any.
  async function read(file) {
    if (typeof file !== "string") throw new Error("A picture without a file");
    if (file.startsWith("data:")) return bytesOfDataUrl(file);
    const at = path.resolve(file);
    if (!(await isAllowed(at))) throw new Error(`Not a picture this library may use: ${at}`);
    return shownBytes(at, transcodeToJpeg);
  }

  async function confirmed(root, ref) {
    if (!(await confirm(path.join(root, ...assetPathOf(ref)), ref))) throw new Error(`Not in the library any more: ${ref.sha1}`);
    return ref;
  }

  // What is stored for a picture of picturesToKeep's; undefined: the reference as it is.
  async function kept(root, ref, blobs) {
    if (ref.kind === "asset") return confirmed(root, ref);
    if (ref.kind === "blob") return store(root, await read(blobs[ref.sha1]));
    if (ref.kind !== "personal-logo") return store(root, await read(ref.path));
    const logo = personalLogos().find(({ id }) => id === ref.key);
    if (logo) return { ...ref, asset: await store(root, await read(logo.path)), tintable: !!logo.tintable };
    // Deleted: the one that was kept. One that never was is not drawn either.
    return ref.asset ? { ...ref, asset: await confirmed(root, ref.asset) } : undefined;
  }

  // The hash of each LUT, which finds it on another computer or once it was moved: the session
  // knows a LUT by its id. `graded({ lut, node })`: of what the picture is graded by, as its file
  // may be another by now; where nobody says, the file's.
  async function withLutHashes(doc, graded) {
    const files = new Map(); // a LUT's id → the hash of its file, read once for all it grades
    const hashOf = ({ id }) => {
      if (!files.has(id)) files.set(id, Promise.resolve(luts()?.read(id)).then((read) => read?.hash, () => null));
      return files.get(id);
    };
    const hashes = new Map(await Promise.all(lutsIn(doc).map(async (one) => [one.lut, graded(one) ?? await hashOf(one.lut)])));
    return withLuts(doc, (lut) => { const hash = hashes.get(lut); return hash && { hash }; });
  }

  // What is known of a source, over what the session has of it: the fingerprint of the version
  // the edit was made on, while that is still on the disk; of a RAW's neutral render whose it is.
  async function sourceOf(session, { version = null, pixelPath = null, ...known }) {
    const file = known.path ?? session.path;
    const isAsLoaded = async () => !!version && !!file && (await versionOf(file)) === version;
    const taken = (await isAsLoaded()) ? await fingerprintOf(file) : null;
    const shown = pixelPath ?? file;
    return {
      ...known,
      fingerprint: taken && (await isAsLoaded()) ? taken : fingerprintOfGone(version),
      orientation: (shown && (await renditionInfo({ path: shown })))?.orientation ?? 1,
      ...(known.rendition === "raw-neutral" && pixelPath ? { renderer: rendererOf(pixelPath) } : null),
    };
  }

  /**
   * @param {object} request
   *   doc: the session's; blobs: { [key]: data: URL } of the pictures it has no file of
   *   sources: { [sid]: { version, pixelPath, … } } of the document's: what file-version
   *     answered of its own file before that was loaded (a RAW's: the RAW's), null where
   *     nobody knows, and the file its pixels were read from, which has the orientation;
   *     anything else is put over the document's own entry ({ assetId, path, rendition }).
   *     One that is not in it is stored as the document has it; the one the photo is drawn
   *     from has to be
   *   lutHash: the hash of the LUT the photo is graded by (lutLibrary's `read`), null for the
   *     hash of its file as it is; lutHashes: { [a LUT's id]: the same }, of those the pictures
   *     added to it are graded by
   * @returns {Promise<object>} { doc, reason, at }: createRecipe's `doc`; or null, with why
   *   (NOT_STORED) and where in the document
   */
  return async function prepareEditRecipe({ doc, blobs = {}, sources = {}, lutHash = null, lutHashes = null } = {}) {
    const none = (reason, at = "") => ({ doc: null, reason, at });
    const [unsound] = validateDoc(doc);
    if (unsound) return none("invalid", unsound.path);
    // Which version of it the edit was made on is for the save to say, if only that nobody knows.
    if (!sources?.[sourceIdOf(doc)]) return none("invalid", "sources");
    const root = catalogPath();
    const stored = new Map();
    for (const { ref, at } of picturesToKeep(doc)) {
      try {
        stored.set(stableHash(ref), await kept(root, ref, blobs ?? {}));
      } catch (err) {
        console.warn(`[edit-assets] ${at} was not kept:`, err?.message || err);
        return none("assets", at);
      }
    }
    const known = Object.entries(doc.sources).filter(([sid]) => sources[sid]);
    const ready = await withLutHashes(storedDoc(doc, {
      sources: Object.fromEntries(await Promise.all(known.map(async ([sid, entry]) => [sid, await sourceOf(entry, sources[sid])]))),
      keep: (ref) => stored.get(stableHash(ref)),
    }), ({ lut, node }) => (node.id === PHOTO_ID ? lutHash : lutHashes?.[lut.id]));
    const problem = checkStoredDoc(ready);
    return problem ? none(problem.reason, problem.at) : { doc: ready, reason: null, at: null };
  };
}

// What the editor can draw and a saved edit can keep: no RAW, which media:// does not show,
// and no BMP, which sharp can't read. JPEG XL where this computer decodes it (capabilities.js).
const layerImageExtensions = ({ jxl = true }) => ["png", "jpg", "jpeg", "webp", "heic", "heif", "hif", "tif", "tiff", "avif", "gif", ...(jxl ? ["jxl"] : [])];

// media:// shows a TIFF as a JPEG, which has no transparency: one that has some is taken as it
// is. A photo stays the JPEG, as a PNG of it would be many times that.
async function chosenBytes(file, transcodeToJpeg) {
  const { format, hasAlpha } = await sharp(file, { limitInputPixels: false }).metadata().catch(() => ({}));
  return format === "tiff" && hasAlpha ? fs.promises.readFile(file) : shownBytes(file, transcodeToJpeg);
}

/**
 * pickLayerImage(event): a picture put on the artboard in the editor, chosen in a dialog →
 * { path, name }, null when cancelled. It is the library's from here on, and `path` its copy
 * there: the file it was chosen as may be changed or deleted before the edit is saved, or be
 * chosen again after it was changed. `name` is that file's; no path: it can't be read, or
 * with `reason` "not_kept", the library can't be written to.
 */
function createLayerImagePicker({ catalogPath, transcodeToJpeg, dialogs, extensions, t }) {
  return async function pickLayerImage(event) {
    const { canceled, filePaths: [file] = [] } = await dialogs.showOpenDialogFor(event, {
      title: t()("dialog.layerImageTitle"),
      properties: ["openFile"],
      filters: [{ name: "Images", extensions }],
      ...dialogs.pickerStart("layerImage"),
    });
    if (canceled || !file) return null;
    dialogs.rememberPicker("layerImage", file);
    const name = path.basename(file);
    const failed = (err, reason) => {
      console.warn("[edit-assets] the picture chosen was not kept:", err?.message || err);
      return { path: null, name, ...reason };
    };
    let bytes;
    try {
      ({ bytes } = await storable(await chosenBytes(file, transcodeToJpeg)));
    } catch (err) {
      return failed(err);
    }
    try {
      const root = catalogPath();
      return { path: path.join(root, ...assetPathOf(await store(root, bytes))), name };
    } catch (err) {
      return failed(err, { reason: "not_kept" });
    }
  };
}

// → { prepareEditRecipe, getEditRecipe } for the agents' tools as well. What the features
// register is asked for when it is used: they come after this.
function register({ ipcMain, catalog, commands, services, heldOriginals, media, transcodeToJpeg, getUserDataPath, dialogs, platform, nativeBin, t }) {
  const { versionOf } = heldOriginals;
  const personalLogos = () => personalLogosIn(getUserDataPath());
  const luts = () => services.luts;
  const prepareEditRecipe = withCatalog(catalog.state, () => ({ doc: null, reason: "no_library", at: "" }), createRecipePreparer({
    catalogPath: catalog.path, isAllowed: media.isAllowedMediaPathLoaded, transcodeToJpeg, versionOf,
    renditionInfo: services.renditionInfo, personalLogos, luts,
  }));
  const getEditRecipe = withCatalog(catalog.state, null, createRecipeReader({
    commands, catalogPath: catalog.path, versionOf, luts, personalLogos,
  }));

  ipcMain.handle("workspace:pick-layer-image", withCatalog(catalog.state, null, createLayerImagePicker({
    catalogPath: catalog.path, transcodeToJpeg, dialogs, extensions: layerImageExtensions(capabilitiesHere(platform, nativeBin)), t,
  })));
  ipcMain.handle("workspace:prepare-edit-recipe", (_event, request) => prepareEditRecipe(request));
  ipcMain.handle("workspace:get-edit-recipe", (_event, assetId) => getEditRecipe(assetId));
  ipcMain.handle("workspace:list-edit-outputs", withCatalog(catalog.state, [], (_event, assetIds) => commands.listEditOutputs(assetIds)));

  return { prepareEditRecipe, getEditRecipe };
}

module.exports = { register, createRecipePreparer };
