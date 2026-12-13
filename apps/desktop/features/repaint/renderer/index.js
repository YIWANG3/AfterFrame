// The editor loads the panel on the first use of AI Repaint.
import { lazy } from "react";
import { Sparkles, Wand2 } from "lucide-react";

export const Panel = lazy(() => import("./AiRepaintPanel.jsx"));
export { useRepaintPreferences } from "./preferences";
export { default as SettingsTab } from "./RepaintSettings.jsx";
export const icon = Sparkles;
export const settingsTabIcon = Wand2;
