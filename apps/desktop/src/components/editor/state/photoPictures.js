// The pictures of one photo the editor holds decoded, by their files, for as long as the
// photo is open: the photo's own, and those that were made of it and that its edit is or was
// on (doc/photoSources.js). One that is held is shown in the frame it is asked for, by an
// undo too. A 45 MP picture is about 180 MB decoded, so there are HELD of them.
//
// Every canvas made of one is the same object for as long as the picture is held: what is
// worked out from it (a LUT's grade, the colours of a background, the layout's samples) is
// kept by that object.

import { buildPreviewSource, buildTransformedCanvas, releaseCanvasImage } from "../render/canvasHelpers";
import { NotWanted, askRendition, loadPicture } from "./loadPicture";

const HELD = 4;

// A picture with a preview of its own again: the last one is blank (graphicsLoss.js).
// Another object, by which all that is made of a preview is made again.
function drawnAgain(picture) {
  return { ...picture, preview: buildPreviewSource(picture.image) };
}

/**
 * @param {object} options
 *   describes: whether it is asked what the main process says of a file (its `rendition`)
 *   onLetGo(preview): one was let go of
 *   copyOf(path): loadPicture's
 */
export function createPhotoPictures({ describes, onLetGo, copyOf }) {
  // path → { status, picture, rendition, error, whole, isDressed }, the one shown last at the end
  const entries = new Map();
  const readers = new Map(); // path → what reads that one, promises
  const listeners = new Set();
  const tell = () => listeners.forEach((listener) => listener());

  function release({ image, preview, downsampled }) {
    onLetGo(preview);
    if (downsampled) releaseCanvasImage(image);
  }

  function drop(path) {
    const { picture } = entries.get(path);
    entries.delete(path);
    if (!picture) return; // still on its way: load lets go of it
    const reading = readers.get(path);
    if (reading) Promise.allSettled([...reading]).then(() => release(picture));
    else release(picture);
  }

  function load(path) {
    const entry = { status: "loading", picture: null, rendition: null, error: null, whole: null, isDressed: false };
    entries.set(path, entry);
    const isWanted = () => entries.get(path) === entry;
    const described = !describes ? null : askRendition(path, { copyOf }).then((rendition) => {
      entry.rendition = rendition;
      if (entry.picture) entry.picture = { ...entry.picture, rendition };
      if (isWanted()) tell();
    });
    const decoded = loadPicture(path, { isWanted, copyOf }).then((loaded) => {
      if (!isWanted()) {
        if (loaded.downsampled) releaseCanvasImage(loaded.image);
        throw new NotWanted(path);
      }
      Object.assign(entry, { status: "ready", picture: { ...loaded, rendition: entry.rendition } });
      tell();
    }, (error) => {
      Object.assign(entry, { status: "failed", error });
      if (isWanted()) tell();
      throw error;
    });
    entry.whole = Promise.all([decoded, described]).then(() => entry.picture);
    entry.whole.catch(() => {}); // the stage reads what became of it
    return entry;
  }

  const store = {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** The picture of a file, read where it is not held: { path, image, preview, size,
     *  version, downsampled, rendition } (loadPicture.js). One that could not be read is tried
     *  again. Rejects where it can't be, and with NotWanted where the photo is closed or
     *  another is asked for first. */
    hold(path) {
      const entry = entries.get(path);
      return (entry && entry.status !== "failed" ? entry : load(path)).whole;
    },
    /** The same at once, or null where it is not held. Its `rendition` is null until it is
     *  known, and where nobody asks. */
    heldOf: (path) => entries.get(path)?.picture ?? null,
    /** { status, error, rendition, isDressed } of a file that was asked for: "loading", "ready"
     *  or "failed"; null of any other. Its rendition can be there before the picture is.
     *  `isDressed`: what dressed() said. */
    stateOf: (path) => entries.get(path) ?? null,
    /** The picture of a file can be shown as soon as it is there, for as long as it is held: all
     *  it is seen with (photoLook.js) is made, or it is not waited for. */
    dressed(path) {
      const entry = entries.get(path);
      if (!entry || entry.isDressed) return;
      entry.isDressed = true;
      if (entry.picture) tell();
    },
    /** Keeps the picture of a file, held by now or later, until `work` is over; gives
     *  `work`. For who reads it past this render: a save, a grade, a request that waits. */
    using(path, work) {
      const reading = readers.get(path) ?? new Set();
      readers.set(path, reading.add(work));
      const over = () => {
        reading.delete(work);
        if (reading.size) return;
        if (readers.get(path) === reading) readers.delete(path);
        tell(); // it can be let go of
      };
      work.then(over, over);
      return work;
    },
    /** Lets go of what is not needed. `needed`: the files that stay whatever there is (the one
     *  shown last among them, which it is from now on); `known`: those the edit can come back
     *  to, of which the ones shown longest ago go once there are more than HELD. */
    trim({ needed, known }) {
      for (const path of needed) {
        const entry = entries.get(path);
        if (!entry) continue;
        entries.delete(path);
        entries.set(path, entry);
      }
      const spare = (path) => !needed.includes(path) && !readers.has(path);
      for (const [path, { status }] of [...entries]) {
        if (spare(path) && (status === "failed" || !known.includes(path))) drop(path);
      }
      for (const path of [...entries.keys()]) {
        if (entries.size <= HELD) return;
        if (spare(path)) drop(path);
      }
    },
    /** Every canvas is blank (graphicsLoss.js): the previews are made again, from pictures
     *  that are not on one. One too large to be decoded whole is on a canvas itself, and is
     *  read again: loading until it is there. */
    drawAgain() {
      for (const [path, entry] of [...entries]) {
        const { picture } = entry;
        if (!picture) continue;
        if (picture.downsampled) {
          drop(path);
          load(path).isDressed = entry.isDressed;
          continue;
        }
        onLetGo(picture.preview);
        entry.picture = drawnAgain(picture);
        entry.whole = entry.whole.then(() => entry.picture);
      }
      tell();
    },
    /** The photo is closed, or another is open: all of them go, once nothing reads them. */
    clear() {
      for (const path of [...entries.keys()]) drop(path);
    },
  };
  return store;
}

const turnedOf = new WeakMap(); // preview → [{ key, canvas }], the last asked for first
const TURNS_KEPT = 2; // an undo of a turn finds the one before

/** The preview turned and mirrored as a geometry's `orient` says, as the crop tool and the stage
 *  have it: the same canvas for the same preview and turn, for the last few turns. */
export function turnedPreview(preview, { q, flop }) {
  const kept = turnedOf.get(preview) ?? [];
  const key = `${q}|${flop}`;
  const found = kept.find((turned) => turned.key === key)
    ?? { key, canvas: buildTransformedCanvas(preview, preview.width, preview.height, q * 90, flop, false) };
  if (kept[0] !== found) turnedOf.set(preview, [found, ...kept.filter((turned) => turned !== found)].slice(0, TURNS_KEPT));
  return found.canvas;
}
