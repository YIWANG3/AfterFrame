// The library on screen, at the top of the sidebar: its name opens a panel
// with the others, and the round picture beside it is the one that was open
// before, one press away. The whole history, with its search and pins, is
// CatalogHistory.jsx.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { ChevronsUpDown, FolderOpen, FolderSearch, History, Images, Plus } from "lucide-react";
import api from "../api";
import { cx, Z } from "../ui";
import { pressedByKeys } from "../ui/layers";
import { popoverOrigin } from "../ui/surfaces";
import useDismiss from "../ui/useDismiss";
import { fileName, localFileUrl } from "../utils/format";
import { showCatalogHistory } from "./CatalogHistory";
import { holdGallery } from "./galleryGhost";

const PANEL_WIDTH = 304;
// More than this is what the whole history is for.
const OTHERS_MAX = 6;
// The open library's count and covers are noted once they have held still.
const NOTE_AFTER_MS = 1500;
const SWAP_MS = 220;

const nameOf = (path) => fileName(path).replace(/\.afcatalog$/i, "");

function Cover({ src, className }) {
  return (
    <span className={cx("relative grid shrink-0 place-items-center overflow-hidden bg-hover text-muted2", className)}>
      {src ? <img src={src} alt="" draggable={false} decoding="async" className="absolute inset-0 h-full w-full object-cover" /> : <Images className="h-[45%] w-[45%] stroke-[1.6]" />}
    </span>
  );
}

function Covers({ list, className }) {
  if (list.length < 4) return <Cover src={list[0]} className={cx("rounded-lg", className)} />;
  return (
    <span className={cx("grid shrink-0 grid-cols-2 gap-px overflow-hidden rounded-lg", className)}>
      {list.slice(0, 4).map((src, index) => <Cover key={index} src={src} className="h-full w-full" />)}
    </span>
  );
}

