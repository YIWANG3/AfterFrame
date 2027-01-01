import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import useDismiss from "../../../src/ui/useDismiss";
import { Z } from "../../../src/ui";
import { useTranslation } from "react-i18next";
import { createPortal } from "react-dom";
import { Star, Trash2, FolderOpen, Sticker, Eye } from "lucide-react";
import { localFileUrl, fileName, stickerLabel } from "../../../src/utils/format";
import LibraryToolbar from "../../../src/components/LibraryToolbar";
import { DetailRow, Section } from "../../../src/components/inspector/InspectorPrimitives";
import api from "../../../src/api";
import { confirmStickerDelete } from "./confirmDelete";
import useStickerViewKeys from "./useStickerViewKeys";

// The Stickers library view (the sticker feature module's `sidebarView`),
// slotted into the main App layout: View replaces Toolbar+Gallery in the
// centre pane and Inspector the asset inspector on the right while it is the
// active view; useView holds its state. Same chrome language as the photo
// gallery — square thumbs only, no filter/sort/display modes, just search.

const THUMB_MIN = 180;
const GAP = 12;

/* ─── Top toolbar — replacement for Toolbar.jsx ─────────────── */

function StickerToolbar({ count, query, setQuery }) {
  const { t } = useTranslation("sticker", { keyPrefix: "view" });
  return (
    <LibraryToolbar
      icon={Sticker}
      title={t("title")}
      count={count}
      query={query}
      onQueryChange={setQuery}
      searchPlaceholder={t("search")}
    />
  );
}

/* ─── Main grid area — replacement for Gallery.jsx ───────────── */

function StickerGallery({ stickers, query, selectedId, onSelect, onDelete, loading }) {
  const { t } = useTranslation("sticker", { keyPrefix: "view" });
  const [contextMenu, setContextMenu] = useState(null);
  const filtered = useMemo(() => {
    if (!query?.trim()) return stickers;
    const q = query.trim().toLowerCase();
    return stickers.filter((s) =>
      stickerLabel(s).toLowerCase().includes(q) ||
      (s.sourcePath || "").toLowerCase().includes(q),
    );
  }, [stickers, query]);

  if (loading) {
    return <div className="grid h-full place-items-center text-[13px] text-muted">{t("loading")}</div>;
  }
  if (filtered.length === 0) {
    return <EmptyState query={query} />;
  }

  return (
    <div data-testid="gallery-scroll" className="h-full overflow-y-auto p-4">
      <div
        className="grid"
        data-sticker-grid="true"
        style={{
          gridTemplateColumns: `repeat(auto-fill, minmax(${THUMB_MIN}px, 1fr))`,
          gap: `${GAP}px`,
        }}
      >
        {filtered.map((s) => (
          <StickerCard
            key={s.id}
            sticker={s}
            selected={selectedId === s.id}
            onSelect={() => onSelect(s)}
            onContextMenu={(e) => {
              e.preventDefault();
              onSelect(s);
              setContextMenu({ x: e.clientX, y: e.clientY, sticker: s });
            }}
          />
        ))}
      </div>
      {contextMenu && (
        <StickerContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          onReveal={() => api.revealPath(contextMenu.sticker.path)}
          onDelete={() => onDelete?.(contextMenu.sticker)}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  );
}

function StickerCard({ sticker, selected, onSelect, onContextMenu }) {
  const title = stickerLabel(sticker);
  return (
    <button
      type="button"
      data-sticker-card={sticker.id}
      onClick={onSelect}
      onContextMenu={onContextMenu}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "copy";
        e.dataTransfer.setData("application/x-afterframe-sticker", JSON.stringify({
          id: sticker.id, path: sticker.path,
        }));
      }}
      className="group flex flex-col text-left focus:outline-none"
    >
      <div
        className={[
          "relative aspect-square overflow-hidden rounded-app bg-checker transition-all duration-200",
          selected
            ? "ring-2 ring-accent shadow-glow"
            : "ring-1 ring-border/40 group-hover:ring-accent/40 group-hover:shadow-card-hover",
        ].join(" ")}
      >
        <img
          src={localFileUrl(sticker.thumbPath || sticker.path)}
          alt=""
          className="h-full w-full object-contain p-2"
          draggable={false}
        />
        {sticker.starred && (
          <div className="absolute left-1.5 top-1.5 rounded-full bg-black/45 p-0.5">
            <Star className="h-3 w-3 fill-[rgb(225,180,105)] text-[rgb(225,180,105)]" />
          </div>
        )}
      </div>
      <div className="truncate px-0.5 pt-1.5 text-[11px] text-muted" title={title}>
        {title}
      </div>
    </button>
  );
}

