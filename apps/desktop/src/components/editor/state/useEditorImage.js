// Image loading for the editor. Owns the full-res `sourceImage` + the
// ≤PREVIEW_MAX_EDGE `previewSource` derived from it, plus the load lifecycle
// (decode → downscale-on-decode-failure → error). Extracted verbatim from
// EditorOverlay as the first step of the god-component decomposition (Phase 1a);
// behavior is unchanged.
//
// `sourceImageRef` mirrors `sourceImage` synchronously — pointer/save code reads
// the latest source without waiting for a React re-render. Only a load sets it.

import api from "../../../api";
import { useEffect, useRef, useState } from "react";
import { localFileUrl } from "../../../utils/format";
import { whenOverwritten } from "../../../utils/replacedFiles";
import { buildPreviewSource, releaseCanvasImage } from "../render/canvasHelpers";

// Editing happens on a preview capped at this long edge (perf); the untouched
// full-res `sourceImage` is kept for save/export.
export const PREVIEW_MAX_EDGE = 2200;

// The e2e backdoor's (window.__afterframeTest.failNextDecode): the next photo loaded is
// taken for one the full decode fails on, once, so that a spec reaches the picture made
// smaller below without a photo Chromium cannot decode (Electron 43 decodes 300 MP).
let failDecode = false;
export function failNextDecode() {
  failDecode = true;
}

// `waiting`: the source is still being made (a RAW's HD preview); show loading
// rather than whatever was open before. No source and nothing being made (a
// RAW whose HD failed and that has no thumbnail either) is an error, not a
// load that never ends.
export function useEditorImage({
  open,
  sourcePath,
  waiting = false,
  decodeErrorLabel = "Failed to load image",
  missingSourceLabel = "No preview is available to edit.",
}) {
  const sourceImageRef = useRef(null);
  const [sourceImage, setSourceImage] = useState(null);
  const [sourceVersion, setSourceVersion] = useState(null);
  const [previewSource, setPreviewSource] = useState(null);
  const [loadState, setLoadState] = useState("idle");
  const [loadError, setLoadError] = useState(null);

  useEffect(() => {
    if (!open) return undefined;
    if (!sourcePath) {
      setLoadState(waiting ? "loading" : "error");
      setLoadError(waiting ? null : missingSourceLabel);
      setSourceImage(null);
      setPreviewSource(null);
      return undefined;
    }
    let active = true;
    setLoadState("loading");
    setLoadError(null);
    setSourceImage(null);
    setPreviewSource(null);

    // Release the previous source's canvas memory.
    releaseCanvasImage(sourceImageRef.current);
    sourceImageRef.current = null;

    async function load() {
      try {
        // Which version of the file the picture is of, for an overwrite to go
        // by: asked for first, so that a file written from here on is another.
        // The version is in the URL, or Chromium answers with the picture it
        // loaded of an earlier one.
        await whenOverwritten(sourcePath);
        const version = api.has("fileVersion") ? await api.fileVersion(sourcePath).catch(() => null) : null;
        if (!active) return;
        const url = localFileUrl(sourcePath, version);
        let image;
        let alreadyDownsampled = false;

        try {
          image = new Image();
          // CORS-mode load, like the sticker/depth caches: a no-cors media://
          // image taints every canvas it's drawn into on Chromium ≥ Electron 43,
          // which silently breaks the frame/pad compose save (toDataURL throws).
          image.crossOrigin = "anonymous";
          image.decoding = "async";
          image.src = url;
          if (failDecode) {
            failDecode = false;
            throw new Error("failNextDecode");
          }
          await image.decode();
        } catch {
          // Image.decode() failed — likely too large for full decode.
          // Fall back to createImageBitmap which can decode+resize in one pass.
          image = null;
          const response = await fetch(url);
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const blob = await response.blob();

          let bitmap;
          try {
            bitmap = await createImageBitmap(blob);
          } catch {
            // Full-size bitmap also fails — force a capped decode
            bitmap = await createImageBitmap(blob, {
              resizeWidth: PREVIEW_MAX_EDGE,
              resizeQuality: "high",
            });
          }

          // Downscale if still larger than preview max
          const maxEdge = Math.max(bitmap.width, bitmap.height);
          if (maxEdge > PREVIEW_MAX_EDGE) {
            const scale = PREVIEW_MAX_EDGE / maxEdge;
            const small = await createImageBitmap(blob, {
              resizeWidth: Math.round(bitmap.width * scale),
              resizeHeight: Math.round(bitmap.height * scale),
              resizeQuality: "high",
            });
            bitmap.close();
            bitmap = small;
          }

          // Bail early if component unmounted during async work
          if (!active) {
            bitmap.close();
            return;
          }

          // Transfer bitmap → canvas (canvas is a valid CanvasImageSource everywhere)
          const canvas = document.createElement("canvas");
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
          canvas.naturalWidth = bitmap.width;
          canvas.naturalHeight = bitmap.height;
          // Not the photo's own size: what saves from this picture must not
          // pass it off as the full photo (useSplitExport).
          canvas.downsampled = true;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(bitmap, 0, 0);
          bitmap.close();
          image = canvas;
          alreadyDownsampled = true;
        }

        if (!active) return;
        sourceImageRef.current = image;
        setSourceImage(image);
        setSourceVersion(version);
        setPreviewSource(alreadyDownsampled ? image : buildPreviewSource(image));
        setLoadState("ready");
      } catch (error) {
        if (!active) return;
        setLoadState("error");
        setLoadError(error instanceof Error ? error.message : decodeErrorLabel);
      }
    }

    void load();
    return () => {
      active = false;
    };
  }, [open, sourcePath, waiting]); // eslint-disable-line react-hooks/exhaustive-deps

  // Release canvas memory when the editor unmounts.
  useEffect(() => () => {
    releaseCanvasImage(sourceImageRef.current);
    sourceImageRef.current = null;
  }, []);

  return { sourceImage, previewSource, loadState, loadError, sourceImageRef, sourceVersion };
}
