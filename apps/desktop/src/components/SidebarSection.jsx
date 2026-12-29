// A sidebar section that folds to its heading: smart collections,
// collections and the folders on disk. Open unless folded; the fold is
// remembered per section.
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight, Search, X } from "lucide-react";
import { TextInput } from "../ui/fields";

const OPEN_KEY = "sidebar.sectionOpen";

export function readSectionOpen(id) {
  try { return localStorage.getItem(`${OPEN_KEY}:${id}`) !== "0"; } catch { return true; }
}

function writeSectionOpen(id, open) {
  try { localStorage.setItem(`${OPEN_KEY}:${id}`, open ? "1" : "0"); } catch { /* private mode */ }
}

// [open, toggle, show]: `show` unfolds for something that needs the rows on
// screen (a new folder's name field), and is a no-op when already open.
export function useSectionOpen(id) {
  const [open, setOpen] = useState(() => readSectionOpen(id));
  const toggle = () => setOpen((current) => { writeSectionOpen(id, !current); return !current; });
  const show = () => { if (!open) { writeSectionOpen(id, true); setOpen(true); } };
  return [open, toggle, show];
}

// Scrolls the sidebar to the row whose `attribute` is `id`, once each time
// `id` changes: what the gallery is showing, which Quick Jump and links open
// too, or a collection just made. It waits for a row that is still to come
// (the level it is in opens first, the list is asked for again), but not for a
// folded section to open: that would take its heading away from the pointer.
export function useRevealRow(listRef, attribute, id) {
  const next = useRef({ id: null, waiting: false });
  useEffect(() => {
    if (next.current.id !== id) next.current = { id, waiting: !!id };
    if (!next.current.waiting) return;
    const list = listRef.current;
    const row = list?.querySelector(`[${attribute}="${CSS.escape(id)}"]`);
    if (list && !row) return;
    next.current.waiting = false;
    row?.scrollIntoView({ block: "nearest" });
  });
}

// `holdsActive`: the folded section contains what the gallery is showing,
// marked with a dot beside the heading. `children` are the section's own
// tools (search, sort, new folder), which sit beside the heading and never
// toggle it. Anything else (`className`, drag handlers, data attributes) goes
// on the heading row, which the collections section uses as a drop target.
export function SectionHeading({ id, label, open, onToggle, holdsActive = false, className = "", children, ...rest }) {
  const { t } = useTranslation("nav");
  return (
    <div className={`flex shrink-0 items-center justify-between px-2.5 pb-1.5 ${className}`} {...rest}>
      <button
        type="button"
        data-sidebar-section-toggle={id}
        aria-expanded={open}
        title={open ? t("sidebar.collapse") : t("sidebar.expand")}
        onClick={onToggle}
        className="-ml-1 flex min-w-0 items-center gap-1 rounded px-1 text-muted2 transition-colors hover:text-text"
      >
        <ChevronRight className={`h-3 w-3 shrink-0 transition-transform ${open ? "rotate-90" : ""}`} />
        <span className="min-w-0 truncate text-[10px] font-semibold uppercase tracking-[0.12em]">{label}</span>
        {!open && holdsActive && <span data-section-active="true" className="ml-0.5 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />}
      </button>
      {children && <span className="ml-1 flex shrink-0 items-center gap-0.5">{children}</span>}
    </div>
  );
}

// A section's search: whether it is on, what is typed, and the two ways it
// ends. Folding the section ends it as well, so that the magnifier is lit only
// while its field is on screen. `show` is useSectionOpen's.
export function useSectionSearch(open, show) {
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const close = () => { setSearching(false); setQuery(""); };
  if (searching && !open) close();
  const toggle = () => { if (searching) close(); else { show(); setSearching(true); } };
  return { searching, query, setQuery, close, toggle };
}

// The magnifier beside a section's heading.
export function SectionSearchButton({ search, label }) {
  return (
    <button
      type="button"
      className={`rounded p-0.5 transition-colors hover:bg-hover hover:text-text ${search.searching ? "text-text" : "text-muted2"}`}
      title={label}
      aria-label={label}
      aria-pressed={search.searching}
      onClick={search.toggle}
    >
      <Search className="h-4 w-4" />
    </button>
  );
}

// The field it opens under the heading: the app's own (ui/fields.jsx) with a
// magnifier, and an X once something is typed. `label` is its placeholder and
// its name; Escape closes the search.
export function SectionSearch({ search, label, testId }) {
  const { t } = useTranslation("nav");
  const { query, setQuery, close } = search;
  return (
    <div className="relative mx-2.5 mb-1.5">
      <TextInput
        autoFocus
        size="md"
        leading={<Search className="h-3 w-3" />}
        className={query ? "w-full pr-7" : "w-full"}
        value={query}
        onChange={setQuery}
        onKeyDown={(event) => { if (event.key === "Escape") close(); }}
        placeholder={label}
        aria-label={label}
        data-testid={testId}
      />
      {query && (
        <button
          type="button"
          className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted2 hover:text-text"
          title={t("sidebar.clearFolderSearch")}
          aria-label={t("sidebar.clearFolderSearch")}
          onClick={() => setQuery("")}
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </div>
  );
}
