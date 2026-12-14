// What the web shell takes of the files it is given, a drop and the picker
// alike, and how it counts the ones it doesn't. The browser bridge stages by
// it (api/browser/files.js); a drop (App) and the picker's import report count
// by it, so the two say the same of the same file. A drop also tells the
// folders in it apart (droppedFolders), which the web shell doesn't take.

import { extensionOf, kindOf } from "../../shared/formats.mjs";

// The types every browser decodes, for a file whose name has no extension
// (some phone pickers hand over "IMG_0001" typed image/jpeg).
const BROWSER_NATIVE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif", "image/bmp"]);

// What the web shell does with a file, by the format registry (not by the type
// the browser reports: Chrome types RAW image/x-*):
//   "image"        a photo format, decoded here in the browser
//   "desktop"      RAW, video or audio, which only the desktop app imports
//   "unsupported"  a type the catalog doesn't import at all
//   "ignore"       a macOS metadata companion, passed over as the desktop
//                  import passes it over (file_types.is_macos_metadata)
export function webImportKind(file) {
  const name = file?.name || "";
  if (name.startsWith("._") || (file?.webkitRelativePath || "").split("/").includes("__MACOSX")) return "ignore";
  const kind = kindOf(name);
  if (kind === "image") return "image";
  if (kind) return "desktop";
  if (!extensionOf(name) && BROWSER_NATIVE_TYPES.has(file?.type)) return "image";
  return "unsupported";
}

// The folders a drop brought, as indexes into its dataTransfer.files (the
// browser hands a folder over as a File with no type, and its name may look
// like any extension). The web shell takes files, not folders. Read while the
// drop event runs: its items can't be read after it.
export function droppedFolders(dataTransfer) {
  const folders = new Set();
  // dataTransfer.files lists the items of kind "file", in their order.
  const items = Array.from(dataTransfer?.items || []).filter((item) => item.kind === "file");
  items.forEach((item, index) => {
    try {
      if (item.webkitGetAsEntry?.()?.isDirectory) folders.add(index);
    } catch { /* no entry to read: taken as a file */ }
  });
  return folders;
}

// The files the web shell was given and doesn't take, as its messages count
// them: desktop, the RAW, video and audio files; unsupported, every other type
// by extension, in the shape of the sidecar's skipped_unsupported. Photos and
// metadata companions aren't counted.
export function countWebSkipped(files) {
  const skipped = { desktop: 0, unsupported: { count: 0, by_extension: {} } };
  for (const file of files || []) {
    const kind = webImportKind(file);
    if (kind === "desktop") skipped.desktop += 1;
    if (kind !== "unsupported") continue;
    const ext = extensionOf(file?.name);
    skipped.unsupported.count += 1;
    skipped.unsupported.by_extension[ext] = (skipped.unsupported.by_extension[ext] || 0) + 1;
  }
  return skipped;
}
