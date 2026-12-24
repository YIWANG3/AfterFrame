// The list of LUTs (docs/lut-plan.md §4): the current photo through each LUT
// in the library, grouped by folder; the chosen one's strength; import and
// "add a folder" (read in place, no copy). Presentational: useLutTool owns
// the state, EditorOverlay draws the graded photo.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Search, FileInput, FolderPlus, FolderOpen, Eye, X,
  Trash2, Tag, Undo2, Redo2, Plus, ChevronsDownUp, ChevronsUpDown,
  Star, StarOff, Grid2x2, Grid3x3,
} from "lucide-react";
import api from "../../../src/api";
import { Spinner, TextInput } from "../../../src/ui";
import FooterButton from "../../../src/components/editor/components/FooterButton";
import FaceMenu from "../../../src/components/FaceMenu";
import { formatBytes } from "../../../src/utils/format";
import { insideRefs, useLayer, useOwnsKeys } from "../../../src/ui/layers";
import LutList, { LogBadge } from "./LutList";
import { LutFault, LutStrength } from "./LutRow";

// "+ Add LUTs": the two ways in, each saying in one line what it does to the
// user's files — two bare icons left people guessing which was which. `tool`:
// useLutTool's. In the row over the page (PanelHeader), which is not the panel's.
export function AddLuts({ tool: { importing, importPaths, addFolder } }) {
  const { t } = useTranslation("lut");
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  // A layer over the editor (ui/layers.js): Escape closes the menu alone, and
  // the arrows stop stepping through the LUTs while it is open.
  useLayer(open, { kind: "popover", onEscape: () => setOpen(false), contains: insideRefs(ref) });
  useEffect(() => {
    if (!open) return undefined;
    const down = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    document.addEventListener("pointerdown", down);
    return () => document.removeEventListener("pointerdown", down);
  }, [open]);
  // What each way does to the files is the hover hint, not text under it.
  const item = (testId, Icon, title, hint, onClick) => (
    <button
      type="button"
      data-testid={testId}
      title={hint}
      className="flex w-full items-center gap-2.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-left text-[12px] text-text transition-colors hover:bg-hover"
      onClick={() => { setOpen(false); onClick(); }}
    >
      <Icon className="h-3.5 w-3.5 shrink-0 text-muted" />
      {title}
    </button>
  );
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        data-testid="lut-add"
        className="flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] text-text transition-colors hover:bg-hover disabled:opacity-50"
        onClick={() => setOpen((v) => !v)}
        disabled={importing}
        aria-expanded={open}
      >
        {/* Busy in place: text below would change the panel's height. */}
        {importing ? <Spinner className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
        {importing ? t("importing") : t("add")}
      </button>
      {open ? (
        <div className="absolute right-0 top-8 z-30 w-max rounded-lg border border-border/60 bg-chrome p-1 shadow-overlay" data-testid="lut-add-menu">
          {item("lut-import", FileInput, t("importFiles"), t("importFilesHint"), () => importPaths(null))}
          {item("lut-add-folder", FolderPlus, t("addFolderShort"), t("addFolderHint"), addFolder)}
        </div>
      ) : null}
    </div>
  );
}

// The chosen LUT's particulars: its cube size and where it's kept; the full
// path on hover. (Its whole name is the heading above, wrapped, not cut.)
function LutInfo({ entry, library, t }) {
  const folder = entry.source === "folder"
    ? (library?.folders || []).find((f) => f.path === entry.root)?.name || entry.root?.split(/[\\/]/).pop()
    : null;
  return (
    <div className="mt-1 flex items-center gap-1 text-[10.5px] leading-snug text-muted2" data-testid="lut-info" title={entry.path}>
      <span className="min-w-0 flex-1 truncate">
        {[
          entry.lutSize ? `${entry.lutSize}³` : null,
          folder ? t("infoFolder", { name: folder }) : t("infoLibrary"),
        ].filter(Boolean).join(" · ")}
      </span>
      <button
        type="button"
        className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted2 transition-colors hover:bg-hover hover:text-text"
        onClick={() => api.revealLut(entry.id)}
        title={t("revealInFinder")}
        aria-label={t("revealInFinder")}
        data-testid="lut-info-reveal"
      >
        <FolderOpen className="h-3 w-3" />
      </button>
    </div>
  );
}

