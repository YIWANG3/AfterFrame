// Which resident sidecar process answers a command (./transport.js).
//
// Each resident process answers one command at a time, so a command that takes
// seconds holds up everything queued behind it. Browsing is what the user waits
// on: a grid page, the Inspector, the look-alikes under it. So it gets a lane of
// its own, and anything that can take seconds goes to the other one:
//
//   interactive  the default. Nothing here may touch a network drive without a
//                short time budget (source_presence.probe), call a remote
//                service, or read files in bulk.
//   background   everything that can: scanning folders, statting the whole
//                library, reading originals, AI services. It runs below normal
//                priority and goes away once it has been idle for a while.
//
// A new command is interactive unless it is listed here. Before leaving one out,
// make sure it stays fast with the originals on a slow network share
// (docs/review/2026-12-05-前后台资源争用梳理.md).

const BACKGROUND_COMMANDS = new Set([
  // Watched folders: the catch-up scan at catalog open, the files a folder
  // reported changing, and re-reading files that were rewritten in place.
  "scan-new-media",
  "changed-media",
  "refresh-assets",
  "refresh-overwritten",
  // Every original, or every folder, statted: Verify Files, folder Sync, the folder list.
  "verify-assets",
  "list-folders",
  // Searching folders on disk for moved originals.
  "locate-folder",
  "relink-from-folder",
  "relink-moved",
  "relink-asset",
  // Reading or copying originals.
  "read-image-metadata",
  "transcode-image",
  "export-assets",
  // Remote services.
  "annotate-asset",
  "annotation-test-connection",
  "annotation-list-models",
  "list-ai-models",
  "resolve-ai-locations",
]);

const LANES = {
  interactive: { timeoutMs: 30_000 },
  // A scan or a Verify of a large library on a network share takes minutes.
  background: { timeoutMs: 10 * 60_000, belowNormal: true, idleExitMs: 60_000 },
};

function laneOf(command) {
  return BACKGROUND_COMMANDS.has(String(command?.[0])) ? "background" : "interactive";
}

module.exports = { BACKGROUND_COMMANDS, LANES, laneOf };
