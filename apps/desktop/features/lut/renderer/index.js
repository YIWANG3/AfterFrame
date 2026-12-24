// What the lut feature gives the renderer (features/index.js reads it by the
// manifest's id). The panel is a lazy chunk, loaded when its page is first
// opened; the hooks are plain imports, as EditorOverlay calls them on every
// render whether or not the page is open.
import { lazy } from "react";

export const Panel = lazy(() => import("./LutPanel.jsx"));
// What the row over the panel has of its own (PanelHeader): from the same chunk, so it
// comes with the panel; the way back beside it is not in it.
export const PanelActions = lazy(() => import("./LutPanel.jsx").then(({ AddLuts }) => ({ default: AddLuts })));
export { useLutTool as useTool } from "./useLutTool";
export { useLutSource } from "./useLutSource";
export { default as SettingsGroup } from "./LutLibraryGroup.jsx";
