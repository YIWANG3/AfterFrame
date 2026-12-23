const { MIN_EXPORT_EDGE } = require("../shared/photoCompression.mjs");
const { photoSize } = require("../shared/photoSize.mjs");

const cancelledResult = { problem: "cancelled" };

// Retain the smallest miss only for an explicit preview. Never infer
// compliance from a search bound: encoded size
// is not strictly monotonic, and metadata is already in the buffer here.
async function fitPhoto({ original, target, compression, render, cancelled, keepMiss = false }) {
  let smallest;
  let current = target;
  const { bytes, shrink, floor } = compression;

  // At most 2 endpoints + 7 bisections per size, at most four sizes.
  for (let step = 0; step < 4; step++) {
    let best;
    let low = floor;
    let high = 100;
    let quality = high;
    for (let i = 0; i < 9; i++) {
      if (cancelled()) return cancelledResult;
      const data = await render(current, quality);
      if (cancelled()) return cancelledResult;
      const result = { ...current, quality, bytes: data.length };
      if (data.length <= bytes) {
        if (!best || quality > best.quality) best = { ...result, data };
        if (smallest?.data) delete smallest.data;
        if (quality === 100) break;
        low = quality;
      } else {
        if (!smallest || data.length < smallest.bytes) smallest = keepMiss && !best ? { ...result, data } : result;
        high = quality;
        if (quality === floor) break;
      }
      if (i === 0) quality = floor;
      else if (high - low > 1) quality = Math.floor((high + low) / 2);
      else break;
    }
    if (best) return best;
    const longest = Math.max(current.width, current.height);
    if (!shrink || longest <= MIN_EXPORT_EDGE || step === 3) break;
    // Estimate a new pixel area from the measured miss. Reserve the last
    // attempt for the advertised minimum. Always sample the source again.
    const estimate = Math.floor(longest * Math.sqrt(bytes / smallest.bytes) * 0.95);
    const edge = step === 2 ? MIN_EXPORT_EDGE : Math.max(MIN_EXPORT_EDGE, Math.min(longest - 1, estimate));
    current = photoSize(original, { mode: "edge", edge });
  }
  return { problem: "limit", ...smallest, shrink };
}

module.exports = { fitPhoto };
