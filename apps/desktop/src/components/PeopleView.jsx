import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Cat, Check, Dog, LoaderCircle, PawPrint, RefreshCw, ScanFace, Settings2, Trash2, UsersRound, X } from "lucide-react";
import { Button, cx } from "../ui";
import { localFileUrl } from "../utils/format";
import FaceCrop from "./FaceCrop";
import FaceMenu from "./FaceMenu";
import LibraryToolbar from "./LibraryToolbar";
import NamePersonPopover from "./NamePersonPopover";
import { confirm } from "./confirm";
import { ownsKeys } from "../ui/layers";

// Unnamed groups this small sort behind the frequent faces — the two-face
// fragments are reachable by scrolling, but the people worth naming lead.
const MIN_PROMINENT_FACES = 3;
// Tiles are appended in pages as the wall scrolls, like the gallery, instead
// of mounting thousands of face crops at once.
const PAGE_SIZE = 80;
// People and pets share the wall (docs/pet-recognition-design.md).
const isPet = (group) => group?.subject === "cat" || group?.subject === "dog";
const SHOW_FILTERS = { all: () => true, people: (group) => !isPet(group), pets: isPet };
// Per catalog, per viewer: the "analyze pets" prompt once dismissed stays away.
const petsPromptKey = (catalogKey) => `afterframe.petsPromptDismissed.${catalogKey || "default"}`;
function readDismissed(catalogKey) {
  try { return window.localStorage.getItem(petsPromptKey(catalogKey)) === "1"; } catch { return false; }
}

function PersonTile({ group, selected, onSelect, onOpen, onAddName, onContextMenu }) {
  const { t } = useTranslation("nav");
  const named = !!group.name?.trim();
  const pet = isPet(group);
  const SpeciesIcon = group.subject === "dog" ? Dog : Cat;
  const source = group.cover_preview_path || group.cover_image_path;
  const openLabel = t("people.openGroup", { name: group.name || t(pet ? "people.unnamedPet" : "people.unnamed") });

  return (
    <div className="group/tile relative flex flex-col items-center" data-person-group={group.group_id}>
      {/* aria-label: without it a pet tile is named by its paw badge ("Cat"). */}
      <button
        type="button"
        onClick={(event) => onSelect(group, event)}
        onDoubleClick={() => onOpen(group)}
        onContextMenu={(event) => onContextMenu(group, event)}
        title={openLabel}
        aria-label={openLabel}
        className={cx(
          "relative block overflow-hidden rounded-xl transition",
          selected ? "ring-2 ring-accent/80" : "",
        )}
      >
        <FaceCrop
          src={localFileUrl(source)}
          bbox={group.cover_bbox}
          alt=""
          className={cx(
            "h-[104px] w-[104px] rounded-xl border shadow-sm transition",
            selected ? "border-accent/60" : "border-border/50 group-hover/tile:border-accent/45",
          )}
        />
        {selected && (
          <span className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-accent text-app shadow-sm">
            <Check className="h-3.5 w-3.5 stroke-[2.5]" />
          </span>
        )}
        {pet && (
          <span
            data-testid="pet-badge"
            title={t(`people.${group.subject}`)}
            aria-label={t(`people.${group.subject}`)}
            className="absolute bottom-1.5 left-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-black/55 text-white shadow-sm"
          >
            <PawPrint className="h-3 w-3" />
          </span>
        )}
      </button>
      {named ? (
        <button
          type="button"
          onClick={(e) => onAddName(group, e.currentTarget.getBoundingClientRect())}
          title={t("people.rename")}
          className="mt-2 max-w-[116px] truncate rounded px-1.5 py-0.5 text-[12px] font-medium text-text transition hover:bg-hover"
        >
          {group.name}
        </button>
      ) : (
        <button
          type="button"
          onClick={(e) => onAddName(group, e.currentTarget.getBoundingClientRect())}
          className="mt-2 rounded px-1.5 py-0.5 text-[11px] text-muted2 transition hover:bg-hover hover:text-text"
        >
          {t("people.addName")}
        </button>
      )}
      <div className="mt-0.5 flex items-center gap-1 text-[10px] text-muted2">
        {pet ? <SpeciesIcon className="h-2.5 w-2.5" /> : <ScanFace className="h-2.5 w-2.5" />}
        {t(pet ? "people.petPhotos" : "people.faces", { count: Number(group.face_count) || 0 })}
      </div>
    </div>
  );
}

