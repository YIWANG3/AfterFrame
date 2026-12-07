// Export for the seamless split tool: N panel files into a subfolder next to
// the original, each registered as a derived version of the source asset.
//
// Two paths, chosen as the editor's save chose them before the render plan (R3
// moves the split onto it):
//  • native — the main process cuts the region once out of the source file
//    and slices it (processAndSavePanels), full source resolution, EXIF
//    carried over.
//  • canvas — a LUT is chosen, or sharp cannot read the original (a HEIC, a
//    PSD): slice a transformed full-resolution canvas here (graded once when
//    there is a LUT) and save each panel blob.
// Text/sticker/border layers are not supported (P1): the caller says why in
// getBlockedReason, and canExportSplit keeps every way in (the button, Enter,
// the e2e backdoor) to the same conditions. `original` is useHeldOriginal's:
// after an overwrite `sourcePath` is the copy, which has to outlive the export.

import { useRef, useState } from "react";
import api from "../../../api";
import {
  buildTransformedCanvas, canvasToBlob, cutRotatedCrop, getSourceDimensions,
  inferMimeType, releaseCanvasImage,
} from "../render/canvasHelpers";
import { MIN_SPLIT_COUNT, panelBoundaries, regionToPixels, splitRectToPanels } from "../splitMath";
import { pathSeparator } from "../../../utils/format";
import { parentDir, pathParts } from "../pathParts";
import { pad2 } from "../../../utils/math";
import { exportExtension, formatFor } from "../../../../shared/formats.mjs";

// The format families sharp in the main process has no decoder for, though
// the app renders them to a JPEG for the browser: HEIF (sharp's libvips has
// no HEVC) and Photoshop. sharp reads TIFF, so a TIFF that fails failed for
// another reason.
const SHARP_UNREADABLE_FAMILIES = new Set(["heif", "psd"]);

// Whether a split whose native export failed may be cut on the canvas
// instead: only for an original sharp cannot read, and only from the
// full-size picture (the app's JPEG render of it). Otherwise the failure is
// reported, not turned into panels cut from a picture that may be smaller
// than the photo (useEditorImage marks the preview-size one `downsampled`).
export function canvasFallbackAllowed(sourcePath, sourceImage) {
  return SHARP_UNREADABLE_FAMILIES.has(formatFor(sourcePath)?.family) && !sourceImage?.downsampled;
}

// Whether the split can be exported now: nothing blocks it, there is a region
// cut into at least two panels, and no export is running.
export function canExportSplit({ blockedReason, region, count, exporting }) {
  return !blockedReason && !exporting && !!region && count >= MIN_SPLIT_COUNT;
}

// Where each of `count` panels of `region` is on a picture `board` ({ w, h }) big:
// { left, top, width, height } in whole pixels, as sharp's extract has it. Null
// without a region or a picture.
export function splitWindowsOf(region, count, board) {
  if (!region || !count || !board?.w || !board?.h) return null;
  return splitRectToPanels(region, count, board.w, board.h).map(({ x, y, ...size }) => ({ left: x, top: y, ...size }));
}

// The panels take the original's format where the browser can encode it,
// else JPEG.
function splitPath(filePath) {
  const { dir, stem, name } = pathParts(filePath);
  return { dir, stem, ext: exportExtension(name) };
}

// Where the panels land: the chosen target directory (default: the
// original's folder), plus a <stem>_split subfolder when `subfolder` is on.
export function resolveSplitOutputDir(saveBasePath, outputDir, subfolder = true) {
  if (!saveBasePath) return null;
  const { dir, stem } = splitPath(saveBasePath);
  const base = outputDir || dir;
  // A Windows folder takes "\\" (C:\\Photos\\pano_split), not a mixed path.
  return subfolder ? `${base}${pathSeparator(base)}${stem}_split` : base;
}

export function splitPanelPaths(saveBasePath, outputDir, subfolder, count) {
  const { stem, ext } = splitPath(saveBasePath);
  const dir = resolveSplitOutputDir(saveBasePath, outputDir, subfolder);
  return Array.from({ length: count }, (_, i) => `${dir}${pathSeparator(dir)}${stem}_split_${pad2(i + 1)}.${ext}`);
}

