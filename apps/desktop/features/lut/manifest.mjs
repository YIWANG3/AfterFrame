// The lut feature module (docs/lut-plan.md): the editor's LUT page and the
// LUT library in Settings ▸ Library. Pure data, read by both processes
// (features/manifests.mjs): no code imports here, only names and paths.
export default {
  // The shape this manifest follows (features/manifestSchema.mjs).
  manifestVersion: 3,
  id: "lut",
  // The flag api.can() checks (shared/capabilities.mjs). Declared false where
  // the feature cannot run: off the platforms below, or without its helper.
  capability: "lut",
  // On Windows not for a RAW yet, which is graded on Apple's rendering of it: that is a flag
  // of its own, `lutRaw` (electron/capabilities.js).
  platforms: ["darwin", "win32"],
  helper: null,
  web: false,
  contributes: {
    // A page of the photo in the editor (src/components/editor/state/useRightCard.js names
    // them). Its button on the rail is hidden rather than locked where the flag is false.
    editorTool: { key: "lut", unavailable: "hidden" },
    // A group on a Settings tab, gated by the capability.
    settingsGroup: { tab: "library" },
    // The bridge methods this feature adds to shared/ipcChannels.mjs:
    // [method, channel, arity], answered by the electron entry below.
    ipc: [
      ["listLuts", "app:luts", 0],
      ["readLut", "app:read-lut", 1],
      ["importLuts", "app:import-luts", 1],
      ["addLutFolder", "app:add-lut-folder", 1],
      ["removeLutFolder", "app:remove-lut-folder", 1],
      ["setLutLogMark", "app:set-lut-log-mark", 2],
      ["setLutFavorite", "app:set-lut-favorite", 2],
      ["noteLutUsed", "app:note-lut-used", 1],
      ["revealLut", "app:reveal-lut", 1],
      ["trashLut", "app:trash-lut", 1],
      ["clearLutLibrary", "app:clear-lut-library", 0],
    ],
  },
  // Main-process entry, relative to this file: exports register(host).
  electron: "./electron/luts.js",
};
