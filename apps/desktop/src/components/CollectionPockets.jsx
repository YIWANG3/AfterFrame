// Collections within reach of a drag. While photos from the grid are dragged,
// the four collections used last come up from the bottom of the pane. Resting
// on "All" opens every collection; letting go there keeps the photos in the
// panel, to look for the collection with both hands.
//
// The drag is the operating system's (galleryDrag.js), so there is no event
// for its end when it ends elsewhere: it is over when the pointer moves with
// no button down, when it leaves the window, or when it goes quiet.
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Album } from "lucide-react";
import { keyOwner } from "../ui/layers";
import { cx } from "../ui";
import useDismiss from "../ui/useDismiss";
import { localFileUrl } from "../utils/format";
import { draggedPhotoIds, endGalleryDrag } from "./galleryDrag";
import { collectionRows, quickJumpSearch } from "./quickJumpSearch";

const NEAR = 4;
const DWELL_MS = 380;
const LEAVE_MS = 320;
const LEAVE_PX = 30;
const QUIET_MS = 1500;
const LAND_MS = 380; // a dropped-on pocket stays this long
const GONE_MS = 240; // the way down (index.css, .pockets)
const EDGE_PX = 64;
const EDGE_SPEED = 1100; // px a second at the very edge

const idOf = (target, name) => target?.closest?.(`[data-${name}]`)?.getAttribute(`data-${name}`) || null;

