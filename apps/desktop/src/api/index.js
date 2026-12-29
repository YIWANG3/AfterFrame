// Flat facade over the bridge. The request/response methods are generated
// from shared/ipcChannels.mjs — declare a new one there and it exists here,
// in preload.js and in the two tests that keep the three aligned. Only the
// subscriptions, sync values and the one argument-reshaping method are
// written out below.

import i18n from "i18next";
import { invoke, bridge } from "./client";
import { spaceMessage } from "./spaceError";
import { IPC_METHOD_NAMES } from "../../shared/ipcChannels.mjs";

const api = {
  get isPackaged() { return bridge().isPackaged; },
  // Started with the e2e launchers' flag: the test api is loaded (src/testHooks.js).
  get testApi() { return bridge().testApi === true; },
  // Desktop only ("darwin" | "win32" | "linux"); undefined in the web build.
  get platform() { return bridge().platform; },
  // Capability check — facade methods always exist, so guards that previously
  // tested `window.mediaWorkspace?.method` must ask the bridge instead.
  has: (method) => typeof bridge()[method] === "function",
  // The features a bridge lacks, declared false (shared/capabilities.mjs has
  // the list), plus `web: true` in the browser build.
  get capabilities() { return bridge().capabilities || {}; },
  // Feature gate for UI: off only when the bridge EXPLICITLY declares the
  // flag false; undeclared means available.
  can: (flag) => !flag || bridge().capabilities?.[flag] !== false,

  // ── hand-written: not plain invokes ──
  deleteImageAssetsFromDisk: (...args) => invoke("deleteImageAssetsFromDisk", ...args),
  getPathForFile: (...args) => invoke("getPathForFile", ...args),
  getMediaServerPort: (...args) => invoke("getMediaServerPort", ...args),
  onFullscreen: (...args) => invoke("onFullscreen", ...args),
  onTrackpad: (...args) => invoke("onTrackpad", ...args),
  onUiScale: (...args) => invoke("onUiScale", ...args),
  onUpdateChanged: (...args) => invoke("onUpdateChanged", ...args),
  onExternalImport: (...args) => invoke("onExternalImport", ...args),
  onAgentRevealAssets: (...args) => invoke("onAgentRevealAssets", ...args),
  sendAgentRevealResult: (...args) => invoke("sendAgentRevealResult", ...args),
  reportSelection: (...args) => invoke("reportSelection", ...args),
  onCatalogChanged: (...args) => invoke("onCatalogChanged", ...args),
  onAgentRender: (...args) => invoke("onAgentRender", ...args),
  sendAgentRenderResult: (...args) => invoke("sendAgentRenderResult", ...args),
  onMenuAction: (...args) => invoke("onMenuAction", ...args),
  onWatchedImport: (...args) => invoke("onWatchedImport", ...args),
  onWatchedPresent: (...args) => invoke("onWatchedPresent", ...args),
  onWatchedDirsAvailable: (...args) => invoke("onWatchedDirsAvailable", ...args),
  onTransferProgress: (...args) => invoke("onTransferProgress", ...args),
  getInitialLocale: (...args) => invoke("getInitialLocale", ...args),
  onNativeMap: (...args) => invoke("onNativeMap", ...args),
};

const writes = new Set(["inspectPhotoExport", "previewPhotoExport", "exportPhotoCopy", "planCollectionExport", "exportCollectionItem", "savePickList", "saveImage", "processAndSave", "processAndSavePanels", "holdOriginal", "overwriteOriginal", "prepareEditRecipe", "computeDepth", "rawEditSource", "transferFiles", "semanticAction", "petModelAction"]);
for (const method of IPC_METHOD_NAMES) {
  api[method] = (...args) => {
    const result = invoke(method, ...args);
    if (!writes.has(method) || !result?.catch) return result;
    return result.catch((error) => {
      const message = spaceMessage(error, (key) => i18n.t(key));
      if (!message) throw error;
      throw Object.assign(new Error(message, { cause: error }), { spaceError: true });
    });
  };
}

export default api;
