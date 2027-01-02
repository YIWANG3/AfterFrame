// The single place that knows how to build sidecar CLI argv. Both the IPC
// handlers (electron/ipc/*.js) and the MCP tools (electron/mcp/server.js)
// call these — previously each surface hand-built the same commands and the
// two had already drifted (see docs/review-2026-06.md P3-3).
//
// Functions are thin: argv assembly + result normalization only. Transport,
// catalog binding and secrets handling stay in main.js's call layer.

const { checkRecipe } = require("../../shared/editRecipe.mjs");

// Also enforced by _cmd_check_sources in the sidecar.
const CHECK_SOURCES_MAX = 500;

// The whole database is copied before a schema upgrade: minutes for a large
// catalog on a slow or network drive. Within a lane's 30 s each try would be
// stopped and begin again, and such a catalog would never open.
const UPGRADE_TIMEOUT_MS = 10 * 60_000;

// What narrows a view: text, or what a search of the box came to (find below).
// Keep each --search=value in one argument. A fragment such as -NR-3
// would otherwise be read as another option by argparse.
function searchArgv(search) {
  if (!search) return [];
  if (typeof search === "string") return [`--search=${search}`];
  const { words = "", ids = [], filters = [], alike = [], none = false } = search;
  return [`--found=${JSON.stringify({ words, ids, filters, alike, none })}`];
}

// argv for the view a facet query is counted inside; shared by facet-values
// and search-facet so the two can never disagree about it.
// `includeDescendants`: inside a folder, read the folders under it too.
function facetViewArgv({ collectionId, includeDescendants, status, search, filters, base } = {}) {
  const argv = [];
  if (collectionId) argv.push("--collection-id", String(collectionId));
  if (collectionId && includeDescendants) argv.push("--include-descendants");
  if (status) argv.push("--status", String(status));
  argv.push(...searchArgv(search));
  if (filters && Object.keys(filters).length) argv.push("--filters", JSON.stringify(filters));
  if (base && !collectionId) argv.push("--base", JSON.stringify(base));
  return argv;
}

// The grid's refresh while an import runs (useWorkspace.js, live) wants every
// photo's place down to where it is scrolled, but whole rows only around what
// is on screen (`fullWindow` { start, count }, counted from the first row of
// the answer), then for the photos it has not seen (`ids`, only those).
// `ids` goes on a command line in the one-shot fallback, where Windows allows
// 32K characters: its caller sends a few hundred at a time.
function liveRefreshArgv({ fullWindow, ids, galleryIndex } = {}) {
  const argv = [];
  if (galleryIndex) argv.push("--gallery-index");
  if (fullWindow) {
    const start = Math.max(0, Math.floor(Number(fullWindow.start) || 0));
    const count = Math.max(0, Math.floor(Number(fullWindow.count) || 0));
    argv.push("--full-window", String(start), String(count));
  }
  if (Array.isArray(ids)) argv.push("--ids", JSON.stringify(ids.map(String)));
  return argv;
}

const REMATCH_BATCH = 200;

