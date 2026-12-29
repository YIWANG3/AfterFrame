// The search box's Enter, and its image (components/SearchBox.jsx).
//
// Typing finds keywords as it goes (useWorkspace). Enter also compares the
// text with what the photos show, by the on-device model, and the grid shows
// both answers one after the other: the photos whose words match, then the
// photos that look like it (`reference.query` in the scope). Both look in the
// place on screen, inside its filters.
//
// A text whose words match nothing may name conditions: "sunsets last year,
// four stars". They become filters in the bar, and what is left is searched.
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { parseDescription } from "../../shared/semanticDescription.mjs";
import api from "../api";
import { conditionsOf } from "../utils/searchConditions";
import { WORDS_READ, resultsOf } from "./photoSearchLogic";

export const MAX_DESCRIPTION = 512;
const MAX_IMAGE_BYTES = 32 * 1024 * 1024;
const LIBRARY = { status: "all" };
const named = (filters) => Object.keys(filters || {}).length;

export default function usePhotoSearch({ workspaceRef, workspace, catalogPath, ready, title, libraryTitle, personGroup, onShown }) {
  const active = useRef(null); // { id, kind }
  const [busy, setBusy] = useState(null); // "text" | "image"
  // { kind, code }: what went wrong, shown under the box until the next try.
  const [error, setError] = useState(null);

  function cancel() {
    const search = active.current;
    active.current = null;
    setBusy(null);
    if (!search) return;
    void (search.kind === "image" ? api.cancelReference(search.id) : api.cancelSemantic(search.id)).catch(() => {});
  }
  const stop = useEffectEvent(cancel);
  useEffect(() => () => stop(), []);

  // One search at a time. Its answer counts only while it is still the last
  // one and the same catalog is open.
  async function run(kind, search) {
    cancel();
    const id = crypto.randomUUID();
    active.current = { id, kind };
    setBusy(kind);
    setError(null);
    const current = () => active.current?.id === id && workspaceRef.current.info?.catalogPath === catalogPath;
    try {
      await search(id, current);
    } catch {
      if (current()) setError({ kind, code: "failed" });
    } finally {
      if (active.current?.id === id) {
        active.current = null;
        setBusy(null);
      }
    }
  }

  function wordsIn(place, filters, search) {
    const options = { search, filters, sort: workspaceRef.current.sort, limit: WORDS_READ };
    return Promise.resolve(place.collectionId
      ? api.browseCollection(place.collectionId, { ...options, includeDescendants: place.includeDescendants })
      : api.browseImages({ ...options, status: place.status, base: place.base, similarTo: place.similarTo }));
  }

  // `again`: the results on screen, searched once more under other filters.
  function searchText({ text, place, inPlace, filters, conditions = {}, title: where, again = null }) {
    return run("text", async (id, current) => {
      let query = text;
      let narrowed = filters;
      let read = conditions;
      let rows = await wordsIn(place, narrowed, query) || [];
      if (!current()) return;
      if (!rows.length && !again) {
        const names = await api.semanticVocabulary(catalogPath).catch(() => ({}));
        if (!current()) return;
        const parsed = parseDescription(text, names);
        if (parsed) {
          narrowed = conditionsOf(parsed, names, filters);
          read = conditionsOf(parsed, names);
          query = parsed.scene;
          if (!query) {
            // Conditions and nothing else: the filter bar answers that.
            workspaceRef.current.setQuery("");
            workspaceRef.current.setFilters(narrowed);
            onShown();
            return;
          }
          rows = await wordsIn(place, narrowed, query) || [];
          if (!current()) return;
        }
      }
      const scope = Object.fromEntries(Object.entries({ ...place, filters: narrowed })
        .filter(([key, value]) => value !== undefined && !(key === "status" && value === "all") && !(key === "filters" && !Object.keys(value || {}).length)));
      const found = await api.semanticSearch({ id, catalogPath, query, scope: Object.keys(scope).length ? scope : undefined });
      if (!current()) return;
      const { ids, ...results } = resultsOf(rows, found, { weaker: !!again?.weaker });
      if (!ids.length && !results.pictureIds.length && !again) {
        setError({ kind: "text", code: "none" });
        return;
      }
      workspaceRef.current.showResults({
        ids, filters: narrowed,
        reference: { ...results, query, place, placeKey: JSON.stringify(place), inPlace, title: where, conditions: read, filtersKey: JSON.stringify(narrowed || {}) },
      }, personGroup);
      if (!again?.query) onShown();
    });
  }

  const { query, reference, filters } = workspace;
  const submitted = reference?.query != null;
  const text = query.trim();
  const canSubmit = !!ready && !!text && text.length <= MAX_DESCRIPTION && !submitted && !reference && !workspace.list;

  // The conditions the text named that are still on: the user may have taken
  // one off since.
  const stillNamed = () => Object.fromEntries(Object.entries(reference.conditions)
    .filter(([key, value]) => JSON.stringify(filters?.[key]) === JSON.stringify(value)));

  // The filters changed under the results: the same words and place again.
  const filtersKey = JSON.stringify(filters || {});
  const refine = useEffectEvent(() => {
    if (!submitted || reference.filtersKey === filtersKey) return;
    void searchText({ ...reference, text: reference.query, filters, again: reference });
  });
  useEffect(() => { refine(); }, [filtersKey, submitted]);

  // Typing on, or going somewhere else, is an answer to a search still out.
  const askedAt = JSON.stringify([catalogPath, workspace.searchPlace, query, filtersKey]);
  const leave = useEffectEvent(() => { if (busy && !submitted) cancel(); });
  useEffect(() => { leave(); setError(null); }, [askedAt]);

  async function searchImage(files) {
    // A null list is an explicit request to read the clipboard. Never fall
    // through to it after an empty drop, cancelled picker or unreadable file.
    if (files && files.length !== 1) { cancel(); setError({ kind: "image", code: "oneImage" }); return; }
    const file = files?.[0];
    if (file?.size > MAX_IMAGE_BYTES) { cancel(); setError({ kind: "image", code: "tooLarge" }); return; }
    await run("image", async (id, current) => {
      const bytes = file ? new Uint8Array(await file.arrayBuffer()) : null;
      if (!current()) return;
      const result = await api.searchReference({ id, catalogPath, bytes, clipboard: !file });
      if (!current() || result?.error === "cancelled") return;
      if (!result?.ids?.length) { setError({ kind: "image", code: result?.error || "failed" }); return; }
      onShown();
      workspaceRef.current.showReference(result, personGroup);
    });
  }

  return {
    busy, error, cancel, canSubmit,
    clearError: () => setError(null),
    submit: () => searchText({ text, place: workspace.searchPlace, inPlace: workspace.inPlace, filters, title }),
    searchImage,
    // The results on screen, in the whole library: with the conditions the
    // text named, without the ones that were the place's.
    searchEverywhere: submitted && (reference.inPlace || named(filters) > named(stillNamed()))
      ? () => searchText({ text: reference.query, place: LIBRARY, inPlace: false, filters: stillNamed(), conditions: stillNamed(), title: libraryTitle, again: { weaker: false } }) : null,
    showWeaker: submitted && !reference.weaker && reference.pictureIds.length > reference.strongIds.length
      ? () => workspace.showResults({ ids: [...reference.wordIds, ...reference.pictureIds], filters, reference: { ...reference, weaker: true } }, personGroup) : null,
    showWords: submitted ? () => workspace.leaveResults(reference.query) : null,
  };
}
