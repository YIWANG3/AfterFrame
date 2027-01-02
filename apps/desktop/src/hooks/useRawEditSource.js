import { useEffect, useEffectEvent, useState } from "react";
import api from "../api";

// For a RAW, the picture the editor edits and saves from (electron/rawEditSource.js):
// its HD preview when that is the RAW's full size, else a full-size render
// made on demand — some cameras embed a JPEG a tenth of the sensor's pixels.
// { path, full, version } once decided (`full`: the render; `version`: which one of
// the RAW it is a picture of), undefined while deciding or rendering (seconds for a
// 100 MP file), null when there is nothing to ask (not a RAW, no HD preview
// yet, a bridge without the call) or the request failed — the caller keeps
// its HD then.
//
// opening: which opening of the editor it is for, if it is the editor's. Asked again for
// each: the RAW, and with it the version, may be another by then.
//
// onPreviewOnly(notice): the RAW needed a full-size render and none could be
// made, so the editor has its HD preview, smaller than the RAW (see
// previewOnlyNotice). Called once a picture.
export default function useRawEditSource({ item, hdPath, opening = "", enabled, onPreviewOnly }) {
  const rawPath = enabled && item?.asset_type === "raw" && item.exists_on_disk !== false ? item.image_path : null;
  const width = Number(item?.image_metadata?.width) || 0;
  const height = Number(item?.image_metadata?.height) || 0;
  const askable = Boolean(rawPath && hdPath && api.has?.("rawEditSource"));
  const key = askable ? `${opening}|${rawPath}|${hdPath}|${width}x${height}` : null;
  const [answer, setAnswer] = useState({ key: null, value: undefined });
  const reportPreviewOnly = useEffectEvent((notice) => onPreviewOnly?.(notice));

  useEffect(() => {
    if (!key) return undefined;
    let cancelled = false;
    askEditSource({ path: rawPath, hdPath, width, height })
      .then((result) => {
        if (cancelled) return;
        setAnswer({ key, value: result?.path ? { path: result.path, full: !!result.full, version: result.version } : null });
        const notice = previewOnlyNotice(result, { width, height });
        if (notice) reportPreviewOnly(notice);
      })
      .catch(() => { if (!cancelled) setAnswer({ key, value: null }); });
    return () => { cancelled = true; };
    // The request is fully described by its key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (!key) return null;
  return answer.key === key ? answer.value : undefined;
}

// What rawEditSource answers, with the version of the RAW from before it was read: a
// saved edit is of that one (its recipe), and one written since is another photo.
async function askEditSource(request) {
  const version = api.has("fileVersion") ? await api.fileVersion(request.path).catch(() => null) : null;
  const result = await api.rawEditSource(request);
  return result && { ...result, version };
}

// What the editor says when rawEditSource answered with the HD preview because
// the full-size render failed (a JPEG XL DNG on Windows, whose LibRaw has no
// JPEG XL decoder): edits and saves get the preview's pixels, not the RAW's.
// { key, values } for t(), with both sizes when they are known; null when the
// editor has what it asked for.
export function previewOnlyNotice(result, rawSize) {
  if (!result?.path || result.full !== false || !result.error) return null;
  const values = { width: result.width, height: result.height, rawWidth: rawSize?.width, rawHeight: rawSize?.height };
  return Object.values(values).every((n) => Number(n) > 0)
    ? { key: "overlay.rawPreviewOnly", values }
    : { key: "overlay.rawPreviewOnlyUnknownSize", values: {} };
}

const UNASKED = { key: null, value: undefined };

// The RAW rendered at full size, never the camera's embedded JPEG: what a LUT
// grades (docs/lut-plan.md). { path, renderer, version } once made ("image-io", or
// "libraw" on Windows and where Image I/O failed; the version as above),
// undefined while rendering, null when there is nothing to ask or the render failed.
// `opening` as above.
export function useNeutralRawRender({ item, opening = "", enabled }) {
  const rawPath = enabled && item?.asset_type === "raw" && item.exists_on_disk !== false ? item.image_path : null;
  const askable = Boolean(rawPath && api.has?.("rawEditSource"));
  const key = askable ? `${opening}|${rawPath}` : null;
  const [answer, setAnswer] = useState(UNASKED);

  useEffect(() => {
    if (!key) return undefined;
    let cancelled = false;
    askEditSource({ path: rawPath, neutral: true })
      .then((result) => {
        if (cancelled) return;
        setAnswer({ key, value: result?.full && result.path ? { path: result.path, renderer: result.renderer || null, version: result.version } : null });
      })
      .catch(() => { if (!cancelled) setAnswer({ key, value: null }); });
    return () => {
      cancelled = true;
      setAnswer(UNASKED); // the same opened again goes by what there is then, not by this
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (!key) return null;
  return answer.key === key ? answer.value : undefined;
}
