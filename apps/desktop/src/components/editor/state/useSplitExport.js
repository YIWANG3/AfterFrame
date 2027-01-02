// Export for the seamless split tool: N panel files into a subfolder next to
// the original, each registered as a derived version of the source asset. They are
// named by that photo too, not by the output the editor was opened on, which can be
// a panel of an earlier export.
//
// The panels are the artboard's slices, written by saveDocument as Save As writes
// the edit (useEditorSave's writeSlices): at the photo's own size, by the main
// process where it can, else drawn once on a canvas and cut there (D9). Here only
// where they go, the progress, the folder they join and what is said. Layers,
// margins and a template are drawn into them as Save As draws them.
// canExportSplit keeps every way in (the button, Enter, the e2e backdoor) to the
// same conditions. `original` is useHeldOriginal's: after an overwrite the photo's
// pixels are the copy, which has to outlive the export, and so has the picture the photo
// is drawn from (`usingPicture`): the editor can be closed meanwhile. Panels of the same
// names there already (an earlier export, or any file): the user chooses Replace, Keep Both
// or Cancel first, once for the set (exports/exportSet.js); one that the photo is drawn
// from is not replaced, of the photo it was pressed on: another can be open by the answer.

import { useRef, useState } from "react";
import api from "../../../api";
import { testHooks } from "../../../testHooks";
import { GraphicsLost } from "../../../graphicsLoss";
import { exportDirectory, exportName, exportOptions } from "../../../exports/presets";
import { claimExportSet } from "../../../exports/exportSet";
import { resolveSlices } from "../doc/slices";
import { LayerTooLarge } from "../render/layerCut";
import { saveNotice } from "./saveNotice";
import { panelSizeLabel } from "../splitMath";
import { pathSeparator } from "../../../utils/format";
import { parentDir, pathParts } from "../../../utils/pathParts";
import { pad2 } from "../../../utils/math";
import { SLICE_COUNTS } from "../../../../shared/editDocument.mjs";
import { exportExtension } from "../../../../shared/formats.mjs";

// Whether the split can be exported now: there are at least two panels a pixel wide
// or more (doc/slices.sliceWindows), no export is running, and no new version of the photo is
// being made, which holds every save back (useEditorSave).
export function canExportSplit({ windows, exporting, isMakingVersion }) {
  return !exporting && !isMakingVersion && !!windows && windows.length >= SLICE_COUNTS[0];
}

// The panels take the original's format where the browser can encode it,
// else JPEG.
function splitPath(filePath) {
  const { dir, stem, name } = pathParts(filePath);
  return { dir, stem, ext: exportExtension(name) };
}

// Where the panels land: the chosen target directory (default: the
// original's folder), plus a <stem>_split subfolder when `subfolder` is on.
export function resolveSplitOutputDir(originPath, outputDir, subfolder = true) {
  if (!originPath) return null;
  const { dir, stem } = splitPath(originPath);
  const base = outputDir || dir;
  // A Windows folder takes "\\" (C:\\Photos\\pano_split), not a mixed path.
  return subfolder ? `${base}${pathSeparator(base)}${stem}_split` : base;
}

// The panels as a set (exports/exportSet.js): the folder they go into (default: the
// original's), their own <stem>_split folder in it when `subfolder` is on, and their
// names. The main process puts them together into the paths (export-set-targets).
export function splitPanelSet(originPath, outputDir, subfolder, count, preset = null) {
  const { dir, stem, ext } = splitPath(originPath);
  const base = stem.replace(/[/\\]/g, "_");
  return {
    dir: outputDir || dir,
    folder: subfolder ? `${stem}_split` : "",
    names: Array.from({ length: count }, (_, i) => exportName(`${base}_split_${pad2(i + 1)}.${ext}`, preset)),
  };
}

/**
 * @param {object} options
 *   originPath: the source's own file (useOpening.js, filesOf); original: useHeldOriginal's
 *   ready(on, message), whyNotTo(path, files), usingPicture(save, work), whileWriting(write, work),
 *     writeSlices(save, slices), isMakingVersion: useEditorSave's
 *   buildSave(): the edit as it is, to be written later (useEditorSave's takeEdit)
 *   getWindows(): the panels there are now
 *   keepsBoth: the panels are made again of one that was saved, beside its set
 */
