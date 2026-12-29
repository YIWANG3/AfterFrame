import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Album, ArrowDown, ArrowUp, Compass, CornerDownLeft, Folder, Images, Search, Settings, Sparkles, Tag, UserRound, X, Zap } from "lucide-react";
import api from "../api";
import { sidebarViews } from "../../features/index.js";
import { matchShortcut } from "../shortcuts/store";
import { Button, Modal, cx } from "../ui";
import { TOP_LAYER_ATTR } from "../utils/topLayer";
import { navItems } from "../utils/format";
import { tagLabel } from "./annotation/tagStore";
import { folderName } from "./diskFolderTree";
import { SETTINGS_TABS } from "./SettingsOverlay";
import { collectionRows, quickJumpSearch } from "./quickJumpSearch";

const ICONS = { status: Images, view: Compass, manual: Album, smart: Sparkles, folder: Folder, tag: Tag, person: UserRound, settings: Settings, action: Zap };
const PAGE = 50;
const keyOf = (row) => row.kind + ":" + row.id;

// `ready`: the catalog's own rows (its collections) are in. Quick Jump opens before, as the
// app starts, with what doesn't need them.
function useDestinations({ ready, collections, folders, summary, gallery }) {
  const { t, i18n } = useTranslation("nav");
  const [extra, setExtra] = useState(null);
  const [dictionary, setDictionary] = useState(null);

  useEffect(() => {
    let closed = false;
    // Only the open dialog needs these. No per-key IPC, no scans or writes.
    // A busy sidecar must not hold up pinyin for already available rows.
    import("pinyin-pro").then(
      (module) => { if (!closed) setDictionary(module); },
      () => { if (!closed) setDictionary(false); },
    );
    Promise.allSettled([
      api.listTags({}),
      api.can("people") ? api.listPeopleGroups() : [],
    ]).then(([tags, people]) => {
      if (closed) return;
      const listed = tags.value || {};
      setExtra({
        tags: [...(listed.groups || []).flatMap((group) => group.tags || []), ...(listed.ungrouped || [])],
        people: people.value || [],
        partial: tags.status === "rejected" || people.status === "rejected",
      });
    });
    return () => { closed = true; };
  }, []);

  const search = useMemo(() => {
    const rows = navItems(summary).map(({ key }) => ({ kind: "status", id: key, name: t(`browse.${key}`) }));
    for (const id of ["discover", "tags", "people", "stats"]) {
      if (id === "people" && !api.can("people")) continue;
      if (id === "stats" && !api.has("catalogStats")) continue;
      rows.push({ kind: "view", id, name: t(`sidebar.${id}`) });
    }
    for (const { id, labelKey, cap } of sidebarViews) {
      if (api.can(cap)) rows.push({ kind: "view", id, name: t(labelKey) });
    }
    if (gallery) rows.push({ kind: "action", id: "findList", name: t("toolbar.findList") });
    rows.push({ kind: "action", id: "newSmart", name: t("sidebar.newSmart") });
    rows.push({ kind: "settings", id: "home", name: t("settings:title") });
    for (const tab of SETTINGS_TABS) {
      if (api.can(tab.cap)) rows.push({ kind: "settings", id: tab.id, name: t(tab.labelKey ?? `settings:tabs.${tab.key}`) });
    }
    for (const row of collectionRows(collections)) rows.push(row);
    for (const { path, name } of folders) rows.push({ kind: "folder", id: path, name: name || folderName(path), path });
    for (const group of extra?.people || []) {
      if (group.name?.trim()) rows.push({ kind: "person", id: group.group_id, name: group.name, group });
    }
    for (const { tag, aliases } of extra?.tags || []) {
      rows.push({ kind: "tag", id: tag, name: tagLabel(tag, i18n.language), aliases: [tag, ...(aliases || [])] });
    }
    return quickJumpSearch(rows, dictionary?.pinyin);
  }, [collections, folders, summary, gallery, extra, dictionary, i18n.language, t]);
  const warning = dictionary === false ? t("quickJump.pinyinError") : extra?.partial && t("quickJump.unavailable");
  return { search, loading: !ready || !extra || dictionary === null, warning };
}

