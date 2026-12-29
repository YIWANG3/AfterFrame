// The lightbox's photos on Apple silicon: decoded in-process into an IOSurface
// (native/large-image.swift), which the page draws with WebGPU
// (src/components/lightbox/). The pixels don't go through IPC: Electron's
// sharedTexture hands the surface to the GPU process, the preload turns it
// into a VideoFrame and posts that to the page under the request's token.
//
// A build without the addon (Intel, macOS 12, another platform, a dev run
// without build:native) doesn't offer the page these methods at all
// (`available`, main.js). Answers null for whatever else this can't do (a
// photo the decoder refuses, a failed hand-over); the lightbox then shows an
// <img>, as it does everywhere else.
//
// On a display that shows HDR the page asks for a photo's highlights too
// (`hdr`), and while it shows them, how bright the display goes (headroom).
//
// A surface is the page's until it closes the VideoFrame (or goes away):
// allReferencesReleased is when it is given back.

const fs = require("node:fs");
const path = require("node:path");
const { LARGE_IMAGE_MAX_EDGE } = require("../../shared/largeImages.mjs");
const originals = require("../media/originalFiles");

// Each one decoding holds the photo twice (its own buffer and the surface), so a
// photo stepped to waits for the one stepped past: up to a quarter of a second,
// for 100 MP.
const AT_ONCE = 1;

const CHANNELS = ["app:large-image-open", "app:large-image-cancel", "app:large-image-headroom"];

// By native/large-image.swift's Layout.
const PIXEL_FORMATS = ["nv12", "rgba", "rgbaf16"];
// By native/large-image.swift's Profile.
const PROFILES = [
  { primaries: "bt709", transfer: "srgb" },
  { primaries: "p3", transfer: "srgb" },
  { primaries: "adobe-rgb", transfer: "gamma22" },
];

function textureInfo(image) {
  const pixelFormat = PIXEL_FORMATS[image.layout];
  return {
    pixelFormat,
    colorSpace: {
      ...(pixelFormat === "rgbaf16" ? { primaries: "p3", transfer: "linear" } : PROFILES[image.profile]),
      ...(pixelFormat === "nv12" ? { matrix: "smpte170m", range: "limited" } : { matrix: "rgb", range: "full" }),
    },
    codedSize: { width: image.codedWidth, height: image.codedHeight },
    visibleRect: { x: 0, y: 0, width: image.width, height: image.height },
    handle: { ioSurface: image.surface },
  };
}

function register({
  ipcMain, media: allowlist, nativeBin, sharedTexture, BrowserWindow,
  // AFTERFRAME_LARGE_IMAGE_ADDON=none: as a build without it, for the specs of
  // the <img> the lightbox falls back to (e2e/22, launchApp's lightboxGpu).
  addonPath = process.env.AFTERFRAME_LARGE_IMAGE_ADDON || path.join(nativeBin || "", "large-image.node"),
  platform = process.platform, arch = process.arch, loadAddon = require,
  // The original's stat, off the main thread (tests: at once).
  statFile = originals.stat,
}) {
  const supported = platform === "darwin" && arch === "arm64" && Boolean(sharedTexture?.importSharedTexture);
  let addon;
  function decoder() {
    if (addon === undefined) {
      addon = null;
      if (supported) {
        try { addon = loadAddon(addonPath); } catch (err) { console.warn("[large-image] addon unavailable:", err?.message || err); }
      }
    }
    return addon;
  }

  // Per page: what is decoding and the one request waiting its turn. A newer
  // request takes its place, as the page shows one photo at a time.
  const pages = new Map();
  function pageOf(sender) {
    let page = pages.get(sender.id);
    if (!page) {
      page = { running: 0, waiting: null, wanted: new Set() };
      pages.set(sender.id, page);
      sender.once("destroyed", () => { page.wanted.clear(); page.waiting?.resolve(null); page.waiting = null; pages.delete(sender.id); });
    }
    return page;
  }

  async function open(event, page, { token, file, hdr }) {
    const image = await decoder().decode({ path: file, maxEdge: LARGE_IMAGE_MAX_EDGE, hdr });
    if (!image) return null;
    const giveBack = () => addon.release(image.surface);
    if (!page.wanted.has(token) || event.sender.isDestroyed()) { giveBack(); return null; }
    let texture;
    try {
      texture = sharedTexture.importSharedTexture({ textureInfo: textureInfo(image), allReferencesReleased: giveBack });
    } catch (err) {
      giveBack();
      throw err;
    }
    try {
      await sharedTexture.sendSharedTexture({ frame: event.senderFrame, importedSharedTexture: texture }, token);
    } finally {
      texture.release();
    }
    return { width: image.width, height: image.height, orientation: image.orientation, hdr: image.hdr, peak: image.peak };
  }

  function next(page) {
    while (page.waiting && page.running < AT_ONCE) {
      const { event, request, resolve } = page.waiting;
      page.waiting = null;
      page.running += 1;
      open(event, page, request)
        .catch((err) => { console.warn("[large-image] failed:", err?.message || err); return null; })
        .then((result) => { page.running -= 1; page.wanted.delete(request.token); resolve(result); next(page); });
    }
  }

  ipcMain.handle("app:large-image-open", async (event, request) => {
    if (!supported || event.senderFrame !== event.sender.mainFrame) return null;
    if (typeof request?.token !== "string" || !request.token || typeof request.path !== "string") return null;
    if (!decoder()) return null;
    const page = pageOf(event.sender);
    page.wanted.add(request.token);
    const file = path.resolve(request.path);
    let allowed = false;
    try {
      // An original, often on a network share: looked at off the main thread.
      allowed = await allowlist.isAllowedMediaPathLoaded(file) && (await statFile(file)).isFile();
    } catch { /* gone */ }
    if (!allowed || !page.wanted.has(request.token)) { page.wanted.delete(request.token); return null; }
    return new Promise((resolve) => {
      if (page.waiting) { page.wanted.delete(page.waiting.request.token); page.waiting.resolve(null); }
      page.waiting = { event, request: { token: request.token, file, hdr: request.hdr === true }, resolve };
      next(page);
    });
  });

  // The page moved on: what hasn't started won't, what is decoding is dropped.
  ipcMain.handle("app:large-image-cancel", (event, token) => {
    const page = pages.get(event.sender.id);
    if (!page || !page.wanted.delete(token)) return false;
    if (page.waiting?.request.token === token) { page.waiting.resolve(null); page.waiting = null; }
    return true;
  });

  // How many times brighter than SDR white the display under the window goes now.
  ipcMain.handle("app:large-image-headroom", (event) => {
    const window = supported && decoder() ? BrowserWindow.fromWebContents(event.sender) : null;
    return window ? addon.headroom(window.getNativeWindowHandle()) : 1;
  });

  // Whether the page is offered these methods: the addon is there to load.
  return { available: supported && fs.existsSync(addonPath) };
}

module.exports = { register, textureInfo, CHANNELS };