// callJsonOneShot: a separate process per call, for slow work that must not
// hold up the serial resident sidecar (defaults to callJson where unwired).
// recipeFiles: { write, remove } (../editRecipes.js), for the commands that take a recipe.
function createSidecarCommands(callJson, callJsonOneShot = callJson, callText, watchMedia = (run) => run(), recipeFiles = null) {
  // Runs a command that takes the recipe of a saved file. Its file is there until the command
  // is over: where the resident process dies, one of its own reads it again (./transport.js).
  // A recipe that is not to be stored fails no save: the command runs with `without`
  // instead, and its answer says why, in the words the sidecar has for it (NOT_STORED).
  async function withRecipe(argv, recipe, without, run) {
    let file = null;
    let reason = checkRecipe(recipe)?.reason ?? null;
    if (!reason) {
      try {
        file = await recipeFiles.write(recipe);
      } catch (err) {
        console.warn("[edit-recipe] not written for the sidecar:", err?.message || err);
        reason = "invalid";
      }
    }
    try {
      const answer = await run([...argv, ...(file ? ["--edit-recipe-file", file] : without)]);
      return reason ? { ...answer, edit_recipe: { stored: false, reason } } : answer;
    } finally {
      if (file) await recipeFiles.remove(file);
    }
  }

  // Avoid cloning and freezing tens of thousands of nested objects through
  // Electron's context bridge. Windowed reads can mix complete and compact rows.
  function gallery(argv, { fullWindow, ids, galleryIndex, packedIndex }) {
    argv.push(...liveRefreshArgv({ fullWindow, ids, galleryIndex }));
    if (packedIndex && galleryIndex && !fullWindow && !ids && callText) {
      return callText([...argv, "--packed-index"]).then((text) => text || []);
    }
    return callJson(argv).then((rows) => rows || []);
  }
  return {
    // ── Browse / read ────────────────────────────────────────────────────
    // `base`: the rules of the smart collection being viewed — the set that
    // search and filters refine (db/browse.py _view_where).
    locateImageAsset({ assetId, status = "all", collectionId, includeDescendants, search, sort, filters, base } = {}) {
      const argv = ["locate-image-asset", "--asset-id", String(assetId), "--status", String(status)];
      if (collectionId) argv.push("--collection-id", String(collectionId));
      if (collectionId && includeDescendants) argv.push("--include-descendants");
      argv.push(...searchArgv(search));
      if (sort) argv.push("--sort", String(sort));
      if (filters && Object.keys(filters).length) argv.push("--filters", JSON.stringify(filters));
      if (base) argv.push("--base", JSON.stringify(base));
      return callJson(argv);
    },
    // `fullWindow` { start, count } and `ids`: the grid's refresh while an
    // import runs (liveRefreshArgv below).
    // `complete`: the photos are written down, not just shown. It waits for
    // the text index to have all of them.
    browseImages({ status = "all", limit = 120, offset = 0, search, sort, filters, base, similarTo, fullWindow, ids, galleryIndex, packedIndex, complete } = {}) {
      const argv = [
        "browse-images",
        "--status", String(status),
        "--limit", String(limit),
        "--offset", String(offset),
      ];
      argv.push(...searchArgv(search));
      if (sort) argv.push("--sort", String(sort));
      if (filters && Object.keys(filters).length) argv.push("--filters", JSON.stringify(filters));
      if (base) argv.push("--base", JSON.stringify(base));
      if (similarTo) argv.push("--similar-to", String(similarTo));
      if (complete) argv.push("--complete");
      return gallery(argv, { fullWindow, ids, galleryIndex, packedIndex });
    },
    // Whether the originals of these photos are there now:
    // { asset_id: { image_path, state, source_changed } }, state one of
    // present / missing / offline / unknown (source_presence.py). Browse rows
    // carry the catalog's stored flag; the grid asks this about the cards in
    // view. The sidecar answers within about 2 s whatever the drives do.
    checkSources({ assetIds = [] } = {}) {
      const ids = [...new Set((assetIds || []).filter(Boolean).map(String))].slice(0, CHECK_SOURCES_MAX);
      if (!ids.length) return Promise.resolve({});
      return callJson(["check-sources", "--asset-ids", JSON.stringify(ids)]).then((states) => states || {});
    },

    // Find by list: each keyword looked up by file name inside one place (a
    // status, a smart collection's `base`, or a folder); db/browse.py
    // find_by_keywords. One JSON argument: a client's list runs to hundreds.
    findByKeywords({ keywords = [], status = "all", collectionId, includeDescendants, base, filters } = {}) {
      const argv = ["find-by-keywords", "--keywords", JSON.stringify(keywords.map(String))];
      if (collectionId) argv.push("--collection-id", String(collectionId));
      else argv.push("--status", String(status));
      if (collectionId && includeDescendants) argv.push("--include-descendants");
      if (base && !collectionId) argv.push("--base", JSON.stringify(base));
      if (filters && Object.keys(filters).length) argv.push("--filters", JSON.stringify(filters));
      return callJson(argv);
    },

    yearThumbnails({ ids, size, cachedOnly }) {
      const argv = ["year-thumbnails", "--ids", JSON.stringify(ids), "--size", String(size)];
      if (cachedOnly) argv.push("--cached-only");
      return callJson(argv);
    },

    // Lightweight location points for the map. Mirrors the gallery scope
    // (status/collection/search/facets); the sidecar ignores filters.geo so
    // the map keeps showing clusters outside the current viewport.
    browseMapPoints({ status = "all", collectionId, includeDescendants, search, filters, base, minPrecision, limit = 100000 } = {}) {
      const argv = ["browse-map-points", "--limit", String(limit)];
      if (collectionId) argv.push("--collection-id", String(collectionId));
      else argv.push("--status", String(status));
      if (collectionId && includeDescendants) argv.push("--include-descendants");
      argv.push(...searchArgv(search));
      if (filters && Object.keys(filters).length) argv.push("--filters", JSON.stringify(filters));
      if (base && !collectionId) argv.push("--base", JSON.stringify(base));
      if (minPrecision) argv.push("--min-precision", String(minPrecision));
      return callJson(argv).then((rows) => rows || []);
    },

    setAssetLocation({ assetId, lat, lng, clear = false } = {}) {
      const argv = ["set-asset-location", "--asset-id", String(assetId)];
      if (clear) argv.push("--clear");
      else argv.push("--lat", String(lat), "--lng", String(lng));
      return callJson(argv);
    },

    // Cities and sights by name, or typed coordinates ("35.01, 135.77").
    searchPlaces(query) {
      return callJson(["search-places", `--query=${query}`]).then((rows) => rows || []);
    },

    // Soft proofing (proofing.py). `folders`: the system's, read in place.
    proofProfiles({ imported, folders }) {
      const argv = ["proof-profiles", "--imported", imported];
      for (const folder of folders) argv.push("--folder", folder);
      return callJson(argv).then((rows) => rows || []);
    },
    proofImport({ source, imported }) {
      return callJson(["proof-import", "--source", source, "--imported", imported]);
    },
    proofTable({ id, path: file, intent, paper }) {
      return callJson(["proof-table", "--path", file, "--id", id, "--intent", intent, ...(paper ? ["--paper"] : [])]);
    },

    // Several photos at one place: { placeId } of a searched one or { lat, lng };
    // `keepGps` leaves those with a camera's GPS. Resolves to { updated, kept, undo }.
    setAssetLocations(assetIds, { placeId, lat, lng, keepGps = false } = {}) {
      const argv = ["set-asset-locations"];
      for (const id of assetIds) argv.push("--asset-id", String(id));
      if (placeId) argv.push("--place-id", String(placeId));
      else argv.push(`--lat=${lat}`, `--lng=${lng}`);
      if (keepGps) argv.push("--keep-gps");
      return callJson(argv);
    },

    // Manual and AI locations away; a file's own GPS comes back. { updated, undo }.
    clearAssetLocations(assetIds) {
      const argv = ["set-asset-locations", "--clear"];
      for (const id of assetIds) argv.push("--asset-id", String(id));
      return callJson(argv);
    },

    // `undo`: what either of them resolved to.
    undoAssetLocations(undo) {
      return callJson(["set-asset-locations", "--undo", JSON.stringify(undo)]);
    },

    // How many of the photos have a location, by source: { total, exif, manual, ai, none }.
    selectionLocations(assetIds) {
      const argv = ["selection-locations"];
      for (const id of assetIds) argv.push("--asset-id", String(id));
      return callJson(argv);
    },

    // Where the user put the photo of this file ({ latitude, longitude }), else null.
    fileLocation(imagePath) {
      return callJson(["file-location", "--path", String(imagePath)]);
    },

    clearAiLocation(assetId) {
      return callJson(["clear-ai-location", "--asset-id", String(assetId)]);
    },

    // Discover page collections: located assets grouped into places and
    // memories (one visit to a place). Read-only, computed from map points.
    discoverCollections() {
      return callJson(["discover-collections"]).then((out) => out || { places: [], memories: [] });
    },

    // The statistics page: cameras, lenses, exposure, culling, places,
    // rhythm and storage of the gallery's set, narrowed by the gallery's
    // facet filters (sidecar db/stats.py). Read-only.
    catalogStats({ filters } = {}) {
      const argv = ["catalog-stats"];
      if (filters && Object.keys(filters).length) argv.push("--filters", JSON.stringify(filters));
      return callJson(argv);
    },

    // One-shot backfill: resolve existing AI annotations' location guesses
    // into asset_locations (offline gazetteer). New annotations resolve at
    // save time in the sidecar; this covers pre-existing ones.
    resolveAiLocations() {
      return callJson(["resolve-ai-locations"]);
    },

    // Effective location of one image asset (RAW-first, no precision floor).
    // Null when the asset has neither GPS nor a resolved AI location.
    getAssetLocation(assetId) {
      return callJson(["get-asset-location", "--asset-id", String(assetId)]);
    },

    // A folder takes the same search text and facet filters the library does.
    // `includeDescendants` reads the folders under it too, each photo once.
    browseCollection(collectionId, { limit = 120, offset = 0, search, filters, sort, includeDescendants, fullWindow, ids, galleryIndex, packedIndex } = {}) {
      const argv = [
        "browse-collection",
        "--collection-id", String(collectionId),
        "--limit", String(limit),
        "--offset", String(offset),
      ];
      if (includeDescendants) argv.push("--include-descendants");
      argv.push(...searchArgv(search));
      if (filters && Object.keys(filters).length) argv.push("--filters", JSON.stringify(filters));
      if (sort) argv.push("--sort", String(sort));
      return gallery(argv, { fullWindow, ids, galleryIndex, packedIndex });
    },

    // `catalogSource`: the Inspector's, which answers an original off the
    // system disk from the catalog and asks check-sources about it after
    // (source_pending, db/detail.py). The agents' tools stat it live.
    assetDetail({ assetId, imagePath, catalogSource = false } = {}) {
      const argv = assetId ? ["asset-detail", "--asset-id", String(assetId)] : ["asset-detail", "--image-path", String(imagePath)];
      if (catalogSource) argv.push("--catalog-source");
      return callJson(argv);
    },

    listPeopleGroups({ state } = {}) {
      const argv = ["list-people-groups"];
      if (state) argv.push("--state", String(state));
      return callJson(argv).then((rows) => rows || []);
    },

    similarPeopleGroups({ groupId, limit } = {}) {
      const argv = ["similar-people-groups", "--group-id", String(groupId)];
      if (limit) argv.push("--limit", String(limit));
      return callJson(argv).then((rows) => rows || []);
    },

    peopleGroupDetail({ groupId, faceLimit, faceOffset } = {}) {
      const argv = ["people-group-detail", "--group-id", String(groupId)];
      if (faceLimit) argv.push("--face-limit", String(faceLimit));
      if (faceOffset) argv.push("--face-offset", String(faceOffset));
      return callJson(argv);
    },

    renamePeopleGroup({ groupId, name } = {}) {
      return callJson(["rename-people-group", "--group-id", String(groupId), "--name", String(name)]);
    },

    setPeopleGroupCover({ groupId, faceId } = {}) {
      return callJson(["set-people-group-cover", "--group-id", String(groupId), "--face-id", String(faceId)]);
    },

    setPeopleGroupState({ groupId, state } = {}) {
      return callJson(["set-people-group-state", "--group-id", String(groupId), "--state", String(state)]);
    },

    setPeopleGroupsState({ groupIds, state } = {}) {
      const argv = ["set-people-groups-state", "--state", String(state)];
      for (const groupId of groupIds || []) argv.push("--group-id", String(groupId));
      return callJson(argv);
    },

    removeFaceFromPerson({ faceId, faceIds } = {}) {
      const ids = faceIds || (faceId ? [faceId] : []);
      const argv = ["remove-face-from-person"];
      for (const id of ids) argv.push("--face-id", String(id));
      return callJson(argv);
    },

    assignFaceToPerson({ faceId, faceIds, groupId } = {}) {
      const ids = faceIds || (faceId ? [faceId] : []);
      const argv = ["assign-face-to-person", "--group-id", String(groupId)];
      for (const id of ids) argv.push("--face-id", String(id));
      return callJson(argv);
    },

    mergePeopleGroups({ sourceGroupId, targetGroupId } = {}) {
      return callJson([
        "merge-people-groups",
        "--source-group-id", String(sourceGroupId),
        "--target-group-id", String(targetGroupId),
      ]);
    },

    // ── Missing-original handling ────────────────────────────────────────
    // `under`: only the files in that folder on disk and below (a folder's
    // Sync). `paths`: only the assets whose original is one of these files.
    // `assetIds`: only these photos; `patient`: wait for a slow share rather
    // than leave a file that didn't answer as it was (the Missing view's
    // Remove, which checks what it is about to remove).
    verifyAssets({ scope = "all", under = null, paths = null, assetIds = null, patient = false } = {}) {
      const argv = ["verify-assets", "--scope", String(scope)];
      if (under) argv.push("--under", String(under));
      for (const file of paths || []) argv.push("--path", String(file));
      for (const id of assetIds || []) argv.push("--asset-id", String(id));
      if (patient) argv.push("--patient");
      return callJson(argv);
    },

    // ── Same-shot RAW+JPG pairs ──────────────────────────────────────────
    rawPairsStatus() {
      return callJson(["raw-pairs-status"]);
    },

    setRawPairsMode(mode) {
      return callJson(["set-raw-pairs-mode", "--mode", String(mode)]);
    },

    noticeRawPairs() {
      return callJson(["notice-raw-pairs"]);
    },

    // The files of these photos as the user sees them, a merged RAW among
    // them, and whether each is rejected:
    // { assetId: { files: [{ asset_id, path, raw }], rejected } }.
    photoFiles(assetIds) {
      const ids = [...new Set((assetIds || []).filter(Boolean))];
      if (!ids.length) return Promise.resolve({});
      return callJson(["photo-files", ...ids.flatMap((id) => ["--asset-id", String(id)])]);
    },

    // Copy Files To… / Move Files To… (../fileTransfer.js, db/transfer.py):
    // the files of a collection's photos, or of the photos selected.
    collectionTree(collectionId) {
      return callJson(["collection-files", "--tree", "--collection-id", String(collectionId)]);
    },
    collectionFiles(collectionId) {
      return callJson(["collection-files", "--collection-id", String(collectionId)]);
    },

    assetFiles(assetIds) {
      const ids = [...new Set((assetIds || []).filter(Boolean))];
      if (!ids.length) return Promise.resolve([]);
      return callJson(["asset-files", ...ids.flatMap((id) => ["--asset-id", String(id)])]);
    },

    relinkMoved(moves) {
      return callJson(["relink-moved", "--moves-json", JSON.stringify(moves || [])]);
    },

    relinkAsset({ assetId, newPath, force = false } = {}) {
      const argv = ["relink-asset", "--asset-id", String(assetId), "--new-path", String(newPath)];
      if (force) argv.push("--force");
      return callJson(argv);
    },

    // Look for missing originals by name under a folder (recursively); only
    // a file whose fingerprint matches is linked. No ids: every missing asset.
    relinkFromFolder({ folder, assetIds = [] } = {}) {
      const argv = ["relink-from-folder", "--folder", String(folder)];
      for (const id of assetIds) argv.push("--asset-id", String(id));
      return callJson(argv);
    },

    // The folders on disk the library's photos are in, as flat rows of a tree.
    listFolders() {
      return callJson(["list-folders"]);
    },

    // A folder moved on disk: its photos, relinked to the same places under `folder`.
    locateFolder({ old, folder } = {}) {
      return callJson(["locate-folder", "--old", String(old), "--new", String(folder)]);
    },

    // The view the counts are taken inside (folder or status, search text, the
    // other active filters). No arguments: the whole library.
    facetValues(view = {}) {
      return callJson(["facet-values", ...facetViewArgv(view)]);
    },

    // Every EXIF make in the library with its photo count and models.
    cameraMakes() {
      return callJson(["camera-makes"]).then((rows) => rows || []);
    },

    // `group`: tags only — one tag group id, or "ungrouped".
    searchFacet({ field, q = "", limit, group, ...view } = {}) {
      const argv = ["search-facet", "--field", String(field)];
      if (q) argv.push(`--q=${q}`);
      if (limit) argv.push("--limit", String(limit));
      if (group) argv.push("--group", String(group));
      argv.push(...facetViewArgv(view));
      return callJson(argv).then((rows) => rows || []);
    },

    listPending() {
      return callJson(["list-pending"]).then((rows) => rows || []);
    },

    confirmMatch({ imagePath, rawAssetId } = {}) {
      return callJson(["confirm-match", "--image-path", String(imagePath), "--raw-asset-id", String(rawAssetId)]);
    },

    // Not this photo's RAW: remembered, and the photo moves on to its next
    // candidate worth confirming, or to none. { status, raw_asset_id }.
    rejectMatch({ imagePath, rawAssetId } = {}) {
      return callJson(["reject-match", "--image-path", String(imagePath), "--raw-asset-id", String(rawAssetId)]);
    },

    // These photos did not come from the RAW they are linked to (assetIds, or
    // everything in a collection): { unlinked, linked, batch }. dryRun only
    // counts. `batch` is what undoUnlinkRaws takes.
    unlinkRaws({ assetIds, collectionId, dryRun = false } = {}) {
      const request = collectionId ? { collection_id: String(collectionId) } : { asset_ids: (assetIds || []).map(String) };
      return callJson(["unlink-raws", "--request", JSON.stringify(dryRun ? { ...request, dry_run: true } : request)], 120_000);
    },

    undoUnlinkRaws(batch) {
      return callJson(["undo-unlink-raws", "--batch", String(batch)], 120_000);
    },

    // Matched again from scratch, so many at a time: each batch may read
    // files, and the window waits on the same process.
    async rematchRaws(assetIds) {
      const ids = (assetIds || []).map(String);
      const total = { photos: 0, linked: 0, pending: 0 };
      for (let start = 0; start < ids.length; start += REMATCH_BATCH) {
        const request = JSON.stringify({ asset_ids: ids.slice(start, start + REMATCH_BATCH) });
        const part = await callJson(["rematch-raws", "--request", request], 120_000);
        for (const key of Object.keys(total)) total[key] += part?.[key] || 0;
      }
      return total;
    },

    // The folders RAWs are matched from: [{ path, state, raws, photos, unlinks, inside }].
    rawSources() {
      return callJson(["raw-sources"]).then((rows) => rows || []);
    },

    // { raws, unlinked, relinked }, or { busy: true } while an import runs.
    // A process of its own: it matches every photo that had one of its RAWs.
    removeRawSource(sourcePath) {
      return callJsonOneShot(["remove-raw-source", "--path", String(sourcePath)], 3_600_000);
    },

    scanNewMedia(imageDirs) {
      const argv = ["scan-new-media"];
      for (const dir of imageDirs || []) argv.push("--image-dir", String(dir));
      return callJson(argv);
    },

    // Of the files a watched folder reported, those an import would change.
    changedMedia(paths) {
      const argv = ["changed-media"];
      for (const file of paths || []) argv.push("--path", String(file));
      return callJson(argv);
    },

    catalogSource(request) {
      const args = ["catalog-source", "--request", JSON.stringify(request)];
      if (request.action === "list") return callJson(args);
      return callJsonOneShot(args, 3_600_000, { background: true });
    },
    catalogRoots(references = false) {
      return callJson(references ? ["catalog-roots", "--references"] : ["catalog-roots"]).then((rows) => rows || []);
    },

    summary() {
      return callJson(["summary", "--json"]);
    },

    // Startup migrations for catalogs written by older builds. Both are
    // idempotent; callers treat failure as best-effort. The first is the first
    // command a catalog gets when it is opened, so a catalog from an older
    // version is copied and upgraded while it runs (db/core.py).
    splitSharedAssets() {
      return callJson(["split-shared-assets"], UPGRADE_TIMEOUT_MS);
    },

    repairResourceSets() {
      return callJson(["repair-resource-sets"]);
    },

    // On-demand HD (2000px) preview generation scoped to specific source files.
    // Used by the collage editor so cells render/export from HD instead of the
    // 512px thumbnail when the catalog-wide HD pass hasn't run.
    ensureHdPreviews(paths) {
      const argv = ["generate-previews", "--kind", "preview-hd"];
      for (const p of paths) argv.push("--path", String(p));
      return callJson(argv);
    },

    // The RAW at its full size for the editor, written to `target` (main owns
    // the cache). Seconds for a 100 MP file, so its own process.
    renderRawFull(source, target) {
      return callJsonOneShot(["render-raw-full", "--source", String(source), "--target", String(target)], 180_000);
    },

    // The photo's scene depth, written to `target`, where there is no Core ML (./ipc/depth.js).
    // Its own process: the model's memory goes back with it.
    computeDepth({ source, target, model, orientation }) {
      return callJsonOneShot([
        "compute-depth", "--source", String(source), "--target", String(target), "--model", String(model), "--orientation", String(orientation),
      ], 180_000);
    },

    // The 512px thumbnails of these files where they are missing (no --force:
    // a ready one is skipped). For thumbnails the gallery has nothing to show
    // without, so in a background process of its own: on a hard drive this is
    // seconds a RAW, and the resident sidecar the window waits on is serial.
    ensurePreviews(paths) {
      const argv = ["generate-previews", "--kind", "preview"];
      for (const p of paths) argv.push("--path", String(p));
      return watchMedia(() => callJsonOneShot(argv, 300_000, { background: true }), paths);
    },

    // Force-regenerate 512px thumbnails for specific source files. --force so a
    // stale "ready" entry pointing at a missing/corrupt file is re-rendered.
    regeneratePreviews(paths, kind = "preview") {
      const argv = ["generate-previews", "--kind", String(kind), "--force"];
      for (const p of paths) argv.push("--path", String(p));
      return kind === "preview" ? watchMedia(() => callJson(argv), paths) : callJson(argv);
    },

    // Re-read source metadata and force-regenerate previews for existing assets.
    // The sidecar also refreshes an HD tier when that asset already has one.
    refreshAssets(paths) {
      const argv = ["refresh-assets"];
      for (const p of paths) argv.push("--path", String(p));
      return watchMedia(() => callJson(argv));
    },

    // A photo the editor wrote over its own file. `asWas`: a copy of the file
    // before that. `patient`: a process of its own that waits for a busy
    // catalog, where the resident sidecar would keep everyone else waiting.
    // `editRecipe`: the recipe the file is of now. One that can't be stored leaves the old
    // one, which no longer fits the file and says so by its fingerprint.
    refreshOverwritten(imagePath, { asWas = null, patient = false, editRecipe = null } = {}) {
      const argv = ["refresh-overwritten", "--path", String(imagePath)];
      if (asWas) argv.push("--as-was", String(asWas));
      if (patient) argv.push("--patient");
      const run = (command) => (patient ? callJsonOneShot(command, 120_000) : callJson(command));
      return editRecipe ? withRecipe(argv, editRecipe, [], run) : run(argv);
    },

    registerRoots(rootType, paths) {
      const argv = ["register-roots", "--root-type", String(rootType)];
      for (const p of paths) argv.push("--path", String(p));
      return callJson(argv).then((rows) => rows || []);
    },
    // Folders the user took out of the library: imports stop going over them.
    forgetRoots(paths) {
      const argv = ["forget-roots"];
      for (const p of paths) argv.push("--path", String(p));
      return callJson(argv);
    },

    // ── Collections ──────────────────────────────────────────────────────
    listCollections() {
      return callJson(["list-collections"]).then((rows) => rows || []);
    },

    // The order of one level: the folders directly under `parentId` (the top
    // level when null).
    reorderCollections(collectionIds, parentId = null) {
      const argv = ["reorder-collections", ...collectionIds.flatMap((id) => ["--collection-id", String(id)])];
      if (parentId) argv.push("--parent-id", String(parentId));
      return callJson(argv);
    },

    // `rules` (smart collections only) is the saved browse destination:
    // {status, search, filters, sort?}. The sidecar validates it. `parentId`
    // makes a folder inside another folder.
    createCollection(name, kind = "manual", rules = null, parentId = null) {
      const argv = ["create-collection", "--name", String(name), "--kind", String(kind)];
      if (rules) argv.push("--rules-json", JSON.stringify(rules));
      if (parentId) argv.push("--parent-id", String(parentId));
      return callJson(argv);
    },

    // Put a folder inside another, or at the top level (parentId null).
    moveCollection(collectionId, parentId = null) {
      const argv = ["move-collection", "--collection-id", String(collectionId)];
      if (parentId) argv.push("--parent-id", String(parentId));
      return callJson(argv);
    },

    updateCollection(collectionId, { name, rules, rulesJson, sortOrder } = {}) {
      const argv = ["update-collection", "--collection-id", String(collectionId)];
      if (name != null) argv.push("--name", String(name));
      if (rules != null) argv.push("--rules-json", JSON.stringify(rules));
      else if (rulesJson != null) argv.push("--rules-json", String(rulesJson));
      if (sortOrder != null) argv.push("--sort-order", String(sortOrder));
      return callJson(argv);
    },

    deleteCollection(collectionId) {
      return callJson(["delete-collection", "--collection-id", String(collectionId)]);
    },

    collectionAddItems(collectionId, assetIds) {
      const argv = ["collection-add-items", "--collection-id", String(collectionId)];
      for (const id of assetIds) argv.push("--asset-id", String(id));
      return callJson(argv);
    },

    // The photos at these paths (a file, or everything under a folder on
    // disk) go into the folder: a Finder folder dropped on the sidebar.
    // `mirror`: the subfolders on disk become folders inside it.
    collectionAddPaths(collectionId, paths, { mirror = false } = {}) {
      return callJson([
        "collection-add-paths", "--collection-id", String(collectionId), "--paths", JSON.stringify((paths || []).map(String)),
        ...(mirror ? ["--mirror"] : []),
      ]);
    },

    // The photos only these folders (and the folders under them) hold: what
    // deleting them may take out of the library or off the disk.
    collectionContents(collectionIds) {
      return callJson(["collection-contents", "--collection-ids", JSON.stringify((collectionIds || []).map(String))]);
    },

    // `includeDescendants`: out of every folder under it too (a folder view
    // showing its subfolders' photos).
    collectionRemoveItems(collectionId, assetIds, { includeDescendants = false } = {}) {
      const argv = ["collection-remove-items", "--collection-id", String(collectionId)];
      for (const id of assetIds) argv.push("--asset-id", String(id));
      if (includeDescendants) argv.push("--include-descendants");
      return callJson(argv);
    },

    // Out of one folder (and the ones under it, with `includeDescendants`) and
    // into another, as one change; answers what undoing it needs.
    collectionMoveItems(fromId, toId, assetIds, { includeDescendants = false } = {}) {
      const argv = ["collection-move-items", "--from-id", String(fromId), "--to-id", String(toId)];
      for (const id of assetIds) argv.push("--asset-id", String(id));
      if (includeDescendants) argv.push("--include-descendants");
      return callJson(argv);
    },

    // Put a move back: `undo` is collectionMoveItems' answer ({ removed, added }).
    collectionUndoMove(toId, undo) {
      return callJson(["collection-undo-move", "--to-id", String(toId), "--undo", JSON.stringify({ removed: undo?.removed || [], added: undo?.added || [] })]);
    },

    // ── Asset mutations ──────────────────────────────────────────────────
    setAssetRating(assetIds, rating) {
      const argv = ["set-asset-rating", "--rating", String(rating)];
      for (const id of assetIds) argv.push("--asset-id", String(id));
      return callJson(argv);
    },

    // The user's description: "" leaves it empty; null hands it back to
    // the AI's caption.
    setAssetDescription(assetIds, text) {
      const argv = text === null ? ["set-asset-description", "--reset"] : ["set-asset-description", "--text", String(text ?? "")];
      for (const id of assetIds) argv.push("--asset-id", String(id));
      return callJson(argv);
    },

    setAssetFlag(assetIds, flag) {
      const argv = ["set-asset-flag", "--flag", String(flag)];
      for (const id of assetIds) argv.push("--asset-id", String(id));
      return callJson(argv);
    },

    // `group`: where a tag NEW to the library goes; an existing tag keeps its group.
    addAssetTags(assetIds, tags, group) {
      const argv = ["add-asset-tags"];
      for (const id of assetIds) argv.push("--asset-id", String(id));
      for (const tag of tags) argv.push("--tag", String(tag));
      if (group) argv.push("--group", String(group));
      return callJson(argv);
    },

    addAssetTag(assetId, tag, group) {
      const argv = ["add-asset-tag", "--asset-id", String(assetId), "--tag", String(tag)];
      if (group) argv.push("--group", String(group));
      return callJson(argv);
    },

    // Several photos, several tags off, one write (the batch "Remove Tags…").
    removeAssetTags(assetIds, tags) {
      const argv = ["remove-asset-tags"];
      for (const id of assetIds) argv.push("--asset-id", String(id));
      for (const tag of tags) argv.push("--tag", String(tag));
      return callJson(argv);
    },

    // The tags on a set of photos with how many carry each: { tags: [{tag, count, group_id}] }.
    listSelectionTags(assetIds) {
      const argv = ["list-selection-tags"];
      for (const id of assetIds) argv.push("--asset-id", String(id));
      return callJson(argv).then((result) => result?.tags || []);
    },

    getAssetTags(assetId) {
      return callJson(["get-asset-tags", "--asset-id", String(assetId)]);
    },

    removeAssetTag(assetId, tag) {
      return callJson(["remove-asset-tag", "--asset-id", String(assetId), "--tag", String(tag)]);
    },

    tagShortcuts({ tag, binding } = {}) {
      const argv = ["tag-shortcuts"];
      if (tag) argv.push(`--tag=${tag}`);
      if (binding) argv.push(`--binding=${binding}`);
      return callJson(argv);
    },

    applyTagShortcut({ assetIds, tag, binding, undoAt }) {
      const argv = ["apply-tag-shortcut", `--tag=${tag}`, `--binding=${binding}`];
      for (const id of assetIds) argv.push(`--asset-id=${id}`);
      if (undoAt != null) argv.push(`--undo-at=${undoAt}`);
      return callJson(argv);
    },

    // The library's tags by group with use counts (db/tags.py list_tags_grouped):
    // { count, groups: [{group_id, name, kind, ai_fill, tags: [{tag, count, pinned, aliases}]}], ungrouped: [...] }.
    // `limit` caps each group's list; `query` narrows; `group` is one id or "ungrouped".
    listTags({ limit, query, group } = {}) {
      const argv = ["list-tags"];
      if (limit) argv.push("--limit", String(limit));
      if (query) argv.push(`--query=${query}`);
      if (group) argv.push("--group", String(group));
      return callJson(argv).then((result) => result || { count: 0, groups: [], ungrouped: [] });
    },

    listTagGroups() {
      return callJson(["list-tag-groups"]).then((result) => result?.groups || []);
    },

    // action: create (name, aiFill) | rename (group, name) | delete (group) | ai-fill (group, aiFill).
    manageTagGroups({ action, group, name, aiFill } = {}) {
      const argv = ["manage-tag-groups", "--action", String(action)];
      if (group) argv.push("--group", String(group));
      if (name != null) argv.push("--name", String(name));
      if (aiFill != null) argv.push("--ai-fill", aiFill ? "1" : "0");
      return callJson(argv);
    },

    // Library-level tag edits; every photo carrying the tag follows.
    setTagGroup(tags, group) {
      const argv = ["set-tag-group"];
      for (const tag of tags) argv.push("--tag", String(tag));
      if (group) argv.push("--group", String(group));
      return callJson(argv);
    },

    renameTag(tag, to) {
      return callJson(["rename-tag", "--tag", String(tag), "--to", String(to)]);
    },

    mergeTags(tags, into) {
      const argv = ["merge-tags", "--into", String(into)];
      for (const tag of tags) argv.push("--tag", String(tag));
      return callJson(argv);
    },

    deleteTag(tag) {
      return callJson(["delete-tag", "--tag", String(tag)]);
    },

    pinTag(tag, pinned) {
      return callJson(["pin-tag", "--tag", String(tag), "--pinned", pinned ? "1" : "0"]);
    },

    regroupTags() {
      return callJson(["regroup-tags"]);
    },

    getAnnotation(assetId) {
      return callJson(["get-annotation", "--asset-id", String(assetId)]);
    },

    // Photos out of the catalog, a merged RAW with its JPG. With
    // `onlyRejected`, and with `files` ({ assetId: [path, …] }), one that
    // isn't rejected any more, or has other files, is kept; that is looked at
    // as it is removed. → { removed: [a record each], kept: [assetId, …],
    // unsure: [assetId, …] }, the last for removeMissing.
    deleteImageAssets(assetIds, { onlyRejected = false, files = null } = {}) {
      const argv = ["delete-image-assets"];
      for (const id of assetIds) argv.push("--asset-id", String(id));
      if (onlyRejected) argv.push("--only-rejected");
      if (files) argv.push("--files", JSON.stringify(files));
      return callJson(argv);
    },

    // Of these photos, the ones that have no file any more, looked for now.
    // → the same; `unsure`: the ones of `kept` there is no telling of.
    removeMissing(assetIds) {
      return callJson(["remove-missing-assets", ...assetIds.flatMap((id) => ["--asset-id", String(id)])]);
    },

    // `editRecipe`: the recipe the file was made of (shared/editRecipe.mjs createRecipe), in
    // the place of one it had; null: another picture now, of no recipe; left out: as it is.
    // The answer has `edit_recipe` for the first two: { stored, reason } or { dropped }.
    quickRegister({ imagePath, originPath, collageSourceIds, editRecipe } = {}) {
      const argv = ["quick-register", "--image-path", String(imagePath)];
      if (originPath) argv.push("--origin-path", String(originPath));
      if (Array.isArray(collageSourceIds) && collageSourceIds.length) {
        argv.push("--collage-source-ids", ...collageSourceIds.map(String));
      }
      const drop = ["--drop-edit-recipe"];
      if (editRecipe) return withRecipe(argv, editRecipe, drop, callJson);
      return callJson(editRecipe === null ? [...argv, ...drop] : argv);
    },

    // The recipe a saved file is of, as text, the photo it was made from and each source its
    // document has, that one too, null for one the library has not:
    // { asset_id, path, recipe_text, source: { asset_id, asset_type, path }, sources: { [sid]: the same } }.
    getEditRecipe(assetId) {
      return callJson(["get-edit-recipe", "--asset-id", String(assetId)]);
    },

    // The files made from these photos: [{ asset_id, path, name, slice: { index, count } | null, made_from }],
    // made_from "original", or "version" where the photo is a picture made of its original the edit is on.
    listEditOutputs(assetIds) {
      if (!assetIds?.length) return Promise.resolve([]);
      return callJson(["list-edit-outputs", ...assetIds.flatMap((id) => ["--asset-id", String(id)])]).then((rows) => rows || []);
    },

    // Deletes the pictures in edit-assets that no recipe has and no save used in the last days.
    gcEditAssets() {
      return callJson(["gc-edit-assets"]);
    },

    listRepaintHistory(assetPath) {
      return callJson(["list-repaint-history", "--asset-path", String(assetPath)]).then((rows) => rows || []);
    },

    // ── AI providers / annotation ────────────────────────────────────────
    // apiKey rides on argv only until the transport strips it into the
    // environment (see sidecar/transport.js extractSecretEnv).
    listAiModels({ providerType, apiKey, baseUrl } = {}) {
      const argv = ["list-ai-models", "--provider", String(providerType), "--api-key", String(apiKey)];
      if (baseUrl) argv.push("--base-url", String(baseUrl));
      return callJson(argv).then((rows) => rows || []);
    },

    // A process of its own: a service may take minutes, and what else the lane has
    // to do would wait behind it. Its limit is above the service's (annotation.py
    // HTTP_TIMEOUT), twice, as a service that refuses a long answer is asked again.
    annotateAsset({
      assetId, imagePath, provider, model, apiKey, baseUrl,
      languages, maxTags, maxCaptionChars, customInstructions, hint,
    } = {}) {
      const argv = [
        "annotate-asset",
        "--asset-id", String(assetId),
        "--image", String(imagePath),
        "--provider", String(provider),
        "--model", String(model || ""),
      ];
      if (apiKey) argv.push("--api-key", apiKey);
      if (baseUrl) argv.push("--base-url", String(baseUrl));
      if (Array.isArray(languages) && languages.length) argv.push("--languages", languages.join(","));
      if (Number.isFinite(maxTags)) argv.push("--max-tags", String(maxTags));
      if (Number.isFinite(maxCaptionChars)) argv.push("--max-caption-chars", String(maxCaptionChars));
      if (customInstructions) argv.push("--custom-instructions", String(customInstructions));
      if (hint) argv.push("--hint", String(hint));
      return callJsonOneShot(argv, 660_000);
    },

    // How many assets a batch annotation would touch, before starting it.
    // collectionId: one collection, or a list of them.
    // importJobIds: the photos those imports added (annotating on import).
    annotationCount({ onlyMissing = true, assetIds, collectionId, includeDescendants, importJobIds, review } = {}) {
      const argv = ["annotation-count"];
      if (review) argv.push("--review");
      if (onlyMissing === false) argv.push("--reannotate");
      const ids = Array.isArray(assetIds) ? assetIds.filter(Boolean) : [];
      if (ids.length) argv.push("--asset-ids", ids.join(","));
      const collections = [].concat(collectionId || []);
      for (const id of collections) argv.push("--collection-id", String(id));
      if (collections.length && includeDescendants) argv.push("--include-descendants");
      for (const jobId of Array.isArray(importJobIds) ? importJobIds.filter(Boolean) : []) argv.push("--import-job-id", String(jobId));
      return callJson(argv).then((res) => res || { count: 0 });
    },

    // Catalog-free: these run before any catalog is open (Settings → AI).
    annotationTestConnection({ provider, apiKey, baseUrl } = {}) {
      const argv = ["annotation-test-connection", "--provider", String(provider)];
      if (apiKey) argv.push("--api-key", apiKey);
      if (baseUrl) argv.push("--base-url", String(baseUrl));
      return callJson(argv);
    },

    annotationListModels({ provider, apiKey, baseUrl } = {}) {
      const argv = ["annotation-list-models", "--provider", String(provider)];
      if (apiKey) argv.push("--api-key", apiKey);
      if (baseUrl) argv.push("--base-url", String(baseUrl));
      return callJson(argv);
    },

    // ── Export ───────────────────────────────────────────────────────────
    exportAssets({ assetIds, dest, maxEdge, format, quality } = {}) {
      const argv = ["export-assets", "--dest", String(dest)];
      for (const id of assetIds) argv.push("--asset-id", String(id));
      if (maxEdge) argv.push("--max-edge", String(maxEdge));
      if (format) argv.push("--format", String(format));
      if (quality) argv.push("--quality", String(quality));
      return callJson(argv).then((rows) => rows || []);
    },

    // The source's structured EXIF fields, for re-attaching to an edited export.
    readImageMetadata(imagePath) {
      return callJson(["read-image-metadata", "--path", String(imagePath)]);
    },
    readSharingFields(imagePath) {
      return callJson(["read-image-metadata", "--path", String(imagePath), "--sharing"]);
    },
    // A full-size JPEG of an original the renderer can't decode (HEIF, PSD,
    // TIFF, where there is no sips); media:// serves it in the original's place.
    transcodeImage(sourcePath, outputPath, { quality, exportPng } = {}) {
      const argv = ["transcode-image", "--source", String(sourcePath), "--output", String(outputPath)];
      if (exportPng) argv.push("--export-png");
      if (quality) argv.push("--quality", String(quality));
      return callJson(argv);
    },

    // ── Jobs ─────────────────────────────────────────────────────────────
    // How many photos have their dominant colours, and how many still need them.
    colorStatus() {
      return callJson(["color-status"]);
    },

    // How many photos have their look-alike hash (and feature print), and
    // how many still need one.
    semanticStatus(counts = false, changes = false) {
      return callJson(["semantic-status", ...(counts ? ["--counts"] : []), ...(changes ? ["--changes"] : [])]);
    },
    clearSemanticIndex() {
      return callJson(["clear-semantic-index"]);
    },

    // ── The search box (find.py) ─────────────────────────────────────────
    // `place`: the view to search in. `ignore`: the conditions the user
    // took off, by kind, a person as "person:Mimi". `asList`: the text is a list
    // of names, whatever it looks like. `asWritten`: it is a list or words.
    // → { words, conditions, filters, ids, alike, weaker, pictures, list, names }.
    find({ text = "", place, ignore, asList = false, asWritten = false } = {}) {
      const argv = ["find", `--text=${text}`];
      if (place && Object.keys(place).length) argv.push("--place", JSON.stringify(place));
      if (ignore?.length) argv.push("--ignore", JSON.stringify(ignore));
      if (asList) argv.push("--as-list");
      if (asWritten) argv.push("--as-written");
      return callJson(argv);
    },
    // The box was opened: start the process and read the model.
    warmFind() {
      return callJson(["find", "--warm"]);
    },

    visualStatus() {
      return callJson(["visual-status"]);
    },

    // Photos done and to do, per analysis (Settings ▸ Photo Analysis).
    // `face`, `pet`: the models a scan would use now ({ id, version }).
    analysisStatus({ face, pet } = {}) {
      return callJson(["analysis-status",
        ...(face ? ["--model-id", String(face.id), "--model-version", String(face.version)] : []),
        ...(face && pet ? ["--pet-model-id", String(pet.id), "--pet-model-version", String(pet.version)] : [])]);
    },

    searchReference(input, signal) {
      return callJsonOneShot(["search-reference"], 45000, { input, signal, background: true });
    },

    // The photos most like one, nearest first (the look-alike index);
    // `closeOnly`: only the ones that look close, possibly none.
    findSimilar({ assetId, limit, closeOnly } = {}) {
      const argv = ["find-similar", "--asset-id", String(assetId)];
      if (limit) argv.push("--limit", String(limit));
      if (closeOnly) argv.push("--close-only");
      return callJson(argv);
    },

    // Groups of photos that look the same, largest first.
    listLookalikes({ limit, offset } = {}) {
      const argv = ["list-lookalikes"];
      if (limit) argv.push("--limit", String(limit));
      if (offset) argv.push("--offset", String(offset));
      return callJson(argv);
    },

    // How many photos have a thumbnail whose shape (portrait / landscape)
    // was never read.
    orientationStatus() {
      return callJson(["orientation-status"]);
    },

    createJob(jobType, payload, { priority } = {}) {
      const argv = ["create-job", "--job-type", String(jobType), "--payload-json", JSON.stringify(payload || {})];
      if (Number.isFinite(priority)) argv.push("--priority", String(priority));
      return callJson(argv);
    },

    clearLocalText(assetId) {
      return callJson(["clear-local-text", "--asset-id", String(assetId)]);
    },

    getJob(jobId) {
      return callJson(["get-job", "--job-id", String(jobId)]);
    },

    latestJob(jobType) {
      const argv = ["latest-job"];
      if (jobType) argv.push("--job-type", String(jobType));
      return callJson(argv);
    },

    listActiveJobs() {
      return callJson(["list-active-jobs"]).then((rows) => rows || []);
    },

    cancelJob(jobId) {
      return callJson(["cancel-job", "--job-id", String(jobId)]);
    },

    // forImport: the app's own pause while an import runs, which it lifts
    // when imports are done; a pause the user asked for stays theirs.
    pauseJob(jobId, { forImport = false } = {}) {
      return callJson(["pause-job", "--job-id", String(jobId), ...(forImport ? ["--for-import"] : [])]);
    },

    // Ended imports whose follow-ups (people, annotation) aren't done, and
    // recording what was done (../pipeline.js, db/import_followups.py).
    pendingImportFollowups() {
      return callJson(["pending-import-followups"]).then((rows) => (Array.isArray(rows) ? rows : []));
    },

    markImportFollowups(jobId, followups) {
      return callJson(["mark-import-followups", "--job-id", String(jobId), "--followups-json", JSON.stringify(followups || {})]);
    },

    resumeJob(jobId) {
      return callJson(["resume-job", "--job-id", String(jobId)]);
    },

    // Mark a queued/running job terminal when its process is known to be gone
    // (the sidecar refuses to touch rows that already finished).
    failJob(jobId, errorText) {
      return callJson(["fail-job", "--job-id", String(jobId), "--error", String(errorText)]);
    },

    // ── Video (where there is no native video-tool) ──────────────────────
    // The sidecar runs video-tool's transcode / frames commands with FFmpeg,
    // in a process of its own: a long clip must not hold up the resident one.
    videoTool(args, timeoutMs) {
      return callJsonOneShot(["video-tool", ...args], timeoutMs);
    },
  };
}

module.exports = { createSidecarCommands, CHECK_SOURCES_MAX };
