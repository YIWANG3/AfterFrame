// A recipe: the document a saved file was made of, in the envelope the catalog keeps it in
// (asset_links, relation_type 'edit_source': docs/edit-document.md, section 9), so that the
// file can be edited again from its original. It is made here, checked here before it is
// handed to the sidecar, and read here; and so is what a document may have in it once its
// session is over, above all where its pictures are.
//
// A stored recipe is never written back by a version of the app that cannot read all of
// it: what readRecipe calls read-only stays as it is until another save of the same file
// replaces it.
//
// Plain ESM with no Node and no DOM, like editDocument.mjs: the main process require()s
// it and Vite bundles it. Files, their hashes and their dates are the main process's.

import { SOURCE_ID, USER_FRAME_FORMAT, isWash, migrateDoc, stableHash, validateDoc, walkNodes } from "./editDocument.mjs";
import { EXPORT_FORMAT_NAMES, needsBrowserTranscode } from "./formats.mjs";

const RECIPE_KIND = "afterframe.edit-recipe";
export const RECIPE_VERSION = 1;
export const MAX_RECIPE_BYTES = 256 * 1024; // of its JSON in UTF-8; the sidecar has the same limit

/** Why a file has no recipe though it was saved: one word each, for the window and for an
 *  agent (`recipe_error`). The first three are checkRecipe's, the others are found out by
 *  the main process and the sidecar. */
export const NOT_STORED = /* @__PURE__ */ Object.freeze([
  "too_large",
  "assets", // a picture is still where only this session finds it, or could not be copied
  "invalid", // no recipe of this version, or none that could be made or written down at all
  "source_not_in_library",
  "no_library",
  "file_changed", // the file is not the one the recipe is of any more
]);

// The names of the one photo, its source and its frame (a template's instance) in every
// document the app makes. The editor finds them by these, the frame's elements too
// ("frame/model"). The source of that name is the original: a picture that was made of it, a
// repaint or the edit flattened, is a source by another name, which the photo has among its
// `sourceVersions`.
export { SOURCE_ID };
export const PHOTO_ID = "photo";
export const FRAME_ID = "frame";

const photoIn = (doc) => doc.artboards[0].children.find(({ id }) => id === PHOTO_ID);

/** Which of a document's sources its photo is drawn from: the original, or a picture made of it. */
export const sourceIdOf = (doc) => photoIn(doc)?.source?.sid;

/** What a document's photo has of each picture made of the original: { source: { kind, sid },
 *  via, … }. */
export const versionsOf = (doc) => (photoIn(doc)?.sourceVersions ?? []).filter(({ source }) => source?.kind === "source");

/** How one of a document's sources was made: "repaint", "flatten" (the edit saved as a new
 *  version); null for the original. */
export const viaOf = (doc, sid) => versionsOf(doc).find(({ source }) => source.sid === sid)?.via ?? null;

const isPlain = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isWithin = (value, least, most) => Number.isInteger(value) && value >= least && value <= most;
const isSha1 = (value) => typeof value === "string" && /^[0-9a-f]{40}$/.test(value);

// ── Which picture of the photo ───────────────────────────────────────────────

/** What a source's `rendition` may say. Of a RAW it is no hint: its pictures have other
 *  colours, so a recipe is opened on the one it was made on. "raw-hd" is what the catalog
 *  has of it: its HD preview or, where none could be made, the thumbnail the editor falls
 *  back on. That is no word of its own: opened again the photo is asked for in the same
 *  way, and its HD is the better one if there is one by then. "raw-render" and
 *  "raw-neutral" are one file, the RAW rendered at full size; the first is asked for where
 *  the camera's own JPEG is too small, the second (a LUT's) whatever that is. Each system
 *  renders a RAW its own way, so a source that is "raw-neutral" has its `renderer` as well:
 *  "image-io" (a Mac's) or "libraw" (Windows'). One without was saved before Windows had
 *  them, on a Mac. */
export const RENDITIONS = /* @__PURE__ */ Object.freeze(["original", "raw-hd", "raw-render", "raw-neutral", "transcode"]);

// By the word an agent's edit has for it: rawEditSource.js editSourceFor's `source`, and
// saveGeometry.js's.
const RENDITION_OF = /* @__PURE__ */ Object.freeze({ original: "original", hd: "raw-hd", "full-render": "raw-render", transcode: "transcode" });

