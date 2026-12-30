// Read-only catalog queries — gallery browse + asset detail lookups.
// All wrap the Python sidecar; return empty results when no catalog loaded.

const { withCatalog, catalogRequired, sidecarQueries } = require("./guard");

// Files per thumbnail pass: keeps a pass's command line short, and a long
// queue of missing thumbnails made in steps.
const ENSURE_CHUNK = 200;

const EMPTY_SUMMARY = { total_images: 0, total_raws: 0, matched: 0, unmatched: 0, pending: 0 };
const noArgs = () => [];
const idArg = (assetId) => (assetId ? [assetId] : null);

// The reads that share one shape: guard, ask the sidecar, and answer with an
// empty result (logged) when it fails — the gallery must keep drawing.
// ipcChannels.test.js reads this table (and PEOPLE_WRITES), as these
// channels have no handle(...) literal of their own.
//   [channel, commands verb, fallback, toArgs?]  (guard.sidecarQueries)
const SIDECAR_QUERIES = [
  ["workspace:summary", "summary", EMPTY_SUMMARY, noArgs],
  ["workspace:roots", "catalogRoots", [], noArgs],
  ["workspace:browse-map-points", "browseMapPoints", []],
  ["workspace:year-thumbnails", "yearThumbnails", null],
  ["workspace:check-sources", "checkSources", {}, (options) => (options?.assetIds?.length ? [options] : null)],
  ["workspace:find-by-keywords", "findByKeywords", { limit: 0, keywords: [] }, (options) => (options?.keywords?.length ? [options] : null)],
  ["workspace:discover-collections", "discoverCollections", { places: [], memories: [] }, noArgs],
  ["workspace:catalog-stats", "catalogStats", null],
  ["workspace:get-asset-location", "getAssetLocation", null, idArg],
  ["workspace:search-places", "searchPlaces", [], (query) => (String(query || "").trim() ? [String(query).trim()] : null)],
  ["workspace:selection-locations", "selectionLocations", null, (assetIds) => (assetIds?.length ? [assetIds] : null)],
  ["workspace:resolve-ai-locations", "resolveAiLocations", null, noArgs],
  ["workspace:facet-values", "facetValues", null],
  ["workspace:camera-makes", "cameraMakes", [], noArgs],
  ["workspace:search-facet", "searchFacet", [], (options) => (options?.field ? [options] : null)],
  ["workspace:find-similar", "findSimilar", { similar: [] }, (options) => (options?.assetId ? [options] : null)],
  ["workspace:list-lookalikes", "listLookalikes", { groups: [], asset_count: 0 }],
  ["workspace:list-people-groups", "listPeopleGroups", []],
  ["workspace:similar-people-groups", "similarPeopleGroups", []],
  ["workspace:people-group-detail", "peopleGroupDetail", null],
];

// People corrections write membership audit rows in the sidecar; errors are
// surfaced to the renderer so the user sees why a rename/merge didn't land.
const PEOPLE_WRITES = [
  ["workspace:rename-people-group", "renamePeopleGroup"],
  ["workspace:set-people-group-cover", "setPeopleGroupCover"],
  ["workspace:set-people-group-state", "setPeopleGroupState"],
  ["workspace:set-people-groups-state", "setPeopleGroupsState"],
  ["workspace:merge-people-groups", "mergePeopleGroups"],
  ["workspace:remove-face-from-person", "removeFaceFromPerson"],
  ["workspace:assign-face-to-person", "assignFaceToPerson"],
];

const uniquePaths = (paths) => [...new Set((paths || []).map(String).filter(Boolean))];