function baseLabel(base, t) {
  if (!base) return null;
  return t(`base.${base}`);
}

/**
 * @param {object} props
 *   tool: useLutTool's; lut: the LUT that is on, or null; base: useLutSource's
 *   onBack(): Escape in the search goes back to the photo's panel. With it the panel is a page:
 *     its title, the way back and AddLuts stand in the row over it, and Undo and Redo at its
 *     foot
 */
export default function LutPanel({
  tool, lut, base, onUndo, onRedo, canUndo, canRedo, onBack = null,
}) {
  const { t } = useTranslation("lut");
  const scrollRef = useRef(null);
  const [menu, setMenu] = useState(null); // { x, y, entry }
  const [dropActive, setDropActive] = useState(false);
  const {
    library, loading, importing, query, setQuery, groups, collapsed, toggleCollapsed, scrollTop, errors, fault,
    select, browseTo, cursor, toggleFavorite, view, setView,
    setStrength, importPaths, addFolder, relocateFolder, removeFolder, setLogMark, trash,
    grading, setComparing, stopComparing, requestThumb, cancelThumb, thumbs, thumbAspect,
  } = tool;
  const selectedEntry = lut ? library?.luts?.find((l) => l.id === lut.id) : null;
  // Once there are LUTs the panel keeps its full height: a filter or search
  // that leaves a few mustn't shrink it and move everything under the pointer.
  const total = library?.luts?.length || 0;
  const unavailableFolders = (library?.folders || []).filter((f) => !f.available);
  // A LUT can be in two of them.
  const count = useMemo(() => new Set(groups.flatMap((g) => g.luts.map((l) => l.id))).size, [groups]);
  const allCollapsed = groups.length > 0 && groups.every((g) => collapsed.has(g.key));

  // Opened again, the list is where it was left.
  useLayoutEffect(() => {
    scrollRef.current.scrollTop = scrollTop.current;
  }, [scrollTop]);

  const isFileDrag = (event) => [...(event.dataTransfer?.types || [])].includes("Files");
  async function handleDrop(event) {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    event.stopPropagation();
    setDropActive(false);
    const paths = [...(event.dataTransfer?.files || [])]
      .map((file) => api.getPathForFile(file) || file.path)
      .filter(Boolean);
    if (paths.length) await importPaths(paths);
  }

  // ← → step through the LUTs on screen in the order shown, ↑ ↓ to the cell
  // above or below (the last of a shorter row), across group headers;
  // collapsed groups are skipped. From the cell last chosen. Typing in the
  // search box keeps its arrows.
  const columns = view.columns;
  const stepRef = useRef(null);
  // The arrows are the editor's: not while a menu, a dialog or Settings is
  // over it (ui/layers.js).
  const ownsKeys = useOwnsKeys();
  stepRef.current = (key) => {
    const rows = [];
    for (const g of groups) {
      if (collapsed.has(g.key)) continue;
      for (let i = 0; i < g.luts.length; i += columns) {
        rows.push(g.luts.slice(i, i + columns).map((entry) => ({ groupKey: g.key, entry })));
      }
    }
    const cells = rows.flat();
    if (!cells.length) return false;
    let at = cursor ? cells.findIndex((c) => c.groupKey === cursor.groupKey && c.entry.id === cursor.id) : -1;
    if (at < 0 && lut) at = cells.findIndex((c) => c.entry.id === lut.id);
    let target = cells[0];
    if (at >= 0 && (key === "ArrowLeft" || key === "ArrowRight")) {
      target = cells[Math.min(cells.length - 1, Math.max(0, at + (key === "ArrowLeft" ? -1 : 1)))];
    } else if (at >= 0) {
      let row = 0;
      let start = 0;
      while (start + rows[row].length <= at) start += rows[row++].length;
      const next = rows[row + (key === "ArrowUp" ? -1 : 1)];
      target = next ? next[Math.min(at - start, next.length - 1)] : cells[at];
    }
    if (target === cells[at]) return true;
    browseTo(target.entry, target.groupKey);
    return true;
  };
  useEffect(() => {
    const onKey = (event) => {
      if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.defaultPrevented) return;
      if (!ownsKeys()) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return;
      if (stepRef.current(event.key)) event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ownsKeys]);

  const openMenu = useCallback((event, entry) => {
    event.preventDefault();
    setMenu({ x: event.clientX, y: event.clientY, entry });
  }, []);
  const menuItems = menu ? [
    menu.entry.favorite
      ? { key: "unfav", icon: StarOff, label: t("unfavorite"), onClick: () => toggleFavorite(menu.entry) }
      : { key: "fav", icon: Star, label: t("favorite"), onClick: () => toggleFavorite(menu.entry) },
    { key: "reveal", icon: FolderOpen, label: t("revealInFinder"), onClick: () => api.revealLut(menu.entry.id) },
    menu.entry.log
      ? { key: "unmark", icon: Tag, label: t("unmarkLog"), onClick: () => setLogMark(menu.entry, false) }
      : { key: "mark", icon: Tag, label: t("markLog"), onClick: () => setLogMark(menu.entry, true) },
    ...(menu.entry.source === "library"
      ? [{ key: "trash", icon: Trash2, label: t("moveToTrash"), danger: true, onClick: () => trash(menu.entry) }]
      : []),
  ] : [];

  const libraryFolder = library ? (
    <button
      type="button"
      className={[
        "flex items-center gap-1.5 text-left text-[10.5px] text-muted2 transition-colors hover:text-text",
        onBack ? "ml-auto min-w-0 px-1 py-1" : "border-t border-border/60 px-4 py-2",
      ].join(" ")}
      onClick={() => api.openCacheDir?.("luts")}
      title={library.library?.dir}
      data-testid="lut-library-footer"
    >
      <FolderOpen className="h-3 w-3 shrink-0" />
      <span className="truncate">
        {t("libraryFooter", { count: library.library?.count || 0, size: formatBytes(library.library?.bytes) || "0 MB" })}
      </span>
    </button>
  ) : null;
  const height = total > 0 ? "h-[calc(100vh-10rem)]" : "max-h-[calc(100vh-10rem)]";

  return (
    <div
      className={["relative flex flex-col", onBack ? "min-h-0 flex-1" : height].join(" ")}
      data-testid="lut-panel"
      onDragOver={(event) => {
        if (!isFileDrag(event)) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = "copy";
        if (!dropActive) setDropActive(true);
      }}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setDropActive(false); }}
      onDrop={handleDrop}
    >
      <div className={["border-b border-border/60 px-4 empty:hidden", onBack ? "pb-3 pt-1" : "py-3"].join(" ")}>
        {onBack ? null : (
          <div className="flex items-center justify-between">
            <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted2">{t("title")}</div>
            <div className="flex items-center gap-1">
              <button type="button" className="flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-text disabled:opacity-35" onClick={onUndo} disabled={!canUndo} title={t("undo")} aria-label={t("undo")}>
                <Undo2 className="h-3.5 w-3.5" />
              </button>
              <button type="button" className="flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-text disabled:opacity-35" onClick={onRedo} disabled={!canRedo} title={t("redo")} aria-label={t("redo")}>
                <Redo2 className="h-3.5 w-3.5" />
              </button>
              <AddLuts tool={tool} />
            </div>
          </div>
        )}
        {base ? (
          <div className="mt-1.5 flex items-center gap-1.5 text-[10.5px] leading-snug text-muted2 first:mt-0" data-testid="lut-base" data-base={base}>
            {base === "rendering" ? <Spinner className="h-3 w-3" /> : null}
            {baseLabel(base, t)}
          </div>
        ) : null}

        {lut ? (
          <div className="mt-3 rounded-lg bg-app px-3 py-2.5 first:mt-0" data-testid="lut-selected">
            <div className="flex items-center gap-2">
              <span className="line-clamp-2 min-w-0 flex-1 break-words text-[12px] font-medium leading-snug text-text" title={lut.name} data-testid="lut-selected-name">{lut.name}</span>
              {selectedEntry?.log ? <LogBadge t={t} /> : null}
              {selectedEntry ? (
                <button
                  type="button"
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted transition-colors hover:bg-hover hover:text-text"
                  onClick={() => toggleFavorite(selectedEntry)}
                  title={selectedEntry.favorite ? t("unfavorite") : t("favorite")}
                  aria-label={selectedEntry.favorite ? t("unfavorite") : t("favorite")}
                  aria-pressed={!!selectedEntry.favorite}
                  data-testid="lut-favorite-toggle"
                >
                  <Star className={["h-3.5 w-3.5", selectedEntry.favorite ? "fill-amber-300 text-amber-300" : ""].join(" ")} />
                </button>
              ) : null}
              <button
                type="button"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted transition-colors hover:bg-hover hover:text-text"
                onClick={() => select(null)}
                title={t("remove")}
                aria-label={t("remove")}
                data-testid="lut-clear"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            {selectedEntry ? <LutInfo entry={selectedEntry} library={library} t={t} /> : null}
            <LutFault fault={fault} />
            {selectedEntry?.log && !fault ? (
              <div className="mt-1.5 text-[10.5px] leading-snug text-amber-300/80">{t("logHint")}</div>
            ) : null}
            <LutStrength strength={lut.strength ?? 1} onStrength={setStrength} />
            <button
              type="button"
              data-testid="lut-compare"
              className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-md border border-border/60 py-1.5 text-[11px] text-muted transition-colors hover:bg-hover hover:text-text active:bg-selected"
              onPointerDown={(e) => { e.currentTarget.setPointerCapture?.(e.pointerId); setComparing(true); }}
              onPointerUp={stopComparing}
              onPointerCancel={stopComparing}
              onLostPointerCapture={stopComparing}
            >
              <Eye className="h-3.5 w-3.5" />
              {grading ? t("applying") : t("holdToCompare")}
            </button>
          </div>
        ) : null}

        {/* What is looked for, and how big. */}
        {total > 0 ? (
          <div className="mt-3 flex items-center gap-1 first:mt-0">
            <div className="relative mr-1 min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted2" />
              <TextInput
                size="md"
                value={query}
                onChange={setQuery}
                // The editor leaves Escape to its fields (ui/layers.js).
                onKeyDown={onBack ? (event) => {
                  if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
                  event.preventDefault();
                  onBack();
                } : undefined}
                placeholder={t("search")}
                data-testid="lut-search"
                className="w-full pl-7"
              />
            </div>
            {[[2, Grid2x2, t("largeThumbs")], [3, Grid3x3, t("smallThumbs")]].map(([cols, Icon, label]) => (
              <button
                key={cols}
                type="button"
                data-testid={`lut-columns-${cols}`}
                aria-pressed={columns === cols}
                title={label}
                aria-label={label}
                className={[
                  "flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-colors",
                  columns === cols ? "bg-selected text-text" : "text-muted hover:bg-hover hover:text-text",
                ].join(" ")}
                onClick={() => setView({ columns: cols })}
              >
                <Icon className="h-3.5 w-3.5" />
              </button>
            ))}
          </div>
        ) : null}

        {/* Added folders that can't be read: moved, renamed, or the drive is
            away. Nothing to show for them in the list, so say it here. */}
        {unavailableFolders.map((folder) => (
          <div key={folder.path} className="mt-2 rounded-md bg-amber-500/10 px-2.5 py-2" data-testid="lut-folder-missing">
            <div className="text-[10.5px] leading-snug text-amber-300" title={folder.path}>
              {t("folderMissing", { name: folder.name })}
            </div>
            <div className="mt-1.5 flex gap-1.5">
              <button type="button" className="rounded px-2 py-1 text-[10.5px] text-text hover:bg-hover" onClick={() => relocateFolder(folder.path)}>
                {t("relocate")}
              </button>
              <button type="button" className="rounded px-2 py-1 text-[10.5px] text-muted hover:bg-hover hover:text-text" onClick={() => removeFolder(folder.path)}>
                {t("removeFolder")}
              </button>
            </div>
          </div>
        ))}

        {total > 0 ? (
          <>
            {/* What the list shows: everything or the favourites, Log LUTs or not. */}
            <div className="mt-2 flex items-center gap-1" data-testid="lut-filters">
              {[["all", t("filterAll")], ["favorites", t("filterFavorites")]].map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  data-testid={`lut-filter-${key}`}
                  aria-pressed={view.filter === key}
                  className={[
                    "rounded-md px-2 py-1 text-[11px] transition-colors",
                    view.filter === key ? "bg-selected text-text" : "text-muted hover:bg-hover hover:text-text",
                  ].join(" ")}
                  onClick={() => setView({ filter: key })}
                >
                  {label}
                </button>
              ))}
              <button
                type="button"
                data-testid="lut-hide-log"
                aria-pressed={view.hideLog}
                className={[
                  "ml-auto rounded-md px-2 py-1 text-[11px] transition-colors",
                  view.hideLog ? "bg-selected text-text" : "text-muted hover:bg-hover hover:text-text",
                ].join(" ")}
                onClick={() => setView({ hideLog: !view.hideLog })}
                title={t("hideLogHint")}
              >
                {t("hideLog")}
              </button>
            </div>
            {/* How many, and all groups open or shut. As high without that. */}
            <div className="mt-1.5 flex min-h-6 items-center gap-1 text-[10.5px] text-muted2">
              <span className="min-w-0 flex-1 truncate" data-testid="lut-count">
                {t("groupsSummary", { groups: groups.filter((g) => !g.special).length, count })}
              </span>
              {groups.length > 1 ? (
                <button
                  type="button"
                  data-testid="lut-toggle-all"
                  className="flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-muted transition-colors hover:bg-hover hover:text-text"
                  onClick={() => toggleCollapsed()}
                >
                  {allCollapsed ? <ChevronsUpDown className="h-3 w-3" /> : <ChevronsDownUp className="h-3 w-3" />}
                  {allCollapsed ? t("expandAll") : t("collapseAll")}
                </button>
              ) : null}
            </div>
          </>
        ) : null}
      </div>

      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto px-3 py-2"
        data-testid="lut-list"
        onScroll={(event) => { scrollTop.current = event.currentTarget.scrollTop; }}
      >
        {total === 0 ? (
          <div className="flex flex-col items-center gap-3 px-2 py-6 text-center">
            <div className="text-[12px] text-text">{loading ? t("loading") : t("empty")}</div>
            {!loading ? (
              <div className="flex flex-col gap-2 self-stretch">
                {/* accentInk: the accent is white in the dark theme, near-black in the light one. */}
                <button
                  type="button"
                  data-testid="lut-empty-import"
                  title={t("importFilesHint")}
                  className="rounded-md bg-[rgb(var(--accent-color))] px-3 py-2 text-[11.5px] font-medium text-accentInk transition-all hover:brightness-110 disabled:opacity-50"
                  onClick={() => importPaths(null)}
                  disabled={importing}
                >
                  {importing ? t("importing") : t("importFiles")}
                </button>
                <button
                  type="button"
                  data-testid="lut-empty-add-folder"
                  title={t("addFolderHint")}
                  className="rounded-md border border-border/60 px-3 py-2 text-[11.5px] text-text hover:bg-hover"
                  onClick={addFolder}
                >
                  {t("addFolderShort")}
                </button>
              </div>
            ) : null}
            {!loading ? <div className="text-[10.5px] text-muted2">{t("emptyHint")}</div> : null}
          </div>
        ) : groups.length === 0 ? (
          <div className="px-2 py-6 text-center text-[11px] leading-relaxed text-muted" data-testid="lut-no-match">
            {view.filter === "favorites" && !query.trim() && !(library?.luts || []).some((l) => l.favorite)
              ? t("noFavorites")
              : t("noMatch")}
          </div>
        ) : (
          <LutList
            groups={groups}
            collapsed={collapsed}
            cursor={cursor}
            errors={errors}
            thumbs={thumbs}
            aspect={thumbAspect}
            lutId={lut?.id ?? null}
            columns={columns}
            scrollRef={scrollRef}
            onRequest={requestThumb}
            onCancel={cancelThumb}
            onSelect={select}
            onMenu={openMenu}
            onToggle={toggleCollapsed}
            t={t}
          />
        )}
      </div>

      {onBack ? (
        <div className="flex items-center gap-1 border-t border-border/60 px-3 py-2">
          <FooterButton icon={Undo2} onClick={onUndo} disabled={!canUndo} title={t("undo")} />
          <FooterButton icon={Redo2} onClick={onRedo} disabled={!canRedo} title={t("redo")} />
          {libraryFolder}
        </div>
      ) : libraryFolder}

      {dropActive ? (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-xl bg-app/70" data-testid="lut-drop-hint">
          <div className="rounded-lg border border-dashed border-border bg-chrome px-4 py-3 text-[12px] text-text">{t("dropHint")}</div>
        </div>
      ) : null}

      {menu ? <FaceMenu position={{ x: menu.x, y: menu.y }} items={menuItems} onClose={() => setMenu(null)} /> : null}
    </div>
  );
}
