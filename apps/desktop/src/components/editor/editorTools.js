// The editor's tools, in rail order. ToolRail renders this table; nothing
// else decides which buttons the rail shows or where. The rows come from two
// places — the tools still in the editor core below, and the feature modules
// (features/index.js `editorToolFeatures`, one row per manifest with an
// `editorTool`) — and RAIL_ORDER puts them in order. A row names the tool
// (the `tool` value EditorOverlay switches on), its icon, its label's i18n
// key in the editor namespace, and — when a bridge can turn the tool off
// (shared/capabilities.mjs) — the flag it needs and what the rail does
// without it:
//   "hidden"  the button disappears (LUT: macOS only for now, and hidden
//             rather than locked elsewhere, docs/lut-plan.md — Windows and
//             the web build declare lut false);
//   "locked"  the button stays, greyed, with the platform hint as its title.
// Capability names stay string literals: src/api/capabilities.test.js reads
// this file as text and holds every cap in it to the shared list.

import { Crop, Type, Columns3, SlidersHorizontal } from "lucide-react";
import { editorToolFeatures } from "../../../features/index.js";
import { PhotoFrame } from "./photoFrameIcon";

// The tools still in the editor core; LUT, AI Repaint and the Sticker tool
// are feature modules. Properties (`inspect`) edits whatever is selected: its panel is the
// one of that (inspect/panelOf.js), the artboard's while nothing is.
const CORE_TOOLS = [
  { key: "inspect", icon: SlidersHorizontal, labelKey: "overlay.tools.properties", cap: null, unavailable: null },
  { key: "crop", icon: Crop, labelKey: "overlay.tools.crop", cap: null, unavailable: null },
  { key: "split", icon: Columns3, labelKey: "overlay.tools.split", cap: null, unavailable: null },
  { key: "text", icon: Type, labelKey: "overlay.tools.text", cap: null, unavailable: null },
  { key: "frame", icon: PhotoFrame, labelKey: "overlay.tools.frame", cap: null, unavailable: null },
];

// Top to bottom. Every tool, core or feature, has its place here: a new
// feature adds its key, or the editor refuses to start.
const RAIL_ORDER = ["inspect", "crop", "lut", "split", "text", "frame", "sticker", "ai"];

const byKey = new Map([...CORE_TOOLS, ...editorToolFeatures].map((row) => [row.key, row]));
const unplaced = [...byKey.keys()].filter((key) => !RAIL_ORDER.includes(key));
if (unplaced.length) throw new Error(`editorTools.js: no place on the rail for ${unplaced.join(", ")} — add it to RAIL_ORDER`);

export const EDITOR_TOOLS = RAIL_ORDER.map((key) => byKey.get(key)).filter(Boolean);

// The tools that edit layers on the composed canvas: Properties (whatever is selected),
// Text (what is written on the photo) and Frame (the frame around it). The canvas shows
// the layers to drag in these, and the arrow keys move what is selected.
export function editsLayers(tool) {
  return tool === "inspect" || tool === "text" || tool === "frame";
}

// The tool the layers are locked in: Split cuts the artboard as it is (docs/edit-document.md
// 8.9). Rows are still selected in the layers panel, and Undo is the one history (D1, D2);
// what would change a layer is not taken: the rows' buttons, names, drags and menu, the
// layer keys, a file dropped in. One gate at the editor's ways in, none in the history.
export function locksLayers(tool) {
  return tool === "split";
}
