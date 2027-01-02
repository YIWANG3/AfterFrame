import { useSyncExternalStore } from "react";
import api from "../api";
import { readPref, writePref } from "../utils/prefs";
import { pathSeparator } from "../utils/format";
import { saveFilters } from "../../shared/formats.mjs";

// A machine-local choice, shared live by Settings and the tools underneath.
// No selection means each tool keeps its existing path and format behaviour; where
// the files of a split or a batch collage are there already, it asks first
// (exportSet.js). A preset never writes over a file.
const KEY = "export.presets";
const listeners = new Set();
function subscribe(callback) {
  listeners.add(callback);
  return () => listeners.delete(callback);
}

export function validSubfolder(name) {
  return !name || (!/[<>:"/\\|?*\p{Cc}]/u.test(name) && !/[. ]$/.test(name) && name.trim().length > 0);
}

function valid(p) {
  return p && typeof p.id === "string" && !!p.id && typeof p.name === "string" &&
    ["ask", "fixed", "source"].includes(p.destination) && typeof p.folder === "string" &&
    (p.destination !== "fixed" || !!p.folder) && typeof p.subfolder === "string" &&
    ["jpeg", "png"].includes(p.format) && Number.isInteger(p.quality) && p.quality >= 1 && p.quality <= 100;
}

let state = readPref(KEY, { presets: [], active: "" }, ({ presets, active }) => ({
  presets: presets.filter(valid), active,
}));
const snapshot = () => state;

export function setPresets(presets, active) {
  state = { presets, active };
  writePref(KEY, state);
  for (const notify of listeners) notify();
}

export function useExportPresets() {
  const { presets, active } = useSyncExternalStore(subscribe, snapshot, snapshot);
  const preset = presets.find((p) => p.id === active) ?? null;
  return { presets, preset, select: (id) => setPresets(presets, id) };
}

export function exportName(name, preset) {
  return preset ? name.replace(/(?:\.[^./\\]+)?$/, preset.format === "png" ? ".png" : ".jpg") : name;
}

export function inFolder(dir, name) {
  return dir.replace(/[/\\]$/, "") + pathSeparator(dir) + name;
}

export function presetFolder(preset, source) {
  if (preset.destination === "fixed") return preset.folder;
  if (preset.destination !== "source" || !source) return "";
  // Keep the separator of a root directory (including C:\).
  const end = Math.max(source.lastIndexOf("/"), source.lastIndexOf("\\"));
  return source.slice(0, end + 1);
}

// The first source of the export supplies the destination for a whole batch.
// No fallback to another folder if a fixed drive goes away. `onAsk` is told when the system's
// dialog opens, and when it is closed.
export async function exportDirectory(preset, source, t, { onAsk } = {}) {
  const pick = async () => {
    onAsk?.(true);
    try {
      return await api.pickDirectory({});
    } finally {
      onAsk?.(false);
    }
  };
  const dir = preset.destination === "ask" ? await pick() : presetFolder(preset, source);
  if (!dir && preset.destination === "ask") return null;
  const child = preset.destination === "source" ? preset.subfolder : "";
  if (!validSubfolder(child)) throw new Error(t("exports.invalid", { ns: "settings" }));
  const ready = dir && await api.prepareExportDirectory(dir, child);
  if (!ready) throw new Error(t("exports.unavailable", { ns: "settings", path: dir }));
  return ready;
}

// For an explicit save panel the chosen path (and its extension) always wins.
// Only automatically named exports request an exclusive, numbered output.
export async function saveTarget(preset, source, defaults, t) {
  if (!preset) return api.pickSavePath(defaults);
  const defaultPath = exportName(defaults.defaultPath, preset);
  if (preset.destination === "ask") {
    return api.pickSavePath({ ...defaults, defaultPath, filters: saveFilters([preset.format]) });
  }
  const dir = await exportDirectory(preset, source, t);
  return inFolder(dir, defaultPath.split(/[/\\]/).pop());
}

export function exportOptions(preset, batch = false) {
  if (!preset) return {};
  return {
    ...(preset.format === "jpeg" ? { quality: preset.quality } : {}),
    ...(batch || preset.destination !== "ask" ? { unique: true } : {}),
  };
}
