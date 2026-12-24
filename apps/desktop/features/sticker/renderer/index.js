// What the sticker feature gives the renderer (features/index.js reads it by
// the manifest's id). The two pages of the editor's right card are lazy chunks,
// loaded when each is first opened; the hooks, the canvas overlay and the library
// view are plain imports, as EditorOverlay and App call the hooks on every render.
import { lazy } from "react";
import { Cannabis } from "lucide-react";

// Cut Out Subject, a page of the photo's (manifest `editorTool`).
export const Panel = lazy(() => import("./StickerPanel.jsx"));
export { useStickerTool as useTool } from "./useStickerTool";
// What the panel's onPlace is given, as the node of a layer.
export { cutoutNode } from "./cutoutLayer";
export { default as Overlay } from "./StickerRegionOverlay.jsx";

// The Stickers library view (manifest `sidebarView`).
export { View, Inspector, useView } from "./StickerView.jsx";
export const sidebarIcon = Cannabis;

// Stickers as layers (manifest `layerSource`): the page they are put on the photo from.
export const layerSource = { Page: lazy(() => import("./StickersPage.jsx")) };