export default function QuickJump({ onChoose, onClose, ...sources }) {
  const { t } = useTranslation("nav");
  const { search, loading, warning } = useDestinations(sources);
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState(null);
  const [limit, setLimit] = useState(PAGE);
  const list = useRef(null);
  const input = useRef(null);
  const listId = useId();
  const results = useMemo(() => search(query), [search, query]);
  const index = selection ? Math.max(0, results.findIndex((row) => keyOf(row) === selection)) : 0;
  // A late tag or pronunciation match can push the selected row past a page.
  const visibleCount = Math.max(limit, index + 1);
  const title = t("settings:shortcuts.actions.view.quickJump");
  const categories = {
    status: t("quickJump.library"), view: t("quickJump.library"), manual: t("sidebar.collections"),
    folder: t("sidebar.folders"), smart: t("sidebar.smartCollections"), settings: t("settings:title"),
    person: t("filter.person"), tag: t("filter.tag"), action: t("quickJump.action"),
  };

  useLayoutEffect(() => { input.current.focus(); }, []);
  useLayoutEffect(() => {
    list.current.children[index]?.scrollIntoView({ block: "nearest" });
  }, [index, query]);

  function handleKey(event) {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
      event.stopPropagation();
      return;
    }
    // Keep a second Ctrl+K here instead of focusing the browser address bar.
    if ((event.ctrlKey || event.metaKey) && matchShortcut(event.nativeEvent, ["gallery"])?.id === "view.quickJump") {
      event.preventDefault();
      return;
    }
    if (event.key === "Tab") event.preventDefault();
    if (!results.length) return;
    if (event.key === "Enter") {
      event.preventDefault();
      if (!event.repeat) onChoose(results[index]);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = index + (event.key === "ArrowDown" ? 1 : -1);
      if (next < 0 || next >= results.length) return;
      setSelection(keyOf(results[next]));
      if (next >= visibleCount) setLimit(next + PAGE);
    }
  }

  return (
    <Modal z="overlayTop" onClose={onClose} {...{ [TOP_LAYER_ATTR]: "" }}
      size="w-full max-w-[560px]" className="flex max-h-[78dvh] flex-col"
      rootClassName="!items-start pt-[14dvh]"
      cardProps={{ role: "dialog", "aria-modal": true, "aria-label": title, "data-testid": "quick-jump" }}>
      <div className="flex shrink-0 items-center gap-3 border-b border-border/60 px-4 py-3">
        <Search className="h-5 w-5 shrink-0 text-muted stroke-[1.5]" />
        <input ref={input} role="combobox" aria-label={title} aria-expanded="true" aria-autocomplete="list"
          aria-controls={listId} aria-activedescendant={results.length ? `${listId}-${index}` : undefined}
          autoComplete="off" spellCheck={false} placeholder={t("quickJump.placeholder")}
          className="min-w-0 flex-1 bg-transparent py-1 text-[15px] text-text outline-none placeholder:text-muted2"
          value={query} onChange={(event) => {
            setQuery(event.target.value);
            setSelection(null);
            setLimit(PAGE);
            list.current.scrollTop = 0;
          }} onKeyDown={handleKey} />
        <Button variant="icon" size="xs" tabIndex={-1} onClick={onClose}
          aria-label={t("quickJump.close")} title={t("quickJump.close")} aria-keyshortcuts="Escape">
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
      <div role="listbox" id={listId} aria-label={title} ref={list} aria-busy={loading}
        className="min-h-0 max-h-[368px] overflow-y-auto overscroll-contain p-1.5"
        onScroll={({ currentTarget: el }) => {
          if (visibleCount < results.length && el.scrollHeight - el.clientHeight - el.scrollTop < 100) setLimit(visibleCount + PAGE);
        }}>
        {results.slice(0, visibleCount).map((row, i) => {
          const Icon = ICONS[row.kind];
          return (
            <div role="option" key={keyOf(row)} id={`${listId}-${i}`} aria-selected={index === i}
              data-jump-kind={row.kind} title={row.path || row.name}
              onMouseDown={(e) => e.preventDefault()} onClick={() => onChoose(row)}
              className={cx("flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 text-[13px] text-text",
                index === i ? "bg-selected" : "hover:bg-hover")}>
              <Icon className={cx("h-4 w-4 shrink-0", index === i ? "text-accent" : "text-muted")} />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{row.name}</div>
                {row.path && <div className="truncate text-[11px] text-muted">{row.path}</div>}
              </div>
              <span className="truncate text-[11px] text-muted">{categories[row.kind]}</span>
            </div>
          );
        })}
      </div>
      {!results.length && <div role="status" className="px-4 py-8 text-center text-sm text-muted">
        {t(loading ? "quickJump.loading" : "quickJump.empty")}
      </div>}
      <div className="flex shrink-0 items-center gap-1 border-t border-border/60 px-4 py-2 text-[11px] text-muted">
        <span className="mr-auto" role="status">{warning || t(loading ? "quickJump.loading" : "quickJump.hint")}</span>
        <ArrowUp size={12} /><ArrowDown size={12} />{t("quickJump.move")}
        <CornerDownLeft size={12} className="ml-3" />{t("quickJump.open")}
      </div>
    </Modal>
  );
}