export default function CatalogSwitcher({ current, count, detail, onSwitch, onCreate, onOpen }) {
  const { t } = useTranslation("nav", { keyPrefix: "sidebar.library" });
  const [rows, setRows] = useState([]);
  const [own, setOwn] = useState({}); // { path, covers }: the open library's, off its own thumbnails
  const [open, setOpen] = useState(false);
  // The library being switched to: its name is up at once, its photos follow.
  const [pending, setPending] = useState(null);
  const [gone, setGone] = useState(() => new Set());
  const wrapRef = useRef(null);
  const buttonRef = useRef(null);
  const panelRef = useRef(null);
  const running = useRef(false);

  const load = useCallback(async () => {
    const list = await api.catalogHistory({ action: "overview" }).catch(() => null);
    if (!Array.isArray(list)) return;
    setRows(list);
    setGone(new Set(list.filter((row) => row.missing).map((row) => row.path)));
  }, []);
  useEffect(() => { void load(); }, [current, load]);

  // What the switcher will show of this library once another is open.
  useEffect(() => {
    if (!current || !count) return undefined;
    let live = true;
    const timer = setTimeout(async () => {
      try {
        const items = await api.browseImages({ status: "all", limit: 4, sort: "imported-desc" });
        if (!live) return;
        const covers = items.map((item) => item.preview_path).filter(Boolean);
        setOwn({ path: current, covers: covers.map((file) => localFileUrl(file)) });
        await api.catalogHistory({ action: "describe", path: current, about: { count, covers } });
      } catch { /* the covers it had stay */ }
    }, NOTE_AFTER_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [current, count]);

  const shown = pending || current;
  const rowOf = (path) => rows.find((row) => row.path === path);
  const coversOf = (path) => (path === own.path && path === current && own.covers.length ? own.covers : rowOf(path)?.covers || []);
  const others = rows.filter((row) => row.path !== shown);
  const listed = [...others].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.opened - a.opened).slice(0, OTHERS_MAX);
  const previous = [...others].sort((a, b) => b.opened - a.opened).find((row) => !gone.has(row.path));

  async function go(path, action = "open") {
    if (running.current || path === current) return;
    running.current = true;
    if (action === "open") setPending(path);
    const release = holdGallery();
    try {
      const result = await api.catalogHistory({ action, path });
      if (result?.path) {
        setPending(result.path);
        setOpen(false);
        await onSwitch(result.path, { switched: result });
      } else if (result?.missing) {
        setGone((was) => new Set(was).add(path));
        setOpen(true);
      }
    } catch {
      setGone((was) => new Set(was).add(path));
      setOpen(true);
    } finally {
      release();
      running.current = false;
      setPending(null);
      void load();
    }
  }

  // The two pictures change places: each goes from where it was, one above the
  // other on the way past.
  const places = useRef(new Map());
  useLayoutEffect(() => {
    const was = places.current;
    const now = new Map();
    for (const node of wrapRef.current?.querySelectorAll("[data-library-cover]") || []) {
      const path = node.dataset.libraryCover;
      now.set(path, node.offsetLeft);
      const from = was.get(path);
      if (!was.size || from === node.offsetLeft || matchMedia("(prefers-reduced-motion: reduce)").matches) continue;
      if (from === undefined) {
        node.animate([{ opacity: 0, transform: "scale(.7)" }, { opacity: 1, transform: "none" }], { duration: SWAP_MS, easing: "cubic-bezier(.3,.7,.2,1)" });
      } else {
        const x = from - node.offsetLeft;
        const lift = path === shown ? -7 : 7;
        node.animate([{ transform: `translateX(${x}px)` }, { transform: `translate(${x / 2}px, ${lift}px)`, offset: 0.45 }, { transform: "none" }],
          { duration: SWAP_MS, easing: "cubic-bezier(.3,.7,.2,1)" });
      }
    }
    places.current = now;
  }, [shown, previous?.path]);

  const [pos, setPos] = useState({ left: 0, top: 0 });
  useLayoutEffect(() => {
    const button = buttonRef.current;
    if (!open || !button) return undefined;
    const rect = button.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - 8 - PANEL_WIDTH));
    const top = rect.bottom + 6;
    setPos({ left, top, transformOrigin: popoverOrigin(rect, left, top), maxHeight: window.innerHeight - top - 12 });
    // For the arrow keys: a button pressed with the pointer keeps no focus
    // (ui/pointerFocus.js). One pressed with the keys gets it back at the end.
    const back = pressedByKeys(button);
    panelRef.current.focus({ preventScroll: true });
    return () => { if (back && document.activeElement === document.body) button.focus({ preventScroll: true }); };
  }, [open]);
  useDismiss([buttonRef, panelRef], () => setOpen(false), { enabled: open });

  function step(event) {
    const by = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!by) return;
    event.preventDefault();
    const items = [...panelRef.current.querySelectorAll("[data-library-row]")];
    const at = items.indexOf(document.activeElement);
    items[(at + (by > 0 ? 1 : at < 0 ? 0 : -1) + items.length) % items.length]?.focus();
  }

  const close = (action) => () => { setOpen(false); void action?.(); };
  const amount = (value) => (Number.isInteger(value) ? t("count", { count: value }) : null);

  return (
    <div ref={wrapRef} className="relative mb-4 flex h-11 shrink-0 items-center gap-1.5">
      <button
        ref={buttonRef}
        type="button"
        data-testid="library-switcher"
        aria-expanded={open}
        aria-haspopup="dialog"
        title={shown}
        onClick={() => { if (!open) void load(); setOpen((was) => !was); }}
        className={cx("flex h-full min-w-0 flex-1 items-center gap-2.5 rounded-xl pl-[46px] pr-1.5 text-left transition-colors hover:bg-hover/70", open && "bg-hover/70")}
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold tracking-[0.01em] text-text">{nameOf(shown)}</span>
          <span className="block truncate text-[11px] text-muted2">{pending ? amount(rowOf(pending)?.count) || t("opening") : detail}</span>
        </span>
        <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-muted2" />
      </button>
      <span key={shown} data-library-cover={shown} className="pointer-events-none absolute left-1.5 top-1.5 z-10 h-8 w-8">
        <Cover src={coversOf(shown)[0]} className="h-full w-full rounded-full" />
      </span>
      {previous ? (
        <button
          key={previous.path}
          type="button"
          data-library-cover={previous.path}
          data-testid="library-previous"
          title={t("switchTo", { name: nameOf(previous.path) })}
          aria-label={t("switchTo", { name: nameOf(previous.path) })}
          onClick={() => void go(previous.path)}
          className="relative h-8 w-8 shrink-0 rounded-full opacity-70 transition-opacity hover:opacity-100"
        >
          <Cover src={previous.covers[0]} className="h-full w-full rounded-full" />
        </button>
      ) : null}
      {open && createPortal(
        <div
          ref={panelRef}
          role="dialog"
          tabIndex={-1}
          aria-label={t("title")}
          data-testid="library-panel"
          onKeyDown={step}
          className="motion-popover fixed flex flex-col rounded-xl outline-none border border-border/60 bg-chrome p-2 shadow-overlay"
          style={{ ...pos, width: PANEL_WIDTH, zIndex: Z.popover }}
        >
          <div className="flex items-center gap-3 p-1.5">
            <Covers list={coversOf(current)} className="h-[72px] w-[72px]" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-semibold text-text">{nameOf(current)}</div>
              <div className="mt-0.5 text-[11px] tabular-nums text-muted">{amount(count || 0)}</div>
              <div dir="rtl" title={current} className="mt-0.5 truncate text-left text-[11px] text-muted2"><bdi>{current}</bdi></div>
            </div>
            {api.has("revealPath") ? (
              <button type="button" title={t("reveal")} aria-label={t("reveal")} onClick={() => void api.revealPath(current)}
                className="grid h-7 w-7 shrink-0 place-items-center self-start rounded-full text-muted transition-colors hover:bg-hover hover:text-text">
                <FolderSearch className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>
          {listed.length ? (
            <div className="mt-1 min-h-0 overflow-y-auto border-t border-border/50 pt-1">
              {listed.map((row) => {
                const missing = gone.has(row.path);
                return (
                  <button
                    key={row.path}
                    type="button"
                    data-library-row={row.path}
                    data-missing={missing || undefined}
                    title={row.path}
                    onClick={() => void go(row.path, missing ? "locate" : "open")}
                    className="flex w-full items-center gap-2.5 rounded-lg p-1.5 text-left outline-none transition-colors hover:bg-hover focus-visible:bg-hover"
                  >
                    <Covers list={row.covers} className={cx("h-9 w-9", missing && "opacity-50 grayscale")} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] text-text">{nameOf(row.path)}</span>
                      <span className={cx("block truncate text-[11px] tabular-nums", missing ? "text-amber-600" : "text-muted2")}>
                        {missing ? t("missing") : amount(row.count) || row.path}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}
          <div className="mt-1 flex gap-1 border-t border-border/50 pt-1">
            {[["new", Plus, onCreate], ["open", FolderOpen, onOpen], ["all", History, showCatalogHistory]].map(([key, Icon, action]) => (
              <button key={key} type="button" data-testid={`library-${key}`} onClick={close(action)}
                className="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg text-[12px] text-muted transition-colors hover:bg-hover hover:text-text">
                <Icon className="h-3.5 w-3.5 stroke-[1.7]" />{t(key)}
              </button>
            ))}
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
