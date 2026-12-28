import api from "../../api";
import { drawableOnGpu } from "../../../shared/largeImages.mjs";

// The page's end of electron/ipc/largeImage.js: a photo as a VideoFrame whose
// pixels are already on the GPU.

const FRAME_TIMEOUT_MS = 1500;

// Frames come as messages from the preload, under the token they were asked for with.
const waiting = new Map();
let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  window.addEventListener("message", (event) => {
    if (event.source !== window || event.data?.source !== "afterframe-large-image") return;
    const { token, frame } = event.data;
    const take = waiting.get(token);
    if (take) take(frame);
    else frame?.close();
  });
}

// A build without the decoder (Intel, macOS 12, a dev run without
// build:native) doesn't offer largeImageOpen.
export function drawsOnGpu(item, filePath, { renderedRaw = false } = {}) {
  return api.platform === "darwin"
    && api.has("largeImageOpen")
    && typeof navigator !== "undefined" && Boolean(navigator.gpu)
    && (item?.asset_type !== "raw" || renderedRaw) && item?.asset_type !== "video"
    && drawableOnGpu(filePath, item?.image_metadata?.width, item?.image_metadata?.height);
}

// hdr: with the highlights of a photo that has them, for a display that shows
// them.
// promise: {frame, width, height, orientation, hdr, peak} as the file stores the
// picture (hdr: it has highlights, asked for or not; peak: the brightest value
// in the frame, 1 being SDR white, and more only when they were asked for), or
// null when it has to be shown some other way. The frame is the caller's to
// close; after cancel() nothing is left to close.
export function openLargeImage(filePath, { hdr = false } = {}) {
  listen();
  const token = crypto.randomUUID();
  let cancelled = false, frame = null, arrived;
  const arrival = new Promise((resolve) => { arrived = resolve; });
  waiting.set(token, (value) => {
    waiting.delete(token);
    frame = value;
    arrived();
  });
  const drop = () => {
    waiting.delete(token);
    frame?.close();
    frame = null;
  };
  async function open() {
    const info = await api.largeImageOpen({ token, path: filePath, hdr });
    if (info && !frame) await Promise.race([arrival, new Promise((resolve) => { setTimeout(resolve, FRAME_TIMEOUT_MS); })]);
    if (!info || !frame || cancelled) { drop(); return null; }
    return { frame, ...info };
  }
  return {
    promise: open().catch(() => { drop(); return null; }),
    cancel() {
      if (cancelled) return;
      cancelled = true;
      drop();
      Promise.resolve(api.largeImageCancel(token)).catch(() => {});
    },
  };
}
