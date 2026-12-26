// How light what is behind a frame's words and logos is, for the colours they have by
// it (doc/resolveInstance.js, doc/frameColors.js).
//
// There are two ways to tell, and they are not of one picture. Text over the photo's
// pixels goes by the artboard as it is under the text: the background, the photo, the
// template's wash. What is in a margin made from the photo goes by the photo.
//
// Either way pixels are read, and none of them from the GPU here: what is drawn is
// copied into memory first (inMemoryCopy). Of a photo that is in memory already (a
// template's thumbnail's) the board is drawn in memory too, and copied as it is.

import { stableHash } from "../../../../shared/editGeometry.mjs";
import { backgroundMode } from "../doc/canvasCommands";
import { backgroundLightness, plainSampleRect } from "../logoPlacement";
import { mockupById, mockupImageIfLoaded } from "../mockups";
import { IN_MEMORY, drawScrim, isInMemory, releaseCanvasImage } from "./canvasHelpers";
import { composeArtboard } from "./composeArtboard";
import { photoPalette } from "./frameBackdrop";
import { sampleLuminance } from "./frameRender";
import { inMemoryCopy } from "./inMemoryCopy";
import { mockupHidesPhoto } from "./mockupLayout";

const SETTLE_MS = 150;

// ── In a margin made from the photo ──────────────────────────────────────────

