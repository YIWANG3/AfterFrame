// What the sticker feature gives the renderer (features/index.js reads it by
// the manifest's id). The tool panel is a lazy chunk, loaded when the tool is
// first opened; the hooks, the canvas overlay and the library view are plain
// imports, as EditorOverlay and App call the hooks on every render.
import { lazy } from "react";
import { Cannabis } from "lucide-react";
import api from "../../../src/api";
import { localFileUrl } from "../../../src/utils/format";

// The editor tool (manifest `editorTool`).
export const Panel = lazy(() => import("./StickerPanel.jsx"));
export { useStickerTool as useTool } from "./useStickerTool";
// What the panel's onPlace is given, as the node of a layer.
export { cutoutNode } from "./cutoutLayer";
export { default as Overlay } from "./StickerRegionOverlay.jsx";
export const icon = Cannabis;

// The Stickers library view (manifest `sidebarView`).
export { View, Inspector, useView } from "./StickerView.jsx";
export const sidebarIcon = Cannabis;

// Stickers as layers (manifest `layerSource`): the page of the editor's right card they are
// put on the photo from, a lazy chunk as the tool's panel is; and for the Text tool's "add
// sticker" picker the library's entries, a thumbnail URL for one, and its button's icon.
export const layerSource = {
  Page: lazy(() => import("./StickersPage.jsx")),
  icon: Cannabis,
  list: () => api.stickerList(),
  thumbUrl: (sticker) => localFileUrl(sticker.thumbPath || sticker.path),
};
