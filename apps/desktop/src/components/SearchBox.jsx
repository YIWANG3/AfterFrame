// The one box that finds photos:
//   a text    what is looked for, as one would say it, searched as it is typed
//             (useWorkspace, find.py). Enter only skips the pause
//   a list    two or more numbers or file names, typed or pasted: each looked
//             up on its own (PickListStrip says what they found)
//   an image  its button, a drop on the box or a paste: photos that look like
//             it. It sits in the box as a small picture, and words beside it
//             narrow what it found
// What each of them needs (a device model, a file) is settled where it is
// used: nobody picks a kind of search first.
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ImageUp, ListChecks, ScanSearch, Search, Tag, X } from "lucide-react";
import api from "../api";
import { Spinner, Z, cx } from "../ui";
import { onOneLine } from "../utils/pickList";
import { groupLabel, tagLabel, useTagGroups } from "./annotation/tagStore";

const IMAGE_TYPES = ".jpg,.jpeg,.png,.webp,.gif,.bmp,.tif,.tiff,.heif,.heic,.avif,.jxl";
const ROW = "flex w-full items-center gap-2 px-2.5 text-left hover:bg-hover";
// What drops from the box lies over the filter bar, whose "Save as smart
// collection" begins right beside the box in a small window: it stays as wide
// as the box, and what doesn't fit in a line goes on in the next.
const DROP = "absolute left-0 top-full mt-1.5 w-full min-w-40 rounded-md border border-border/60 bg-chrome text-[12px] text-text shadow-overlay";
// As much as find.py takes.
const LONGEST = 40_000;
const LABEL = "flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-2";

