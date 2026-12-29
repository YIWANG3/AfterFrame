import api from "../api";

function clearAssetDragMarkers() {
  window.__mediaWorkspaceDraggingAssetId = null;
  window.__mediaWorkspaceDraggingAssetIds = null;
}

function createDragPreview(sourceElement, count) {
  const rect = sourceElement.getBoundingClientRect();
  const previewWidth = Math.min(180, Math.max(120, rect.width));
  const imageNode = sourceElement.querySelector("img");
  const imageHeight = Math.max(72, Math.round(previewWidth * 0.75));

  const preview = document.createElement("div");
  preview.style.position = "fixed";
  preview.style.left = "-10000px";
  preview.style.top = "-10000px";
  preview.style.width = `${previewWidth}px`;
  preview.style.pointerEvents = "none";
  preview.style.zIndex = "9999";
  preview.style.overflow = "hidden";
  preview.style.borderRadius = "12px";
  preview.style.background = "rgba(17, 17, 17, 0.97)";
  preview.style.border = "1px solid rgba(212, 167, 85, 0.78)";
  preview.style.boxShadow = "0 18px 44px rgba(0, 0, 0, 0.28)";
  preview.style.boxSizing = "border-box";

  const imageWrap = document.createElement("div");
  imageWrap.style.height = `${imageHeight}px`;
  imageWrap.style.overflow = "hidden";
  imageWrap.style.background = "#111";

  if (imageNode?.getAttribute("src")) {
    const previewImage = document.createElement("img");
    previewImage.src = imageNode.getAttribute("src");
    previewImage.alt = "";
    previewImage.draggable = false;
    previewImage.style.display = "block";
    previewImage.style.width = "100%";
    previewImage.style.height = "100%";
    previewImage.style.objectFit = "cover";
    imageWrap.appendChild(previewImage);
  }

  preview.appendChild(imageWrap);

  if (count > 1) {
    const badge = document.createElement("div");
    badge.textContent = String(count);
    badge.style.position = "absolute";
    badge.style.top = "8px";
    badge.style.right = "8px";
    badge.style.minWidth = "20px";
    badge.style.height = "20px";
    badge.style.padding = "0 6px";
    badge.style.borderRadius = "999px";
    badge.style.background = "rgba(16, 16, 16, 0.88)";
    badge.style.color = "#fff";
    badge.style.fontSize = "11px";
    badge.style.fontWeight = "600";
    badge.style.lineHeight = "20px";
    badge.style.textAlign = "center";
    badge.style.boxShadow = "0 2px 8px rgba(0, 0, 0, 0.28)";
    preview.appendChild(badge);
  }

  document.body.appendChild(preview);
  return {
    element: preview,
    offsetX: Math.min(72, previewWidth / 2),
    offsetY: Math.min(72, Math.max(44, imageHeight * 0.4)),
  };
}

export function startGalleryDrag(event, item, onPrepareDragSelection) {
  const payload = onPrepareDragSelection?.(item.asset_id) || {
    assetIds: [item.asset_id],
    imagePaths: [item.image_path],
  };
  const firstAssetId = payload.assetIds?.[0] ?? item.asset_id;
  window.__mediaWorkspaceDraggingAssetId = firstAssetId;
  window.__mediaWorkspaceDraggingAssetIds = payload.assetIds || [firstAssetId];

  // Native OS drag-out: replace the HTML5 drag with a real OS drag
  // session carrying file paths — dropping on Finder copies the files,
  // dropping on a browser/chat uploads them. In-app drop targets
  // (sidebar collections) keep working: they fall back to the globals
  // above when the custom dataTransfer type is absent. startDrag
  // only acknowledges that the native session was started; it is not a
  // drag-finished signal (HTML5 dragend never fires once dragstart is
  // preventDefault()ed). App owns cleanup via mouseup/blur/Escape/drop.
  if (api.has("startNativeDrag")) {
    event.preventDefault();
    Promise.resolve(api.startNativeDrag({
      files: payload.imagePaths || [item.image_path],
      iconPath: item.preview_path || item.image_path,
    })).then((result) => {
      if (result?.ok === false) clearAssetDragMarkers();
    }).catch(clearAssetDragMarkers);
    return;
  }

  // Browser/dev fallback — in-app HTML5 drag only. Copy (add to a
  // collection) or, with ⌘ / Shift over another collection, move.
  event.dataTransfer.effectAllowed = "copyMove";
  event.dataTransfer.setData("application/x-media-workspace-asset", JSON.stringify({
    assetId: firstAssetId,
    assetIds: payload.assetIds || [firstAssetId],
    imagePath: item.image_path,
    imagePaths: payload.imagePaths || [item.image_path],
  }));
  event.dataTransfer.setData("text/plain", JSON.stringify({
    assetId: firstAssetId,
    assetIds: payload.assetIds || [firstAssetId],
    imagePath: item.image_path,
    imagePaths: payload.imagePaths || [item.image_path],
  }));
  const preview = createDragPreview(event.currentTarget, (payload.assetIds || [firstAssetId]).length);
  window.__mediaWorkspaceDragPreviewEl = preview.element;
  event.dataTransfer.setDragImage(preview.element, preview.offsetX, preview.offsetY);
}

// The photos of the drag in progress that began in this window's grid.
export function draggedPhotoIds() {
  const ids = window.__mediaWorkspaceDraggingAssetIds;
  if (Array.isArray(ids) && ids.length) return ids;
  return window.__mediaWorkspaceDraggingAssetId != null ? [window.__mediaWorkspaceDraggingAssetId] : [];
}

export function endGalleryDrag() {
  clearAssetDragMarkers();
  if (window.__mediaWorkspaceDragPreviewEl instanceof HTMLElement) {
    window.__mediaWorkspaceDragPreviewEl.remove();
    window.__mediaWorkspaceDragPreviewEl = null;
  }
}