function register({ ipcMain, commands, clipboard, catalog: { state: getCatalogState }, heldOriginals = null }) {
  const guarded = (fallback, fn) => withCatalog(getCatalogState, fallback, fn);

  sidecarQueries(ipcMain, { commands, getCatalogState }, SIDECAR_QUERIES);

  // The search. Of the box's own questions only the last one counts: one that
  // comes while another is being answered waits, and is dropped (null) when a
  // newer one follows.
  let lastAsked = 0;
  let answering = Promise.resolve();
  ipcMain.handle("workspace:find", guarded(null, async (_event, { box, ...question }) => {
    if (!box) return commands.find(question);
    const turn = ++lastAsked;
    await answering;
    if (turn !== lastAsked) return null;
    const answer = commands.find(question);
    answering = answer.catch(() => {});
    return answer;
  }));
  ipcMain.handle("workspace:warm-find", guarded(null, () => commands.warmFind()));

  // One transient comparison per window. Do not accept a filesystem path
  // from the renderer or let a late cancel stop a newer comparison.
  const comparisons = new Map();
  ipcMain.handle("workspace:cancel-reference", ({ sender }, id) => {
    const active = comparisons.get(sender);
    if (active?.id === id) active?.controller.abort();
  });
  ipcMain.handle("workspace:search-reference", guarded(catalogRequired(), async ({ sender }, request) => {
    const { id, catalogPath } = request;
    const current = () => getCatalogState().currentCatalogPath === catalogPath;
    if (!current() || !id) return { error: "cancelled" };
    let bytes = request.bytes;
    if (request.clipboard === true) {
      const image = clipboard.readImage();
      if (image.isEmpty()) return { error: "emptyClipboard" };
      const { width, height } = image.getSize();
      if (width * height > 64_000_000) return { error: "tooLarge" };
      // A full-size camera bitmap can be tens of MB even after PNG
      // compression. The worker only uses a 512px preview.
      const preview = Math.max(width, height) > 1536
        ? image.resize(width > height ? { width: 1536 } : { height: 1536 })
        : image;
      bytes = preview.toPNG();
    }
    if (!(bytes instanceof Uint8Array) || !bytes.length) return { error: "invalid" };
    if (bytes.length > 32 * 1024 * 1024) return { error: "tooLarge" };
    comparisons.get(sender)?.controller.abort();
    const controller = new AbortController();
    comparisons.set(sender, { id, controller });
    const abort = () => controller.abort();
    sender.once("destroyed", abort);
    try {
      const result = await commands.searchReference(bytes, controller.signal);
      return !controller.signal.aborted && current() ? result : { error: "cancelled" };
    } catch {
      return { error: controller.signal.aborted || !current() ? "cancelled" : "failed" };
    } finally {
      sender.removeListener("destroyed", abort);
      if (comparisons.get(sender)?.controller === controller) comparisons.delete(sender);
    }
  }));
  for (const [channel, verb] of PEOPLE_WRITES) {
    ipcMain.handle(channel, guarded(catalogRequired(), (_event, options) => commands[verb](options || {})));
  }

  ipcMain.handle("workspace:locate-image-asset", guarded({ index: null }, (_event, options) => commands.locateImageAsset(options)));
  ipcMain.handle("workspace:browse", guarded([], (_event, options) => commands.browseImages(options)));
  // The Inspector doesn't wait on a network share: an original off the
  // system disk comes from the catalog, and the renderer asks check-sources
  // about it after (docs/review/2026-12-05-前后台资源争用梳理.md, B5).
  ipcMain.handle("workspace:detail", (_event, imagePath) => commands.assetDetail({ imagePath, catalogSource: true }));
  ipcMain.handle("workspace:detail-by-id", (_event, assetId) => commands.assetDetail({ assetId, catalogSource: true }));

  // On-demand HD previews for specific source paths (collage cells). Skips files
  // that already have an HD preview, so it's cheap to call on every open.
  ipcMain.handle("workspace:ensure-hd-previews", guarded({ generated: 0, skipped: 0 }, async (_event, paths) => {
    const list = uniquePaths(paths);
    if (!list.length) return { generated: 0, skipped: 0 };
    try {
      return await commands.ensureHdPreviews(list);
    } catch (err) {
      console.warn("[workspace:ensure-hd-previews] sidecar error:", err.message);
      return { error: String(err.message) };
    }
  }));

  // Thumbnails missing from the gallery: an import cancelled before its
  // thumbnail pass, a file whose thumbnail failed. Made where missing, in a
  // background process, one pass at a time (two would only read the same disk
  // against each other) and at most ENSURE_CHUNK files a process.
  //
  // Not while an import is queued or runs: its own pass makes the thumbnails
  // of the photos it brings in. The window holds off while it knows of an
  // import, but it learns of one from its job poll, a quarter of a second
  // and more after the import has started (one an agent or a watched folder
  // started, or one whose answer reached the window late). Asked meanwhile,
  // this makes nothing and answers with the import's job (e2e/64).
  let ensuring = Promise.resolve();
  const emptyTotal = () => ({ generated: 0, skipped: 0, failed: 0, deferred: 0 });
  const runningImport = async () => {
    const job = await commands.latestJob("import");
    return job?.status === "queued" || job?.status === "running" ? job.job_id : null;
  };
  ipcMain.handle("workspace:ensure-previews", guarded(emptyTotal, async (_event, paths) => {
    const total = emptyTotal();
    const list = uniquePaths(paths);
    for (let start = 0; start < list.length; start += ENSURE_CHUNK) {
      const chunk = list.slice(start, start + ENSURE_CHUNK);
      const pass = ensuring.then(async () => {
        const importing = await runningImport();
        return importing ? { importing } : commands.ensurePreviews(chunk);
      });
      ensuring = pass.catch(() => {});
      try {
        const result = await pass;
        if (result?.importing) return { ...total, importing: result.importing };
        for (const key of Object.keys(total)) total[key] += Number(result?.[key] || 0);
      } catch (err) {
        console.warn("[workspace:ensure-previews] sidecar error:", err.message);
        return { ...total, error: String(err.message) };
      }
    }
    return total;
  }));

  ipcMain.handle("workspace:refresh-assets", guarded(catalogRequired(), async (_event, paths) => {
    const all = uniquePaths(paths);
    // A photo the editor has just overwritten is taken in by that overwrite
    // (./overwrite.js): read here it would be matched anew, as another file.
    const list = all.filter((file) => !heldOriginals?.isTakingIn(file));
    const later = all.length - list.length;
    if (!list.length) return { requested: later, refreshed: 0, deferred: later, failed: 0 };
    try {
      const result = await commands.refreshAssets(list);
      return later ? { ...result, requested: all.length, deferred: Number(result?.deferred || 0) + later } : result;
    } catch (err) {
      console.warn("[workspace:refresh-assets] sidecar error:", err.message);
      throw err;
    }
  }));

  return {
    cancelReferences() {
      for (const { controller } of comparisons.values()) controller.abort();
    },
  };
}

module.exports = { register, SIDECAR_QUERIES, PEOPLE_WRITES };
