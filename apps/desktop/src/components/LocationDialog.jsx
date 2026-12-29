// "Set Location…" for the selection (gallery menu, Inspector): a city or a sight
// found by name in the offline gazetteer, or coordinates pasted from a map app.
// The location is kept in the library; the original files are not touched.

import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { MapPin, Search } from "lucide-react";
import api from "../api";
import { Button, Modal } from "../ui";
import { TOP_LAYER_ATTR } from "../utils/topLayer";
import { placeLabel } from "../utils/place";

const NOTHING = { query: "", places: [] };

export default function LocationDialog({ assetIds, onPlace, onClear, onClose }) {
  const { t, i18n } = useTranslation("nav");
  const [text, setText] = useState("");
  const [found, setFound] = useState(NOTHING);
  const [index, setIndex] = useState(0);
  const [counts, setCounts] = useState(null);
  const [skipGps, setSkipGps] = useState(true);
  const [busy, setBusy] = useState(false);
  const [entered, setEntered] = useState(false); // Enter was pressed for what is typed
  const listId = useId();
  const listRef = useRef(null);
  const query = text.trim();

  useEffect(() => {
    let cancelled = false;
    api.selectionLocations(assetIds).catch(() => null).then((got) => { if (!cancelled) setCounts(got || {}); });
    return () => { cancelled = true; };
  }, [assetIds]);

  useEffect(() => {
    if (!query) {
      setFound(NOTHING);
      return undefined;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      const places = (await api.searchPlaces(query).catch(() => [])) || [];
      if (cancelled) return;
      setFound({ query, places });
      setIndex(0);
    }, 120);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [query]);

  useEffect(() => {
    listRef.current?.querySelector("[aria-selected='true']")?.scrollIntoView({ block: "nearest" });
  }, [index, found]);

  // What is on screen while a newer search runs is not what was typed.
  const place = found.query === query ? found.places[index] : null;
  // A camera's GPS is more exact than a city: where only some of the photos
  // have it, they are left alone unless asked.
  const mixed = counts?.exif > 0 && counts.exif < counts.total;

  async function run(action) {
    if (busy) return;
    setBusy(true);
    try { await action(); } finally { setBusy(false); }
  }
  // Not before it is known which photos have GPS: they would be moved unasked.
  const ready = Boolean(place && counts);
  const apply = () => { if (ready) void run(() => onPlace(place, { keepGps: mixed && skipGps })); };

  // Enter straight after typing comes before the places do: it waits for them.
  useEffect(() => {
    if (!entered || !ready) return;
    setEntered(false);
    apply();
  }, [entered, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    // Hung from the top: centred, the search box would move as places come in.
    <Modal onClose={onClose} z="overlayTop" size="w-full max-w-[400px]" rootClassName="!items-start pt-[14dvh]">
      <div className="p-4" data-testid="location-dialog" {...{ [TOP_LAYER_ATTR]: "true" }}>
        <div className="flex items-center gap-2 text-[13.5px] font-semibold text-text">
          <MapPin className="h-4 w-4 text-accent" />
          {t("setLocation.title", { count: assetIds.length })}
        </div>

        <div className="mt-3 flex h-[34px] items-center gap-2 rounded-lg border border-border bg-app px-2.5 focus-within:border-accent/50">
          <Search className="h-3.5 w-3.5 shrink-0 text-muted2" />
          <input
            autoFocus
            value={text}
            onChange={(event) => { setText(event.target.value); setEntered(false); }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
              if (step && found.places.length) {
                event.preventDefault();
                setIndex((current) => Math.min(found.places.length - 1, Math.max(0, current + step)));
              } else if (event.key === "Enter") {
                event.preventDefault();
                if (query) setEntered(true);
              }
            }}
            placeholder={t("setLocation.placeholder")}
            aria-label={t("setLocation.placeholder")}
            role="combobox"
            aria-expanded={found.places.length > 0}
            aria-controls={listId}
            aria-activedescendant={place ? `${listId}-${index}` : undefined}
            className="min-w-0 flex-1 bg-transparent text-[12px] text-text outline-none placeholder:text-muted2"
            data-testid="location-input"
          />
        </div>

        <div ref={listRef} id={listId} role="listbox" aria-label={t("setLocation.results")} className="popover-scroll mt-2 max-h-[240px] overflow-y-auto" data-testid="location-results">
          {found.places.map((candidate, at) => {
            const { name, context, near } = placeLabel(candidate, i18n.language);
            const aside = [...context, ...(near ? [t("setLocation.near", { place: near })] : [])].join(" · ");
            return (
              <div
                key={candidate.place_id || name}
                id={`${listId}-${at}`}
                role="option"
                aria-selected={at === index}
                data-place-id={candidate.place_id || ""}
                // The search box keeps the focus: Enter sets the one picked.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => setIndex(at)}
                onDoubleClick={apply}
                className={[
                  "flex cursor-pointer items-baseline justify-between gap-3 rounded-md px-2.5 py-1.5 text-[12px]",
                  at === index ? "bg-selected text-text" : "text-muted hover:bg-hover hover:text-text",
                ].join(" ")}
              >
                <span className="min-w-0 truncate">{name}</span>
                <span className="max-w-[60%] shrink-0 truncate text-[11px] text-muted2">{aside}</span>
              </div>
            );
          })}
          {query && found.query === query && !found.places.length && (
            <div className="px-2.5 py-1.5 text-[12px] text-muted2">{t("setLocation.nothing")}</div>
          )}
        </div>

        {mixed && (
          <label className="mt-3 flex w-fit cursor-pointer items-center gap-2 text-[12px] text-text">
            <input type="checkbox" className="accent-accent" checked={skipGps} onChange={(event) => setSkipGps(event.target.checked)} data-testid="location-skip-gps" />
            {t("setLocation.skipGps", { count: counts.exif })}
          </label>
        )}

        <div className="mt-4 flex items-center justify-end gap-2">
          {counts?.manual + counts?.ai > 0 && (
            <Button variant="ghost" className="mr-auto" disabled={busy} onClick={() => void run(onClear)} data-testid="location-clear">
              {t("setLocation.clear")}
            </Button>
          )}
          <Button onClick={onClose}>{t("setLocation.cancel")}</Button>
          <Button variant="primary" className="disabled:cursor-default disabled:opacity-40" disabled={!ready || busy} onClick={apply} data-testid="location-apply">{t("setLocation.apply")}</Button>
        </div>
      </div>
    </Modal>
  );
}