/**
 * A source's `rendition`. A word it does not know throws: the recipe would only be refused
 * for it once the file is written.
 * @param {object} read
 *   source: which picture its pixels were read from, as editSourceFor says it
 *   full: the same of a RAW in the editor, which has no word for it: the `full` of what
 *     rawEditSource answered, false where it answered nothing
 *   neutral: whether it is the render of a RAW a LUT asks for
 *   path: the photo's own file, where the page decoded it: a HEIC it was shown as a JPEG
 */
export function renditionOf({ source = "original", full = null, neutral = false, path = null }) {
  if (neutral) return "raw-neutral";
  if (full !== null) return full ? "raw-render" : "raw-hd";
  if (source === "original" && needsBrowserTranscode(path)) return "transcode";
  if (!Object.hasOwn(RENDITION_OF, source)) throw new RangeError(`No such picture of a photo: ${source}`);
  return RENDITION_OF[source];
}

// ── Whether a file is still the one it was ───────────────────────────────────

// { size, mtimeMs, quick }: its bytes, its date in whole ms (rounded down, as the sidecar
// has it), and the hash of its size, first and last 64 KiB. `quick` is null where the file
// was another by the time it was asked for, and `gone` then says so of a source: the
// pixels the edit was made on are on no disk.
const isFingerprint = (value) => isPlain(value) && isWithin(value.size, 0, Infinity) && Number.isInteger(value.mtimeMs)
  && (value.quick === null || isSha1(value.quick));

/**
 * Is a file still the one a fingerprint is of? A disk that is synced, or an exFAT one,
 * gives a file another date and leaves it as it was, so the date alone does not say no.
 * What cannot be told is no: all it costs is that the file is not written over.
 * @param {object|null} was  a recipe's fingerprint
 * @param {object|null} now  the file's, null where it cannot be read. Its `quick` is read
 *   of the file, so it may be left out until it is asked for
 * @returns {boolean|null} null: only `now.quick` tells. Ask again with it (null where it
 *   cannot be had)
 */
export function sameFile(was, now) {
  if (!isFingerprint(was) || was.gone || now?.size !== was.size) return false;
  if (now.mtimeMs === was.mtimeMs) return true;
  if (was.quick === null) return false;
  return now.quick === undefined ? null : now.quick === was.quick;
}

// ── The files in edit-assets ─────────────────────────────────────────────────

// A picture a recipe needs is copied into the catalog's folder, under the hash of its
// bytes: { kind: "asset", sha1, ext }. While the document is open it has `path` as well,
// which is where the editor loads it from.
const ASSETS_DIR = "edit-assets";
/** As they are named: media:// goes by the extension, so a file has its own. Any other
 *  format is made a PNG first. */
const ASSET_EXTENSIONS = /* @__PURE__ */ Object.freeze(["png", "jpg", "webp"]);
const ASSET_FILE = /(?:^asset:|(?:^|[\\/])edit-assets[\\/][0-9a-f]{2}[\\/])([0-9a-f]{40})\.(png|jpg|webp)$/;

const isAsset = ({ sha1, ext }) => isSha1(sha1) && ASSET_EXTENSIONS.includes(ext);
const nameOf = ({ sha1, ext }) => `${sha1}.${ext}`;

/** Where an asset is in the catalog's folder, as the parts of a path. An agent writes
 *  documents too, so a name that is no hash is refused: it could lead anywhere. */
export function assetPathOf(ref) {
  if (!isAsset(ref)) throw new RangeError(`Not a file of ${ASSETS_DIR}: ${JSON.stringify(ref)}`);
  return [ASSETS_DIR, ref.sha1.slice(0, 2), nameOf(ref)];
}

/** The reference a string stands for where a document has no room for an object: an asset,
 *  by its path or as it is stored ("asset:<sha1>.<ext>"), else a file, a data: URL too, and
 *  what is no string at all: a file nobody finds. */
export function refOfText(text) {
  const [, sha1, ext] = (typeof text === "string" && ASSET_FILE.exec(text)) || [];
  if (!sha1) return { kind: "file", path: text };
  return { kind: "asset", sha1, ext, ...(text.startsWith("asset:") ? null : { path: text }) };
}