function StickerContextMenu({ x, y, onReveal, onDelete, onClose }) {
  const { t } = useTranslation("sticker", { keyPrefix: "view" });
  const ref = useRef(null);
  const [pos, setPos] = useState({ x, y });
  useDismiss(ref, onClose);

  // Clamp to viewport
  useEffect(() => {
    if (!ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    let nx = x, ny = y;
    if (x + rect.width > window.innerWidth - 8) nx = x - rect.width;
    if (y + rect.height > window.innerHeight - 8) ny = Math.max(8, y - rect.height);
    setPos({ x: nx, y: ny });
  }, [x, y]);

  return createPortal(
    <div
      ref={ref}
      className="fixed min-w-[200px] rounded-md border border-border/60 bg-chrome p-1 shadow-menu"
      style={{ left: `${pos.x}px`, top: `${pos.y}px`, zIndex: Z.popover }}
    >
      <MenuItem icon={Eye} label={t("reveal")} onClick={() => { onReveal?.(); onClose(); }} />
      <div className="my-1 border-t border-border/40" />
      <MenuItem icon={Trash2} label={t("deleteSticker")} onClick={() => { onDelete?.(); onClose(); }} danger />
    </div>,
    document.body,
  );
}

function MenuItem({ icon: Icon, label, onClick, danger }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "flex w-full rounded-md items-center gap-2.5 px-3 py-1.5 text-left text-[12px] transition-colors",
        danger
          ? "text-[rgb(var(--error-color))] hover:bg-[rgb(var(--error-color)/0.1)]"
          : "text-muted hover:bg-hover hover:text-text",
      ].join(" ")}
    >
      <Icon className="h-4 w-4" />
      {label}
    </button>
  );
}

function EmptyState({ query }) {
  const { t } = useTranslation("sticker", { keyPrefix: "view" });
  return (
    <div className="grid h-full place-items-center px-8 py-10">
      <div className="max-w-md rounded-lg border border-dashed border-border/60 px-8 py-10 text-center">
        <div className="text-[13px] text-text">
          {query ? t("noMatch", { query }) : t("noStickers")}
        </div>
        <div className="mt-2 text-[12px] leading-relaxed text-muted2">
          {query
            ? t("tryDifferent")
            : t("emptyHint")}
        </div>
      </div>
    </div>
  );
}

/* ─── Right pane — replacement for Inspector.jsx ─────────────── */

function StickerInspector({ sticker, onStar }) {
  const { t } = useTranslation("sticker", { keyPrefix: "view" });
  if (!sticker) {
    return (
      <aside className="flex h-full items-center justify-center overflow-y-auto bg-chrome px-4">
        <div className="text-center">
          <div className="text-[12px] text-muted">{t("selectSticker")}</div>
        </div>
      </aside>
    );
  }
  const dimensions = sticker.width && sticker.height
    ? `${sticker.width} × ${sticker.height}`
    : t("unknown");
  const created = sticker.createdAt ? new Date(sticker.createdAt).toLocaleString() : t("unknown");

  return (
    <aside className="flex h-full flex-col overflow-hidden border-l border-border/40 bg-chrome">
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        <div className="relative mb-4 flex h-[200px] items-center justify-center overflow-hidden rounded bg-checker">
          <img
            src={localFileUrl(sticker.thumbPath || sticker.path)}
            alt=""
            className="max-h-full max-w-full object-contain"
            draggable={false}
          />
          <span className="absolute left-2 top-2 rounded-full bg-black/45 px-1.5 py-0.5 text-[10px] font-medium text-white">
            PNG
          </span>
        </div>

        <div className="px-0.5">
          <h2 className="truncate text-[13px] font-medium leading-tight text-text" title={stickerLabel(sticker)}>
            {stickerLabel(sticker)}
          </h2>

          <Section title={t("sections.properties")}>
            <DetailRow label={t("rows.starred")}>
              <button
                type="button"
                onClick={onStar}
                className="p-0.5"
                title={sticker.starred ? t("unstar") : t("star")}
              >
                <Star
                  className={`h-4 w-4 ${sticker.starred ? "fill-[rgb(225,180,105)] text-[rgb(225,180,105)]" : "text-muted2/40 hover:text-muted2/60"}`}
                />
              </button>
            </DetailRow>
            <DetailRow label={t("rows.dimensions")}>{dimensions}</DetailRow>
            <DetailRow label={t("rows.format")}>{t("pngAlpha")}</DetailRow>
            <DetailRow label={t("rows.created")}>{created}</DetailRow>
          </Section>

          <Section title={t("sections.outline")}>
            <DetailRow label={t("rows.width")}>{sticker.outlineWidth ?? 0} px</DetailRow>
            <DetailRow label={t("rows.color")}>
              <div className="flex items-center gap-1.5">
                <div
                  className="h-3 w-3 rounded border border-border/60"
                  style={{ backgroundColor: sticker.outlineColor || "#ffffff" }}
                />
                <span className="font-mono text-[11px]">{(sticker.outlineColor || "#ffffff").toUpperCase()}</span>
              </div>
            </DetailRow>
          </Section>

          <Section title={t("sections.source")}>
            <DetailRow label={t("rows.file")}>
              <span className="truncate" title={sticker.sourcePath}>
                {sticker.sourceLabel || fileName(sticker.sourcePath) || "—"}
              </span>
            </DetailRow>
            {sticker.sourcePath ? (
              <DetailRow label={t("rows.path")}>
                <button
                  type="button"
                  onClick={() => api.revealPath(sticker.sourcePath)}
                  className="inline-flex items-center gap-1 text-[11px] text-muted hover:text-text"
                  title={sticker.sourcePath}
                >
                  <FolderOpen className="h-3 w-3" />
                  {t("showInFinder")}
                </button>
              </DetailRow>
            ) : null}
            <DetailRow label={t("rows.sticker")}>
              <button
                type="button"
                onClick={() => api.revealPath(sticker.path)}
                className="inline-flex items-center gap-1 text-[11px] text-muted hover:text-text"
              >
                <FolderOpen className="h-3 w-3" />
                {t("showPng")}
              </button>
            </DetailRow>
          </Section>

        </div>
      </div>
    </aside>
  );
}

