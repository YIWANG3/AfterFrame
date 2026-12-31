import { browserShowsOriginal } from "../../shared/formats.mjs";

// Same 2% border tolerance as the editor's fullRenderNeeded. EXIF may
// transpose either matrix, so compare long edges in physical screen pixels.
export function needsRawDetail(width, height, hd, scale, density) {
  const raw = Math.max(Number(width), Number(height));
  const edge = Math.max(hd?.naturalWidth || 0, hd?.naturalHeight || 0);
  return edge > 0 && edge < raw * 0.98 && raw * scale * density > edge;
}

// One native-pixel patch, with room for a short drag. Drop it rather than
// expose a seam between the camera JPEG and the locally developed picture.
export function rawRegion(view, size, viewport, margin = 0) {
  if (!view || !size || !viewport || !(view.scale > 0)) return null;
  const { scale, tx, ty } = view;
  const x = Math.max(0, Math.floor((-tx - margin) / scale));
  const y = Math.max(0, Math.floor((-ty - margin) / scale));
  const w = Math.min(size.width, Math.ceil((viewport.clientWidth - tx + margin) / scale)) - x;
  const h = Math.min(size.height, Math.ceil((viewport.clientHeight - ty + margin) / scale)) - y;
  return w > 0 && h > 0 && w * h <= 12_000_000 ? { x, y, w, h } : null;
}

// `onDemandHd`: a RAW's HD preview made while it was open (useOnDemandHdPreviews).
// It arrives after the thumbnail is up, so it joins as the detail layer, the way
// an image's original does, rather than replacing the view under the user.
export function buildLightboxSources(item, { onDemandHd = null, layerRawHd = false } = {}) {
  if (!item || item.asset_type === "audio") return { baseSources: [], detailPath: null };

  const isRaw = item.asset_type === "raw";
  const original = item.exists_on_disk === false
    ? null
    : (isRaw ? onDemandHd : item.image_path) || null;
  const smallPreviews = [
    item.image_preview_path,
    item.preview_path,
    item.raw_preview_path,
  ];
  const hdPreviews = [item.preview_hd_path, item.image_preview_hd_path];
  // A RAW usually opens straight on its cached HD. One that came up on its
  // thumbnail (opensOnThumbnail) keeps it as the base, and the HD is layered
  // like an on-demand preview. Leave the HD in the fallback order in case the
  // thumbnail is broken.
  const cachedDetail = isRaw && layerRawHd ? hdPreviews.find(Boolean) : null;
  const detail = cachedDetail || original;
  const previewSources = isRaw && !cachedDetail
    ? [...hdPreviews, ...smallPreviews]
    : [...smallPreviews, ...hdPreviews];
  const baseSources = [...new Set([...previewSources, original].filter(Boolean))];

  return {
    baseSources,
    // The original loads alongside the small interaction layer and is hidden
    // while the view moves. With no preview it remains the single base layer.
    detailPath: detail && baseSources[0] !== detail ? detail : null,
  };
}

// Whether a RAW comes up on its thumbnail: the gallery has no HD preview of it
// yet, or it is only being paged past.
export function opensOnThumbnail(item, { previewOnly = false } = {}) {
  if (item?.asset_type !== "raw") return false;
  if (!item.image_preview_path && !item.preview_path && !item.raw_preview_path) return false;
  return previewOnly || !(item.preview_hd_path || item.image_preview_hd_path);
}

// What Compare shows for one photo. An <img> can't decode a RAW (or a TIFF,
// or a video), and media:// serves those bytes as they are — so the gallery's
// Compare showed two broken images for RAWs. A RAW shows the HD preview made
// on demand once it arrives, a better preview until then; a photo whose
// original is missing shows its preview. Which formats an <img> can show is
// the format registry's call (shared/formats.mjs).
// Whether an <img> can show the photo's original file itself.
export function showsOriginal(item) {
  return Boolean(item) && item.asset_type !== "raw" && item.asset_type !== "video" && browserShowsOriginal(item.image_path);
}
export function compareSource(item, { onDemandHd = null } = {}) {
  if (!item) return null;
  const onDisk = item.exists_on_disk !== false;
  if (onDisk && showsOriginal(item)) return item.image_path;
  if (onDisk && item.asset_type === "raw" && onDemandHd) return onDemandHd;
  return item.preview_hd_path || item.image_preview_hd_path || item.image_preview_path || item.preview_path || item.raw_preview_path || null;
}

// The view a share of the way from one to another, a view being { scale, tx, ty }.
// By ratio, so that a photo that ends up eight times as large isn't already
// twice as large in its first frame. A spot both have in one place stays there.
export function viewBetween(from, to, share) {
  const ratio = to.scale / from.scale;
  const part = Math.abs(ratio - 1) < 0.001 ? share : (ratio ** share - 1) / (ratio - 1);
  const at = (key) => from[key] + (to[key] - from[key]) * part;
  return { scale: at("scale"), tx: at("tx"), ty: at("ty") };
}

export function resolveLightboxLogicalSize(naturalWidth, naturalHeight, metaWidth, metaHeight) {
  const width = Number(naturalWidth) || 0;
  const height = Number(naturalHeight) || 0;
  const sourceWidth = Number(metaWidth) || 0;
  const sourceHeight = Number(metaHeight) || 0;
  if (!width || !height) return null;
  if (!sourceWidth || !sourceHeight) return { width, height };

  // Chromium applies EXIF orientation to an image's intrinsic dimensions, but
  // catalog metadata stores the underlying pixel matrix. Preserve the browser's
  // aspect/orientation while retaining the source's full-resolution long edge.
  const naturalRatio = width / height;
  const sourceRatio = sourceWidth / sourceHeight;
  const ratioDistance = (a, b) => Math.abs(Math.log(a / b));
  if (ratioDistance(naturalRatio, sourceRatio) < 0.01) {
    return { width: sourceWidth, height: sourceHeight };
  }
  if (ratioDistance(naturalRatio, 1 / sourceRatio) < 0.01) {
    return { width: sourceHeight, height: sourceWidth };
  }

  // Damaged/stale metadata can disagree for reasons other than orientation.
  // In that case keep the decoded preview's aspect ratio to avoid stretching.
  const sourceLongEdge = Math.max(sourceWidth, sourceHeight);
  if (naturalRatio >= 1) {
    return { width: sourceLongEdge, height: sourceLongEdge / naturalRatio };
  }
  return { width: sourceLongEdge * naturalRatio, height: sourceLongEdge };
}
