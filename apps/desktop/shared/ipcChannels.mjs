// The desktop bridge's request/response methods, one row each:
//   [method, channel, arity]
// method   the name components call on `api` (src/api/index.js) and the
//          name preload.js exposes on window.mediaWorkspace
// channel  the ipcMain.handle(...) channel that answers it
// arity    how many arguments are forwarded — the old hand-written preload
//          closures had fixed parameter lists, so anything past them was
//          dropped; keep that so a stray extra argument (a DOM event, say)
//          cannot reach structured clone and throw
//
// This is the single place a bridge method is declared. preload.js turns each
// row into a binding at startup (it is sandboxed, so main serves the table
// over app:ipc-methods rather than preload requiring this file), the facade
// generates its entries from it, and two tests hold the rest in line:
//   src/api/apiSurface.test.js     facade / preload / web bridge parity
//   electron/ipcChannels.test.js   every channel here has exactly one handler
// Methods that are not a plain invoke (event subscriptions, sendSync values,
// the one that reshapes its arguments) stay hand-written in preload.js and
// src/api/index.js.
//
// Web build: src/api/browser/bridge.js implements a subset of these names in
// the browser; the parity test only asks that it names nothing else.
//
// The table is the host's rows (CORE_IPC_METHODS) followed by the rows each
// feature module declares in its manifest (features/<id>/manifest.mjs
// `contributes.ipc`, answered by the feature's own electron entry). The
// manifests are pure data, so shared/ may import them.

import manifests from "../features/manifests.mjs";