// The tags the text matches, for the rows below the box.
function useTagHits(query, enabled) {
  const [hits, setHits] = useState([]);
  useEffect(() => {
    const term = enabled ? query.trim() : "";
    if (!term) { setHits([]); return undefined; }
    let cancelled = false;
    const timer = setTimeout(async () => {
      const found = (await Promise.resolve(api.searchFacet({ field: "tag", q: term, limit: 6 })).catch(() => [])) || [];
      if (!cancelled) setHits(found);
    }, 200);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [query, enabled]);
  return hits;
}

export default function SearchBox({
  query,
  setQuery,
  autoFocus = false,
  className,
  // Enter.
  onSubmit,
  // useImageSearch's.
  image: byImage,
  // What the visual search can do here ({ installed, indexed, total }), or
  // null where there is none (the web app, an older macOS).
  pictures,
  canSearchImages,
  // The image searched by, while the grid shows what looks like it.
  reference,
  onClearReference,
  // What the search made of the text, or of the one before it while that is
  // out; null before there is any. And the text as a list of names.
  found,
  onFindAsList,
  onPickTag,
  // Opens the settings the visual search is set up in.
  onSetUp,
  // The box was opened: the search can get ready.
  onOpen,
  // (boolean): someone is searching, so the counts are worth asking for.
  onActive,
  // A file from outside is over the box, not over the grid it imports into.
  onImageOver,
}) {
  const { t, i18n } = useTranslation("nav");
  const tagGroups = useTagGroups();
  const picker = useRef(null);
  const [focused, setFocused] = useState(false);
  const [closed, setClosed] = useState(false); // the rows, until the text changes
  const [over, setOver] = useState(false);
  const text = query.trim();
  const image = reference?.thumbnail ? reference : null;
  const isList = !!found?.list;
  const names = isList || reference ? 0 : found?.names || 0;
  const tagHits = useTagHits(query, !!onPickTag && !isList);
  const offersSetUp = !!pictures && !(pictures.installed && pictures.indexed !== 0) && !!text && !!found && !isList && !reference;
  const open = focused && !closed && !byImage.error && !byImage.busy
    && (offersSetUp || names > 1 || tagHits.length > 0);

  const active = focused && !!text;
  useEffect(() => {
    if (!active) return undefined;
    onActive?.(true);
    return () => onActive?.(false);
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps

  function onKeyDown(event) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter") {
      event.preventDefault();
      setClosed(true);
      onSubmit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (byImage.busy) byImage.cancel();
      else if (byImage.error) byImage.clearError();
      else event.currentTarget.blur();
    }
  }

  function onPaste(event) {
    const { files } = event.clipboardData;
    const pasted = event.clipboardData.getData("text/plain");
    // A file copied in Finder comes with its name as text, a spreadsheet's
    // cells with a picture of them. Several files are a list of names.
    if (canSearchImages && (files.length ? !pasted.trim() || (files.length === 1 && pasted.includes(files[0].name)) : !pasted)) {
      event.preventDefault();
      event.stopPropagation();
      void byImage.search(files.length ? files : null);
    } else if (/[\r\n\t]/.test(pasted.trim())) {
      // One line would run the numbers of a column together.
      event.preventDefault();
      document.execCommand("insertText", false, onOneLine(pasted));
    }
  }

  const carriesFiles = (event) => canSearchImages && !!event.dataTransfer?.types?.includes?.("Files");

  return (
    <div
      className={cx("toolbar-search relative flex items-center", over && "ring-1 ring-accent", className)}
      data-testid="search-box"
      data-over={over ? "true" : undefined}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}
      onDragOver={(event) => {
        if (!carriesFiles(event)) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = "copy";
        if (!over) { setOver(true); onImageOver?.(); }
      }}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setOver(false);
      }}
      onDrop={(event) => {
        if (!carriesFiles(event)) return;
        event.preventDefault();
        event.stopPropagation();
        setOver(false);
        void byImage.search(event.dataTransfer.files);
      }}
    >
      {image ? (
        <span data-testid="reference-thumbnail" className="ml-1 flex h-6 shrink-0 items-center rounded-full bg-[var(--fill-3)] pr-0.5">
          <img className="h-6 w-6 rounded-full object-cover" src={`data:image/jpeg;base64,${image.thumbnail}`} alt={t("search.image")} />
          <button type="button" data-testid="reference-clear" aria-label={t("search.removeImage")} title={t("search.removeImage")}
            onClick={onClearReference} className="flex h-5 w-5 items-center justify-center rounded-full text-muted hover:text-text">
            <X className="h-3 w-3" />
          </button>
        </span>
      ) : <Search aria-hidden="true" className="pointer-events-none ml-2.5 h-4 w-4 shrink-0 text-muted" />}
      <input
        value={query}
        autoFocus={autoFocus}
        onChange={(event) => { setClosed(false); setQuery(event.target.value); }}
        onFocus={() => { setFocused(true); onOpen?.(); }}
        onClick={() => setClosed(false)}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        // ⌘F (src/shortcuts) focuses this box.
        data-toolbar-search="true"
        maxLength={LONGEST}
        aria-label={t("toolbar.search")}
        placeholder={t(over ? "search.dropImage" : image ? "search.narrow" : "toolbar.search")}
        title={text ? undefined : t("toolbar.searchHint")}
        autoComplete="off"
        spellCheck={false}
        className="h-8 min-w-0 flex-1 rounded-md border border-border/70 bg-app py-0 pl-2 pr-1 text-[12px] text-text outline-none placeholder:text-muted2 focus:border-accent/50"
      />
      {byImage.busy ? (
        <button type="button" data-testid="search-busy" aria-label={t("search.cancel")} title={t("search.imageBusy")}
          onClick={byImage.cancel} className="mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-muted">
          <Spinner className="h-3.5 w-3.5" />
        </button>
      ) : text && (
        <button type="button" data-testid="search-clear" aria-label={t("gallery.clearSearch")} title={t("gallery.clearSearch")}
          onMouseDown={(event) => event.preventDefault()} onClick={() => { byImage.clearError(); setQuery(""); }}
          className="mr-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-muted2 hover:text-text">
          <X className="h-3 w-3" />
        </button>
      )}
      {canSearchImages && (
        <>
          <input type="file" hidden ref={picker} data-testid="reference-file" accept={IMAGE_TYPES} tabIndex={-1}
            onChange={(event) => {
              if (event.target.files.length) void byImage.search(event.target.files);
              event.target.value = "";
            }} />
          <button type="button" data-testid="reference-open" aria-label={t("search.byImage")} title={t("search.byImageHint")}
            onClick={() => picker.current.click()}
            className="mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-text">
            <ImageUp className="h-4 w-4" />
          </button>
        </>
      )}

      {byImage.error ? (
        <div role="alert" data-testid="search-error" style={{ zIndex: Z.dropdown }}
          className={cx(DROP, "motion-popover flex items-start gap-2 px-2.5 py-2")}>
          <span className="min-w-0 flex-1">{t(`reference.${byImage.error}`)}</span>
          <button type="button" aria-label={t("search.dismiss")} onClick={byImage.clearError} className="mt-0.5 shrink-0 text-muted2 hover:text-text">
            <X className="h-3 w-3" />
          </button>
        </div>
      ) : open && (
        <div data-testid="search-suggestions" style={{ zIndex: Z.dropdown }}
          // The box keeps the focus, and with it these rows, until a row is used.
          onMouseDown={(event) => event.preventDefault()}
          className={cx(DROP, "overflow-hidden py-1")}>
          {offersSetUp && (
            <button type="button" data-testid="search-set-up" onClick={() => { setClosed(true); onSetUp(); }} className={cx(ROW, "py-1.5 text-[12px] text-muted")}>
              <ScanSearch aria-hidden="true" className="h-4 w-4 shrink-0 text-muted2" />
              <span className={LABEL}>
                {t(pictures.installed ? "search.notPrepared" : "search.notSetUp")}
                <span className="text-accent">{t("search.setUp")}</span>
              </span>
            </button>
          )}
          {names > 1 && (
            <button type="button" data-testid="search-as-list" onClick={() => { setClosed(true); onFindAsList(); }} className={cx(ROW, "py-1.5 text-[12px] text-text")}>
              <ListChecks aria-hidden="true" className="h-4 w-4 shrink-0 text-muted" />
              <span className="min-w-0 flex-1">{t("search.asList", { count: names })}</span>
            </button>
          )}
          {/* The tags the text matches: one click turns the word into a tag filter. */}
          {tagHits.map((hit) => (
            <button key={hit.value} type="button" data-search-tag={hit.value}
              onClick={() => { setClosed(true); onPickTag(hit.value); }}
              className={cx(ROW, "py-1 text-[11px] text-muted hover:text-text")}>
              <Tag className="mx-0.5 h-3 w-3 shrink-0 text-muted2" />
              <span className="min-w-0 truncate">{tagLabel(hit.value, i18n.language)}</span>
              {hit.group_id && <span className="shrink-0 text-[9.5px] text-muted2">{groupLabel(tagGroups.find((g) => g.group_id === hit.group_id), t)}</span>}
              <span className="ml-auto shrink-0 text-[10px] tabular-nums text-muted2">{hit.count}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
