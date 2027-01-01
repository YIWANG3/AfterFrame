// Which picture the editor decodes, how it is stored, and a key for it
// (workspace:rendition-info). The key is what anything derived from the
// photo's pixels hangs on (depth maps, sticker selections, cached content): it
// changes with the picture on screen, its orientation or how a picture we make
// is made, and not when a cache is touched or rebuilt. It needs no native
// helper, so it works on every platform.
//
// The renderer works on the upright photo (S1, shared/editGeometry.mjs) and
// the main process on the stored raster (S0). { orientation, W0, H0 } is the
// step between the two, and all three come from the file Chromium decodes:
//   - JPEG, PNG and the like: the original.
//   - HEIF, PSD, TIFF: the JPEG media:// shows in its place (../media/protocol.js).
//     A HEIC's orientation is its container's irot, which Image I/O writes into
//     that JPEG's tag; sharp has no HEVC decoder but does read the HEIC's
//     header, with the turn already applied to the size and no tag, so asking
//     it about the original would mix two frames.
//   - RAW: the JPEG the editor opened instead (the HD preview, a full-size
//     render from ../rawEditSource.js, or the thumbnail). Asked about the RAW
//     itself, sharp describes the preview embedded in it. The key is that JPEG's
//     too, so a JPEG of an earlier version of the RAW never gets the new one's.

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");
const { kindOf, needsBrowserTranscode } = require("../../shared/formats.mjs");
const { RAW_RENDER_VERSION, readRenderer } = require("../rawEditSource");

// Part of the keys of pictures we make and keep in a cache: those are keyed by
// the original's version, which says nothing about a change in how they are
// made. Raise the one whose maker changes what it writes. Its cache names the
// files, and the old render would go on being served if the name stayed.
//   transcode   media/protocol.js sipsToJpeg, the sidecar's transcode_to_jpeg;
//               named by createTranscoder by the original alone: change that too
//   raw-render  the sidecar's render_raw_full; named by rawEditSource's cacheName,
//               which has its version in the name
const TRANSCODER_VERSION = 1;

// A version of one file, or null when it is not on disk.
async function fileIdentity(file) {
  try {
    const real = await fs.promises.realpath(file);
    const stat = await fs.promises.stat(real);
    return `${real}|${stat.size}|${Math.floor(stat.mtimeMs)}`;
  } catch {
    return null;
  }
}

// `kind` and `version` are left out for a file decoded as it is.
function renditionKey({ identity, orientation, kind = null, version = null }) {
  const parts = kind ? [identity, orientation, kind, version] : [identity, orientation];
  return crypto.createHash("sha1").update(parts.join("|")).digest("hex");
}