export const CORE_IPC_METHODS = [
  // ── workspace / catalog ──
  ["getInfo", "workspace:info", 0],
  ["getSummary", "workspace:summary", 0],
  ["getCatalogRoots", "workspace:roots", 0],
  ["registerRoots", "workspace:register-roots", 3],
  ["switchCatalog", "workspace:switch-catalog", 1],
  // ── browse & assets ──
  ["browseImages", "workspace:browse", 1],
  ["checkSources", "workspace:check-sources", 1],
  ["locateImageAsset", "workspace:locate-image-asset", 1],
  ["findByKeywords", "workspace:find-by-keywords", 1],
  ["browseMapPoints", "workspace:browse-map-points", 1],
  ["yearThumbnails", "workspace:year-thumbnails", 1],
  ["resolveAiLocations", "workspace:resolve-ai-locations", 0],
  ["discoverCollections", "workspace:discover-collections", 0],
  ["catalogStats", "workspace:catalog-stats", 1],
  ["getAssetLocation", "workspace:get-asset-location", 1],
  ["clearAiLocation", "workspace:clear-ai-location", 1],
  ["getFacetValues", "workspace:facet-values", 1],
  ["searchFacet", "workspace:search-facet", 1],
  ["getAssetDetail", "workspace:detail", 1],
  ["getAssetDetailById", "workspace:detail-by-id", 1],
  ["ensureHdPreviews", "workspace:ensure-hd-previews", 1],
  ["ensurePreviews", "workspace:ensure-previews", 1],
  ["rawEditSource", "workspace:raw-edit-source", 1],
  ["renditionInfo", "workspace:rendition-info", 1],
  ["refreshAssets", "workspace:refresh-assets", 1],
  ["detectEditors", "app:detect-editors", 0],
  ["addEditor", "app:add-editor", 0],
  ["setEditorVisible", "app:set-editor-visible", 2],
  ["setDefaultEditor", "app:set-default-editor", 1],
  ["openInEditor", "app:open-in-editor", 2],
  ["getWatchedDirs", "app:get-watched-dirs", 0],
  ["addWatchedDir", "app:add-watched-dir", 1],
  ["removeWatchedDir", "app:remove-watched-dir", 1],
  ["statDirs", "app:stat-dirs", 1],
  ["dirsWithSubfolders", "app:dirs-with-subfolders", 1],
  ["verifyAssets", "workspace:verify-assets", 1],
  ["relinkAsset", "workspace:relink-asset", 1],
  // Same-shot RAW+JPG pairs (docs/raw-jpg-pairing-plan.md).
  ["rawPairsStatus", "workspace:raw-pairs-status", 0],
  ["setRawPairsMode", "workspace:set-raw-pairs-mode", 1],
  ["noticeRawPairs", "workspace:notice-raw-pairs", 0],
  // A RAW source matching left to confirm: the Inspector's Confirm / Not this one.
  ["confirmRawSource", "workspace:confirm-raw-source", 2],
  ["rejectRawSource", "workspace:reject-raw-source", 2],
  ["relinkFromFolder", "workspace:relink-from-folder", 1],
  // Folders on disk, a read-only mirror (docs/collections-and-folders-design.md §5).
  ["listFolders", "workspace:list-folders", 0],
  ["locateFolder", "workspace:locate-folder", 1],
  // Copy Files To… / Move Files To… on a collection or a selection (electron/fileTransfer.js).
  ["transferFiles", "workspace:transfer-files", 1],
  ["setLocale", "app:set-locale", 1],
  // Interface scale: the window's page zoom (electron/uiScale.js).
  ["getUiScale", "app:get-ui-scale", 0],
  ["setUiScale", "app:set-ui-scale", 1],
  // Windows title strip (WindowTitleBar.jsx); answer false on macOS.
  ["popupAppMenu", "window:popup-app-menu", 2],
  ["setTitleBarTheme", "window:set-titlebar-theme", 1],
  ["exportSettings", "settings:export", 1],
  ["inspectSettingsImport", "settings:import-inspect", 0],
  ["applySettingsImport", "settings:import-apply", 1],
  ["cancelSettingsImport", "settings:import-cancel", 0],
  // (targetPath, bytes, metadataPath, { quality }): the quality a file the main process
  // encodes is written at (a WebP, a PNG for a JPEG).
  ["saveImage", "workspace:save-image", 4],
  ["processAndSave", "workspace:process-and-save", 1],
  ["processAndSavePanels", "workspace:process-and-save-panels", 1],
  ["exportSetTargets", "workspace:export-set-targets", 1],
  ["isSameFile", "workspace:is-same-file", 2],
  ["fileVersion", "workspace:file-version", 1],
  ["holdOriginal", "workspace:hold-original", 2],
  ["releaseOriginal", "workspace:release-original", 1],
  ["overwriteOriginal", "workspace:overwrite-original", 2],
  ["quickRegister", "workspace:quick-register", 3],
  ["scanNewMedia", "workspace:scan-new-media", 1],
  ["getFrameLogos", "app:frame-logos", 0],
  ["getWatermarkProfile", "app:watermark-profile", 0],
  ["saveWatermarkProfile", "app:save-watermark-profile", 1],
  ["listFrameTemplates", "app:frame-templates", 0],
  ["saveFrameTemplates", "app:save-frame-templates", 1],
  ["listPersonalLogos", "app:personal-logos", 0],
  ["importPersonalLogo", "app:import-personal-logo", 1],
  ["renamePersonalLogo", "app:rename-personal-logo", 2],
  ["deletePersonalLogo", "app:delete-personal-logo", 1],
  ["setBrandLogo", "app:set-brand-logo", 2],
  ["setCameraName", "app:set-camera-name", 2],
  ["listCameraMakes", "workspace:camera-makes", 0],
  ["deleteImageAssets", "workspace:delete-image-assets", 1],
  ["setAssetRating", "workspace:set-asset-rating", 2],
  ["setAssetFlag", "workspace:set-asset-flag", 2],
  ["setAssetDescription", "workspace:set-asset-description", 2],
  ["listSystemFonts", "workspace:list-system-fonts", 0],
  ["startNativeDrag", "workspace:native-drag", 1],
  // ── collections ──
  ["reorderCollections", "workspace:reorder-collections", 2],
  ["listCollections", "workspace:list-collections", 0],
  ["createCollection", "workspace:create-collection", 4],
  ["moveCollection", "workspace:move-collection", 2],
  ["updateCollection", "workspace:update-collection", 2],
  ["deleteCollection", "workspace:delete-collection", 1],
  ["collectionAddItems", "workspace:collection-add-items", 2],
  ["collectionRemoveItems", "workspace:collection-remove-items", 3],
  ["collectionMoveItems", "workspace:collection-move-items", 4],
  ["collectionUndoMove", "workspace:collection-undo-move", 2],
  ["collectionAddPaths", "workspace:collection-add-paths", 3],
  ["collectionContents", "workspace:collection-contents", 1],
  ["browseCollection", "workspace:browse-collection", 2],
  // ── jobs ──
  ["getImportStatus", "workspace:import-status", 1],
  ["startImport", "workspace:import-start", 1],
  ["getEnrichmentStatus", "workspace:enrichment-status", 0],
  ["startEnrichment", "workspace:enrich-start", 0],
  ["getPreviewStatus", "workspace:preview-status", 0],
  ["startPreviewGeneration", "workspace:preview-start", 1],
  ["getColorsStatus", "workspace:colors-status", 0],
  ["startColorAnalysis", "workspace:colors-start", 1],
  ["getVisualStatus", "workspace:visual-status", 0],
  ["startVisualAnalysis", "workspace:visual-start", 1],
  ["findSimilar", "workspace:find-similar", 1],
  ["listLookalikes", "workspace:list-lookalikes", 1],
  ["getOrientationStatus", "workspace:orientation-status", 0],
  ["startOrientationScan", "workspace:orientation-start", 0],
  ["getWatchedScanStatus", "workspace:watched-scan-status", 0],
  ["startWatchedScan", "workspace:watched-scan-start", 1],
  ["getVerifyStatus", "workspace:verify-status", 0],
  ["startVerify", "workspace:verify-start", 1],
  ["getActiveJobs", "workspace:active-jobs", 0],
  ["cancelJob", "workspace:cancel-job", 1],
  ["pauseJob", "workspace:pause-job", 1],
  ["resumeJob", "workspace:resume-job", 1],
  // ── annotation ──
  ["getAnnotationSettings", "workspace:get-annotation-settings", 0],
  ["saveAnnotationSettings", "workspace:save-annotation-settings", 1],
  ["getAnnotationKey", "workspace:get-annotation-key", 1],
  ["setAnnotationKey", "workspace:set-annotation-key", 2],
  ["deleteAnnotationKey", "workspace:delete-annotation-key", 1],
  // The ChatGPT account annotation can run on (electron/chatgptAccount.js)
  ["getChatgptStatus", "workspace:chatgpt-status", 0],
  ["signInChatgpt", "workspace:chatgpt-sign-in", 0],
  ["cancelChatgptSignIn", "workspace:chatgpt-cancel-sign-in", 0],
  ["signOutChatgpt", "workspace:chatgpt-sign-out", 0],
  ["annotateAsset", "workspace:annotate-asset", 1],
  ["startAnnotationJob", "workspace:annotation-start", 1],
  ["getAnnotationJobStatus", "workspace:annotation-status", 0],
  ["countAnnotationTargets", "workspace:annotation-count", 1],
  ["getAnnotation", "workspace:get-annotation", 1],
  ["addAssetTag", "workspace:add-asset-tag", 3],
  ["addAssetTags", "workspace:add-asset-tags", 3],
  ["getAssetTags", "workspace:get-asset-tags", 1],
  ["removeAssetTag", "workspace:remove-asset-tag", 2],
  ["removeAssetTags", "workspace:remove-asset-tags", 2],
  ["listSelectionTags", "workspace:list-selection-tags", 1],
  // ── tags as entities (db/tags.py): groups, aliases, pins ──
  ["listTags", "workspace:list-tags", 1],
  ["listTagGroups", "workspace:list-tag-groups", 0],
  ["manageTagGroups", "workspace:manage-tag-groups", 1],
  ["setTagGroup", "workspace:set-tag-group", 2],
  ["renameTag", "workspace:rename-tag", 2],
  ["mergeTags", "workspace:merge-tags", 2],
  ["deleteTag", "workspace:delete-tag", 1],
  ["pinTag", "workspace:pin-tag", 2],
  ["regroupTags", "workspace:regroup-tags", 0],
  ["testAnnotationConnection", "workspace:test-annotation-connection", 1],
  ["listAnnotationModels", "workspace:list-annotation-models", 1],
  // ── AI providers (electron/ipc/ai.js: credentials, preferences, models —
  //    the text tool and the repaint feature share them) + text image ──
  ["getAiProviderToken", "workspace:get-ai-provider-token", 1],
  ["setAiProviderToken", "workspace:set-ai-provider-token", 2],
  ["deleteAiProviderToken", "workspace:delete-ai-provider-token", 1],
  ["getAiPreferences", "workspace:get-ai-preferences", 0],
  ["updateAiPreferences", "workspace:update-ai-preferences", 1],
  ["getTextImageStatus", "workspace:text-image-status", 0],
  ["startTextImage", "workspace:text-image-start", 1],
  ["pickHandwritingRef", "workspace:pick-handwriting-ref", 0],
  ["getHandwritingPresetRef", "workspace:handwriting-preset-ref", 1],
  ["listAiModels", "workspace:list-ai-models", 2],
  // ── depth / people / misc (stickers are the sticker feature's rows) ──
  ["computeDepth", "workspace:compute-depth", 1],
  ["getDepthModel", "workspace:get-depth-model", 0],
  ["pickDepthModel", "workspace:pick-depth-model", 0],
  ["resetDepthModel", "workspace:reset-depth-model", 0],
  ["getPeopleSettings", "workspace:get-people-settings", 0],
  ["setPeopleAutoIndexOnImport", "workspace:set-people-auto-index", 1],
  ["pickPeopleModel", "workspace:pick-people-model", 0],
  ["setActivePeopleModel", "workspace:set-active-people-model", 1],
  ["removePeopleModel", "workspace:remove-people-model", 1],
  ["setPetsEnabled", "workspace:set-pets-enabled", 1],
  ["pickPetModel", "workspace:pick-pet-model", 0],
  ["setActivePetModel", "workspace:set-active-pet-model", 1],
  ["removePetModel", "workspace:remove-pet-model", 1],
  ["startPeopleIndex", "workspace:people-index-start", 1],
  ["getPeopleIndexStatus", "workspace:people-index-status", 0],
  ["listPeopleGroups", "workspace:list-people-groups", 1],
  ["peopleGroupDetail", "workspace:people-group-detail", 1],
  ["similarPeopleGroups", "workspace:similar-people-groups", 1],
  ["renamePeopleGroup", "workspace:rename-people-group", 1],
  ["setPeopleGroupCover", "workspace:set-people-group-cover", 1],
  ["setPeopleGroupState", "workspace:set-people-group-state", 1],
  ["setPeopleGroupsState", "workspace:set-people-groups-state", 1],
  ["mergePeopleGroups", "workspace:merge-people-groups", 1],
  ["removeFaceFromPerson", "workspace:remove-face-from-person", 1],
  ["assignFaceToPerson", "workspace:assign-face-to-person", 1],
  // ── files & external ──
  ["pickDirectories", "workspace:pick-directories", 2],
  ["createCatalog", "workspace:create-catalog", 0],
  ["pickCatalog", "workspace:pick-catalog", 0],
  ["openSampleCatalog", "workspace:open-sample-catalog", 0],
  ["resetSampleCatalog", "workspace:reset-sample-catalog", 0],
  ["revealPath", "workspace:reveal", 1],
  ["revealPaths", "workspace:reveal-paths", 1],
  ["copyText", "app:copy-text", 1],
  ["copyFiles", "app:copy-files", 1],
  ["getDevStaleness", "app:dev-staleness", 0],
  ["relaunchApp", "app:relaunch", 0],
  ["getMcpStatus", "app:mcp-status", 0],
  // Settings → Integrations one-click agent setup (electron/ipc/agentClients.js).
  ["getAgentClients", "app:agent-clients", 0],
  ["setAgentClient", "app:agent-client-set", 2],
  // In-app updates (electron/updater.js); changes arrive on onUpdateChanged.
  ["getUpdateState", "app:update-state", 0],
  ["checkForUpdates", "app:update-check", 0],
  ["downloadUpdate", "app:update-download", 0],
  ["installUpdate", "app:update-install", 0],
  ["setUpdateAutoCheck", "app:update-auto-check", 1],
  ["videoProxy", "app:video-proxy", 1],
  ["nativeVideoOpen", "app:native-video-open", 1],
  ["nativeVideoState", "app:native-video-state", 1],
  ["nativeVideoCommand", "app:native-video-command", 3],
  ["nativeVideoClose", "app:native-video-close", 1],
  ["largeImageOpen", "app:large-image-open", 1],
  ["largeImageCancel", "app:large-image-cancel", 1],
  ["toggleVideoFullscreen", "app:video-fullscreen", 0],
  ["restoreVideoFullscreen", "app:video-fullscreen-restore", 0],
  ["videoKeyframes", "app:video-keyframes", 2],
  ["openCacheDir", "app:open-cache-dir", 1],
  ["getPreviewSettings", "app:get-preview-settings", 0],
  ["getShortcuts", "app:get-shortcuts", 0],
  ["saveShortcuts", "app:save-shortcuts", 1],
  ["setMenuAccelerators", "app:set-menu-accelerators", 1],
  ["savePreviewSettings", "app:save-preview-settings", 1],
  ["openExternal", "workspace:open-external", 1],
  ["setTheme", "workspace:set-theme", 1],
  ["pickSavePath", "workspace:pick-save-path", 1],
  ["pickDirectory", "workspace:pick-directory", 1],
  ["prepareExportDirectory", "workspace:prepare-export-directory", 2],
];

export const IPC_METHODS = [...CORE_IPC_METHODS, ...manifests.flatMap((manifest) => manifest.contributes?.ipc ?? [])];

export const IPC_METHOD_NAMES = IPC_METHODS.map(([method]) => method);
