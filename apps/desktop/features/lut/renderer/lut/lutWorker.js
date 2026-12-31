// LUT worker: parses .cube text once per LUT and grades pixel buffers off the
// main thread (lutPool.js sends the work). Parsed LUTs stay cached, the most
// recently used kept: a 65³ table is ~3 MB as floats. Each by the key it was sent
// under, which is of one version of the file: a table there is never another's.

import { parseCube, CubeError } from "../../../../shared/cubeLut.mjs";
import { applyLut, prepareLut } from "../../../../shared/lutKernel.mjs";

const CACHE_MAX = 8;
const cache = new Map(); // key → prepared LUT, in use order

function remember(key, lut) {
  cache.delete(key);
  cache.set(key, lut);
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
}

self.onmessage = (event) => {
  const msg = event.data;
  try {
    if (msg.type === "load") {
      if (!cache.has(msg.key)) remember(msg.key, prepareLut(parseCube(msg.text)));
      self.postMessage({ reqId: msg.reqId, ok: true });
      return;
    }
    if (msg.type === "has") {
      self.postMessage({ reqId: msg.reqId, ok: true, has: cache.has(msg.key) });
      return;
    }
    if (msg.type === "apply") {
      const lut = cache.get(msg.key);
      if (!lut) {
        // Let go of to make room for others: say so, and hand the pixels
        // back so the caller can load it again and retry with them.
        self.postMessage({ reqId: msg.reqId, ok: false, error: "not_loaded", buffer: msg.buffer }, [msg.buffer]);
        return;
      }
      remember(msg.key, lut);
      const pixels = new Uint8ClampedArray(msg.buffer);
      applyLut(pixels, lut, msg.strength ?? 1);
      self.postMessage({ reqId: msg.reqId, ok: true, buffer: msg.buffer }, [msg.buffer]);
    }
  } catch (error) {
    self.postMessage({
      reqId: msg.reqId,
      ok: false,
      error: error instanceof CubeError ? error.code : "failed",
      detail: error instanceof CubeError ? error.detail : { message: String(error?.message || error) },
      // Hand the pixels back so the caller's buffer isn't lost with the error.
      ...(msg.buffer ? { buffer: msg.buffer } : {}),
    }, msg.buffer ? [msg.buffer] : []);
  }
};