const textOfRef = (ref) => ref.path ?? `asset:${nameOf(ref)}`;

// ── The pictures of a document ───────────────────────────────────────────────

// `object` with these members, null taking one off: itself where it has them already.
function patched(object, members) {
  const changed = Object.entries(members).filter(([key, value]) => value !== object[key]);
  if (!changed.length) return object;
  const next = { ...object, ...Object.fromEntries(changed) };
  for (const [key, value] of changed) if (value === null) delete next[key];
  return next;
}

// A list, or a table, with each of its objects changed: itself where none is another.
function mapped(holder, at, change) {
  if (Array.isArray(holder)) {
    const next = holder.map((item, i) => (isPlain(item) ? change(item, `${at}[${i}]`) : item));
    return next.some((item, i) => item !== holder[i]) ? next : holder;
  }
  if (!isPlain(holder)) return holder;
  return patched(holder, Object.fromEntries(Object.entries(holder).map(([key, item]) => [key, isPlain(item) ? change(item, `${at}["${key}"]`) : item])));
}

/**
 * Every reference a document has to a picture, each through `change`: the one walk of
 * them, for finding them (a `change` that returns nothing) and for putting others in their
 * place. It never writes in the document, and what does not change is the same object.
 * @param {object} doc  a sound one (validateDoc)
 * @param {function} change  ({ ref, at, place, leftOut }) → the reference to have there,
 *   null for none, undefined to leave it
 *   ref: a SourceRef (docs/edit-document.md 3.2). Where the document has a string, a user
 *     template's sticker or the file a handwriting was cut out of, it is refOfText's, and
 *     what is returned is made a string again
 *   at: where it is; place: what it is there: "source", what a picture is made of,
 *     "pixels", what is drawn of it, or "kept", the picture kept of a logo of the user's
 *     (its `asset`), which comes after the logo as a reference of its own
 *   leftOut: whether a recipe goes without it (the picture a handwriting was to look like,
 *     and a camera's logo on the artboard, which the layout finds again)
 */
export function mapPictures(doc, change) {
  const swap = (ref, at, { place = "source", leftOut = false } = {}) => {
    if (ref === undefined || ref === null) return ref;
    const answer = change({ ref, at, place, leftOut });
    const now = answer === undefined ? ref : answer;
    if (now?.kind !== "personal-logo" || !now.asset) return now;
    const kept = change({ ref: now.asset, at: `${at}.asset`, place: "kept", leftOut });
    return kept === undefined ? now : patched(now, { asset: kept });
  };
  const swapText = (text, at, leftOut) => {
    if (text === undefined || text === null || text === "") return text;
    const ref = refOfText(text);
    const now = swap(ref, at, { leftOut });
    return now === ref ? text : now && textOfRef(now);
  };
  const ofHandwriting = (made, at, reference) => (isPlain(made)
    ? patched(made, { rawPath: swapText(made.rawPath, `${at}.rawPath`), [reference]: swapText(made[reference], `${at}.${reference}`, true) })
    : made);

  // A picture's node, or what an instance has otherwise of an element.
  const ofPicture = (node, at) => patched(node, {
    source: swap(node.source, `${at}.source`),
    // On the photo a camera's logo is drawn of these, and of nothing else.
    pixels: swap(node.pixels, `${at}.pixels`, { place: "pixels", leftOut: node.source?.kind === "brand-logo" && !!node.place }),
    sourceVersions: mapped(node.sourceVersions, `${at}.sourceVersions`, (version, where) => patched(version, { source: swap(version.source, `${where}.source`) })),
    generation: ofHandwriting(node.generation, `${at}.generation`, "refImage"),
  });
  const ofNode = (node, at) => {
    const own = node.type === "image" ? ofPicture(node, at) : node;
    return patched(own, { overrides: mapped(own.overrides, `${at}.overrides`, ofPicture), children: mapped(own.children, `${at}.children`, ofNode) });
  };

  // A layer of a template the user saved, which is a v1 one: a logo is its `logoRef`. What
  // else that has (its variant's `kind`) is not the reference's.
  const ofSavedLogo = (logoRef, at) => {
    if (logoRef?.source !== "personal") return logoRef;
    const { id, asset, tintable } = logoRef;
    const ref = { kind: "personal-logo", key: id, ...(asset ? { asset } : null), ...(tintable === undefined ? null : { tintable }) };
    const now = swap(ref, at);
    if (now === ref) return logoRef;
    return now && patched(logoRef, { asset: now.asset ?? null, tintable: now.tintable ?? null });
  };
  const ofSaved = (layer, at) => patched(layer, {
    stickerPath: swapText(layer.stickerPath, `${at}.stickerPath`),
    logoRef: ofSavedLogo(layer.logoRef, `${at}.logoRef`),
    handwriting: ofHandwriting(layer.handwriting, `${at}.handwriting`, "refImagePath"),
  });
  const ofComponent = (component, at) => (component.format === USER_FRAME_FORMAT
    ? patched(component, { def: patched(component.def, { layers: mapped(component.def.layers, `${at}.def.layers`, ofSaved) }) })
    : component);

  return patched(doc, {
    components: mapped(doc.components, "components", ofComponent),
    artboards: mapped(doc.artboards, "artboards", (board, at) => patched(board, { children: mapped(board.children, `${at}.children`, ofNode) })),
  });
}

