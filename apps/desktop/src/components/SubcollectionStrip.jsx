// Inside a collection with collections under it, they come first, above its
// photos, the way a folder in Finder shows its folders: each with its cover,
// name and photo count. A click opens one; photos dragged onto one are added
// to it, or moved into it with ⌘ held (Shift elsewhere), as on the sidebar's
// rows. Rendered as the gallery's header, so it scrolls with the photos
// (Gallery.jsx `header`).

import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Album } from "lucide-react";
import api from "../api";
import { cx } from "../ui";
import { localFileUrl } from "../utils/format";
import { folderChildren } from "./folderTree";
import { folderComparator } from "./folderList";

// The photos being dragged from the gallery: the drag's own data, or, for the
// native OS drag (no custom type), what GalleryCard left on window.
function draggedAssetIds(event) {
  try {
    const raw = event.dataTransfer?.getData?.("application/x-media-workspace-asset");
    if (raw) {
      const parsed = JSON.parse(raw);
      const ids = parsed.assetIds || (parsed.assetId ? [parsed.assetId] : []);
      if (ids.length) return ids;
    }
  } catch { /* not ours */ }
  if (Array.isArray(window.__mediaWorkspaceDraggingAssetIds) && window.__mediaWorkspaceDraggingAssetIds.length) return window.__mediaWorkspaceDraggingAssetIds;
  return window.__mediaWorkspaceDraggingAssetId != null ? [window.__mediaWorkspaceDraggingAssetId] : [];
}
const carriesPhotos = (event) => {
  const types = [...(event.dataTransfer?.types || [])];
  return types.includes("application/x-media-workspace-asset")
    || (Array.isArray(window.__mediaWorkspaceDraggingAssetIds) && window.__mediaWorkspaceDraggingAssetIds.length > 0)
    || window.__mediaWorkspaceDraggingAssetId != null;
};

// Finder's modifier for a move rather than a copy: ⌘ on a Mac, Shift elsewhere
// (Sidebar.jsx `movesPhotos`).
const moveKeyHeld = (event) => (api.platform === "darwin" ? event.metaKey : event.shiftKey);

export default function SubcollectionStrip({ collections, parentId, onOpen, onAddPhotos, onMovePhotos }) {
  const { t, i18n } = useTranslation("nav");
  const [dropId, setDropId] = useState(null);
  const children = useMemo(() => {
    const compare = folderComparator("custom", i18n.language);
    return [...(folderChildren(collections).get(parentId) || [])].sort(compare);
  }, [collections, parentId, i18n.language]);
  if (!parentId || !children.length) return null;

  return (
    <div data-subcollections="true" aria-label={t("gallery.subcollections")} className="mb-3 grid gap-2 px-1 [grid-template-columns:repeat(auto-fill,minmax(min(100%,200px),1fr))]">
      {children.map((col) => {
        const cover = col.cover_preview_paths?.[0];
        const count = col.subtree_count ?? col.item_count ?? 0;
        return (
          <button
            key={col.collection_id}
            type="button"
            data-subcollection-id={col.collection_id}
            data-drop-target={dropId === col.collection_id ? "true" : undefined}
            title={col.name}
            onClick={() => onOpen?.(col.collection_id)}
            onDragOver={(event) => {
              if (!carriesPhotos(event)) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = onMovePhotos && moveKeyHeld(event) ? "move" : "copy";
              setDropId(col.collection_id);
            }}
            onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setDropId((current) => (current === col.collection_id ? null : current)); }}
            onDrop={(event) => {
              const ids = draggedAssetIds(event);
              setDropId(null);
              if (!ids.length) return;
              event.preventDefault();
              event.stopPropagation();
              window.__mediaWorkspaceDraggingAssetId = null;
              window.__mediaWorkspaceDraggingAssetIds = null;
              if (onMovePhotos && moveKeyHeld(event)) void onMovePhotos(col.collection_id, ids);
              else void onAddPhotos?.(col.collection_id, ids);
            }}
            className={cx(
              "flex min-w-0 cursor-pointer items-center gap-2.5 rounded-lg bg-[var(--fill)] p-1.5 pr-3 text-left transition-colors hover:bg-hover",
              dropId === col.collection_id && "bg-hover ring-1 ring-inset ring-accent/45",
            )}
          >
            {cover ? (
              <img src={localFileUrl(cover)} alt="" draggable={false} loading="lazy" className="h-10 w-10 shrink-0 rounded-md object-cover" />
            ) : (
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-[var(--fill-2)] text-muted2"><Album className="h-4 w-4 stroke-[1.6]" /></span>
            )}
            <span className="min-w-0 flex-1">
              <span data-subcollection-name="true" className="block truncate text-[12.5px] text-text">{col.name}</span>
              <span className="block truncate text-[11px] text-muted2">{t("sidebar.folderMeta", { count })}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