// A file's first bytes, as many as the checks below need (a short file: fewer).
async function fileStart(file) {
  const handle = await fs.promises.open(file, "r");
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(26), 0, 26, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

const isWebp = (start) => start.toString("latin1", 0, 4) === "RIFF" && start.toString("latin1", 8, 12) === "WEBP";

// A BMP's size (sharp's libvips cannot open one): the DIB header's, which is
// u16 in the 12-byte OS/2 header and i32 in all the others, the height
// negative when the rows are stored top down. Null for anything else.
function bmpHeader(start) {
  if (start.length < 26 || start.toString("latin1", 0, 2) !== "BM") return null;
  const [width, height] = start.readUInt32LE(14) === 12
    ? [start.readUInt16LE(18), start.readUInt16LE(20)]
    : [start.readInt32LE(18), Math.abs(start.readInt32LE(22))];
  return width > 0 && height > 0 ? { width, height, orientation: 1 } : null;
}

// The EXIF orientation Chromium turns a picture by, of sharp's metadata(): the
// tag, but none for a WebP, whose tag Chromium ignores (the photo is already
// upright for it). sharp leaves out a tag that is missing or not 1–8. The main
// process's saves turn by it too (./saveFile.js), so they cut what the editor shows.
function orientationOf(meta) {
  return (meta.format !== "webp" && meta.orientation) || 1;
}

// The stored raster's size and the orientation Chromium turns it by, or null
// for a file that is no picture.
async function imageHeader(file) {
  const start = await fileStart(file).catch(() => null);
  if (!start) return null;
  try {
    // A WebP from memory, whatever its name: opened by path, libvips keeps the
    // file open and mapped and goes on answering the old size after it is
    // replaced (and on Windows nothing can replace or delete it).
    const input = isWebp(start) ? await fs.promises.readFile(file) : file;
    const meta = await sharp(input, { limitInputPixels: false }).metadata();
    return { width: meta.width, height: meta.height, orientation: orientationOf(meta) };
  } catch {
    return bmpHeader(start);
  }
}

// transcodeToJpeg(path)  the render media:// serves for a HEIF, PSD or TIFF,
//                        or null (../media/protocol.js createTranscoder)
// isAllowed(path)        the media:// allowlist's check
// rawEditCacheDir        where workspace:raw-edit-source puts its renders
// heldIdentity(path)     for the editor's copy of a photo it is overwriting,
//                        the identity of the file it was made of
//                        (../heldOriginals.js): the same picture, the same key
function createRenditionInfo({ transcodeToJpeg, isAllowed, rawEditCacheDir, heldIdentity = () => null }) {
  // path: the file the editor shows.
  return async function renditionInfo({ path: shownPath } = {}) {
    if (!shownPath) return null;
    // As media:// resolves it, so a HEIC shares media://'s conversion and cache.
    const shown = path.resolve(String(shownPath));
    // Chromium decodes neither: a RAW is edited as one of its JPEGs.
    const kind = kindOf(shown);
    if (kind === "raw" || kind === "video") return null;
    // media://'s own gate, as this makes the same renders, in a folder media://
    // serves: without it a path media:// refuses could be read through here.
    if (!(await isAllowed(shown))) return null;
    // Before the file is read: if it is replaced meanwhile, the key is the old
    // one's and the next call gives the new, never the other way round.
    let identity = heldIdentity(shown) || (await fileIdentity(shown));
    if (!identity) return null;

    let decodedPath = shown;
    let made = null; // how we made the picture, when it is one out of a cache
    if (needsBrowserTranscode(shown)) {
      decodedPath = await transcodeToJpeg(shown);
      if (!decodedPath) return null;
      // Keyed by the original: serving the render touches it, and a render
      // pruned and made again is the same picture.
      made = { kind: "transcode", version: TRANSCODER_VERSION };
    } else if (path.dirname(shown) === path.resolve(rawEditCacheDir)) {
      // Its name stands for one version of one RAW (rawEditSource's cacheName),
      // where its mtime is only when it was last used. Not the RAW as it is now:
      // the picture on screen may be of an earlier version of it.
      identity = path.basename(shown);
      made = { kind: `raw-render:${readRenderer(shown) || "unknown"}`, version: RAW_RENDER_VERSION };
    }
    // Anything else is the file itself, a RAW's HD preview or thumbnail too:
    // those are remade in place, at some later time than the RAW changed and by
    // whichever decoder works then, and nothing else writes to them.

    const header = await imageHeader(decodedPath);
    if (!header) return null;
    return {
      renditionKey: renditionKey({ identity, orientation: header.orientation, ...made }),
      orientation: header.orientation,
      W0: header.width,
      H0: header.height,
      decodedPath,
    };
  };
}

function register({ ipcMain, media, transcodeToJpeg, getUserDataPath, heldOriginals }) {
  const renditionInfo = createRenditionInfo({
    transcodeToJpeg,
    isAllowed: media.isAllowedMediaPathLoaded,
    rawEditCacheDir: path.join(getUserDataPath(), "raw-edit-cache"),
    heldIdentity: heldOriginals.identityOf,
  });

  // { renditionKey, orientation, W0, H0, decodedPath }, or null when there is
  // no picture to describe: not on disk, not allowed, or not decodable.
  ipcMain.handle("workspace:rendition-info", (_event, options) => renditionInfo(options || {}));
  return renditionInfo;
}

module.exports = {
  register, createRenditionInfo, fileIdentity, renditionKey, imageHeader, orientationOf, TRANSCODER_VERSION, RAW_RENDER_VERSION,
};
