// The app's icon in the Mac's Dock, on the first run of a new version.
//
// The Dock draws an app from its own copy of the icon, and looks for a new one only when the app
// is opened from the Dock. After Restart to Update Squirrel.Mac opens it, so the Dock went on
// showing the logo from before 0.6.3. An icon the running app sets is drawn instead, until the
// app quits. Then the old copy can be back, until the app is next opened from the Dock: so it was
// on macOS 15.8 with a small app (docs/auto-update.md has what was checked where).
//
// On that run only. macOS 26 draws an app's own icon dark, clear or tinted, as the user chose,
// and one that was set always as it is.

const fs = require("node:fs");
const path = require("node:path");
const { readJson, writeJsonAtomic } = require("./settingsStore");

const PNG_SIGNATURE = Buffer.from("89504e470d0a1a0a", "hex");
const widthOf = (png) => png.readUInt32BE(16);

// The largest PNG in an .icns, a format nativeImage doesn't read. After 8 bytes come its
// entries: 4 bytes of type, 4 of length (these 8 included), and the picture.
function largestPng(icns) {
  let largest = null;
  for (let at = 8; at + 8 <= icns.length;) {
    const end = at + Math.max(8, icns.readUInt32BE(at + 4));
    const picture = icns.subarray(at + 8, end);
    if (picture.length > 24 && picture.subarray(0, 8).equals(PNG_SIGNATURE)
      && (!largest || widthOf(picture) > widthOf(largest))) largest = picture;
    at = end;
  }
  return largest;
}

// The packaged Mac app's own .icns, or null for an app that leaves the Dock alone: on Windows,
// in dev and under e2e (AFTERFRAME_USER_DATA). A spec names one in AFTERFRAME_DOCK_ICON.
function iconPath({ app, platform, env, resourcesPath }) {
  if (platform !== "darwin") return null;
  if (env.AFTERFRAME_DOCK_ICON) return env.AFTERFRAME_DOCK_ICON;
  return app.isPackaged && !env.AFTERFRAME_USER_DATA ? path.join(resourcesPath, "icon.icns") : null;
}

// The version that ran last, in a file of its own: whatever happens to it, the settings are not
// touched. Without one, or with one that can't be read, this counts as a new version: it is an
// update from before 0.6.4, or a new install, which sets its icon once too.
function lastVersion(file) {
  try {
    return readJson(file)?.version ?? null;
  } catch {
    return null;
  }
}

// Never rejects: an icon is no reason for the app not to start. What failed is done again at the
// next launch.
async function showIconOfNewVersion({
  app, nativeImage, platform = process.platform, env = process.env, resourcesPath = process.resourcesPath, log = console,
}) {
  const icon = iconPath({ app, platform, env, resourcesPath });
  if (!icon) return;
  try {
    const file = path.join(app.getPath("userData"), "afterframe", "dock-icon.json");
    const version = app.getVersion();
    if (lastVersion(file) === version) return;
    const png = largestPng(fs.readFileSync(icon));
    const image = png && nativeImage.createFromBuffer(png);
    // An empty one sets nothing: it is not to be recorded as the new version's icon.
    if (!image || image.isEmpty()) throw new Error(`no picture in ${icon}`);
    app.dock.setIcon(image);
    await writeJsonAtomic(file, { version });
  } catch (error) {
    log.warn("[dock] the new version's icon:", error?.message || error);
  }
}

module.exports = { showIconOfNewVersion, largestPng };
