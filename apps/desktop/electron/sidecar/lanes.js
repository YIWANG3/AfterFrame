// Which resident sidecar process answers a command (./transport.js).
//
// Each resident process answers one command at a time, so a command that takes
// seconds holds up everything queued behind it. Browsing is what the user waits
// on: a grid page, the Inspector, the look-alikes under it. So it gets a lane of
// its own, and anything that can take seconds goes to another one:
//
//   interactive  the default. Nothing here may touch a network drive without a
//                short time budget (source_presence.probe), call a remote
//                service, or read files in bulk.
//   sources      whether the originals of the cards in view are there
//                (check-sources). The grid asks it whenever the cards on
//                screen change, and on a busy network share it takes up to
//                source_presence's 2 s budget: in the interactive lane, a
//                click waited for it. In the background lane it would wait
//                for a scan or an export, and a card's Not found or Offline
//                with it. The folder list (list-folders) too: the sidebar
//                shows it, and its folders are asked within the same budget
//                (db/folders.py). In the background lane it waited for the
//                Missing view's check of the whole library, 85 s on a share
//                with a cold cache (B11).
//   discover     the Discover page's places and memories (discover-collections):
//                every photo with a location is looked up, a second or more in
//                a large library, and again after every write, so that the page
//                is ready when it is opened. In the interactive lane, flagging
//                photos one by one left a row of them there, and the next
//                photo's details behind them for seconds. Below normal
//                priority, and one waiting is enough for all who ask.
//   search       the search box's questions (find). The process keeps the
//                picture model's text half and the photos' vectors in memory,
//                so it comes when the box is opened and goes once nothing has
//                been asked for a while. A grid page never waits for it.
//   proof        soft proofing. It reads printer profiles from outside, whose
//                parser is C code: one that takes the process down takes
//                nothing else with it. Nor does a paper chosen in the lightbox
//                wait for a scan.
//   background   everything that can take longer: scanning folders, statting
//                the whole library, reading originals, AI services. It runs
//                below normal priority and goes away once it has been idle
//                for a while.
//
// In a lane, commands go in the order they came. Only the details of a photo
// (asset-detail) go before the reads that wait there: the user is looking at
// that photo. Never before a write, which they are to show.
//
// A new command is interactive unless it is listed here. Before leaving one out,
// make sure it stays fast with the originals on a slow network share
// (docs/review/2026-12-05-前后台资源争用梳理.md).

const SOURCES_COMMANDS = new Set([
  "check-sources",
  // Asked when the library changed, at most every 30 s while an import runs
  // (useDiskFolders): a card's check waits for it now and then, 2 s at most.
  "list-folders",
]);

const BACKGROUND_COMMANDS = new Set([
  "catalog-source",
  // Watched folders: the catch-up scan at catalog open, the files a folder
  // reported changing, and re-reading files that were rewritten in place.
  "scan-new-media",
  "changed-media",
  "refresh-assets",
  "refresh-overwritten",
  // Every original statted: Verify Files, folder Sync, the Missing view's check.
  "verify-assets",
  "remove-missing-assets",
  // Searching folders on disk for moved originals.
  "locate-folder",
  "relink-from-folder",
  "relink-moved",
  "relink-asset",
  // Reading or copying originals.
  "read-image-metadata",
  "transcode-image",
  "export-assets",
  // Every file in edit-assets looked at, once a library is opened.
  "gc-edit-assets",
  // Remote services.
  "annotate-asset",
  "annotation-test-connection",
  "annotation-list-models",
  "list-ai-models",
  "resolve-ai-locations",
]);

// What reads only, and so is right just the same after another of them. (Some
// take the photos written to into the search's index first: nothing that a
// photo's details have.) One that isn't listed counts as a write.
const READS = new Set([
  "asset-detail", "browse-collection", "browse-images", "browse-map-points", "camera-makes", "catalog-stats", "facet-values",
  "find-similar", "get-annotation", "get-asset-tags", "list-collections", "list-lookalikes", "list-people-groups",
  "list-tag-groups", "list-tags", "locate-image-asset", "people-group-detail", "search-facet", "selection-locations", "summary",
]);

const PROOF_COMMANDS = new Set(["proof-profiles", "proof-import", "proof-table"]);

const LANES = {
  // Visible contact sheets cannot wait behind a scan or hold up selection.
  thumbnails: { timeoutMs: 30_000, idleExitMs: 60_000 },
  interactive: { timeoutMs: 30_000 },
  // A check answers within source_presence's budget whatever the drives do.
  // Normal priority: its answers are on the cards. The process (about 40 MB)
  // goes away once the grid has been still for a while.
  sources: { timeoutMs: 30_000, idleExitMs: 5 * 60_000 },
  // `joins`: an answer that is still to be begun is for all who ask the same meanwhile.
  discover: { timeoutMs: 5 * 60_000, belowNormal: true, idleExitMs: 60_000, joins: true },
  search: { timeoutMs: 30_000, idleExitMs: 5 * 60_000 },
  proof: { timeoutMs: 30_000, idleExitMs: 60_000 },
  // A scan or a Verify of a large library on a network share takes minutes.
  background: { timeoutMs: 10 * 60_000, belowNormal: true, idleExitMs: 60_000 },
};

function laneOf(command) {
  const verb = String(command?.[0]);
  if (verb === "year-thumbnails") return "thumbnails";
  if (verb === "discover-collections") return "discover";
  if (verb === "find") return "search";
  if (PROOF_COMMANDS.has(verb)) return "proof";
  if (BACKGROUND_COMMANDS.has(verb)) return "background";
  if (SOURCES_COMMANDS.has(verb)) return "sources";
  return "interactive";
}

// Where a command goes among those that `wait` in its lane. The details that
// were asked for last go first: the photos before were paged past.
function placeInLane(command, waiting) {
  let at = waiting.length;
  if (command[0] !== "asset-detail") return at;
  while (at > 0 && READS.has(String(waiting[at - 1][0]))) at -= 1;
  return at;
}

module.exports = { BACKGROUND_COMMANDS, SOURCES_COMMANDS, LANES, laneOf, placeInLane };