/**
 * Every LUT in a document, each through `change`, as mapPictures has the pictures: the photo's
 * first, then those of the pictures added to it.
 * @param {function} change  ({ lut, strength, enabled, node, at }) → the LUT to have there,
 *   undefined to leave it
 *   lut: { id, name, hash, … }, or whatever an agent has there; strength, enabled: its
 *     adjustment's; node: the picture it grades; at: where its adjustment is
 */
export function mapLuts(doc, change) {
  const ofItem = (node) => (item, at) => {
    if (item.kind !== "lut") return item;
    const { lut, strength, enabled } = item;
    const now = change({ lut, strength, enabled, node, at });
    return now === undefined ? item : patched(item, { lut: now });
  };
  const ofNode = (node, at) => patched(node, {
    adjustments: mapped(node.adjustments, `${at}.adjustments`, ofItem(node)),
    children: mapped(node.children, `${at}.children`, ofNode),
  });
  return patched(doc, {
    artboards: mapped(doc.artboards, "artboards", (board, at) => patched(board, { children: mapped(board.children, `${at}.children`, ofNode) })),
  });
}

/** The LUTs in a document as mapLuts has them, without an adjustment that names none. */
export function lutsIn(doc) {
  const found = [];
  mapLuts(doc, (one) => { if (one.lut) found.push(one); });
  return found;
}

const KEPT_KINDS = ["blob", "library", "file", "personal-logo", "asset"]; // as a file in edit-assets

// An asset as it is stored: what its session had of it, its path above all, is taken off.
const bare = (ref) => (ref.kind === "asset" ? { kind: "asset", sha1: ref.sha1, ext: ref.ext } : ref);

/**
 * The pictures a recipe of this document needs files of, each once: { ref, at }, `at` the
 * first place it is in. Those in edit-assets already are among them, for the save to see
 * that they are there. A logo of the user's comes with the picture kept of it before, if
 * any, which is not named again.
 */
export function picturesToKeep(doc) {
  const found = new Map();
  mapPictures(doc, ({ ref, at, leftOut }) => {
    if (leftOut || !KEPT_KINDS.includes(ref.kind)) return undefined;
    const key = stableHash(ref);
    if (!found.has(key)) found.set(key, { ref, at });
    return ref.asset ? { ...ref, asset: null } : undefined;
  });
  return [...found.values()];
}

/**
 * A document as a recipe stores it, of the session's: its pictures by the files kept of
 * them and not by where they are on this computer, without those a recipe leaves out. All
 * else is as it was: a LUT's `hash` stays, which is what finds it on another computer.
 * @param {object} options
 *   sources: { [sid]: what is known of its file by now, over what the session had of it
 *     ({ fingerprint, rendition, orientation, … }) }; one that is not in it stays as it is
 *   keep: (ref) → what to store for a picture of picturesToKeep's: { kind: "asset", sha1,
 *     ext }, or for a logo of the user's the same reference with that as its `asset`, and
 *     whether it can be tinted (`tintable`); undefined for what stays as it is. It is asked
 *     with an equal reference, not the same object: find it by stableHash
 */
