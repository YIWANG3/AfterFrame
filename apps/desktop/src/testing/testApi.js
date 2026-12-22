// window.__afterframeTest, what the e2e specs and scripts/bench-editor drive the app with:
// App's methods, and the editor's while it is open (editorTestApi.js). This file's chunk is
// loaded with the launchers' flag only (testHooks.js, loadTestApi.js). The map's back door
// is another, window.__afterframeMapTest (PhotoMap.jsx).

import api from "../api";
import i18n from "../i18n";
import { fileName } from "../utils/format";
import { createEditorTestApi } from "../components/editor/editorTestApi";
import { installTestHooks } from "../testHooks";
import { createTestHooks } from "./createTestHooks";

// App opens and closes the editor, with an arbitrary file or a catalog's item.
const appMethods = ({ editorItem, setEditorItem, setEditorSourceId, workspaceRef, openEditor }, hooks) => ({
  // With options as the app's own actions open it (App.jsx openEditor), { from: "original" }
  // or { from: "file" } what the Inspector's two buttons do: resolves to what it did.
  openEditor(pathOrItem, options) {
    if (options) return openEditor(pathOrItem, options);
    const item = typeof pathOrItem === "string"
      ? { image_path: pathOrItem, stem: fileName(pathOrItem) }
      : pathOrItem;
    setEditorSourceId(workspaceRef.current.activeCollectionId || null);
    setEditorItem(item);
    return undefined;
  },
  closeEditor() { setEditorItem(null); },
  getEditorOpen() { return !!editorItem; },
  refresh() { return workspaceRef.current.refreshAll(); },
  async setLocale(lng) { await i18n.changeLanguage(lng); await api.setLocale(lng); },
  // Set before the editor opens, for its next load or save: the photo taken for one
  // the full decode fails on, and the canvas's limit lowered (R2's question 4).
  failNextDecode: hooks.failNextDecode,
  setCanvasAreaLimit: hooks.setCanvasAreaLimit,
  // The area a text's or a sticker's picture is held to, until set back with null.
  setLayerCanvasLimit: hooks.setLayerCanvasLimit,
});

/** Makes the hooks and puts them where the product asks for them. */
export function installTestApi() {
  const hooks = createTestHooks();
  // Merged, never replaced: App and the editor each put theirs there, in either order.
  const page = () => (window.__afterframeTest ??= {});
  let latest = null;
  const editor = createEditorTestApi(() => latest(), hooks);
  installTestHooks({
    ...hooks,
    /** App's: its methods, of its latest editorItem. */
    installApp(handles) {
      Object.assign(page(), appMethods(handles, hooks));
    },
    /** The editor's as it opens: its methods, until what this gives back is called.
     *  `bag`: () → the handles of its latest render. */
    installEditor(bag) {
      latest = bag;
      Object.assign(page(), editor);
      return () => {
        for (const name of Object.keys(editor)) delete page()[name];
        hooks.setDepthEngine(false);
      };
    },
  });
}
