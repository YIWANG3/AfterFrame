// What a document is laid out with outside the editor (apply_frame; C9's thumbnails): the
// env the editor's useLayoutEnv gives, made of the same parts (envOf), where what it is
// drawn with and the pixels its colours are of are waited for at once (settle), not as an
// edit goes on.
//
// No React: the parts it is made of are layoutEnv.js, sampleBase.js and frameResources.js.

import { naturalSize } from "../doc/bindings";
import { layOutColoured } from "../doc/boardLayout";
import { createFrameResources } from "../doc/frameResources";
import { needsResources } from "../doc/layout";
import { sampledBoard } from "../doc/sampledBoard";
import { fontLoaded } from "../fontFaces";
import { labelledExif } from "../render/brandLogos";
import { getSourceDimensions } from "../render/canvasHelpers";
import { fontHasGlyph } from "../render/frameGlyphs";
import { isPersonalLogoRef, personalLogoKey } from "../render/personalLogos";
import { createSampleBase } from "../render/sampleBase";
import { measureTextWidthDOM } from "../textState";
import { frameLoaders } from "./frameLoaders";
import { createLayoutEnv } from "./layoutEnv";
import { cameraLabel } from "./useFrameResources";

/** How long settle waits, as a save of the editor's does (useLayoutEnv). */
export const SETTLE_LIMIT_MS = 10_000;

/**
 * The parts of a layout's env (layoutEnv.envWith), all but `measure` and `version`, for
 * a photo: for each of its versions the documents may have (their sources), a repaint and a
 * flattened copy too, of the one shot. Nothing where there is none.
 * @param {object} parts
 *   sizes: { [sid]: { w, h } }, the versions, each with the size of the picture it is drawn
 *     from, turned upright; null or 0 where that is not known
 *   exif: the photo's (exifFromItem's); labelled: as a frame has it (labelledExif's)
 *   profile: the watermark profile; logos: loadLogoRegistry()'s, null until it is read
 *   logoImage(need), pictureSize(source): what is loaded of them, null until it is;
 *   logoError(need): why one could not be, null where it is or may still be
 *   samples: createSampleBase's
 */
export function envOf({ sizes, exif, labelled = exif, profile, logos, logoImage, logoError, pictureSize, samples }) {
  const sids = Object.keys(sizes);
  if (!sids.length) return {};
  const ofEach = (value) => Object.fromEntries(sids.map((sid) => [sid, value]));
  const known = Object.entries(sizes).filter(([, size]) => size?.w && size.h);
  return {
    exif: ofEach(labelled),
    profile,
    registry: logos?.registry,
    label: logos ? ofEach(cameraLabel(exif, logos) ?? null) : undefined,
    renditions: known.length ? Object.fromEntries(known.map(([sid, { w, h }]) => [sid, { w, h }])) : undefined,
    logoImage,
    logoError,
    areLogosUnread: !!logos?.isUnread,
    pictureSize,
    hasGlyph: fontHasGlyph,
    sampleBase: samples.sampleBase,
    marginLight: samples.marginLight,
  };
}

// What a resource is, for whoever is told it has not come.
function nameOf({ kind, item }) {
  if (kind === "logos") return `logo ${isPersonalLogoRef(item) ? personalLogoKey(item) : item.key}`;
  if (kind === "fonts") return `font ${[item.fontFamily, item.fontWeight].filter(Boolean).join(" ")}`;
  if (kind === "stickers") return `picture ${item.path ?? item.sha1 ?? item.kind}`;
  if (kind === "mockups") return `camera ${item}`;
  return kind;
}

/**
 * A photo's env, for documents of it laid out one at a time.
 * @param {object} options
 *   sid: the photo's source in the documents
 *   source: the picture it is drawn from, decoded: its size is the rendition (renditions)
 *   cut() → canvas: the photo as it is seen, cropped and turned, at the size of the
 *     editor's preview; let go of once it is read
 *   photoKey: what tells those pixels from another photo's
 *   exif, profile, logos: as envOf's
 *   blobs: the documents' pixels
 *   load: { [kind]: (item) => Promise }, frameLoaders' by default
 *   resources: createFrameResources's, where what an env before this one loaded is to be
 *     had again (the thumbnails of one photo after another's); one of its own, of `load`,
 *     by default
 *   dom, isLoaded: as createLayoutEnv's, the DOM's by default
 * @returns {object}
 *   exif: `exif` as a frame has it (labelledExif's)
 *   env: what a document is laid out with now
 *   pictures: the logos laid out with, by their src: what a save draws them from
 *   settle(doc, { limit }) → Promise of its layout, with colours: once everything it is
 *     drawn with has come, or failed, and the pixels its colours are of are read. Throws
 *     after `limit` ms (10 s), saying what had not come
 */
export function envFor({
  sid, source, cut, photoKey, exif = {}, profile = {}, logos = null, blobs = null, load = null, resources: had = null,
  dom = measureTextWidthDOM, isLoaded = fontLoaded,
}) {
  const store = createLayoutEnv({ dom, isLoaded });
  const samples = createSampleBase({ onChange: () => store.touch() });
  const resources = had ?? createFrameResources({ load: load ?? frameLoaders({ logos: async () => logos, blobs: () => blobs }) });
  const pictures = new Map();
  const labelled = labelledExif(exif, logos);
  const { width, height } = getSourceDimensions(source);
  store.envWith(envOf({
    sizes: { [sid]: { w: width, h: height } }, exif, labelled, profile, logos, samples,
    logoImage(need) {
      const image = resources.get("logos", need);
      if (image?.src) pictures.set(image.src, image);
      return image;
    },
    logoError: (need) => resources.failed("logos", need),
    pictureSize: (from) => naturalSize(resources.get("stickers", from)),
  }));

  async function settle(doc, { limit = SETTLE_LIMIT_MS } = {}) {
    const deadline = performance.now() + limit;
    const remaining = () => Math.max(0, deadline - performance.now());
    // Laid out as the env is now, and what it is still to be drawn with.
    const laidOut = () => {
      const { made, missing } = resources.during(() => layOutColoured(doc, store.env));
      return { layout: made, left: resources.pending(needsResources(doc, store.env), missing) };
    };
    const left = () => laidOut().left;
    const late = (what) => new Error(`The frame was not ready after ${limit / 1000} s: ${what} had not loaded. Nothing was saved.`);
    for (;;) {
      const version = store.env.version;
      const now = laidOut();
      if (now.left.length) {
        if (!await resources.ready(left, { limit: remaining() })) throw late(left().map(nameOf).join(", "));
        // What was measured in another font is measured again.
        store.fontsLoaded();
        continue;
      }
      // The pixels its colours are of, read once what is drawn under its text (a camera)
      // has come; laid out again with them, a logo can be asked for in another colour.
      const board = sampledBoard(doc, now.layout);
      if (board && !await within(read(board), remaining())) throw late("the photo's pixels");
      if (store.env.version === version) return now.layout;
    }
  }

  async function read(board) {
    if (board.reads.photo) await samples.readPhoto({ photoKey, cut });
    if (board.reads.picture) await samples.readPicture({ board, photoKey, cut });
  }

  return {
    exif: labelled,
    get env() { return store.env; },
    pictures,
    settle,
  };
}

// Whether `promise` settled within `ms`; what it throws, it throws.
async function within(promise, ms) {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve(false), ms); });
  try {
    return await Promise.race([promise.then(() => true), late]);
  } finally {
    clearTimeout(timer);
  }
}