export default function CollectionPockets({ collections, activeCollectionId, photoOf, onAdd }) {
  const { t } = useTranslation("nav");
  const [up, setUp] = useState(null); // null | "pockets" | "panel"
  const [drawn, setDrawn] = useState(false);
  const [order, setOrder] = useState([]); // ids as this drag began: nothing changes places under it
  const [over, setOver] = useState(null);
  const [parked, setParked] = useState(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [pinyin, setPinyin] = useState(null);
  const panelRef = useRef(null);
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const timers = useRef({});
  const scroll = useRef({ speed: 0, raf: 0, armed: false, openedAt: 0 });

  const byId = useMemo(() => new Map(collectionRows(collections).filter((row) => row.kind === "manual")
    .map((row) => [row.id, { ...row, collection: collections.find((c) => c.collection_id === row.id) }])), [collections]);
  const rows = useMemo(() => order.map((id) => byId.get(id)).filter(Boolean), [order, byId]);
  const search = useMemo(() => quickJumpSearch(rows, pinyin), [rows, pinyin]);
  const hits = useMemo(() => search(query), [search, query]);

  const later = (name, run, ms) => {
    clearTimeout(timers.current[name]);
    timers.current[name] = run ? setTimeout(run, ms) : 0;
  };

  function rise(stage) {
    later("gone", null);
    if (!drawn) {
      setOrder([...byId.values()].filter((row) => row.id !== activeCollectionId)
        .sort((a, b) => String(b.collection.last_added_at || "").localeCompare(String(a.collection.last_added_at || "")))
        .map((row) => row.id));
    }
    setDrawn(true);
    setUp(stage);
  }

  function openPanel() {
    later("dwell", null);
    setQuery("");
    setActive(0);
    setOver(null);
    Object.assign(scroll.current, { armed: false, openedAt: performance.now() });
    rise("panel");
    if (!pinyin) import("pinyin-pro").then((module) => setPinyin(() => module.pinyin), () => {});
  }

  function lower() {
    for (const name of ["dwell", "leave", "quiet", "land"]) later(name, null);
    scroll.current.speed = 0;
    setUp(null);
    setOver(null);
    setParked(null);
    later("gone", () => setDrawn(false), GONE_MS);
  }

  function add(id, ids) {
    void onAdd(id, ids);
    if (parked || up === "panel") lower();
    else { setOver(id); later("land", lower, LAND_MS); }
  }

  // The panel's list follows a drag held near its top or bottom edge. Not at
  // once: the panel opens under a pointer that is already near the bottom.
  function roll(now, before) {
    const state = scroll.current;
    const list = listRef.current;
    state.raf = 0;
    if (!state.speed || !list) return;
    state.at = (Math.abs((state.at ?? -9) - list.scrollTop) > 2 ? list.scrollTop : state.at) + state.speed * Math.min(0.064, (now - before) / 1000);
    state.at = Math.max(0, Math.min(state.at, list.scrollHeight - list.clientHeight));
    list.scrollTop = state.at;
    state.raf = requestAnimationFrame((next) => roll(next, now));
  }

  function followEdges(event) {
    const state = scroll.current;
    const list = listRef.current?.getBoundingClientRect();
    const panel = panelRef.current?.getBoundingClientRect();
    if (!list || !panel) return;
    const { clientX: x, clientY: y } = event;
    const out = y < panel.top - LEAVE_PX || x < panel.left - LEAVE_PX || x > panel.right + LEAVE_PX;
    if (!out) { later("leave", null); timers.current.leave = 0; }
    else if (!timers.current.leave) later("leave", () => { timers.current.leave = 0; if (!parked) rise("pockets"); }, LEAVE_MS);
    const depth = y > list.bottom - EDGE_PX ? (y - list.bottom + EDGE_PX) / EDGE_PX
      : y < list.top + EDGE_PX ? -(list.top + EDGE_PX - y) / EDGE_PX : 0;
    if (!depth) state.armed = true;
    const waits = !state.armed && performance.now() - state.openedAt < 900;
    state.speed = out || waits ? 0 : Math.sign(depth) * Math.min(1, Math.abs(depth)) ** 1.6 * EDGE_SPEED;
    if (state.speed && !state.raf) { const now = performance.now(); state.raf = requestAnimationFrame((next) => roll(next, now)); }
  }

  const dragOver = useEffectEvent((event) => {
    if (parked || !byId.size || !draggedPhotoIds().length || keyOwner()) return;
    if (!up) rise("pockets");
    later("quiet", lower, QUIET_MS);
    if (up === "panel") followEdges(event);
  });
  const dragGone = useEffectEvent((event) => {
    if (!up || parked || timers.current.land) return;
    // From one element to the next is not out of the window.
    if (event.type === "dragleave" && event.relatedTarget) return;
    if (event.type === "pointermove" && event.buttons) return;
    lower();
  });
  useEffect(() => {
    const onOver = (event) => dragOver(event);
    const onGone = (event) => dragGone(event);
    window.addEventListener("dragover", onOver, true);
    for (const type of ["dragleave", "dragend", "drop", "pointermove"]) window.addEventListener(type, onGone);
    const pending = timers.current;
    const rolling = scroll.current;
    return () => {
      window.removeEventListener("dragover", onOver, true);
      for (const type of ["dragleave", "dragend", "drop", "pointermove"]) window.removeEventListener(type, onGone);
      for (const timer of Object.values(pending)) clearTimeout(timer);
      cancelAnimationFrame(rolling.raf);
    };
  }, []);

  // One pair of handlers for the pockets and the panel alike.
  const target = {
    onDragOver(event) {
      if (!draggedPhotoIds().length) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "copy";
      const id = idOf(event.target, "pocket");
      if (id === over) return;
      setOver(id);
      later("dwell", id === "all" ? openPanel : null, DWELL_MS);
    },
    onDrop(event) {
      const ids = draggedPhotoIds();
      if (!ids.length) return;
      event.preventDefault();
      event.stopPropagation();
      endGalleryDrag();
      const id = idOf(event.target, "pocket");
      for (const name of ["dwell", "leave", "quiet"]) later(name, null);
      if (id && id !== "all") { add(id, ids); return; }
      scroll.current.speed = 0;
      setParked(ids);
      if (up !== "panel") openPanel();
    },
  };

  useDismiss(panelRef, lower, { enabled: !!parked });
  useEffect(() => { if (parked) inputRef.current?.focus({ preventScroll: true }); }, [parked]);
  useEffect(() => { listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" }); }, [active]);

  function onKeyDown(event) {
    if (event.nativeEvent.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step) {
      event.preventDefault();
      const columns = getComputedStyle(listRef.current).gridTemplateColumns.split(" ").length;
      setActive((at) => { const next = at + step * columns; return next >= 0 && next < hits.length ? next : at; });
    } else if (event.key === "Enter" && parked && hits[active]) {
      event.preventDefault();
      add(hits[active].id, parked);
    }
  }

  if (!drawn) return null;
  const cover = (row, className) => {
    const path = row.collection.cover_preview_paths?.[0];
    return path ? <img src={localFileUrl(path)} alt="" draggable={false} loading="lazy" className={className} />
      : <span className={cx(className, "flex items-center justify-center bg-[var(--fill-2)] text-muted2")}><Album className="h-4 w-4 stroke-[1.6]" /></span>;
  };
  const countOf = (row) => row.collection.subtree_count ?? row.collection.item_count ?? 0;
  const beyond = rows.slice(NEAR);

  return (
    <>
      <div className="pockets absolute inset-x-0 bottom-4 z-40 flex justify-center gap-3 px-3.5" data-testid="collection-pockets" data-up={up === "pockets"} {...target}>
        {rows.slice(0, NEAR).map((row) => (
          <div key={row.id} className="pocket" data-pocket={row.id} data-over={over === row.id} title={row.name}>
            <div className="pocket-in">
              <div className="pocket-back" />
              {(row.collection.cover_preview_paths || []).slice(0, 2).map((path) => <img key={path} className="pocket-photo" src={localFileUrl(path)} alt="" draggable={false} />)}
              <div className="pocket-front">
                <div className="truncate text-[13px] font-medium text-text">{row.name}</div>
                <div className="text-[11px] text-muted">{countOf(row)}</div>
              </div>
            </div>
          </div>
        ))}
        {beyond.length ? (
          <div className="pocket" data-pocket="all" data-over={over === "all"}>
            <div className="pocket-in">
              <div className="pocket-back" />
              <div className="pocket-many">{beyond.slice(0, 6).map((row) => <span key={row.id}>{cover(row, "h-full w-full rounded-[5px] object-cover")}</span>)}</div>
              <div className="pocket-front">
                <div className="truncate text-[13px] font-medium text-text">{t("pockets.all")}</div>
                <div className="text-[11px] text-muted">{t("pockets.count", { count: rows.length })}</div>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      <div ref={panelRef} className="pocket-panel absolute inset-x-2.5 bottom-2.5 z-40 flex flex-col overflow-hidden bg-chrome shadow-overlay" data-testid="collection-panel"
        role="dialog" aria-label={t("pockets.all")} data-up={up === "panel"} data-parked={!!parked} {...target}>
        <div className="flex items-center gap-3 px-3.5 pb-2.5 pt-3">
          {parked ? (
            <div className="flex shrink-0 items-center" data-testid="pockets-held">
              {parked.slice(0, 3).map((id) => photoOf(id)).filter((item) => item?.preview_path).map((item) => (
                <img key={item.asset_id} src={localFileUrl(item.preview_path)} alt="" className="-mr-4 h-7 w-[34px] rounded-md object-cover shadow-[0_0_0_2px_rgb(var(--chrome-bg))]" />
              ))}
              <span className="ml-6 text-[12px] font-medium tabular-nums text-text">{t("sidebar.folderMeta", { count: parked.length })}</span>
            </div>
          ) : null}
          <input ref={inputRef} value={query} onChange={(event) => { setQuery(event.target.value); setActive(0); }} onKeyDown={onKeyDown}
            placeholder={t("pockets.filter")} aria-label={t("pockets.filter")} spellCheck={false} autoComplete="off"
            className="h-8 w-[220px] rounded-[10px] border-0 bg-[var(--fill)] px-3 text-[13px] text-text outline-none placeholder:text-muted2 focus:bg-[var(--fill-2)]" />
          <span className="ml-auto text-[12px] tabular-nums text-muted2">{t("pockets.count", { count: hits.length })}</span>
        </div>
        <div ref={listRef} className="pocket-list popover-scroll" data-testid="pocket-list">
          {hits.map((row, index) => (
            <button key={row.id} type="button" tabIndex={-1} data-pocket={row.id} data-over={over === row.id} data-active={!!parked && index === active}
              title={row.path || row.name} onClick={() => parked && add(row.id, parked)}>
              {cover(row, "h-10 w-[52px] shrink-0 rounded-lg object-cover")}
              <span className="min-w-0">
                <span className="block truncate text-[13px] font-medium text-text">{row.name}</span>
                <span className="block truncate text-[11px] text-muted2">{row.path && row.path !== row.name ? `${row.path} · ` : ""}{countOf(row)}</span>
              </span>
            </button>
          ))}
          {hits.length ? null : <div className="col-span-full py-14 text-center text-[13px] text-muted2">{t("pockets.none")}</div>}
        </div>
      </div>
    </>
  );
}