export function useSplitExport({
  saveBasePath, sourcePath, original, sourceImageRef, editorStateRef,
  getGrader, getPanels, getBlockedReason, pushToast, t, onSaveComplete, joinFolder,
}) {
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState(null);
  const exportingRef = useRef(false);
  // The last export, for the e2e backdoor (lastSplitExport): which way it went, its
  // files, and where each panel is on the picture it was cut from.
  const lastExportRef = useRef(null);

  async function exportCanvasPanels({ state: s, source, region, count, savePaths, grade }) {
    if (!source) throw new Error("Image not loaded");
    const { width: sw, height: sh } = getSourceDimensions(source);
    const transformed = buildTransformedCanvas(source, sw, sh, s.quarterTurns * 90, s.flipX, s.flipY);
    const regionPx = regionToPixels(region, transformed.width, transformed.height);
    let cut = cutRotatedCrop(transformed, regionPx, s.freeAngle || 0);
    releaseCanvasImage(transformed);
    // A LUT grades the region once, before it is sliced.
    if (grade) {
      const graded = await grade(cut);
      releaseCanvasImage(cut);
      cut = graded;
    }
    const bounds = panelBoundaries(cut.width, count);
    const results = [];
    try {
      for (let i = 0; i < count; i++) {
        const left = bounds[i];
        const width = bounds[i + 1] - left;
        const panel = document.createElement("canvas");
        panel.width = width;
        panel.height = cut.height;
        const ctx = panel.getContext("2d");
        ctx.drawImage(cut, left, 0, width, cut.height, 0, 0, width, cut.height);
        const blob = await canvasToBlob(panel, inferMimeType(savePaths[i]));
        await api.saveImage(savePaths[i], await blob.arrayBuffer(), sourcePath);
        releaseCanvasImage(panel);
        results.push({ path: savePaths[i], width, height: cut.height, index: i });
        setProgress({ done: i + 1, total: count });
      }
    } finally {
      releaseCanvasImage(cut);
    }
    return results;
  }

  // Resolves to the saved panel descriptors, or null when nothing was exported.
  async function runExport({ outputDir, subfolder = true } = {}) {
    // All of the edit that is exported, and the picture, at once: both go on while
    // the main process cuts the panels.
    const s = editorStateRef.current;
    const source = sourceImageRef.current;
    const { region, count } = getPanels(s);
    const blockedReason = getBlockedReason();
    if (!canExportSplit({ blockedReason, region, count, exporting: exportingRef.current })) return null;
    if (!saveBasePath) return null;
    const savePaths = splitPanelPaths(saveBasePath, outputDir, subfolder, count);
    exportingRef.current = true;
    lastExportRef.current = null;
    setExporting(true);
    setProgress({ done: 0, total: count });
    try {
      let results = null;
      let route = "canvas";
      const grade = getGrader?.(s.lut) || null; // sharp has no 3D LUT: canvas path
      if (sourcePath && !grade && api.has("processAndSavePanels")) {
        // sharp cannot read every original the editor opens (a HEIC: no
        // HEVC decoder). Then the canvas path cuts the panels from the
        // picture the editor shows, as the single-image save does.
        try {
          results = await api.processAndSavePanels({
            sourcePath,
            savePaths,
            region,
            quarterTurns: s.quarterTurns,
            freeAngle: s.freeAngle,
            flipX: s.flipX,
            flipY: s.flipY,
            quality: 92,
          });
          route = "sharp";
          setProgress({ done: count, total: count });
        } catch (nativeError) {
          if (!canvasFallbackAllowed(sourcePath, source)) throw nativeError;
          console.warn("[split] sharp cannot read the original, cutting the panels on the canvas:", nativeError?.message || nativeError);
        }
      }
      if (!results) results = await exportCanvasPanels({ state: s, source, region, count, savePaths, grade });
      // The picture the editor has, turned: the canvas cuts it. The main process cuts
      // the file, which is that size unless the picture is the preview (useEditorImage
      // marks it `downsampled`): then where its panels are on the file is not known here.
      const { width: sw, height: sh } = getSourceDimensions(source);
      const known = route === "canvas" || !source?.downsampled;
      const board = known && sw && sh ? (s.quarterTurns % 2 ? { w: sh, h: sw } : { w: sw, h: sh }) : null;
      lastExportRef.current = {
        route, paths: results.map((panel) => panel.path), windows: splitWindowsOf(region, count, board), board, smaller: null,
      };
      // Catalog registration is best-effort, like the single-image save.
      const assetIds = [];
      for (const panel of results) {
        // Linked to the original (a RAW, not the preview it was cut from).
        try { assetIds.push((await api.quickRegister(panel.path, saveBasePath || sourcePath))?.asset_id); }
        catch (e) { console.warn("[split] quickRegister skipped:", e?.message || e); }
      }
      await joinFolder?.(assetIds);
      const dir = parentDir(savePaths[0]);
      pushToast?.({
        title: t("split.done", { count: results.length }),
        message: dir,
        ttl: 20_000,
        actions: api.has("revealPath") ? [{
          label: t("split.reveal"),
          primary: true,
          onClick: () => api.revealPath(results[0].path),
        }] : [],
      });
      await onSaveComplete?.();
      return results;
    } catch (error) {
      pushToast?.({
        title: t("split.failed"),
        message: error instanceof Error ? error.message : String(error),
        ttl: 20_000,
      });
      return null;
    } finally {
      exportingRef.current = false;
      setExporting(false);
      setProgress(null);
    }
  }

  return { exporting, progress, lastExportRef, exportSplit: (options) => original.using(runExport(options)) };
}
