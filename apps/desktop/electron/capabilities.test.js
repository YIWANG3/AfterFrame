const test = require("node:test");
const assert = require("node:assert/strict");

const { desktopCapabilities, MAC_HELPERS } = require("./capabilities");
const { loadManifests } = require("./features");

const MACOS14_HELPERS = new Set(["video-tool", "image-features", "people-worker", "compute-depth", "extract-sticker"]);
const MACOS12_HELPERS = new Set(["video-tool", "image-features"]);

test("a macOS 14 build declares nothing, so every feature stays available as before", () => {
  assert.deepEqual(desktopCapabilities("darwin", { osRelease: "23.6.0", hasHelper: (name) => MACOS14_HELPERS.has(name) }), {});
  assert.deepEqual(desktopCapabilities("darwin", { osRelease: "23.6.0" }), {});
});

test("a macOS 12 build locks the features whose helpers it leaves out", () => {
  const caps = desktopCapabilities("darwin", { osRelease: "23.6.0", hasHelper: (name) => MACOS12_HELPERS.has(name) });
  assert.deepEqual(caps, { depth: false, stickerExtract: false, people: false });
  for (const flag of ["video", "lut", "lutRaw", "colors", "annotation", "aiRepaint", "fileSystem", "integrations"]) {
    assert.equal(caps[flag], undefined, `${flag} works on the macOS 12 builds`);
  }
});

test("each locked feature follows its own helper", () => {
  assert.deepEqual(desktopCapabilities("darwin", { osRelease: "23.6.0", hasHelper: (name) => name !== "extract-sticker" }), { stickerExtract: false });
});

test("JPEG XL needs macOS 14 under the app, not a build made for it", () => {
  assert.deepEqual(desktopCapabilities("darwin", { osRelease: "22.6.0" }), { jxl: false });
  assert.deepEqual(desktopCapabilities("darwin", { osRelease: "21.6.0", hasHelper: (name) => MACOS12_HELPERS.has(name) }), { depth: false, stickerExtract: false, people: false, jxl: false });
});

test("Windows locks only the features with no engine there, a LUT on a RAW among them but not the LUTs", () => {
  assert.deepEqual(desktopCapabilities("win32"), { depth: false, stickerExtract: false, people: false, jxl: false, lutRaw: false });
  for (const flag of ["lut", "video", "colors", "annotation", "aiRepaint", "fileSystem", "integrations"]) {
    assert.equal(desktopCapabilities("win32")[flag], undefined, `${flag} works on Windows`);
  }
});

test("every flag declared is a feature of shared/capabilities.mjs", async () => {
  const { FEATURE_NAMES } = await import("../shared/capabilities.mjs");
  const declared = [
    desktopCapabilities("darwin", { osRelease: "23.6.0", hasHelper: (name) => MACOS12_HELPERS.has(name) }),
    desktopCapabilities("win32"),
    desktopCapabilities("linux"),
  ].flatMap(Object.keys);
  for (const flag of declared) assert.ok(FEATURE_NAMES.includes(flag), `${flag} is not in shared/capabilities.mjs`);
});

test("a feature's flag comes from its manifest or the hand-written table, never both", () => {
  const fromManifests = loadManifests().map((manifest) => manifest.capability).filter(Boolean);
  for (const flag of ["lut", "aiRepaint", "stickerExtract"]) assert.ok(fromManifests.includes(flag), `the ${flag} feature declares its capability in its manifest`);
  for (const flag of Object.keys(MAC_HELPERS)) assert.ok(!fromManifests.includes(flag), `${flag} is in both`);
});