// How light the photo is under a spot (output px): the corner a logo is put in
// when there is no bar. 0 is black, 1 white. `plain` is the content as it is
// seen.
export function photoLightness(plain, geom, spot) {
  const sample = document.createElement("canvas");
  sample.width = 8;
  sample.height = 8;
  const ctx = sample.getContext("2d", { willReadFrequently: true });
  const r = plainSampleRect(plain, geom, spot);
  ctx.drawImage(plain, r.x, r.y, r.width, r.height, 0, 0, 8, 8);
  const { data } = ctx.getImageData(0, 0, 8, 8);
  let sum = 0;
  for (let i = 0; i < data.length; i += 4) sum += (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
  return sum / (data.length / 4);
}

// How light the margin is under a spot (output px of `geom`, the user's
// margins), of the artboard's `fill`. A flat or gradient one says so itself; one made from the
// photo is read from the photo: its colours (`palette`) by height, or the photo
// (`photoLight`) scaled to cover the canvas as laid out (`layout`, the margins a
// ratio widened). Null is no fill, which is white, as it is drawn (drawCanvasBackground).
export function marginLightness({ geom, layout, fill, palette, photoLight }, spot) {
  if (fill === undefined) throw new TypeError("marginLightness: how light a margin is is told by the artboard's fill, or by null for none");
  const mode = backgroundMode(fill);
  if (mode === "palette") {
    const p = palette(); // none once the editor is closed
    const t = Math.min(1, Math.max(0, (spot.cy - geom.top + layout.top) / layout.outH));
    return (1 - t) * backgroundLightness({ color: p?.top }) + t * backgroundLightness({ color: p?.bottom });
  }
  if (mode === "blur") {
    const k = Math.max(layout.outW / geom.contentW, layout.outH / geom.contentH);
    const ox = spot.cx - geom.left + layout.left, oy = spot.cy - geom.top + layout.top;
    const at = {
      cx: geom.left + geom.contentW / 2 + (ox - layout.outW / 2) / k,
      cy: geom.top + geom.contentH / 2 + (oy - layout.outH / 2) / k,
      // Blurred: what's around the spot counts too.
      width: Math.max(8, (spot.width / k) * 3), height: Math.max(8, (spot.height / k) * 3),
    };
    return photoLight(at) * 0.94;
  }
  return backgroundLightness(fill);
}

/**
 * How light a margin made from the photo is behind a box of the artboard, 0 to 1
 * (frameColors' env.marginLight).
 * @param {object} of  the photo: `content`, as it is seen, in memory, and `palette()`, its colours
 * @param {object} box  { x, y, w, h } in R
 * @param {object} at  the artboard: its `fill`, and its `layout`
 */
export function marginLightOn({ content, palette }, box, { fill, layout }) {
  const { size, photo } = layout;
  const k = pxPerR(content);
  const geom = {
    left: photo.box.x * k, top: photo.box.y * k, contentW: photo.box.w * k, contentH: photo.box.h * k,
    outW: size.w * k, outH: size.h * k,
  };
  const spot = {
    cx: (box.x + box.w / 2) * k, cy: (box.y + box.h / 2) * k,
    width: Math.max(4, box.w * k), height: Math.max(4, box.h * k),
  };
  const photoLight = (where) => photoLightness(content, geom, where);
  return marginLightness({ geom, layout: geom, fill, palette, photoLight }, spot);
}

// The photo's short edge is one R.
const pxPerR = ({ width, height }) => Math.min(width, height);

// ── The artboard under a frame's text ────────────────────────────────────────

/**
 * The artboard as it is under a template's text: for a document what frameRender's
 * drawFrameBase was for a template (frozen in doc/testing/frozenFrameRender.js).
 * @param {CanvasRenderingContext2D} ctx  of a canvas of sampledSize
 * @param {object} board  doc/sampledBoard.js's
 * @param {HTMLCanvasElement} photo  the content as it is seen
 * @param {object} [palette]  its colours, where the background is made of them
 */
export function drawSampledBoard(ctx, board, photo, palette) {
  const { W, H, rect } = sampledSize(board, photo);
  const { fill, photoStyle, mockup, washes } = board;
  const asset = mockup && mockupById(mockup.id);
  composeArtboard(ctx, {
    W, H, contentRect: rect, short: pxPerR(photo), photo, fill, photoStyle, palette,
    mockup: asset && { asset, spec: mockup, image: mockupImageIfLoaded(mockup.id) },
  });
  // On a camera's "screen" the photo is on its display: no wash.
  if (asset && mockupHidesPhoto(mockup)) return;
  for (const wash of washes) drawScrim(ctx, wash, rect);
}

/** Its size in px of the content, and where that is on it. */
export function sampledSize({ size, box }, photo) {
  const k = pxPerR(photo);
  return {
    W: Math.round(size.w * k), H: Math.round(size.h * k),
    rect: { x: box.x * k, y: box.y * k, width: photo.width, height: photo.height },
  };
}

// ── While the edit goes on ───────────────────────────────────────────────────

/**
 * What a layout is told of pixels (layout.js's env.sampleBase, frameColors'
 * env.marginLight), read once the edit is still: until then by what was read last, and
 * null before anything was.
 * @param {object} options
 *   onChange(): the two would answer differently now
 */
export function createSampleBase({ onChange = () => {} } = {}) {
  // What is read, the artboard's picture and the photo, each { key, canvas }. What could
  // not be read has no canvas, and is not read again.
  let read = { picture: null, photo: null };
  let wanted = null; // what update() was given, and the keys of what is to be read for it
  let timer = null;
  let reading = null; // a promise
  let hasBegun = false;
  let life = 0;

  const isRead = (kind) => wanted.keys[kind] === null || read[kind]?.key === wanted.keys[kind];
  const isBehind = () => !!wanted && !(isRead("picture") && isRead("photo"));

  /**
   * @param {object|null} next  null where nothing is asked of pixels, or there is no photo
   *   board: doc/sampledBoard.js's
   *   photoKey: what the content's pixels are of (usePlainLayer's key)
   *   cut() → canvas: the content as it is seen, which is released here
   */
  function update(next) {
    const before = wanted;
    wanted = next && { ...next, keys: keysOf(next) };
    if (before && wanted && before.keys.picture === wanted.keys.picture && before.keys.photo === wanted.keys.photo) return;
    clearTimeout(timer);
    timer = isBehind() ? setTimeout(begin, hasBegun ? SETTLE_MS : 0) : null;
  }

  // Reads what is behind; what is asked for meanwhile, after it.
  function begin() {
    clearTimeout(timer);
    timer = null;
    if (!reading && isBehind()) {
      hasBegun = true;
      reading = readAll().finally(() => {
        reading = null;
        if (timer === null) begin();
      });
    }
    return reading;
  }

  async function readAll() {
    const { board, cut, keys } = wanted;
    const born = life;
    const isMissing = (kind) => wanted?.keys[kind] === keys[kind] && !isRead(kind);
    const found = {};

    const photo = attempt(cut);
    if (isMissing("photo")) found.photo = { key: keys.photo, canvas: await copyOf(photo) };
    if (isMissing("picture")) {
      // A background of the photo's colours: the photo is read for it, too.
      const palette = backgroundMode(board.fill) === "palette" ? photoPalette((found.photo ?? read.photo).canvas) : undefined;
      const drawn = photo?.width ? attempt(() => drawnBoard(board, photo, palette)) : null;
      found.picture = { key: keys.picture, canvas: await copyOf(drawn), k: photo && pxPerR(photo) };
      releaseCanvasImage(drawn);
    }
    releaseCanvasImage(photo);

    // It is gone by also where it is not asked for any more: it is newer than what there is.
    const kept = Object.keys(found).filter((kind) => born === life && !(wanted && isRead(kind)));
    for (const kind of Object.keys(found)) {
      const letGo = kept.includes(kind) ? read[kind] : found[kind];
      if (kept.includes(kind)) read[kind] = found[kind];
      releaseCanvasImage(letGo?.canvas);
    }
    if (kept.length) onChange();
  }

  // What is read at once for `kind` under `key`, kept unless another photo is open by
  // then or it was read meanwhile.
  async function readNow(kind, key, reading) {
    if (read[kind]?.key === key) return;
    const born = life;
    const found = { key, ...(await reading()) };
    if (born !== life || read[kind]?.key === key) {
      releaseCanvasImage(found.canvas);
      return;
    }
    releaseCanvasImage(read[kind]?.canvas);
    read[kind] = found;
    onChange();
  }

  async function readPhoto({ photoKey, cut }) {
    await readNow("photo", photoKey, async () => {
      const photo = attempt(cut);
      const canvas = await copyOf(photo);
      releaseCanvasImage(photo);
      return { canvas };
    });
  }

  return {
    update,
    isBehind,
    /** Until it is not behind: what waits for the edit to be still is read at once. */
    async settle() {
      while (isBehind()) await begin();
    },
    /**
     * The photo as it is seen (`photoKey`, `cut` as update's), read at once where it is not
     * yet, whoever asks for it now: for a background made from it that is about to be laid
     * out, whose first layout is then coloured for it.
     */
    readPhoto,
    /**
     * How light the photo as it is seen (`photoKey`, `cut` as update's) is at spots of
     * `geom` (an output geometry of it, frameUserTemplates.outputGeometry): read first where
     * it is not yet, whatever the board reads (a logo on a white board reads nothing), and
     * then of what was read, in memory. Gives (spot) → 0..1 (photoLightness), or null where
     * it could not be read or another photo is open by then: never of another picture.
     */
    async photoLight({ photoKey, cut }, geom) {
      await readPhoto({ photoKey, cut });
      const seen = read.photo?.key === photoKey ? read.photo.canvas : null;
      return seen ? (spot) => photoLightness(seen, geom, spot) : null;
    },
    /**
     * The artboard `board` (update's) as it is under a template's text, read at once where
     * it is not yet: for a frame about to be put on, whose text over the photo's pixels is
     * then coloured for them from its first layout on.
     */
    async readPicture({ board, photoKey, cut }) {
      const key = keysOf({ board, photoKey }).picture;
      if (!key) return;
      // A background of the photo's colours is drawn with them.
      if (backgroundMode(board.fill) === "palette") await readPhoto({ photoKey, cut });
      await readNow("picture", key, async () => {
        const photo = attempt(cut);
        const shown = read.photo?.key === photoKey ? read.photo.canvas : null;
        const palette = backgroundMode(board.fill) === "palette" && shown ? photoPalette(shown) : undefined;
        const drawn = photo?.width ? attempt(() => drawnBoard(board, photo, palette)) : null;
        const found = { canvas: await copyOf(drawn), k: photo && pxPerR(photo) };
        releaseCanvasImage(drawn);
        releaseCanvasImage(photo);
        return found;
      });
    },
    /** How light the artboard is in a rectangle { x, y, w, h } of it (R). */
    sampleBase({ x, y, w, h }) {
      const { canvas, k } = read.picture ?? {};
      return canvas ? sampleLuminance(canvas.getContext("2d", IN_MEMORY), (x + w / 2) * k, (y + h / 2) * k, w * k, h * k) : null;
    },
    marginLight(box, at) {
      const canvas = read.photo?.canvas;
      return canvas ? marginLightOn({ content: canvas, palette: () => photoPalette(canvas) }, box, at) : null;
    },
    /** Of another photo nothing is known. */
    clear() {
      life += 1;
      hasBegun = false;
      clearTimeout(timer);
      timer = null;
      wanted = null;
      for (const kept of Object.values(read)) releaseCanvasImage(kept?.canvas);
      read = { picture: null, photo: null };
    },
  };
}

// The camera's picture may come after the board that has it.
function keysOf({ board: { reads, ...drawn }, photoKey }) {
  const hasCamera = !!drawn.mockup && !!mockupImageIfLoaded(drawn.mockup.id);
  return {
    picture: reads.picture ? stableHash({ ...drawn, photoKey, hasCamera }) : null,
    photo: reads.photo ? photoKey : null,
  };
}

function drawnBoard(board, photo, palette) {
  const canvas = document.createElement("canvas");
  const { W, H } = sampledSize(board, photo);
  canvas.width = W;
  canvas.height = H;
  drawSampledBoard(canvas.getContext("2d", isInMemory(photo) ? IN_MEMORY : undefined), board, photo, palette);
  return canvas;
}

async function copyOf(canvas) {
  if (!canvas?.width) return null;
  try {
    return isInMemory(canvas) ? copiedInMemory(canvas) : await inMemoryCopy(canvas, "layout-samples");
  } catch (error) {
    console.warn("[sampleBase] a canvas could not be read:", error?.message || error);
    return null;
  }
}

// A canvas in memory, copied on one: nothing waits for the GPU.
function copiedInMemory(canvas) {
  const copy = document.createElement("canvas");
  copy.width = canvas.width;
  copy.height = canvas.height;
  copy.getContext("2d", IN_MEMORY).drawImage(canvas, 0, 0);
  return copy;
}

function attempt(make) {
  try {
    return make();
  } catch (error) {
    console.warn("[sampleBase] a canvas could not be drawn:", error?.message || error);
    return null;
  }
}
