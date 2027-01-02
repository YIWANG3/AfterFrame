// Feature flags the desktop bridge declares to the renderer (api.can, the
// same mechanism the web build uses; shared/capabilities.mjs lists them).
// Undeclared means available, so the macOS 14 builds declare nothing.
//
// Off macOS: people recognition (Vision + Core ML) has no engine yet
// (docs/windows-support-plan.md 5.5), so its entry points stay visible but
// locked with a "macOS for now" hint instead of failing on click. Video is
// not locked: it imports, and H.264 plays in Chromium; only posters and the
// HEVC proxy need the macOS helper. Nor is scene depth on Windows, where the
// sidecar runs its model (./ipc/depth.js).
//
// A LUT goes on a RAW on Apple's rendering of it (docs/lut-plan.md, RAW). There is LibRaw's
// alone off macOS, which was flat beside the camera's own picture when this was decided, so a
// RAW takes none there (`lutRaw`). Everything else does, a repaint or a new version of that RAW too.
//
// JPEG XL is decoded by macOS itself, from macOS 14 on, whichever build runs
// there, and on Windows by the FFmpeg the app brings
// (services/sidecar/src/media_workspace/jxl_image.py).
//
// On a Mac people and depth need macOS 14 (Core ML models), so the macOS 12
// builds (mac-builds.cjs) leave their helpers out: a feature whose helper
// isn't in native/bin is locked.
//
// A feature that has moved into a feature module says the same in its
// manifest (`platforms`, `helper`; features/<id>/manifest.mjs), and
// electron/features.js turns that into flags: sticker extraction is macOS-only
// and needs its helper, see its manifest. The table below is for the features that have not moved yet;
// the two must not overlap (capabilities.test.js).
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { capabilitiesFromFeatures } = require("./features");

const MAC_HELPERS = { depth: "compute-depth", people: "people-worker" };

const MACOS_14 = 23; // as os.release() has it, the Darwin version

function handWrittenCapabilities(platform, hasHelper, osRelease) {
  if (platform === "darwin") {
    const missing = Object.entries(MAC_HELPERS).filter(([, helper]) => !hasHelper(helper)).map(([flag]) => flag);
    if (Number.parseInt(osRelease, 10) < MACOS_14) missing.push("jxl");
    return Object.fromEntries(missing.map((flag) => [flag, false]));
  }
  return { ...(platform !== "win32" && { depth: false, jxl: false }), people: false, lutRaw: false };
}

function desktopCapabilities(platform, { hasHelper = () => true, osRelease = os.release() } = {}) {
  return { ...capabilitiesFromFeatures(platform, { hasHelper }), ...handWrittenCapabilities(platform, hasHelper, osRelease) };
}

/** Those of this computer, by the helpers that are in `nativeBin`: the one answer the
 *  renderer opens an edit by (main.js) and an agent's recipe is refused by (mcp/server.js). */
const capabilitiesHere = (platform, nativeBin) => ({
  ...desktopCapabilities(platform, { hasHelper: (name) => fs.existsSync(path.join(nativeBin, name)) }),
  ...onlineMapHere(process.env.AFTERFRAME_ONLINE_MAP),
});

// AFTERFRAME_ONLINE_MAP=off keeps the map off the network, for the specs that
// are not about it (e2e/helpers/app.js); =openfreemap uses that one on a Mac too.
function onlineMapHere(value) {
  if (value === "off") return { onlineMap: false };
  return value === "openfreemap" ? { onlineMap: value } : {};
}

module.exports = { desktopCapabilities, capabilitiesHere, MAC_HELPERS };
