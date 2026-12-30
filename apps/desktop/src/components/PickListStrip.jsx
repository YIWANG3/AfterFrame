// Above the grid while the search box holds a list of numbers or file names:
// how many photos it names, which entries need a look (nothing found, several
// photos, far too many to be a pick), and the way to put the photos into a
// collection. The entries that found their one photo are not listed again:
// they are in the box, and their photos below.
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { FolderPlus, X } from "lucide-react";
import { Button, Select, TextInput, cx } from "../ui";
import { pickStatus, pickedAssetIds } from "../utils/pickList";
import { Conditions, SearchTrouble } from "./SearchStrip";

const NEW_COLLECTION = "__new__";
const LOOK = {
  many: "border-amber-400/50 bg-amber-400/10 text-text",
  none: "border-rose-500/40 bg-rose-500/10 text-rose-500",
  broad: "border-border/50 text-muted2 line-through",
};

export default function PickListStrip({
  // What the text came to. Its `list`: { keywords: [{ keyword, count,
  // matches }], limit, aside }, as looked up; `aside`: what else the message
  // says, and is not asked for. Its `conditions`: what else is asked of the
  // photos. `stale`: they may have changed since, and nothing is added.
  found,
  onDropCondition,
  // The text is being looked up again, and this is the last answer.
  pending = false,
  onRetry,
  // The manual collections, depth-first with `depth`.
  folders = [],
  // ({ folderId | null, newFolderName }) → adds the photos of the list.
  onApply,
  // (keyword): takes it off the list, in the search box.
  onRemove,
  // The same list in the whole library; null when that is where it looked.
  onSearchAll,
}) {
  const { t } = useTranslation("nav");
  const { list, conditions } = found;
  const locked = pending || found.stale;
  const [adding, setAdding] = useState(false);
  const [folderId, setFolderId] = useState(NEW_COLLECTION);
  const [folderName, setFolderName] = useState("");
  const [busy, setBusy] = useState(false);
  const entries = list.keywords.map((entry) => ({ ...entry, status: pickStatus(entry, list.limit) }));
  const count = pickedAssetIds(list.keywords, list.limit).length;
  const listed = (status) => entries.filter((entry) => entry.status === status);
  const missing = listed("none").length;
  const broad = listed("broad").length;
  const unsure = [...listed("none"), ...listed("many"), ...listed("broad")];
  const isNew = folderId === NEW_COLLECTION;

  async function apply() {
    if (busy || locked || !count) return;
    setBusy(true);
    try {
      await onApply({ folderId: isNew ? null : folderId, newFolderName: folderName.trim() || t("findList.defaultFolder") });
    } finally {
      setBusy(false);
    }
  }

  const title = (entry) => {
    if (entry.status === "none") return `${entry.keyword}\n${t("findList.none")}`;
    if (entry.status === "broad") return t("findList.broad", { count: entry.count });
    return entry.matches.slice(0, 12).map((match) => match.file_name).join("\n");
  };

  return (
    <div data-testid="pick-list" className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 px-1 text-[12px]">
      <span data-testid="pick-list-summary" className="flex items-center gap-2 text-muted">
        <span className="font-medium text-text">{t("findList.found", { count })}</span>
        {missing > 0 && <span className="text-rose-500">{t("findList.missing", { count: missing })}</span>}
        {broad > 0 && <span>{t("findList.tooBroad", { count: broad })}</span>}
      </span>
      {unsure.length > 0 && (
        <span className="flex max-h-[76px] min-w-0 flex-wrap gap-1 overflow-y-auto">
          {unsure.map((entry) => (
            <button key={entry.keyword} type="button" data-find-keyword={entry.keyword} data-status={entry.status} title={title(entry)}
              aria-label={t("findList.remove", { keyword: entry.keyword })} disabled={pending} onClick={() => onRemove(entry.keyword)}
              className={cx("group inline-flex items-center gap-1 rounded-md border px-1.5 py-px text-[11px] tabular-nums", LOOK[entry.status])}>
              <span className="max-w-[260px] truncate">{entry.keyword}</span>
              {entry.count > 1 && <span className="text-[9.5px] opacity-80">{entry.count > list.limit ? `${list.limit}+` : entry.count}</span>}
              <X aria-hidden="true" className="h-3 w-3 opacity-50 group-hover:opacity-100" />
            </button>
          ))}
        </span>
      )}
      <SearchTrouble found={found} pending={pending} onRetry={onRetry} />
      <Conditions conditions={conditions} disabled={pending} onDrop={onDropCondition} />
      {list.aside.length > 0 && (
        <span data-testid="pick-list-aside" className="min-w-0 truncate text-muted2" title={list.aside.join("\n")}>
          {t("findList.aside", { what: list.aside.join(t("findList.asideSeparator")) })}
        </span>
      )}
      <span className="ml-auto flex items-center gap-1.5">
        {adding ? (
          <>
            <Select value={folderId} onChange={setFolderId} aria-label={t("findList.destination")} data-testid="find-list-folder" className="max-w-[160px]">
              <option value={NEW_COLLECTION}>{t("findList.newFolder")}</option>
              {folders.map((folder) => (
                <option key={folder.collection_id} value={folder.collection_id}>{`${"  ".repeat(folder.depth || 0)}${folder.name}`}</option>
              ))}
            </Select>
            {isNew && (
              <TextInput autoFocus value={folderName} onChange={setFolderName} placeholder={t("findList.defaultFolder")} aria-label={t("findList.defaultFolder")}
                className="w-[140px]" data-testid="find-list-folder-name"
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) void apply();
                  if (event.key === "Escape") { event.stopPropagation(); setAdding(false); }
                }} />
            )}
            <Button size="sm" variant="primary" disabled={busy || locked || !count} onClick={() => void apply()} data-testid="find-list-apply">
              {t("findList.apply", { count })}
            </Button>
            <Button size="sm" variant="ghost" aria-label={t("findList.cancel")} title={t("findList.cancel")} onClick={() => setAdding(false)}>
              <X className="h-3 w-3" />
            </Button>
          </>
        ) : (
          <>
            {onSearchAll && <Button size="sm" onClick={onSearchAll}>{t("gallery.searchAll")}</Button>}
            <Button size="sm" disabled={locked || !count} onClick={() => setAdding(true)} data-testid="find-list-add" className="gap-1.5">
              <FolderPlus className="h-4 w-4" />{t("findList.addTo")}
            </Button>
          </>
        )}
      </span>
    </div>
  );
}
