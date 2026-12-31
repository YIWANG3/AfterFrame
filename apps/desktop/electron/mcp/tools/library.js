// Library-level tools: collections, importing, housekeeping, RAW pairing.
// Shape and ctx: see tools/index.js.

const fs = require("node:fs");
const path = require("node:path");
const { compactAsset, smartRulesFrom, sweepIfAskingForMissing, withLiveSources } = require("./shared");

const IMPORT_WAIT_MS = 25000;

module.exports = (ctx) => {
  const { deps, commands, port, getCatalogState, startImportTask, formatJobStatus, registerRoots, requireCatalog, rememberPreview } = ctx;

  // Lets media:// load relinked originals from where they are now right away, as a relink
  // in the app does (../../ipc/assets.js). `items`: the sidecar's, new_path on the relinked.
  // One linked to the file it had adds nothing: of a photo another catalog refers to, media://
  // may read the file, not the folder.
  function allowRelinked(items) {
    const moved = (items || []).filter((item) => item?.new_path && item.new_path !== item.old_path);
    for (const dir of new Set(moved.map((item) => path.dirname(item.new_path)))) deps.addAllowedMediaDir(dir);
  }

  return [
    {
      name: "manage_collections",
      effect: "modify",
      description:
        "Collections management. Two kinds: a manual collection holds photos you add to it; a SMART collection is a saved " +
        "filter that fills itself and stays current (e.g. 5-star photos from the last 30 days). " +
        "Manual collections nest: one can sit inside another, any depth (parent_collection_id; smart collections stay top-level). " +
        "Actions: 'list' all collections (each with parent_collection_id, path like 'Trips / Japan / Kyoto', depth, item_count = photos " +
        "added to it directly and subtree_count = photos in it or any collection under it, once each; smart ones include their rules and a live item_count; " +
        "manual ones also carry last_added_at, captured_from / captured_to — the capture-time span of their photos — and cover_preview_paths, " +
        "the previews of the newest four photos); 'create' (name; parent_id to make it inside a manual collection; " +
        "pass rules to make it smart); 'move' (collection_id, parent_id or none for the top level) to put a manual collection inside another; " +
        "'update_rules' (collection_id, rules) to change a smart collection's " +
        "conditions; 'rename' (collection_id, name); 'delete' (collection_id; the collections inside it go with it, the photos stay); 'add_items' / 'remove_items' " +
        "(collection_id, asset_ids; manual collections only); 'move_items' (collection_id to take them out of, target_id to put them in, asset_ids; " +
        "include_descendants to take them out of the collections under collection_id too); 'browse' (collection_id, limit/offset, include_descendants) to list the assets of either kind.",
      inputSchema: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["list", "create", "move", "update_rules", "rename", "delete", "add_items", "remove_items", "move_items", "browse"] },
          rules: {
            type: "object",
            description: "Smart collection conditions, AND-combined. At least one is required. Same names and meanings as " +
              "search_assets (camera, lens, tag, tag_group, extension, country and city take one value or a list meaning any of them; tag_match: 'all' requires every tag, 'by_group' makes same-group tags alternatives): query, status, camera, lens, iso_min/max, aperture_min/max, focal_min/max, shutter_min/max, " +
              "width_min/max and height_min/max (displayed pixels), aspect_ratio (width:height, within 1%), file_size_min/max (bytes), " +
              "date_from, date_to, date_within_days, rating_min, rating_max (0 = unrated), flag (pick | reject | none), orientation, tag, tag_match, tag_group, asset_type, extension, people, person_id, annotated, has_raw (true | false), missing (true | false: original moved or deleted on disk), location_source, country, city, color, color_tolerance, color_share_min, caption_contains, ocr_contains, path_contains, name_contains (text in the file name; a list means any), " +
              "collection_id ('only photos in that collection'; add include_descendants: true for the collections under it too); " +
              "exclude (use dimensions for width and height bounds, file_size for byte bounds, aspect_ratio for ratios; exclude ['collection_id'] = not in that collection); " +
              "any_of (a list of groups of the same conditions, at least one of which must hold: OR).",
          },
          collection_id: { type: "string" },
          parent_id: { type: "string", description: "For create: the manual collection to make it in. For move: the one to move it into; omit or null for the top level" },
          include_descendants: { type: "boolean", description: "For browse (manual collections): the collections under it too, each photo once. For remove_items / move_items: out of the collections under it too" },
          target_id: { type: "string", description: "For move_items: the manual collection the photos go into" },
          name: { type: "string", description: "For create/rename" },
          sort_order: { type: "number", description: "For rename: optional new position in the sidebar" },
          asset_ids: { type: "array", items: { type: "string" }, description: "For add_items/remove_items/move_items" },
          limit: { type: "number", description: "For browse, default 24" },
          offset: { type: "number", description: "For browse" },
        },
        required: ["action"],
      },
      async handler(args) {
        requireCatalog();
        const action = args.action;
        const ids = (args.asset_ids || []).map(String).filter(Boolean);
        const needsId = ["move", "update_rules", "rename", "delete", "add_items", "remove_items", "move_items", "browse"];
        const parentId = args.parent_id ? String(args.parent_id) : null;
        if (needsId.includes(action) && !args.collection_id) throw new Error(`collection_id is required for ${action}.`);
        if (action === "list") {
          return { collections: await commands.listCollections() };
        }
        if (action === "create") {
          if (!args.name) throw new Error("name is required for create.");
          if (args.rules && parentId) throw new Error("A smart collection cannot sit inside another collection.");
          const created = args.rules
            ? await commands.createCollection(String(args.name), "smart", smartRulesFrom(args.rules))
            : await commands.createCollection(String(args.name), "manual", null, parentId);
          deps.broadcastCatalogChanged?.("collections");
          return created;
        }
        if (action === "move") {
          const moved = await commands.moveCollection(String(args.collection_id), parentId);
          deps.broadcastCatalogChanged?.("collections");
          return moved;
        }
        if (action === "update_rules") {
          const updated = await commands.updateCollection(String(args.collection_id), { rules: smartRulesFrom(args.rules) });
          deps.broadcastCatalogChanged?.("collections");
          return updated;
        }
        if (action === "rename") {
          if (!args.name && args.sort_order == null) throw new Error("name and/or sort_order is required for rename.");
          const updated = await commands.updateCollection(String(args.collection_id), {
            name: args.name != null ? String(args.name) : undefined,
            sortOrder: args.sort_order != null ? Number(args.sort_order) : undefined,
          });
          deps.broadcastCatalogChanged?.("collections");
          return updated;
        }
        if (action === "delete") {
          const deleted = await commands.deleteCollection(String(args.collection_id));
          deps.broadcastCatalogChanged?.("collections");
          return deleted;
        }
        if (action === "move_items") {
          if (!ids.length) throw new Error("asset_ids is required for move_items.");
          if (!args.target_id) throw new Error("target_id is required for move_items.");
          const result = await commands.collectionMoveItems(String(args.collection_id), String(args.target_id), ids, { includeDescendants: args.include_descendants === true });
          deps.broadcastCatalogChanged?.("collections");
          return { moved: result?.moved ?? 0, removed: (result?.removed || []).length, added: (result?.added || []).length };
        }
        if (action === "add_items" || action === "remove_items") {
          if (!ids.length) throw new Error(`asset_ids is required for ${action}.`);
          const result = action === "add_items"
            ? await commands.collectionAddItems(String(args.collection_id), ids)
            : await commands.collectionRemoveItems(String(args.collection_id), ids, { includeDescendants: args.include_descendants === true });
          deps.broadcastCatalogChanged?.("collections");
          return result;
        }
        if (action === "browse") {
          // A smart collection has no members to list: browsing it is running its saved filter.
          const smart = (await commands.listCollections()).find((c) => c.collection_id === String(args.collection_id) && c.kind === "smart");
          if (smart && !smart.rules) throw new Error("This smart collection's rules cannot be read by this version of AfterFrame.");
          const page = { limit: args.limit || 24, offset: args.offset || 0 };
          if (smart) await sweepIfAskingForMissing(commands, smart.rules);
          const rows = await withLiveSources(commands, smart
            ? await commands.browseImages({ status: "all", base: smart.rules, ...page })
            : await commands.browseCollection(String(args.collection_id), { ...page, includeDescendants: args.include_descendants === true }));
          for (const row of rows) rememberPreview(row.asset_id, row.preview_path, row.preview_hd_path);
          return { count: rows.length, assets: rows.map((row) => compactAsset(row, port)) };
        }
        throw new Error(`Unknown action: ${action}`);
      },
    },
    {
      name: "import_directory",
      effect: "modify",
      description:
        "Import media into the catalog. `image_dirs` are folders/files of processed images (JPEG, HEIF, TIFF, PSD and the like) and videos; " +
        "`raw_dirs` are folders of RAW camera files. Provide either or both. Starts an import job " +
        `(scan → match → previews) and waits up to ${IMPORT_WAIT_MS / 1000}s; if still running, returns the job_id — ` +
        "poll with get_job_status. While another import runs, this one is queued and starts when that one ends " +
        "(`queued: true`, no job_id yet: list_active_jobs shows it once it starts). " +
        "The job is also visible (and cancellable) in the app's JobDock.",
      inputSchema: {
        type: "object",
        properties: {
          image_dirs: { type: "array", items: { type: "string" }, description: "Absolute paths of processed-image folders or files" },
          raw_dirs: { type: "array", items: { type: "string" }, description: "Absolute paths of RAW source folders or files" },
        },
      },
      async handler(args) {
        const { currentCatalogPath } = getCatalogState();
        if (!currentCatalogPath) throw new Error("No catalog is open in AfterFrame.");
        const imageDirs = (args.image_dirs || []).map((p) => String(p)).filter(Boolean);
        const rawDirs = (args.raw_dirs || []).map((p) => String(p)).filter(Boolean);
        if (!imageDirs.length && !rawDirs.length) {
          throw new Error("Provide image_dirs and/or raw_dirs (absolute paths).");
        }
        for (const target of [...imageDirs, ...rawDirs]) {
          if (!fs.existsSync(target)) throw new Error(`Path does not exist: ${target}`);
        }
        const mode = imageDirs.length && rawDirs.length ? "combined" : imageDirs.length ? "processed_only" : "source_only";
        if (rawDirs.length) await registerRoots("raw", rawDirs);
        if (getCatalogState().currentCatalogPath !== currentCatalogPath) throw new Error("Catalog changed during import.");
        if (imageDirs.length) await registerRoots("image", imageDirs);
        if (getCatalogState().currentCatalogPath !== currentCatalogPath) throw new Error("Catalog changed during import.");
        // With an import already running these dirs are queued behind it
        // (../../pipeline.js) and the status is that import's: say so, and
        // don't poll a stranger's job as if it were this one.
        let status = await startImportTask({ mode, rawDirs, imageDirs });
        if (status.queued) {
          return {
            done: false,
            queued: true,
            job_id: null,
            running_job_id: status.jobId,
            note: `An import is already running (job ${status.jobId}); these folders are queued and import when it ends. `
              + "Poll list_active_jobs (or get_job_status on the running job) to see them start.",
          };
        }
        deps.broadcastCatalogChanged?.("jobs", { jobId: status.jobId, jobType: "import" });
        const deadline = Date.now() + IMPORT_WAIT_MS;
        while (status.running && status.jobId && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 1500));
          status = formatJobStatus(await commands.getJob(status.jobId));
        }
        return {
          done: !status.running,
          job_id: status.jobId,
          status: status.status,
          progress: status.progress,
          phase: status.phaseLabel || status.phase,
          result: status.running ? null : status.result,
          error: status.error,
          note: status.running ? "Import still running — poll get_job_status with this job_id." : undefined,
        };
      },
    },
    {
      name: "maintain_library",
      effect: "modify",
      description:
        "Library housekeeping. Actions: 'verify_assets' — sweep for missing/changed originals (scope all|missing); " +
        "'refresh_from_disk' (asset_ids) — re-read metadata and regenerate previews after files changed on disk; " +
        "'relink' (asset_id, new_path) — point a missing asset at its moved file; " +
        "'relink_from_folder' (dir, asset_ids optional) — look for missing originals by file name under a folder, recursively, and relink those whose content matches (none forced; without asset_ids: every missing asset); " +
        "'scan_new_media' (dirs) — one-shot import sweep of folders; " +
        "'list_folders' — the folders on disk the library's photos are in, as a tree of flat rows {path, name, parent, volume, direct, total, exists} (read-only; exists false = moved or deleted); " +
        "'locate_folder' (old_dir, dir) — a folder that moved on disk: relink every photo under old_dir to the same place under dir, each checked by its content; " +
        "'list_watched_dirs' / 'add_watched_dir' / 'remove_watched_dir' (dir) — the folders the app keeps in sync (auto-sync: new files imported, moved ones keep their records).",
      inputSchema: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["verify_assets", "refresh_from_disk", "relink", "relink_from_folder", "scan_new_media", "list_folders", "locate_folder", "list_watched_dirs", "add_watched_dir", "remove_watched_dir"] },
          scope: { type: "string", enum: ["all", "missing"], description: "For verify_assets, default all" },
          asset_ids: { type: "array", items: { type: "string" }, description: "For refresh_from_disk; optional for relink_from_folder" },
          asset_id: { type: "string", description: "For relink" },
          new_path: { type: "string", description: "For relink" },
          dirs: { type: "array", items: { type: "string" }, description: "For scan_new_media" },
          dir: { type: "string", description: "For add_watched_dir/remove_watched_dir/relink_from_folder/locate_folder (where it is now)" },
          old_dir: { type: "string", description: "For locate_folder: the folder as the library knows it (a list_folders path)" },
        },
        required: ["action"],
      },
      async handler(args) {
        requireCatalog();
        const action = args.action;
        if (action === "verify_assets") {
          const result = await commands.verifyAssets({ scope: args.scope || "all" });
          deps.broadcastCatalogChanged?.("assets");
          return result;
        }
        if (action === "refresh_from_disk") {
          const ids = (args.asset_ids || []).map(String).filter(Boolean);
          if (!ids.length) throw new Error("asset_ids is required for refresh_from_disk.");
          const paths = [];
          for (const id of ids) {
            const detail = await commands.assetDetail({ assetId: id }).catch(() => null);
            if (detail?.image_path) paths.push(detail.image_path);
          }
          if (!paths.length) throw new Error("None of the asset_ids resolved to a file path.");
          const result = await commands.refreshAssets(paths);
          deps.broadcastCatalogChanged?.("assets", { ids });
          return result;
        }
        if (action === "relink") {
          if (!args.asset_id || !args.new_path) throw new Error("asset_id and new_path are required for relink.");
          if (!fs.existsSync(String(args.new_path))) throw new Error(`Path does not exist: ${args.new_path}`);
          const result = await commands.relinkAsset({ assetId: String(args.asset_id), newPath: String(args.new_path) });
          allowRelinked([result]);
          deps.broadcastCatalogChanged?.("assets", { ids: [String(args.asset_id)] });
          return result;
        }
        if (action === "relink_from_folder") {
          if (!args.dir) throw new Error("dir is required for relink_from_folder.");
          if (!fs.existsSync(String(args.dir))) throw new Error(`Path does not exist: ${args.dir}`);
          const assetIds = (args.asset_ids || []).map(String).filter(Boolean);
          const result = await commands.relinkFromFolder({ folder: String(args.dir), assetIds });
          allowRelinked(result?.items);
          const ids = (result?.items || []).filter((item) => item.status === "relinked").map((item) => item.asset_id);
          deps.broadcastCatalogChanged?.("assets", { ids });
          return result;
        }
        if (action === "list_folders") {
          return commands.listFolders();
        }
        if (action === "locate_folder") {
          if (!args.old_dir || !args.dir) throw new Error("old_dir and dir are required for locate_folder.");
          if (!fs.existsSync(String(args.dir))) throw new Error(`Path does not exist: ${args.dir}`);
          const result = await commands.locateFolder({ old: String(args.old_dir), folder: String(args.dir) });
          allowRelinked(result?.items);
          const ids = (result?.items || []).filter((item) => item.status === "relinked").map((item) => item.asset_id);
          deps.broadcastCatalogChanged?.("assets", { ids });
          return result;
        }
        if (action === "scan_new_media") {
          const dirs = (args.dirs || []).map(String).filter(Boolean);
          if (!dirs.length) throw new Error("dirs is required for scan_new_media.");
          for (const dir of dirs) {
            if (!fs.existsSync(dir)) throw new Error(`Path does not exist: ${dir}`);
          }
          const result = await commands.scanNewMedia(dirs);
          deps.broadcastCatalogChanged?.("assets");
          return result;
        }
        if (action === "list_watched_dirs") {
          if (!deps.watcher) throw new Error("Watcher bridge unavailable.");
          return { dirs: deps.watcher.watchedDirs() };
        }
        if (action === "add_watched_dir" || action === "remove_watched_dir") {
          if (!deps.watcher) throw new Error("Watcher bridge unavailable.");
          if (!args.dir) throw new Error(`dir is required for ${action}.`);
          const dirs = action === "add_watched_dir"
            ? await deps.watcher.addWatchedDir(String(args.dir))
            : await deps.watcher.removeWatchedDir(String(args.dir));
          return { dirs };
        }
        throw new Error(`Unknown action: ${action}`);
      },
    },
    {
      name: "raw_pairing",
      effect: "modify",
      description:
        "RAW sources (the folders photos are matched to RAW files from) and which RAW each photo is linked to. " +
        "Nothing here touches a file. Actions: 'list_pending' — processed images whose RAW match is ambiguous " +
        "(each with candidate RAW assets); 'confirm_match' (image_path, raw_asset_id) — confirm which RAW " +
        "belongs to an image; 'reject_match' (image_path, raw_asset_id) — that RAW is not the image's: it is " +
        "never offered for it again, and the image moves on to its next candidate worth confirming, or to none; " +
        "'unlink' (asset_ids, or collection_id for everything in a collection and the ones inside it) — these " +
        "photos did not come from the RAW they are linked to: each is left without one and never linked to that " +
        "RAW again, though another can still match (dry_run: true only counts; returns a batch); 'undo_unlink' " +
        "(batch) — put an unlink back; 'rematch' (asset_ids) — match photos without a RAW again from scratch, " +
        "ruled-out RAWs included; 'list_sources' — each source folder with its RAWs, the photos linked to them, " +
        "and how many would be unlinked if it were removed; 'remove_source' (path) — stop matching from a source: " +
        "its photos are unlinked, then matched among the sources left. Ask the user before unlinking a collection " +
        "or removing a source. To add a source, use import_directory with raw_dirs.",
      inputSchema: {
        type: "object",
        properties: {
          action: {
            type: "string",
            enum: ["list_pending", "confirm_match", "reject_match", "unlink", "undo_unlink", "rematch", "list_sources", "remove_source"],
          },
          image_path: { type: "string", description: "For confirm_match and reject_match" },
          raw_asset_id: { type: "string", description: "For confirm_match and reject_match" },
          asset_ids: { type: "array", items: { type: "string" }, description: "For unlink and rematch" },
          collection_id: { type: "string", description: "For unlink: instead of asset_ids" },
          dry_run: { type: "boolean", description: "For unlink: only count the photos that have a RAW" },
          batch: { type: "string", description: "For undo_unlink: what unlink returned" },
          path: { type: "string", description: "For remove_source: a path list_sources returned" },
        },
        required: ["action"],
      },
      async handler(args) {
        requireCatalog();
        if (args.action === "list_pending") {
          const pending = await commands.listPending();
          return { count: pending.length, pending };
        }
        if (args.action === "confirm_match") {
          if (!args.image_path || !args.raw_asset_id) throw new Error("image_path and raw_asset_id are required.");
          const result = await commands.confirmMatch({ imagePath: String(args.image_path), rawAssetId: String(args.raw_asset_id) });
          deps.broadcastCatalogChanged?.("assets");
          return result;
        }
        if (args.action === "reject_match") {
          if (!args.image_path || !args.raw_asset_id) throw new Error("image_path and raw_asset_id are required.");
          const result = await commands.rejectMatch({ imagePath: String(args.image_path), rawAssetId: String(args.raw_asset_id) });
          deps.broadcastCatalogChanged?.("assets");
          return result;
        }
        if (args.action === "unlink") {
          if (!args.asset_ids?.length === !args.collection_id) throw new Error("Give asset_ids or collection_id, one of the two.");
          const result = await commands.unlinkRaws({ assetIds: args.asset_ids, collectionId: args.collection_id, dryRun: !!args.dry_run });
          if (result?.unlinked) deps.broadcastCatalogChanged?.("assets");
          return result;
        }
        if (args.action === "undo_unlink") {
          if (!args.batch) throw new Error("batch is required.");
          const result = await commands.undoUnlinkRaws(args.batch);
          deps.broadcastCatalogChanged?.("assets");
          return result;
        }
        if (args.action === "rematch") {
          if (!args.asset_ids?.length) throw new Error("asset_ids is required.");
          const result = await commands.rematchRaws(args.asset_ids);
          deps.broadcastCatalogChanged?.("assets");
          return result;
        }
        if (args.action === "list_sources") return { sources: await commands.rawSources() };
        if (args.action === "remove_source") {
          if (!args.path) throw new Error("path is required.");
          const result = await commands.removeRawSource(args.path);
          if (result?.busy) throw new Error("An import is running, or RAW metadata is still being read. Try again when it is done.");
          deps.broadcastCatalogChanged?.("assets");
          return result;
        }
        throw new Error(`Unknown action: ${args.action}`);
      },
    },
  ];
};
