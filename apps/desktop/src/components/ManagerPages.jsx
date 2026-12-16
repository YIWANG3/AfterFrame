// The manager page's smart collections tab (ManagerTabs.jsx): every smart
// collection, as cards or a list, searchable and sortable. The Collections tab
// is FoldersView, the Folders tab DiskFoldersManager. Each card opens its
// place in the gallery; a right click (or the card's ⋯) has what the sidebar
// row's menu has.
import { coverImagePath } from "./galleryRepair";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Download, FileSpreadsheet, FolderInput, ListFilter, MoreHorizontal, Pencil, SlidersHorizontal, Trash2 } from "lucide-react";
import { ManagerEmptyState, ManagerToolbar } from "./managerChrome";
import api from "../api";
import { usePref } from "../hooks/usePref";
import { oneOf } from "../utils/prefs";
import { localFileUrl } from "../utils/format";
import FaceMenu from "./FaceMenu";
import InlineEdit from "./InlineEdit";
import ManagerTabs from "./ManagerTabs";

// How many cards fetch a cover photo; past that they show the icon.
const COVER_LIMIT = 120;

// The first photo each card's place shows, fetched once per key.
function useCovers(entries) {
  const [covers, setCovers] = useState({});
  const key = entries.slice(0, COVER_LIMIT).map((entry) => entry.key).join("|");
  useEffect(() => {
    let cancelled = false;
    const missing = entries.slice(0, COVER_LIMIT).filter((entry) => !(entry.key in covers));
    if (!missing.length) return undefined;
    (async () => {
      const next = {};
      for (const entry of missing) {
        try {
          const rows = await api.browseImages({ status: "all", base: entry.base, limit: 1, offset: 0 });
          next[entry.key] = coverImagePath(rows?.[0]);
        } catch { next[entry.key] = null; }
        if (cancelled) return;
      }
      setCovers((prev) => ({ ...prev, ...next }));
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return covers;
}

function Cover({ path, icon: Icon }) {
  return path ? (
    <img src={localFileUrl(path)} alt="" draggable={false} loading="lazy" className="h-full w-full object-cover" />
  ) : (
    <div className="flex h-full w-full items-center justify-center bg-[var(--fill-2)] text-muted2">
      <Icon className="h-6 w-6 stroke-[1.4]" />
    </div>
  );
}

const byName = (locale) => (a, b) => String(a.name || "").localeCompare(String(b.name || ""), locale, { numeric: true, sensitivity: "base" });

// ── Smart Collections ──

const SMART_SORTS = ["name", "count"];

export function SmartCollectionsPage({ collections, tab, onTab, counts, onOpen, onEditRules, onRename, onDelete, onSnapshot, onExportPickList, onExportTree, onNew }) {
  const { t, i18n } = useTranslation("nav");
  const [query, setQuery] = useState("");
  const [sort, setSort] = usePref("manager.smartSort", "name", oneOf(SMART_SORTS));
  const [view, setView] = usePref("manager.smartView", "grid", oneOf(["grid", "list"]));
  const [menu, setMenu] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const smartCount = (collections || []).filter((c) => c.kind === "smart").length;
  const smart = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const list = (collections || []).filter((c) => c.kind === "smart" && (!needle || String(c.name).toLowerCase().includes(needle)));
    return list.sort(sort === "count" ? (a, b) => (b.item_count || 0) - (a.item_count || 0) : byName(i18n.language));
  }, [collections, query, sort, i18n.language]);
  const covers = useCovers(smart.filter((c) => c.rules).map((c) => ({ key: `${c.collection_id}:${c.item_count || 0}`, base: c.rules })));
  const coverOf = (c) => covers[`${c.collection_id}:${c.item_count || 0}`];
  const open = (c) => c.rules && onOpen?.(c);
  const menuItems = (c) => [
    c.rules && { key: "edit-rules", icon: SlidersHorizontal, label: t("sidebar.editSmartRules"), onClick: () => onEditRules?.(c) },
    c.rules && { key: "snapshot", icon: FolderInput, label: t("sidebar.snapshotToFolder"), onClick: () => onSnapshot?.(c) },
    c.rules && onExportPickList && { key: "export-csv", icon: FileSpreadsheet, label: t("pickList.collectionAction"), onClick: () => onExportPickList(c.collection_id) },
    c.rules && onExportTree && { key: "export-tree", icon: Download, label: t("exportTree"), onClick: () => onExportTree(c) },
    { key: "rename", icon: Pencil, label: t("sidebar.rename"), onClick: () => setEditingId(c.collection_id) },
    { key: "delete", icon: Trash2, label: t("sidebar.delete"), danger: true, onClick: () => onDelete?.(c.collection_id) },
  ].filter(Boolean);
  const name = (c) => (editingId === c.collection_id ? (
    <InlineEdit initial={c.name} onConfirm={async (next) => { await onRename?.(c.collection_id, next); setEditingId(null); }} onCancel={() => setEditingId(null)} />
  ) : <div className="truncate text-[13px] text-text" title={c.name}>{c.name}</div>);

  return (
    <div data-testid="workspace-split" data-manager-page="smart" className="library-view relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <ManagerToolbar
        tabs={<ManagerTabs tab={tab} onTab={onTab} counts={counts} />}
        onNew={onNew}
        newLabel={t("sidebar.newSmart")}
        query={query}
        setQuery={setQuery}
        placeholder={t("manager.searchSmart")}
        sort={sort}
        setSort={setSort}
        sorts={SMART_SORTS}
        view={view}
        setView={setView}
      />
      <main data-testid="gallery-scroll" className="min-h-0 flex-1 overflow-y-auto p-6 pb-24">
        {!smartCount ? (
          <ManagerEmptyState
            testId="manager-empty"
            icon={ListFilter}
            title={t("manager.noSmart")}
            hint={t("manager.noSmartHint")}
            action={onNew ? { label: t("sidebar.newSmart"), onClick: onNew } : null}
          />
        ) : !smart.length ? (
          <div className="px-1 py-6 text-[12px] text-muted2">{t("manager.noMatches", { query: query.trim() })}</div>
        ) : view === "grid" ? (
          <div className="grid gap-x-4 gap-y-5 [grid-template-columns:repeat(auto-fill,minmax(168px,1fr))]">
            {smart.map((c) => (
              <div key={c.collection_id} data-manager-smart={c.collection_id} className="group/card relative cursor-pointer select-none" onClick={() => open(c)} onContextMenu={(event) => { event.preventDefault(); setMenu({ item: c, x: event.clientX, y: event.clientY }); }}>
                <div className="relative aspect-square overflow-hidden rounded-xl border border-border/40 group-hover/card:border-accent/40">
                  <Cover path={coverOf(c)} icon={ListFilter} />
                  <button type="button" aria-label={t("manager.more")} onClick={(event) => { event.stopPropagation(); setMenu({ item: c, x: event.clientX, y: event.clientY }); }} className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded bg-black/45 text-white opacity-0 transition group-hover/card:opacity-100">
                    <MoreHorizontal className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="mt-2 min-w-0">
                  {name(c)}
                  <div className="mt-0.5 truncate text-[11px] text-muted2">{t("sidebar.folderMeta", { count: c.item_count || 0 })}</div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <table className="w-full border-collapse text-[12px]">
            <tbody>
              {smart.map((c) => (
                <tr key={c.collection_id} data-manager-smart={c.collection_id} className="cursor-pointer border-b border-border/40 hover:bg-hover/50" onClick={() => open(c)} onContextMenu={(event) => { event.preventDefault(); setMenu({ item: c, x: event.clientX, y: event.clientY }); }}>
                  <td className="py-2 pl-1"><span className="flex items-center gap-2"><ListFilter className="h-4 w-4 shrink-0 stroke-[1.6] text-muted2" />{name(c)}</span></td>
                  <td className="w-24 py-2 pr-2 text-right tabular-nums text-muted2">{c.item_count || 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </main>
      {menu && <FaceMenu testId="manager-smart-menu" position={menu} items={menuItems(menu.item)} onClose={() => setMenu(null)} />}
    </div>
  );
}