export function storedDoc(doc, { sources = null, keep = () => undefined } = {}) {
  const stored = mapPictures(doc, ({ ref, leftOut }) => (leftOut ? null : bare(keep(ref) ?? ref)));
  if (!sources) return stored;
  return { ...stored, sources: Object.fromEntries(Object.entries(stored.sources).map(([sid, entry]) => [sid, { ...entry, ...sources[sid] }])) };
}

function assetsIn(doc) {
  const names = new Set();
  mapPictures(doc, ({ ref }) => { if (ref.kind === "asset") names.add(nameOf(ref)); });
  return [...names].sort();
}

// ── Making and checking ──────────────────────────────────────────────────────

/**
 * The envelope of a file that was written.
 * @param {object} parts
 *   doc: storedDoc's
 *   file: { format, quality, width, height, fingerprint } as it was written, `slice`
 *     { index, count } where it is one of a set
 *   render: route ("sharp", "canvas"), app: its version, maskKeys: { [sid]: { renditionKey,
 *     modelKey } } where the save used a depth field, else null: a text whose depth was
 *     cleared is drawn in front, and is again when it is opened
 *   provenance: via ("editor"; "agent": edit_asset, add_text and apply_frame; "crop":
 *     crop_assets), batchId: null, until edits are made in batches, derivedFrom: the asset
 *     an agent named where the photo is another one's
 */
export function createRecipe({ doc, file, render = {}, provenance = {} }) {
  return {
    kind: RECIPE_KIND,
    v: RECIPE_VERSION,
    doc,
    file: { ...file, slice: file.slice ?? null },
    render: { route: null, app: null, ...render, maskKeys: render.maskKeys ?? null },
    provenance: { via: "editor", batchId: null, derivedFrom: null, at: new Date().toISOString(), ...provenance },
    assets: assetsIn(doc), // for the cleaning up, which reads no document
  };
}

/**
 * Why a document cannot be stored, or null where it can: { reason, at, code }, the reason
 * one of NOT_STORED, `at` where in the document, `code` what is wrong there. It is what
 * can be said before the file is written; checkRecipe says the rest.
 */
export function checkStoredDoc(doc) {
  return docProblem(doc) ?? tooLarge(doc);
}

/** The same of a whole recipe, before it goes to the sidecar. One of another version is
 *  refused: this one would write it without what it does not know. */
export function checkRecipe(recipe) {
  const { kind, v, doc, assets } = isPlain(recipe) ? recipe : {};
  if (kind !== RECIPE_KIND) return invalid("kind");
  if (v !== RECIPE_VERSION) return invalid("v");
  const problem = docProblem(doc);
  if (problem) return { ...problem, at: inDoc(problem.at) };
  const outside = envelopeProblem(recipe);
  if (outside) return outside;
  // The cleaning up would take what is not in it for a picture nothing uses.
  const names = assetsIn(doc);
  if (!Array.isArray(assets) || assets.length !== names.length || names.some((name, i) => name !== assets[i])) return { reason: "assets", at: "assets", code: "assets" };
  return tooLarge(recipe);
}

const invalid = (at, code = "bad-value") => ({ reason: "invalid", at, code });
const inDoc = (at) => (at ? `doc.${at}` : "doc");

const isTextOrNull = (value) => value === null || typeof value === "string";
const FILE_MEMBERS = {
  format: (value) => EXPORT_FORMAT_NAMES.includes(value),
  quality: (value) => isWithin(value, 1, 100),
  width: (value) => isWithin(value, 1, Infinity),
  height: (value) => isWithin(value, 1, Infinity),
  slice: (value) => value === null || (isPlain(value) && isWithin(value.count, 1, Infinity) && isWithin(value.index, 0, value.count - 1)),
  fingerprint: isFingerprint,
};
const SOURCE_MEMBERS = {
  assetId: isTextOrNull,
  path: isTextOrNull,
  rendition: (value) => RENDITIONS.includes(value),
  fingerprint: (value) => value === null || isFingerprint(value), // null: not known, so never the same
  orientation: (value) => isWithin(value, 1, 8),
};

// The first member that is not as its rule says, true for no object at all, else null.
function badMember(value, rules) {
  if (!isPlain(value)) return true;
  return Object.keys(rules).find((key) => !rules[key](value[key])) ?? null;
}