/* ─── The view as App.jsx hosts it (features/index.js `sidebarViews`) ── */

// The centre pane. The split container keeps the gallery's testid, so the
// e2e helpers find the pane in either view.
export function View({ view }) {
  return (
    <>
      <StickerToolbar count={view.stickers.length} query={view.query} setQuery={view.setQuery} />
      <div data-testid="workspace-split" className="min-h-0 flex-1 overflow-hidden">
        <StickerGallery
          stickers={view.stickers}
          query={view.query}
          selectedId={view.selected?.id || null}
          onSelect={view.setSelected}
          onDelete={view.handleDelete}
          loading={view.loading}
        />
      </div>
    </>
  );
}

// The right-hand pane.
export function Inspector({ view }) {
  return <StickerInspector sticker={view.selected} onStar={view.handleStar} />;
}

// The view's state, which App holds for as long as it runs (App calls this on
// every render whichever view is showing — rules of hooks): the library and
// the selection, plus what App's own chrome needs from any feature view —
// `refresh` on entering it, `selected`, the items shaped for the Lightbox
// (`lightboxItems`, `lightboxIndex`, `onLightboxIndexChange`) and `handleKey`
// for the keys the view owns (true when it took the key).
export function useView({ lightboxOpen, setLightboxOpen }) {
  const stickerView = useStickerView();

  const lightboxItems = useMemo(() => {
    const q = (stickerView.query || "").trim().toLowerCase();
    const list = q
      ? stickerView.stickers.filter((s) =>
          (s.name || "").toLowerCase().includes(q) ||
          (s.sourceLabel || "").toLowerCase().includes(q) ||
          (s.sourcePath || "").toLowerCase().includes(q),
        )
      : stickerView.stickers;
    return list.map((s) => ({
      asset_id: s.id,
      image_path: s.path,
      image_preview_path: s.path,
      raw_preview_path: s.path,
      stem: s.name || s.sourceLabel || s.filename,
      image_metadata: { width: s.width, height: s.height },
    }));
  }, [stickerView.stickers, stickerView.query]);

  const lightboxIndex = useMemo(() => {
    if (!stickerView.selected) return 0;
    return Math.max(0, lightboxItems.findIndex((it) => it.asset_id === stickerView.selected.id));
  }, [lightboxItems, stickerView.selected]);

  const handleKey = useStickerViewKeys({ stickerView, items: lightboxItems, lightboxOpen, setLightboxOpen });

  function onLightboxIndexChange(idx) {
    const item = lightboxItems[idx];
    const sticker = stickerView.stickers.find((s) => s.id === item?.asset_id);
    if (sticker) stickerView.setSelected(sticker);
  }

  return { ...stickerView, lightboxItems, lightboxIndex, onLightboxIndexChange, handleKey };
}

/* ─── The library and the selection ─────────────────────────── */

function useStickerView() {
  const { t } = useTranslation("sticker");
  const [stickers, setStickers] = useState([]);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (!api.has("stickerList")) return;
    setLoading(true);
    try {
      const list = await api.stickerList();
      setStickers(list || []);
      setSelected((sel) => sel ? list.find((s) => s.id === sel.id) || null : null);
    } catch (err) {
      console.error("[StickerView] list failed", err); // what is shown stays
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const handleStar = useCallback(async () => {
    if (!selected) return;
    await api.stickerToggleStar(selected.id);
    refresh();
  }, [selected, refresh]);

  const handleDelete = useCallback(async (target) => {
    const sticker = target || selected;
    if (!sticker) return;
    if (!(await confirmStickerDelete(t, sticker))) return;
    await api.stickerDelete(sticker.id);
    setSelected((cur) => (cur?.id === sticker.id ? null : cur));
    refresh();
  }, [t, selected, refresh]);

  return { stickers, query, setQuery, selected, setSelected, loading, refresh, handleStar, handleDelete };
}
