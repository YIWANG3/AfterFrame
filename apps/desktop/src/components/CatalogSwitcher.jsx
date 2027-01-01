// The library on screen, at the top of the sidebar: its name opens a panel
// with the others. The whole history, with its search and pins, is
// CatalogHistory.jsx.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { ChevronsUpDown, FolderOpen, FolderSearch, History, Images, Plus } from "lucide-react";
import api from "../api";
import { Button, Z, cx } from "../ui";
import { pressedByKeys } from "../ui/layers";
import { popoverOrigin } from "../ui/surfaces";
import useDismiss from "../ui/useDismiss";
import { fileName, localFileUrl } from "../utils/format";
import { showCatalogHistory } from "./CatalogHistory";
import { closeQuestion } from "./confirm";
import { leaveEdits, withoutEditor } from "./editor/openEdits";
import { holdGallery } from "./galleryGhost";

const PANEL_WIDTH = 304;
// More than this is what the whole history is for.
const OTHERS_MAX = 6;
// The open library's pictures are read again once its count has held still,
// for longer than an import's refreshes are apart (useImportPipeline.js).
const SETTLED_MS = 5000;

const nameOf = (path) => fileName(path).replace(/\.afcatalog$/i, "");

function Cover({ src, className }) {
  return (
    <span className={cx("relative grid shrink-0 place-items-center overflow-hidden bg-hover text-muted2", className)}>
      {src ? <img src={src} alt="" draggable={false} decoding="async" className="absolute inset-0 h-full w-full object-cover" /> : <Images className="h-[45%] w-[45%] stroke-[1.5]" />}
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
  const buttonRef = useRef(null);
  const panelRef = useRef(null);
  const running = useRef(false);

  // The other libraries, asked about as the panel opens and at no other time.
  // Their names first: a share that has gone away can hold up the rest.
  async function load() {
    const ask = (action) => api.catalogHistory({ action }).catch(() => null);
    const names = ask("list");
    const overview = ask("overview");
    const known = await names;
    if (Array.isArray(known)) setRows((was) => known.map((row) => ({ covers: [], ...was.find((old) => old.path === row.path), ...row })));
    const all = await overview;
    if (!Array.isArray(all)) return;
    setRows(all);
    setGone(new Set(all.filter((row) => row.missing).map((row) => row.path)));
  }

  // What the switcher will show of this library once another is open, noted as it is left.
  const about = useRef(null);
  useEffect(() => () => {
    const { path, count: photos, covers } = about.current || {};
    if (path === current) void api.catalogHistory({ action: "describe", path, about: { count: photos, covers } }).catch(() => {});
  }, [current]);
  useEffect(() => {
    if (!current || !count) return undefined;
    const again = about.current?.path === current;
    about.current = { path: current, count, covers: again ? about.current.covers : [] };
    let live = true;
    const timer = setTimeout(async () => {
      const items = await api.browseImages({ status: "all", limit: 4, sort: "imported-desc" }).catch(() => null);
      if (!live || !items) return; // the covers it had stay
      const covers = items.map((item) => item.preview_path).filter(Boolean);
      about.current.covers = covers;
      setOwn({ path: current, covers: covers.map((file) => localFileUrl(file)) });
    }, again ? SETTLED_MS : 0);
    return () => { live = false; clearTimeout(timer); };
  }, [current, count]);

  const shown = pending || current;
  const rowOf = (path) => rows.find((row) => row.path === path);
  const coversOf = (path) => (path === own.path && path === current && own.covers.length ? own.covers : rowOf(path)?.covers || []);
  const listed = rows.filter((row) => row.path !== shown)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.opened - a.opened).slice(0, OTHERS_MAX);

  async function go(path, action = "open") {
    if (running.current || path === current) return;
    running.current = true;
    let release = () => {};
    try {
      const chosen = await api.catalogHistory({ action: "choose", path, about: { isLost: action === "locate" } });
      if (!chosen || !(await leaveEdits())) return;
      if (action === "open") setPending(path);
      release = holdGallery();
      // Main has switched before it answers: a question that is open is about the library left.
      closeQuestion();
      const result = await withoutEditor(() => api.catalogHistory({ action: "open", path, chosen }));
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
    }
  }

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
    <div className="sidebar-head mb-4 h-11 shrink-0">
      <button
        ref={buttonRef}
        type="button"
        data-testid="library-switcher"
        aria-expanded={open}
        aria-haspopup="dialog"
        title={shown}
        onClick={() => { if (!open) void load(); setOpen((was) => !was); }}
        className={cx("flex h-full w-full items-center gap-2 rounded-xl px-1.5 text-left transition-colors hover:bg-hover/70", open && "bg-hover/70")}
      >
        <Cover src={coversOf(shown)[0]} className="h-8 w-8 rounded-full" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold tracking-[0.01em] text-text">{nameOf(shown)}</span>
          <span className="block truncate text-[11px] text-muted2">{pending ? amount(rowOf(pending)?.count) || t("opening") : detail}</span>
        </span>
        <ChevronsUpDown className="h-4 w-4 shrink-0 text-muted2" />
      </button>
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
                <FolderSearch className="h-4 w-4" />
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
              <Button key={key} data-testid={`library-${key}`} onClick={close(action)}
                variant="ghost" className="flex-1 gap-1.5">
                <Icon className="h-4 w-4" />{t(key)}
              </Button>
            ))}
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