// The first of an envelope's own members, `assets` apart, that is not as whoever opens it
// takes it to be: overwriting reads its file, and whether depth is worked out its maskKeys.
function envelopeProblem({ file, render, provenance }) {
  const bad = badMember(file, FILE_MEMBERS);
  if (bad) return invalid(bad === true ? "file" : `file.${bad}`);
  if (!isPlain(render)) return invalid("render");
  if (render.maskKeys !== null && !isPlain(render.maskKeys)) return invalid("render.maskKeys");
  return isPlain(provenance) ? null : invalid("provenance");
}

// Whether the editor has such a layer there. A text, a picture, a shape and a group of them
// are on the photo, on the artboard or in a group on either; a frame is on the artboard
// itself, and a wash on the photo itself. A group that cuts off what is in it nothing makes (3.8).
function isLayerIn(parent, { type, kind, shape }, board) {
  if (type === "instance") return parent === board;
  if (isWash({ type, shape })) return parent.type === "image";
  return type === "group" ? kind === "group" : type === "text" || type === "image" || type === "shape";
}

// The first thing in a document no recipe has, `given` as readRecipe's. In this order: what
// is sound can be walked.
function docProblem(doc, { given = false } = {}) {
  const [unsound] = validateDoc(doc, { forWrite: true });
  if (unsound) return invalid(unsound.path, unsound.code);
  // One photo, on an artboard that hugs it, is all the editor opens: the original, and the
  // pictures made of it that the photo names. A collage has others, and no photo of its own.
  const made = versionsOf(doc).map(({ source }) => source);
  const named = new Set([SOURCE_ID, ...made.map(({ sid }) => sid)]);
  const sids = Object.keys(doc.sources ?? {});
  if (sids.length !== named.size || !sids.every((sid) => named.has(sid))) return invalid("sources", "sources");
  const [board] = doc.artboards;
  const photo = photoIn(doc);
  if (board.size.mode !== "hug" || board.driver !== PHOTO_ID || photo.source?.kind !== "source") return invalid("artboards[0].driver", "photo");
  // Over it what the editor has, and one frame, by its name and nothing else by that.
  let other = null;
  walkNodes(doc, (node, { parent, path }) => {
    if (!isLayerIn(parent, node, board)) other ??= invalid(path, "layer");
    else if ((node.type === "instance") !== (node.id === FRAME_ID)) other ??= invalid(path, "frame");
  });
  if (other) return other;
  for (const sid of sids) {
    const bad = badMember(doc.sources[sid], SOURCE_MEMBERS);
    if (bad) return invalid(`sources["${sid}"].${bad}`, bad);
  }
  const ofPhoto = new Set([photo.source, ...made]);
  let found = null;
  mapPictures(doc, (picture) => {
    const code = ofPhoto.has(picture.ref) ? null : pictureProblem(picture, given);
    if (code) found ??= { reason: "assets", at: picture.at, code };
  });
  return found;
}

const LOGO_KINDS = ["brand-logo", "personal-logo"];
const UNUSED_KINDS = ["source", "mockup"]; // nothing makes a picture of these but the photo, and the editor has no way to draw one

// What is wrong with a reference where it is, or null. By its `path` as well as its kind:
// a picture is drawn from its path, whatever it says it is.
function pictureProblem({ ref, place, leftOut }, given) {
  const { kind, path } = ref;
  if (given && kind === "file" && place !== "kept") return isAbsolute(path) ? null : "path";
  if (leftOut) return "picture";
  if (kind === "asset") return !isAsset(ref) ? "asset" : path === undefined || given ? null : "path";
  if (path !== undefined || place !== "source") return "picture";
  if (UNUSED_KINDS.includes(kind)) return "unknown-source";
  // One that says it is the user's (pictures.js logoRefOfPicture) would be drawn from its own path.
  if (kind === "brand-logo" && ["source", "asset"].some((key) => ref.logoRef?.[key] != null)) return "camera-logo";
  return LOGO_KINDS.includes(kind) ? null : "picture";
}

// On either system: whether there is such a file, and whether it may be read, is asked where
// there are files.
const isAbsolute = (path) => typeof path === "string" && /^(?:\/|\\\\|[a-z]:[\\/])/i.test(path);

