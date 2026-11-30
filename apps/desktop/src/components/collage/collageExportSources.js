// What a collage export draws each cell from. On screen a cell shows its HD
// preview, 2000 px on the long edge for a JPEG or HEIC, and a 4096 export of
// a two-photo layout stretched that three times over. Where the export would
// stretch the on-screen image by more than ORIGINAL_UPSCALE_LIMIT, it reads the
// photo's original over media:// (the route that transcodes a HEIC, PSD or
// TIFF), decodes it, and keeps only the part that shows in the cell, resized
// to the size it is drawn at. That part is drawn in the on-screen image's
// place with the on-screen image's geometry, so the framing does not move.
//
// A RAW stays on its HD preview (the renderer can't decode a RAW, and its HD
// preview is the camera's full-size JPEG), as does a video frame, a photo
// whose original is offline (an external drive not plugged in) and one whose
// original fails to load or decode.

import { localFileUrl } from "../../utils/format";
import { showsOriginal } from "../lightboxView";
import { blendedCellRect, getImageRect } from "./collageRender";

// Stretching the preview by up to a tenth can't be seen; a 3 × 3 grid at 4096
// stretches a 3:2 HD preview by 1.02, and decoding nine originals for that
// would only make the export slower.
export const ORIGINAL_UPSCALE_LIMIT = 1.1;
// The original and the preview are one picture. A wider difference in shape
// means they are not (a preview made from something else), and the original
// would not land where the preview does.
const ASPECT_TOLERANCE = 0.01;
// Source pixels kept beyond the visible part, so the resampling at the cell's
// edge reads the photo's real neighbours rather than a clamped edge.
const SOURCE_MARGIN_PX = 2;
// A full-size decode holds about 100 MB for a 24 MP photo; two at a time.
const CONCURRENCY = 2;
// A HEIC's first read waits for its transcode (sips times out at 30 s).
const ORIGINAL_TIMEOUT_MS = 45_000;

// Whether the photo's own file can be drawn in its preview's place.
export function canDrawOriginal(item) {
  return showsOriginal(item) && item.exists_on_disk !== false;
}

const longEdge = (w, h) => Math.max(Number(w) || 0, Number(h) || 0);

// One axis of visibleSourceRect: the source pixels [s0, s1) that cover
// [v0, v1) of a photo drawn from `at` over `len` export px, and the whole
// export pixels [d0, d1) they are drawn to.
function sourceSpan(at, len, v0, v1, srcLen, margin) {
  const s0 = Math.max(0, Math.floor(((v0 - at) / len) * srcLen) - margin);
  const s1 = Math.min(srcLen, Math.ceil(((v1 - at) / len) * srcLen) + margin);
  const d0 = Math.round(at + (s0 / srcLen) * len);
  const d1 = Math.max(d0 + 1, Math.round(at + (s1 / srcLen) * len));
  return { s0, s1, d0, d1 };
}

/**
 * The part of a photo drawn at `draw` that shows inside `clip`, in the pixels
 * of a `srcW` × `srcH` source: whole pixels, grown by a small margin. Drawn to
 * whole export pixels (`draw` and `clip` are in the export canvas's own
 * pixels), `destW` × `destH` of them: the decoded part lands on the page one
 * pixel to one, with no second resampling, stretched by under a pixel to get
 * there. `region` is where those export pixels are in the photo, as fractions
 * of it. Null when none of the photo shows.
 */
export function visibleSourceRect(draw, clip, srcW, srcH, margin = SOURCE_MARGIN_PX) {
  const x0 = Math.max(draw.x, clip.x);
  const x1 = Math.min(draw.x + draw.w, clip.x + clip.w);
  const y0 = Math.max(draw.y, clip.y);
  const y1 = Math.min(draw.y + draw.h, clip.y + clip.h);
  if (!(x1 > x0 && y1 > y0 && srcW > 0 && srcH > 0)) return null;
  const x = sourceSpan(draw.x, draw.w, x0, x1, srcW, margin);
  const y = sourceSpan(draw.y, draw.h, y0, y1, srcH, margin);
  return {
    sx: x.s0, sy: y.s0, sw: x.s1 - x.s0, sh: y.s1 - y.s0,
    destW: x.d1 - x.d0, destH: y.d1 - y.d0,
    region: {
      x: (x.d0 - draw.x) / draw.w, y: (y.d0 - draw.y) / draw.h,
      w: (x.d1 - x.d0) / draw.w, h: (y.d1 - y.d0) / draw.h,
    },
  };
}