export default function PeopleView({ people, onOpenGroup, onOpenSettings, catalogKey }) {
  const { t } = useTranslation("nav");
  const {
    groups: allGroups, loading, failed, load, selectedId, select, rename, merge, deleteGroups, scan,
    requestScan, modelMissing, modelNeedsMacOS, petsReady,
  } = people;
  const [show, setShow] = useState("all");
  const hasPets = useMemo(() => allGroups.some(isPet), [allGroups]);
  const groups = useMemo(
    () => (hasPets ? allGroups.filter(SHOW_FILTERS[show] || SHOW_FILTERS.all) : allGroups),
    [allGroups, hasPets, show],
  );
  const [petsPromptDismissed, setPetsPromptDismissed] = useState(() => readDismissed(catalogKey));
  useEffect(() => { setPetsPromptDismissed(readDismissed(catalogKey)); }, [catalogKey]);
  const [query, setQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [naming, setNaming] = useState(null); // { group, anchorRect }
  const [groupMenu, setGroupMenu] = useState(null); // { group, x, y }
  const [selectedIds, setSelectedIds] = useState(() => new Set(selectedId ? [selectedId] : []));
  const selectionAnchorRef = useRef(selectedId || null);
  const scrollRef = useRef(null);
  const sentinelRef = useRef(null);
  const gridRef = useRef(null);

  const namedGroups = useMemo(() => allGroups.filter((group) => group.name?.trim()), [allGroups]);

  const ordered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (term) return groups.filter((group) => (group.name || "").toLowerCase().includes(term));
    const isSmall = (group) => !group.name?.trim() && (Number(group.face_count) || 0) < MIN_PROMINENT_FACES;
    return [...groups.filter((group) => !isSmall(group)), ...groups.filter(isSmall)];
  }, [groups, query]);

  useEffect(() => { setVisibleCount(PAGE_SIZE); }, [query, show]);

  const visible = ordered.slice(0, visibleCount);
  const hasMore = ordered.length > visibleCount;

  useEffect(() => {
    if (!hasMore || !sentinelRef.current) return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setVisibleCount((count) => count + PAGE_SIZE);
      }
    }, { root: scrollRef.current, rootMargin: "600px" });
    observer.observe(sentinelRef.current);
    return () => observer.disconnect();
    // Re-observing after each page append fires the initial-state callback, so
    // a sentinel that never left the viewport still loads the next page.
  }, [hasMore, visibleCount]);

  const scanning = !!scan?.active;
  const scanPercent = Math.round((Number(scan?.progress) || 0) * 100);
  // Pets on, but the library's last run has no pet count (it ran before pets
  // existed, or while they were off): offer the pets once instead of
  // rescanning on its own.
  const showPetsPrompt = petsReady && !scanning && !petsPromptDismissed && allGroups.length > 0
    && !!scan?.result && !("pets" in scan.result);
  function dismissPetsPrompt() {
    setPetsPromptDismissed(true);
    try { window.localStorage.setItem(petsPromptKey(catalogKey), "1"); } catch { /* still hidden for now */ }
  }

  // Shared by the header and empty-state scan buttons. Release builds include
  // the face model; a build without it can't scan until one is chosen in
  // Settings, and the empty state says so.
  const scanLabel = scanning ? t("people.scanningShort") : t("people.scan");
  const scanDisabled = scanning || modelMissing;
  const modelMissingTitle = modelNeedsMacOS
    ? t("people.modelNeedsMacOSTitle", { version: modelNeedsMacOS })
    : t("people.modelMissingTitle");
  const modelMissingHint = modelNeedsMacOS
    ? t("people.modelNeedsMacOSHint", { version: modelNeedsMacOS })
    : t("people.modelMissingHint");

  useEffect(() => {
    const available = new Set(groups.map((group) => group.group_id));
    setSelectedIds((current) => {
      const next = new Set([...current].filter((groupId) => available.has(groupId)));
      return next.size === current.size ? current : next;
    });
  }, [groups]);

  function handleSelect(group, event) {
    const groupId = group.group_id;
    let next;
    if (event.shiftKey && selectionAnchorRef.current) {
      const anchorIndex = ordered.findIndex((item) => item.group_id === selectionAnchorRef.current);
      const targetIndex = ordered.findIndex((item) => item.group_id === groupId);
      if (anchorIndex >= 0 && targetIndex >= 0) {
        const [start, end] = anchorIndex <= targetIndex
          ? [anchorIndex, targetIndex]
          : [targetIndex, anchorIndex];
        next = new Set(ordered.slice(start, end + 1).map((item) => item.group_id));
      }
    } else if (event.metaKey || event.ctrlKey) {
      next = new Set(selectedIds);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      selectionAnchorRef.current = groupId;
    } else {
      next = new Set([groupId]);
      selectionAnchorRef.current = groupId;
    }
    next ||= new Set([groupId]);
    setSelectedIds(next);
    select(next.has(groupId) ? groupId : ([...next].at(-1) || null));
  }

  async function confirmDelete(groupIds) {
    const ids = [...new Set(groupIds)].filter(Boolean);
    if (!ids.length) return;
    const group = groups.find((item) => item.group_id === ids[0]);
    const multiple = ids.length > 1;
    const approved = await confirm({
      title: multiple
        ? t("people.deleteManyConfirmTitle", { count: ids.length })
        : t("people.deleteConfirmTitle", { name: group?.name || t("people.unnamed") }),
      message: multiple ? t("people.deleteManyConfirmMessage", { count: ids.length }) : t("people.deleteConfirmMessage"),
      detail: multiple ? t("people.deleteManyConfirmDetail", { count: ids.length }) : t("people.deleteConfirmDetail"),
      confirmLabel: multiple ? t("people.deleteManyConfirmAction", { count: ids.length }) : t("people.deleteConfirmAction"),
      cancelLabel: t("people.deleteCancel"),
      danger: true,
    });
    if (!approved) return;
    try {
      await deleteGroups(ids);
      const removed = new Set(ids);
      setSelectedIds((current) => new Set([...current].filter((groupId) => !removed.has(groupId))));
    } catch { /* usePeopleGroups already surfaced the error */ }
  }

  // Keyboard selection over the wall, same feel as the sticker grid: arrows
  // move the ring, Enter opens the person's photos, Escape drops selection.
  useEffect(() => {
    function onKey(event) {
      // Not while anything is open over the wall: a menu, the namer, Settings,
      // a confirm (ui/layers.js).
      if (naming || !ownsKeys(null)) return;
      const target = event.target;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target?.isContentEditable) return;
      if (!visible.length) return;
      const index = visible.findIndex((group) => group.group_id === selectedId);
      if (event.key === "Enter") {
        if (index >= 0) { event.preventDefault(); onOpenGroup(visible[index]); }
        return;
      }
      if (event.key === "Escape") {
        setSelectedIds(new Set());
        select(null);
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "a") {
        event.preventDefault();
        const ids = ordered.map((group) => group.group_id);
        setSelectedIds(new Set(ids));
        if (selectedId == null && ids.length) select(ids[0]);
        return;
      }
      if (!["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp"].includes(event.key)) return;
      const tiles = gridRef.current ? [...gridRef.current.children] : [];
      let columns = tiles.findIndex((tile) => tile.offsetTop !== tiles[0]?.offsetTop);
      if (columns <= 0) columns = tiles.length || 1;
      let next;
      if (index < 0) {
        next = 0;
      } else if (event.key === "ArrowRight") {
        next = Math.min(visible.length - 1, index + 1);
      } else if (event.key === "ArrowLeft") {
        next = Math.max(0, index - 1);
      } else if (event.key === "ArrowDown") {
        next = Math.min(visible.length - 1, index + columns);
      } else {
        next = Math.max(0, index - columns);
      }
      event.preventDefault();
      select(visible[next].group_id);
      setSelectedIds(new Set([visible[next].group_id]));
      selectionAnchorRef.current = visible[next].group_id;
      // A Tab user's focus moves with the selection, or the ring would stay on
      // the tile they left. A clicked tile gave its focus up (ui/pointerFocus),
      // so after a click the arrows move the selection alone and draw no ring.
      if (gridRef.current?.contains(document.activeElement)) {
        tiles[next]?.querySelector("button")?.focus({ preventScroll: true });
      }
      tiles[next]?.scrollIntoView({ block: "nearest" });
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [visible, ordered, selectedId, naming, select, onOpenGroup]);

  return (
    <div data-testid="workspace-split" className="library-view relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <LibraryToolbar
        icon={UsersRound}
        title={t("people.title")}
        count={groups.length}
        query={query}
        onQueryChange={setQuery}
        searchPlaceholder={t("people.searchPlaceholder")}
        meta={(
          <>
            {selectedIds.size > 1 && (
              <span className="ml-1 rounded-full bg-accent/12 px-2 py-0.5 text-[10px] text-accent">
                {t("people.selectedGroups", { count: selectedIds.size })}
              </span>
            )}
            {scanning && (
              <span className="ml-2 flex items-center gap-1.5 truncate text-[11px] text-muted">
                <LoaderCircle className="h-3 w-3 animate-spin" />
                {t("people.scanning", { percent: scanPercent })}
              </span>
            )}
          </>
        )}
        actions={(
          <>
            {/* Beside the actions, never in the title block: there it ran under
                Scan and squeezed the title to nothing in a narrow pane. */}
            {hasPets && (
              <div role="radiogroup" aria-label={t("people.title")} className="mr-1 flex shrink-0 items-center rounded-md border border-border/60 p-0.5">
                {["all", "people", "pets"].map((value) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={show === value}
                    data-testid={`people-show-${value}`}
                    onClick={() => setShow(value)}
                    className={cx(
                      "rounded px-2 py-0.5 text-[11px] transition",
                      show === value ? "bg-[var(--fill-3)] text-text" : "text-muted hover:text-text",
                    )}
                  >
                    {t(value === "all" ? "people.showAll" : value === "people" ? "people.showPeople" : "people.showPets")}
                  </button>
                ))}
              </div>
            )}
            <div className="relative shrink-0">
              <button
                type="button"
                onClick={() => void requestScan()}
                disabled={scanDisabled}
                title={modelMissing ? modelMissingTitle : t("people.scanHint")}
                aria-label={scanLabel}
                data-testid="people-scan"
                className="flex h-8 items-center gap-1.5 rounded-md border border-border/60 px-2.5 text-[11px] text-muted transition hover:bg-hover hover:text-text disabled:cursor-default disabled:opacity-50"
              >
                <ScanFace className="h-3.5 w-3.5 shrink-0" />
                <span className="people-scan-label">{scanLabel}</span>
              </button>
            </div>
            <Button
              variant="icon"
              onClick={() => void load()}
              disabled={loading}
              title={t("people.refresh")}
              aria-label={t("people.refresh")}
              className="disabled:cursor-wait disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </Button>
          </>
        )}
      />

      <main ref={scrollRef} data-testid="gallery-scroll" className="min-h-0 flex-1 overflow-y-auto p-6">
        {showPetsPrompt && (
          <div data-testid="pets-prompt" className="mb-5 flex items-center gap-3 rounded-lg border border-border/55 bg-chrome px-3 py-2 text-[12px] text-muted">
            <PawPrint className="h-3.5 w-3.5 shrink-0 text-muted2" />
            <span className="min-w-0 flex-1 truncate">{t("people.petsPrompt")}</span>
            <button
              type="button"
              onClick={() => { dismissPetsPrompt(); void requestScan(); }}
              className="flex h-7 shrink-0 items-center rounded-md bg-accent px-2.5 text-[11px] font-medium text-app transition hover:bg-accent/90"
            >
              {t("people.petsPromptAction")}
            </button>
            <button
              type="button"
              onClick={dismissPetsPrompt}
              title={t("people.petsPromptDismiss")}
              aria-label={t("people.petsPromptDismiss")}
              className="shrink-0 rounded p-1 text-muted2 transition hover:bg-hover hover:text-text"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
        {loading && !groups.length ? (
          <div className="flex h-full min-h-48 flex-col items-center justify-center gap-3 text-muted2">
            <LoaderCircle className="h-5 w-5 animate-spin" />
            <span className="text-[12px]">{t("people.loading")}</span>
          </div>
        ) : groups.length ? (
          <>
            <div ref={gridRef} className="grid grid-cols-[repeat(auto-fill,minmax(124px,1fr))] gap-x-3 gap-y-6">
              {visible.map((group) => (
                <PersonTile
                  key={group.group_id}
                  group={group}
                  selected={selectedIds.has(group.group_id)}
                  onSelect={handleSelect}
                  onOpen={onOpenGroup}
                  onAddName={(target, anchorRect) => setNaming({ group: target, anchorRect })}
                  onContextMenu={(target, event) => {
                    event.preventDefault();
                    let groupIds;
                    if (selectedIds.has(target.group_id)) {
                      groupIds = [...selectedIds];
                    } else {
                      groupIds = [target.group_id];
                      setSelectedIds(new Set(groupIds));
                      selectionAnchorRef.current = target.group_id;
                    }
                    select(target.group_id);
                    setGroupMenu({ groupIds, x: event.clientX, y: event.clientY });
                  }}
                />
              ))}
            </div>
            {hasMore && (
              <div ref={sentinelRef} className="flex h-12 items-center justify-center text-muted2">
                <LoaderCircle className="h-4 w-4 animate-spin" />
              </div>
            )}
            {query.trim() !== "" && visible.length === 0 && (
              <div className="mt-10 text-center text-[12px] text-muted2">{t("people.searchEmpty")}</div>
            )}
          </>
        ) : (
          <div className="flex h-full min-h-64 flex-col items-center justify-center px-5 text-center">
            <div className="mb-4 rounded-2xl border border-border/55 bg-chrome p-4 text-muted2">
              <UsersRound className="h-8 w-8 stroke-[1.25]" />
            </div>
            <h2 className="text-[14px] font-medium text-text">
              {failed
                ? t("people.failedTitle")
                : scanning
                  ? t("people.scanningEmptyTitle")
                  : modelMissing
                    ? modelMissingTitle
                    : t("people.emptyTitle")}
            </h2>
            <p className="mt-2 max-w-sm text-[12px] leading-5 text-muted2">
              {failed
                ? t("people.failedHint")
                : scanning
                  ? t("people.scanningEmptyHint")
                  : modelMissing
                    ? modelMissingHint
                    : t("people.emptyHint")}
            </p>
            {!failed && (
              <div className="mt-4 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void requestScan()}
                  disabled={scanDisabled}
                  className="flex h-8 items-center gap-1.5 rounded-md bg-accent px-3 text-[12px] font-medium text-app transition hover:bg-accent/90 disabled:opacity-55"
                >
                  <ScanFace className="h-3.5 w-3.5" />
                  {scanLabel}
                </button>
                <button
                  type="button"
                  onClick={() => onOpenSettings?.()}
                  className="flex h-8 items-center gap-1.5 rounded-md border border-border/65 px-3 text-[12px] text-muted transition hover:bg-hover hover:text-text"
                >
                  <Settings2 className="h-3.5 w-3.5" />
                  {t("people.openSettings")}
                </button>
              </div>
            )}
          </div>
        )}
      </main>

      {naming && (
        <NamePersonPopover
          anchorRect={naming.anchorRect}
          group={naming.group}
          namedGroups={namedGroups.filter((candidate) => (candidate.subject || "person") === (naming.group.subject || "person"))}
          onClose={() => setNaming(null)}
          onRename={(name) => rename(naming.group.group_id, name)}
          onMerge={(target) => merge(naming.group.group_id, target.group_id)}
        />
      )}

      {groupMenu && (
        <FaceMenu
          position={groupMenu}
          onClose={() => setGroupMenu(null)}
          items={[{
            key: "delete-group",
            icon: Trash2,
            label: groupMenu.groupIds.length > 1
              ? t("people.deleteSelectedGroups", { count: groupMenu.groupIds.length })
              : t("people.deleteGroup"),
            danger: true,
            onClick: () => void confirmDelete(groupMenu.groupIds),
          }]}
        />
      )}
    </div>
  );
}
