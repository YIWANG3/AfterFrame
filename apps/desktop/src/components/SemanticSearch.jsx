import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { TextSearch, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { parseDescription } from "../../shared/semanticDescription.mjs";
import api from "../api";
import useSemanticStatus from "../hooks/useSemanticStatus";
import SearchPreparation from "./SearchPreparation";
import { Button, Modal, Spinner } from "../ui";
import { TOP_LAYER_ATTR } from "../utils/topLayer";

export default function SemanticSearch({ catalogPath, initial, initialStrong = false, scope, onClose, onFound }) {
  const { t } = useTranslation("nav", { keyPrefix: "semantic" });
  const active = useRef(null);
  function cancel() {
    const id = active.current;
    active.current = null;
    if (id) void api.cancelSemantic(id).catch(() => {});
  }
  useEffect(() => cancel, []);
  function close() {
    cancel();
    onClose();
  }
  const [within, setWithin] = useState(false);
  const [strongOnly, setStrongOnly] = useState(initialStrong);
  const [description, setDescription] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const info = useSemanticStatus(catalogPath, true);
  const canSearch = info?.available && info.installed && info.indexed > 0;
  // Enter can arrive before the first count. It can request a search, never
  // a download or a preparation job.
  const earlySearch = useRef(false);
  const searchWhenReady = useEffectEvent(() => {
    if (!info || !earlySearch.current) return;
    earlySearch.current = false;
    if (canSearch) void submit();
  });
  useEffect(() => { searchWhenReady(); }, [info]);

  const [facets, setFacets] = useState(null);
  const vocabulary = useRef(null);
  useEffect(() => {
    let live = true;
    vocabulary.current = api.semanticVocabulary(catalogPath).catch(() => ({}));
    vocabulary.current.then((names) => { if (live) setFacets(names); });
    return () => { live = false; };
  }, [catalogPath]);

  const [interpret, setInterpret] = useState(true);
  const parsed = useMemo(() => parseDescription(description, facets), [description, facets]);

  const metadataOnly = interpret && parsed?.scene === "";

  async function submit() {
    const query = description.trim();
    if (!query || active.current) return;
    const id = crypto.randomUUID();
    active.current = id;
    setBusy(true);
    setError(null);
    try {
      // Enter may arrive while the local names are still loading.
      const match = facets ? parsed : parseDescription(query, await vocabulary.current);
      if (active.current !== id) return;
      const intent = interpret && match ? { filters: match.filters, make: match.make, scene: match.scene } : null;
      const options = within && scope ? { ...scope } : {};
      if (intent) options.intent = intent;
      const filtersOnly = intent?.scene === "";
      if (strongOnly && !filtersOnly) options.strongOnly = true;
      const { ids, hasIndex, scored } = await api.semanticSearch({
        id, catalogPath, query, scope: Object.keys(options).length ? options : undefined,
      });
      if (active.current !== id) return;
      if (ids.length) onFound({ ids, description: query, metadataOnly: filtersOnly, strongOnly: options.strongOnly });
      else if (info?.job?.active) setError("partial");
      else if (!hasIndex) setError("empty");
      else if (options.strongOnly && (scored || intent || (within && scope))) {
        setError(intent || (within && scope) ? "emptyStrongFiltered" : "emptyStrong");
      } else setError(intent ? "emptyFilters" : within && scope ? "emptyScope" : "empty");
    } catch {
      if (active.current === id) setError("error");
    } finally {
      if (active.current === id) {
        active.current = null;
        setBusy(false);
      }
    }
  }

  return (
    <Modal size="w-full max-w-[448px]" onClose={close}
      cardProps={{ role: "dialog", "aria-label": t("title"), "data-testid": "semantic-dialog", [TOP_LAYER_ATTR]: "true" }}>
      <div className="max-h-[90vh] overflow-y-auto p-4">
        <div className="mb-3 flex items-center gap-2">
          <TextSearch size={17} className="text-accent" />
          <h2 className="flex-1 text-sm font-semibold text-text">{t("title")}</h2>
          <Button size="xs" variant="icon" aria-label={t("close")} onClick={close}><X size={15} /></Button>
        </div>
        <div className="flex items-center gap-2">
          <input type="text" autoFocus aria-label={t("title")} placeholder={t("placeholder")} maxLength={512}
            className="h-8 min-w-0 flex-1 rounded-md border border-border bg-app px-2 text-[13px] text-text outline-none placeholder:text-muted2 focus:border-accent"
            value={description} readOnly={busy} onChange={(event) => {
              earlySearch.current = false;
              setDescription(event.target.value);
              setError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                event.preventDefault();
                if (canSearch) void submit();
                else if (!info) earlySearch.current = true;
              }
            }} />
          {canSearch && (
            <Button size="sm" variant="primary" disabled={busy || !description.trim()} onClick={submit}>
              {busy ? <Spinner className="h-4 w-4" /> : t(info.indexed < info.total ? "searchReady" : "submit")}
            </Button>
          )}
        </div>
        {scope && (
          <label className="mt-3 flex items-center gap-2 text-xs text-text">
            <input type="checkbox" className="accent-accent" checked={within} disabled={busy}
              onChange={(event) => { setWithin(event.target.checked); setError(null); }} />
            {t("within")}
          </label>
        )}
        {parsed && (
          <div className="mt-3 text-xs text-muted" data-testid="semantic-filters">
            <label className="flex items-center gap-2">
              <input type="checkbox" className="accent-accent" checked={interpret} disabled={busy}
                onChange={(event) => { setInterpret(event.target.checked); setError(null); }} />
              {t("applyFilters")}
            </label>
            {interpret && (
              <>
                <div className="mt-2 flex flex-wrap gap-1">
                  {parsed.labels.map((label, i) => (
                    <span key={i} className="max-w-full break-words rounded bg-selected px-1.5 py-0.5 text-accent">{label}</span>
                  ))}
                </div>
                <p className="mt-1.5 break-words">{parsed.scene ? t("scene", { scene: parsed.scene }) : t("latest")}</p>
              </>
            )}
          </div>
        )}
        {!metadataOnly && (
          <label className="mt-3 flex items-center gap-2 text-xs text-text">
            <input type="checkbox" className="accent-accent" checked={strongOnly} disabled={busy}
              onChange={(event) => { setStrongOnly(event.target.checked); setError(null); }} />
            {t("strongOnly")}
          </label>
        )}
        {!metadataOnly && canSearch && <p className="mt-3 text-[11px] leading-relaxed text-muted">{t(strongOnly ? "strongHint" : "hint")}</p>}
        <SearchPreparation catalogPath={catalogPath} info={info} busy={busy} hasQuery={!!description.trim()} onPrepared={submit} />
        {error && (error !== "partial" || info?.job?.active) && (
          <p role="alert" className="mt-2 text-xs text-rose-500">{t(error)}</p>
        )}
      </div>
    </Modal>
  );
}