// The original, decoded upright (as an <img> shows it).
async function decodeOriginal(filePath) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), ORIGINAL_TIMEOUT_MS);
  try {
    const response = await fetch(localFileUrl(filePath), { signal: abort.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    return await createImageBitmap(blob, { imageOrientation: "from-image" });
  } finally {
    clearTimeout(timer);
  }
}

function cropBitmap(full, v) {
  return createImageBitmap(full, v.sx, v.sy, v.sw, v.sh, {
    resizeWidth: v.destW, resizeHeight: v.destH, resizeQuality: "high",
  });
}

async function runLimited(tasks, limit) {
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) await tasks[next++]();
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
}

/**
 * Each cell's image for an export at `cellRects` (export px). `images[i]` is
 * what the cell shows on screen, loaded from `sourcePaths[i]`; `states[i]`
 * its { pan, zoom } in export px. Returns the images to draw (a region image
 * where the original is used, see drawSource in ./collageRender.js), which
 * cells use the original, and release(), which frees the decoded originals
 * once the page is drawn.
 */
export async function exportCellImages({
  items, images, sourcePaths = [], cells, cellRects, states, gap = 0, edgeBlend = 0,
  limit = ORIGINAL_UPSCALE_LIMIT, loadOriginal = decodeOriginal, crop = cropBitmap,
}) {
  const out = images.slice();
  const kept = [];
  const fromOriginal = [];
  const tasks = cellRects.map((rect, i) => async () => {
    const img = images[i];
    const item = items[i];
    if (!img || !canDrawOriginal(item) || sourcePaths[i] === item.image_path) return;
    const clip = edgeBlend > 0 ? blendedCellRect(rect, cells[i], gap, edgeBlend) : rect;
    const draw = getImageRect(img, clip, states[i].pan, states[i].zoom);
    if (!(draw.w / img.naturalWidth > limit)) return;
    const shown = longEdge(img.naturalWidth, img.naturalHeight);
    // The catalog's size for the original, when it has one: not bigger than
    // what is on screen, it would add nothing.
    const listed = longEdge(item.image_metadata?.width, item.image_metadata?.height);
    if (listed && listed <= shown * limit) return;
    let full;
    try {
      full = await loadOriginal(item.image_path);
    } catch (err) {
      console.warn(`[Collage] cell ${i} exported from its preview: the original did not load (${item.image_path}): ${err?.message || err}`);
      return;
    }
    try {
      const aspect = full.width / full.height;
      if (Math.abs(aspect / (img.naturalWidth / img.naturalHeight) - 1) > ASPECT_TOLERANCE) {
        console.warn(`[Collage] cell ${i} exported from its preview: the original is ${full.width}x${full.height}, the preview ${img.naturalWidth}x${img.naturalHeight}`);
        return;
      }
      if (longEdge(full.width, full.height) <= shown) return;
      const v = visibleSourceRect(draw, clip, full.width, full.height);
      if (!v) return;
      const part = await crop(full, v);
      kept.push(part);
      out[i] = { naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight, source: part, region: v.region };
      fromOriginal.push(i);
    } catch (err) {
      console.warn(`[Collage] cell ${i} exported from its preview: the original did not decode (${item.image_path}): ${err?.message || err}`);
    } finally {
      full.close?.();
    }
  });
  await runLimited(tasks, CONCURRENCY);
  fromOriginal.sort((a, b) => a - b);
  return {
    images: out,
    fromOriginal,
    release() {
      for (const bitmap of kept.splice(0)) bitmap.close?.();
    },
  };
}