function tooLarge(value) {
  return utf8Length(JSON.stringify(value)) > MAX_RECIPE_BYTES ? { reason: "too_large", at: "", code: "too-large" } : null;
}

// JSON.stringify writes half a surrogate pair as an escape, so each has its other half.
function utf8Length(text) {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    bytes += code < 0x80 ? 1 : code < 0x800 || (code >= 0xd800 && code <= 0xdfff) ? 2 : 3;
  }
  return bytes;
}

// ── Reading ──────────────────────────────────────────────────────────────────

// What docProblem finds in a document that is sound, and that no version of the app up to
// this one makes.
const NEWER = ["sources", "photo", "frame", "layer", "rendition", "unknown-source"];

/**
 * A recipe as the catalog has it, its text or what that says; or one an agent gives.
 * @param {object} [options]
 *   capabilities: this build's flags (capabilities.mjs)
 *   given: it is an agent's to draw, and in no catalog. It may be a document alone, and of
 *     an envelope nothing else is read: what file it was of is no matter. Its pictures may
 *     be files, by their absolute paths. The path of an asset is taken off: whoever opens
 *     it puts the catalog's own there. What an agent may have otherwise, the names of the
 *     photo, its source and its frame, and all that is known of the source, is put right
 *     before it is read
 * @returns {{ recipe: object|null, doc: object|null, readOnly: null | { reason, at, code } }}
 *   recipe: the envelope, null where it is none; doc: its document, sound and filled in
 *   (normalizeDoc), null where it is read-only; readOnly: why it is not to be opened or
 *   replayed: "unreadable"; "newer-recipe", "sources", "photo", "frame", "layer" or
 *   "rendition" (made by a later version); or one of normalizeDoc's. `code` is what is
 *   wrong at `at`, as checkStoredDoc says it
 */
export function readRecipe(raw, { capabilities = null, given = false } = {}) {
  const value = parsed(raw);
  const isAlone = given && value !== null && value.kind === undefined;
  const recipe = isAlone ? null : value;
  const within = isAlone ? (at) => at : inDoc;
  const readOnly = (reason, at, code = reason) => ({ recipe, doc: null, readOnly: { reason, at, code } });
  if (!isAlone) {
    if (recipe?.kind !== RECIPE_KIND) return readOnly("unreadable", "kind", "bad-value");
    if (Number.isInteger(recipe.v) && recipe.v > RECIPE_VERSION) return readOnly("newer-recipe", "v");
    if (recipe.v !== RECIPE_VERSION) return readOnly("unreadable", "v", "bad-value");
  }
  const stored = isAlone ? value : recipe.doc;
  let read;
  try {
    read = migrateDoc(stored, { capabilities });
  } catch {
    const [{ path, code }] = validateDoc(stored); // no document, or none of a version there is
    return readOnly("unreadable", within(path), code);
  }
  if (read.readOnly) return readOnly(read.readOnly.reason, within(read.readOnly.at));
  const problem = docProblem(read.doc, { given });
  if (problem) return readOnly(NEWER.includes(problem.code) ? problem.code : "unreadable", within(problem.at), problem.code);
  const outside = given ? null : envelopeProblem(recipe);
  if (outside) return readOnly("unreadable", outside.at, outside.code);
  return { recipe, doc: given ? mapPictures(read.doc, ({ ref }) => bare(ref)) : read.doc, readOnly: null };
}

function parsed(raw) {
  try {
    const value = typeof raw === "string" ? JSON.parse(raw) : raw;
    return isPlain(value) ? value : null;
  } catch {
    return null;
  }
}

/** What the user is told of a read-only one: "unreadable", "unsupported" (this computer
 *  lacks what it uses) or "newer" (a later version of the app made it). */
export function readOnlyKind({ reason }) {
  if (reason === "unreadable") return reason;
  return ["no-executor", "mask-unavailable"].includes(reason) ? "unsupported" : "newer";
}

const isBehind = ({ type, visible, children, occlusion }) => visible && (type === "group" ? children.some(isBehind) : !!occlusion && occlusion.z < 1);

/** Whether something is shown behind the photo's subject, in a group on the photo too: what
 *  its depth has to be there for.
 *  @param {object} doc  as readRecipe gives it */
export const isAnyBehind = (doc) => doc.artboards[0].children[0].children.some(isBehind);
