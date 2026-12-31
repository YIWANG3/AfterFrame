import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowDownToLine, CheckCircle2, LoaderCircle, X } from "lucide-react";
import { Database } from "../ui/washedIcons";
import api from "../api";
import Button from "../ui/Button";
import Modal from "../ui/Modal";
import { parseStamp } from "../utils/dates";
import { fileName } from "../utils/format";

export function showCatalogSources() {
  window.dispatchEvent(new Event("afterframe:catalog-sources"));
}

const apps = { lightroom: "Lightroom Classic", captureOne: "Capture One", trackcrate: "TrackCrate" };
// TrackCrate is a Mac app, and its catalogs name files by their Mac paths.
const offered = Object.entries(apps).filter(([kind]) => kind !== "trackcrate" || api.platform === "darwin");

export default function CatalogSources({ target, onApplied, onShow }) {
  const { t } = useTranslation("app", { keyPrefix: "sources" });
  const [open, setOpen] = useState(false);
  const [sources, setSources] = useState([]);
  const [preview, setPreview] = useState(null);
  const [linked, setLinked] = useState(true);
  const [copy, setCopy] = useState(false);
  const [unlink, setUnlink] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState("");
  const running = useRef(false);
  const alive = useRef(true);
  const close = () => { if (!running.current) setOpen(false); };

  async function request(action, options = {}) {
    if (running.current) return;
    running.current = true;
    setBusy(action);
    setError(null);
    try {
      const result = await api.catalogSource({ action, target, ...options });
      if (!result || !alive.current) return;
      if (result.error) {
        setError(result.error);
        setPreview(null);
        if (action === "apply") onApplied();
      } else if (action === "preview") {
        setPreview({ ...result, id: options.id });
        setLinked(result.linked);
        setCopy(false);
      } else if (action === "apply") {
        setPreview({ ...result, done: true });
        onApplied();
      } else {
        setSources(result.sources);
        setUnlink(null);
      }
    } catch { setError("incomplete"); }
    finally { running.current = false; setBusy(""); }
  }

  const show = useEffectEvent(() => {
    if (running.current) return;
    onShow();
    setOpen(true);
    setPreview(null);
    setUnlink(null);
    void request("list");
  });

  useEffect(() => {
    alive.current = true;
    const launch = () => show();
    const unsub = api.onMenuAction((action) => { if (action === "catalog:sources") launch(); });
    window.addEventListener("afterframe:catalog-sources", launch);
    return () => {
      alive.current = false;
      unsub?.();
      window.removeEventListener("afterframe:catalog-sources", launch);
    };
  }, []);

  if (!open) return null;
  const stats = { ...preview?.stats };
  if (stats.managed && !preview.done) {
    if (copy) stats.added += stats.managed;
    else stats.skipped += stats.managed;
  }
  return (
    <Modal portal backdrop="app" size="w-full max-w-[560px]" onClose={close}
      cardProps={{ role: "dialog", "aria-label": t("title") }} className="flex max-h-[84vh] flex-col gap-4 overflow-auto p-5 text-xs text-muted">
      <div className="flex items-center gap-2">
        {preview?.done ? <CheckCircle2 className="text-accent" size={16} /> : <Database className="text-accent" size={16} />}
        <h2 className="flex-1 text-[15px] font-semibold text-text">{t(preview?.done ? "done" : preview ? "preview" : "title")}</h2>
        <Button variant="icon" aria-label={t("close")} disabled={!!busy} onClick={close}><X size={16} /></Button>
      </div>
      {target && <div className="truncate font-medium text-text" title={target}>{t("destination", { name: fileName(target) })}</div>}
      {error && <p role="alert" className="rounded-lg bg-amber-500/10 p-3 text-amber-600">{t(error)}</p>}
      {!preview && error !== "target" && <>
        <p className="leading-5">{t("direction")} {t("hint")}</p>
        <div className="flex gap-3">
          {offered.map(([kind, name]) => (
            <Button key={kind} variant="tint" className="min-h-12 flex-1" disabled={!!busy} onClick={() => request("preview", { kind })}>
              <ArrowDownToLine size={16} /> {name}
            </Button>
          ))}
        </div>
        <div>
          <h3 className="mb-2 font-semibold text-text">{t("recent")}</h3>
          {!sources.length && !busy && <p>{t("empty")}</p>}
          {sources.map((source) => (
            <div key={source.id} className="border-t border-border/60 py-3">
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-text" title={source.path}>{fileName(source.path)}</div>
                  <div className="mt-1 truncate text-[11px]" title={source.path}>{source.path}</div>
                  <div className="mt-1 text-[11px]">{t("last", { date: parseStamp(source.updated, { zoneless: "utc" })?.toLocaleString() })}</div>
                </div>
                {unlink !== source.id && <>
                  <Button variant="ghost" size="sm" disabled={!!busy} onClick={() => setUnlink(source.id)}>{t("unlink")}</Button>
                  <Button size="sm" disabled={!!busy} onClick={() => request("preview", { id: source.id })}>{t("check")}</Button>
                </>}
              </div>
              {unlink === source.id && <div className="mt-3 flex items-center gap-2">
                <p className="flex-1">{t("confirm")}</p>
                <Button size="sm" onClick={() => setUnlink(null)}>{t("cancel")}</Button>
                <Button variant="danger" size="sm" disabled={!!busy} onClick={() => request("unlink", { id: source.id })}>{t("unlink")}</Button>
              </div>}
            </div>
          ))}
        </div>
      </>}
      {preview && <>
        <div className="break-all">{apps[preview.kind]} · {preview.path}</div>
        <dl className="grid grid-cols-3 gap-x-4 gap-y-3 rounded-xl bg-hover p-4">
          {Object.entries(stats).map(([key, value]) => (key !== "managed" || value > 0) && (
            <div key={key} className="flex flex-col-reverse gap-1">
              <dt>{t("stats." + key)}</dt>
              <dd data-stat={key} className="text-lg font-semibold tabular-nums text-text">{value.toLocaleString()}</dd>
            </div>
          ))}
        </dl>
        <p>{t("previewHint")}</p>
        {!preview.done && <>
          {!!preview.stats.managed && <div className="space-y-1">
            <label className="flex items-center gap-2 text-text"><input type="checkbox" checked={copy} disabled={!!busy}
              onChange={(ev) => setCopy(ev.target.checked)} />{t("copyManaged")}</label>
            {!copy && <p>{t("skipManaged")}</p>}
          </div>}
          {!preview.id && <label className="flex items-center gap-2 text-text">
            <input type="checkbox" checked={linked} disabled={!!busy} onChange={(ev) => setLinked(ev.target.checked)} />{t("keep")}
          </label>}
        </>}
        <div className="flex justify-end gap-2">
          {preview.done ? <Button variant="primary" onClick={close}>{t("close")}</Button> : <>
            <Button disabled={!!busy} onClick={() => setPreview(null)}>{t("cancel")}</Button>
            <Button variant="primary" disabled={!!busy} onClick={() => request("apply", { key: preview.key, linked, copy })}>
              {t(preview.id ? "apply" : "import")}
            </Button>
          </>}
        </div>
      </>}
      {busy && <div role="status" className="flex items-center gap-2"><LoaderCircle size={16} className="animate-spin" />
        {t(busy === "apply" ? "applying" : "reading")}</div>}
    </Modal>
  );
}
