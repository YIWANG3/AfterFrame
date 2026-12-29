// The import entry points (picker, drop, Finder open-with, watched folders)
// submit requests to the bridge. The dock, live grid and toasts follow
// useJobs. The current catalog arrives through bridgeRef.current:
//   t, pushToast
//   info, summary                  the open catalog; the mode is decided from the summary
//   rawDirs, imageDirs, setRoots   the registered roots
//   pokeJobs(seed)                 useJobs
//   refreshAll(opts), setSummary(summary)
//   refreshDuringImport()          the grid again, lighter (useWorkspace, loadBrowser)
// `lastFinishedJob` is a hook argument because an effect keys off it.

import { describeUnreadableFiles, skippedUnsupportedToast } from "../utils/skippedFiles";
import { useEffect, useEffectEvent, useRef } from "react";
import api from "../api";
import { collapseRootPaths, determineImportMode, fileName } from "../utils/format";
import { maybeNoticeRawPairs } from "./rawPairsNotice";

const LIVE_IMPORT_REFRESH_MS = 4000;

export default function useImportPipeline(bridgeRef, activeJobs, lastFinishedJob) {
  const importTask = activeJobs.find((job) => job.jobType === "import");
  const queuedImportNote = importTask?.queuedChanges
    ? bridgeRef.current.t("queuedChanges", importTask.queuedChanges)
    : null;

  // Web has a single session. Its catalog path first appears when the
  // first photo loads, possibly while the next picker is still open.
  const sameCatalog = (path) => api.capabilities.web || path === bridgeRef.current.info?.catalogPath;

  async function startIncrementalImport({ rawDirs: nextRawDirs = [], imageDirs: nextImageDirs = [], fullCatalog = false, rescan = fullCatalog ? "all" : undefined, auto = false, fileInto = [] }) {
    const bridge = bridgeRef.current;
    let resolvedRawDirs = collapseRootPaths(nextRawDirs);
    let resolvedImageDirs = collapseRootPaths(nextImageDirs);

    if (fullCatalog) {
      resolvedRawDirs = collapseRootPaths(bridge.rawDirs);
      resolvedImageDirs = collapseRootPaths(bridge.imageDirs);
    }
    if (!resolvedRawDirs.length && !resolvedImageDirs.length) return;

    let mode = determineImportMode(bridge.summary, { rawDirs: resolvedRawDirs, imageDirs: resolvedImageDirs });
    if (mode === "source_with_media" && !resolvedImageDirs.length) {
      resolvedImageDirs = collapseRootPaths(bridge.imageDirs);
    }
    if (mode === "processed_with_sources" && resolvedRawDirs.length) {
      resolvedRawDirs = [];
    }
    mode = determineImportMode(bridge.summary, { rawDirs: resolvedRawDirs, imageDirs: resolvedImageDirs });

    const modeNeedsSources = mode === "source_only" || mode === "source_with_media" || mode === "combined";
    const modeNeedsProcessed = mode === "processed_only" || mode === "processed_with_sources" || mode === "combined";
    if (modeNeedsSources && !resolvedRawDirs.length) return;
    if (modeNeedsProcessed && !resolvedImageDirs.length) return;

    let task;
    try {
      task = await api.startImport({
        rawDirs: resolvedRawDirs,
        imageDirs: resolvedImageDirs,
        mode,
        auto,
        rescan,
        fileInto,
        catalogPath: bridge.info?.catalogPath,
      });
    } catch (error) {
      if (!sameCatalog(bridge.info?.catalogPath)) return;
      const message = String(error?.message || error);
      bridge.pushToast?.({
        title: api.capabilities.web ? message : bridge.t("importStartFailed"),
        message: api.capabilities.web ? undefined : message,
        tone: "error", ttl: 6000,
      });
      return;
    }
    if (!task || !sameCatalog(bridge.info?.catalogPath)) return;
    bridge.pokeJobs(task.jobId ? { jobId: task.jobId, jobType: "import" } : undefined);
    // Stay on the same cards at startup, just as during the import and on
    // completion. A first-page reload here drops a selection deep in the grid.
    if (!task.queued) await bridgeRef.current.refreshAll({ preserveView: true, changedIds: [], recheckSources: true });
  }

  // Importing needs a catalog. In packaged first-run there is none open, so
  // guard every import entry (toolbar, drop, Finder open-with) with a clear
  // toast instead of a silent sidecar failure against a null catalog.
  function requireCatalog() {
    const bridge = bridgeRef.current;
    if (bridge.info?.catalogPath || api.capabilities.web) return true;
    bridge.pushToast?.({ title: bridge.t("noCatalogTitle"), message: bridge.t("noCatalogMsg"), tone: "error", ttl: 5000 });
    return false;
  }

  // pick: "files" | "folders" from Import Files… / Import Folder… (Windows and
  // Linux, whose dialogs can't take both); macOS passes none and gets both.
  async function addImages(pick) {
    if (!requireCatalog()) return;
    const path = bridgeRef.current.info?.catalogPath;
    const selected = await api.pickDirectories("image", pick);
    if (!sameCatalog(path)) return;
    await addImagesFromPaths(selected);
  }

  // When a folder is imported, offer to watch it (auto-import future drops).
  // No-ops for file imports and for folders already watched — so it stays quiet
  // for live watched-dir imports and drag-dropped individual files.
  async function maybePromptWatch(selected) {
    if (!api.has?.("statDirs")) return;
    const { t, pushToast } = bridgeRef.current;
    try {
      const dirs = (await api.statDirs(selected)) || [];
      if (!dirs.length) return;
      const watched = (await api.getWatchedDirs?.()) || [];
      const fresh = dirs.filter((d) => !watched.includes(d));
      if (!fresh.length) return;
      pushToast?.({
        title: t("watchPromptTitle"),
        message: fresh.length === 1
          ? t("watchPromptMsg", { dir: fileName(fresh[0]) || fresh[0] })
          : t("watchPromptMsgN", { count: fresh.length }),
        ttl: 12000,
        actions: [{ label: t("watchAdd"), primary: true, onClick: () => fresh.forEach((d) => api.addWatchedDir?.(d)) }],
      });
    } catch { /* best-effort */ }
  }

  // `auto` marks background imports (watched dirs live + catch-up). They honor
  // delete-tombstones so a removed-but-on-disk file isn't resurrected; manual
  // imports (default) clear tombstones instead — see startIncrementalImport.
  // `fileInto`: [{ collectionId, paths, mirror }], the folders these go into as well.
  async function addImagesFromPaths(selected, { auto = false, fileInto = [] } = {}) {
    if (!selected || !selected.length) return;
    if (!requireCatalog()) return;
    const path = bridgeRef.current.info?.catalogPath;
    if (!auto) void maybePromptWatch(selected);
    if (await api.registerRoots("image", selected, path) === null) return;
    const bridge = bridgeRef.current;
    if (!sameCatalog(path)) return;
    bridge.setRoots((current) => [...current, ...selected.map((path) => ({ root_type: "image", path }))]);
    await startIncrementalImport({ imageDirs: selected, auto, fileInto });
  }

  async function addSources() {
    if (!requireCatalog()) return;
    const path = bridgeRef.current.info?.catalogPath;
    const selected = await api.pickDirectories("raw");
    if (!selected.length || !sameCatalog(path)) return;
    if (await api.registerRoots("raw", selected, path) === null) return;
    const bridge = bridgeRef.current;
    if (!sameCatalog(path)) return;
    bridge.setRoots((current) => [...current, ...selected.map((path) => ({ root_type: "raw", path }))]);
    // The library's own folders come along to be matched: not picked here, so
    // a deleted one is passed over and removed photos stay out (#789).
    await startIncrementalImport({ rawDirs: selected, imageDirs: bridge.imageDirs, rescan: "images" });
  }

  async function runImportPipeline() {
    if (!requireCatalog() || importTask?.running) return;
    await startIncrementalImport({ fullCatalog: true });
  }

  async function runEnrichment() {
    if (importTask?.running || activeJobs.some((job) => job.jobType === "enrichment" && job.running)) return;
    const task = await api.startEnrichment();
    bridgeRef.current.pokeJobs(task?.jobId ? { jobId: task.jobId, jobType: "enrichment" } : undefined);
  }

  async function runPreviewGeneration(kind = "preview") {
    if (importTask?.running || activeJobs.some((job) => job.jobType === "preview" && job.running)) return;
    const task = await api.startPreviewGeneration(kind);
    bridgeRef.current.pokeJobs(task?.jobId ? { jobId: task.jobId, jobType: "preview", kind } : undefined);
  }

  // Show what an import has added while it runs. The importer commits each
  // photo as it indexes it, but the grid used to reload only when the whole
  // job ended: on a drive, hours of an empty library while the dock counted
  // thousands of indexed files (#130). A light refresh every few seconds,
  // keeping the scroll position; skipped while the window is hidden or the
  // previous one is still loading. The counts are asked first, and the grid
  // only when they say something came in since the last time: an import
  // spends long stretches bringing in nothing (files it already has, its
  // later phases), and the grid answer grows with how far the grid is
  // scrolled (docs/review/2026-12-05-前后台资源争用梳理.md, B6). So the grid
  // asks for whole rows around the cards on screen, the order by ID and
  // only new rows separately (compact when the gallery has its index).
  const liveImportRefreshRef = useRef(false);
  const liveImportCountRef = useRef(null);
  const refreshDuringImport = useEffectEvent(async () => {
    if (liveImportRefreshRef.current || document.hidden) return;
    liveImportRefreshRef.current = true;
    const bridge = bridgeRef.current;
    try {
      const summary = await Promise.resolve(api.getSummary()).catch(() => null);
      if (summary) bridge.setSummary(summary);
      const count = summary?.browse_assets ?? null;
      if (count !== null && count === liveImportCountRef.current) return;
      liveImportCountRef.current = count;
      await bridge.refreshDuringImport();
    } finally {
      liveImportRefreshRef.current = false;
    }
  });
  useEffect(() => {
    if (!importTask?.running) return undefined;
    liveImportCountRef.current = null;
    const timer = setInterval(() => void refreshDuringImport(), LIVE_IMPORT_REFRESH_MS);
    return () => clearInterval(timer);
  }, [importTask?.running, importTask?.jobId]);

  // Re-import reminder: when an import finishes, tell the user how many of the
  // selected files were already in the catalog (re-importing the same folder).
  const lastImportToastRef = useRef(null);
  useEffect(() => {
    if (!lastFinishedJob || lastFinishedJob.jobType !== "import") return;
    if (lastFinishedJob.status === "cancelled") return;
    if (lastImportToastRef.current === lastFinishedJob.jobId) return;
    lastImportToastRef.current = lastFinishedJob.jobId;
    // The resolve phase key varies by mode, so find it by its payload shape.
    const resolve = (lastFinishedJob.phaseResults || []).find(
      (p) => p?.result && typeof p.result.already_in_catalog === "number",
    );
    const already = resolve?.result?.already_in_catalog || 0;
    const added = resolve?.result?.newly_added || 0;
    const { t, pushToast } = bridgeRef.current;
    if (already > 0 && !lastFinishedJob.result?.failed_sources?.length) {
      pushToast?.({
        title: added > 0
          ? t("importMixed", { added, already })
          : t("importAllExisting", { already }),
        message: added > 0
          ? t("importMixedMsg", { count: already })
          : t("importAllExistingMsg"),
        ttl: 6000,
      });
    }
    // Moved originals the import met: their old records were relinked to
    // where they are now (db.maintenance.claim_moved_original), not doubled.
    const claimed = resolve?.result?.claimed_moved || 0;
    if (claimed > 0) {
      pushToast?.({
        title: t("importClaimed", { count: claimed }),
        message: t("importClaimedMsg"),
        ttl: 6000,
      });
    }
    // Files the import walked past because the catalog doesn't take their
    // type (a .docx in the folder, a .psb): said once, with what they were,
    // and a way to the list of what does import. Sidecars (.xmp, .thm) are
    // counted apart and not mentioned (docs/format-support-plan.md §4.4).
    // The web shell has no library settings to open.
    const unsupported = resolve?.result?.skipped_unsupported;
    if (unsupported?.count > 0) {
      pushToast?.(skippedUnsupportedToast(t, unsupported, api.can("libraryManagement") ? [{
        label: t("importSupportedFormats"),
        primary: true,
        onClick: () => window.dispatchEvent(new CustomEvent("afterframe:open-settings", { detail: { tab: "library" } })),
      }] : undefined));
    }
    // Files the folder listed but the import couldn't open (no permission,
    // or a name a network drive lists and won't open): the rest came in, and
    // these are named, so they don't go missing without a word.
    const unreadable = resolve?.result?.unreadable;
    if (unreadable?.count > 0) {
      pushToast?.({
        title: t("importUnreadable", { count: unreadable.count }),
        message: t("importUnreadableMsg", {
          names: describeUnreadableFiles(unreadable, (count) => t("importUnreadableMore", { count })),
        }),
        ttl: 15000,
      });
    }
    // The web shell's own two (src/api/browser/files.js): the RAW, video and
    // audio files the picker was given, which only the desktop app imports (a
    // drop counts its own, in App), and photos this browser couldn't decode,
    // by name.
    const desktopOnly = resolve?.result?.desktop_only || 0;
    if (desktopOnly > 0) pushToast?.({ title: t("webUnsupportedFiles", { count: desktopOnly }), ttl: 6000 });
    const undecodable = resolve?.result?.undecodable;
    if (undecodable?.count > 0) {
      pushToast?.({
        title: t("importUndecodable", { count: undecodable.count }),
        message: t("importUndecodableMsg", {
          count: undecodable.count,
          names: describeUnreadableFiles(undecodable, (count) => t("importUnreadableMore", { count })),
        }),
        ttl: 15000,
      });
    }
    // The first pairs a catalog gets are said once (hooks/rawPairsNotice.js).
    if (resolve?.result?.raw_pairs_made > 0) void maybeNoticeRawPairs({ t, pushToast });
    // One toast per finished import; the bridge (a stable ref) only formats it.
  }, [lastFinishedJob, bridgeRef]);

  return {
    importTask,
    queuedImportNote,
    addImages,
    addImagesFromPaths,
    addSources,
    runImportPipeline,
    runEnrichment,
    runPreviewGeneration,
  };
}