export function useSplitExport({
  originPath, original, ready, whyNotTo, usingPicture, whileWriting, writeSlices, isMakingVersion, buildSave, getWindows,
  pushToast, t, onSaveComplete, joinFolder, preset = null, keepsBoth = false,
}) {
  const [choosing, setChoosing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState(null);
  const exportingRef = useRef(false);
  const failuresRef = useRef(0);
  // The render's own, after the wait too: what the edit is drawn with may have come meanwhile
  // (the full-size picture, a depth field), as in useEditorSave.
  const buildSaveRef = useRef(buildSave);
  buildSaveRef.current = buildSave;

  // Resolves to the saved panel descriptors, or null when nothing was exported.
  async function exportSplit(options) {
    if (!originPath || !canExportSplit({ windows: getWindows(), exporting: exportingRef.current, isMakingVersion })) return null;
    // The edit as it was pressed on, for an editor closed meanwhile.
    const pressed = buildSave();
    return original.using(usingPicture(pressed, runExport(pressed, options)));
  }

  async function runExport(pressed, { outputDir, subfolder = true } = {}) {
    // Exporting first, so that a second press while this one waits is none.
    exportingRef.current = true;
    testHooks()?.splitExported(null);
    setExporting(true);
    try {
      const on = original.stay;
      // Of the edit as it is once what it is drawn with has come; as it was pressed on where
      // the editor was closed meanwhile; none where that took too long, which is said.
      let save = pressed;
      if (await ready(on, t("split.notReady"))) save = buildSaveRef.current();
      else if (original.isOpen(on)) {
        failuresRef.current += 1;
        return null;
      }
      const { count } = resolveSlices(save.doc, save.env.layout);
      let set;
      if (preset) {
        const dir = await exportDirectory(preset, originPath, t, { onAsk: setChoosing });
        if (!dir) return null;
        set = splitPanelSet(originPath, dir, false, count, preset);
      } else {
        set = splitPanelSet(originPath, outputDir, subfolder, count);
      }
      // Panels of these names there already: Replace, Keep Both or Cancel (a preset's
      // set takes a free name unasked).
      const claimed = await claimExportSet({ ...set, preset, keepsBoth, t });
      if (!claimed) return null;
      const savePaths = claimed.paths;
      // From the Replace on: they are written also where the editor is closed meanwhile.
      const made = await whileWriting({ edit: save, paths: savePaths }, async () => {
        for (const path of claimed.output.replace ?? []) {
          const why = await whyNotTo(path, save.files);
          if (why) throw new Error(why);
        }
        setProgress({ done: 0, total: count });
        return writeSlices(save, { savePaths, onProgress: (done) => setProgress({ done, total: count }) }, {
          ...exportOptions(preset, true), ...claimed.output,
        });
      });
      const files = made.files.map(({ path, width, height, index }) => ({ path, width, height, index }));
      // Which way it went, its files, and where each panel is on the artboard it was cut from.
      testHooks()?.splitExported({
        route: made.route, paths: files.map(({ path }) => path), windows: made.windows, board: made.board, smaller: made.smaller,
      });
      await joinFolder?.(made.files.map(({ assetId }) => assetId));
      const notice = saveNotice(made, t);
      const reveal = api.has("revealPath") ? [{ label: t("split.reveal"), primary: true, onClick: () => api.revealPath(files[0].path) }] : [];
      pushToast?.({
        title: made.smaller
          ? t("split.doneSmaller", { count: files.length, size: panelSizeLabel(made.windows) })
          : t("split.done", { count: files.length }),
        message: notice
          ? [notice.title, notice.message].filter(Boolean).join(" ") // the reason with it: the title is of the panels
          : made.smaller ? t("overlay.savedSmallerMsg") : parentDir(savePaths[0]),
        ttl: 20_000,
        actions: reveal,
      });
      await onSaveComplete?.();
      return files;
    } catch (error) {
      failuresRef.current += 1;
      pushToast?.({
        title: t("split.failed"),
        // None of the panels was written (saveDocument draws the artboard once, first). The
        // slices are of the photo's own size, or as large as a canvas draws where that is past
        // it: there is no smaller size to save them at, so only the layer can be made smaller.
        message: error instanceof LayerTooLarge ? t("overlay.layerTooLargeFullSize")
          : error instanceof GraphicsLost ? t("overlay.graphicsLost")
            : error instanceof Error ? error.message : String(error),
        ttl: 20_000,
      });
      return null;
    } finally {
      exportingRef.current = false;
      setChoosing(false);
      setExporting(false);
      setProgress(null);
    }
  }

  return {
    exporting, choosing, progress, exportSplit,
    /** Whether panels are being written by now; how many sets were not, which was said
     *  (useEditorSave's failures). */
    isExporting: () => exportingRef.current,
    failures: () => failuresRef.current,
  };
}
