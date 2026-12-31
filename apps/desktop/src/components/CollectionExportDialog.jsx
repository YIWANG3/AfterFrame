import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Download, File, Folder } from "lucide-react";
import api from "../api";
import { useExportPresets } from "../exports/presets";
import { Button, Modal, Select } from "../ui";
import { formatBytes } from "../utils/format";

function Outline({ rows, retry, t }) {
  const [limit, setLimit] = useState(100);
  return (
    <div className="min-h-0 overflow-y-auto rounded-lg border border-border/60 px-3 py-1" data-testid="export-outline">
      {rows.slice(0, limit).map((row) => {
        const parts = row.path.split(/[\\/]/);
        const depth = retry ? 0 : Math.min(8, parts.length - 1);
        const Icon = row.folder ? Folder : File;
        const problem = row.problem || (row.missing && "missing");
        return (
          <div key={row.path} className="flex items-center gap-2 py-1.5" style={{ paddingInlineStart: depth * 16 }} title={row.path}>
            <Icon className={row.folder ? "h-4 w-4 shrink-0 text-accent" : "h-4 w-4 shrink-0 text-muted"} />
            <div className="min-w-0 flex-1">
              <div className={row.folder ? "break-all font-semibold" : "break-all"}>{retry ? row.path : parts.at(-1)}</div>
              {row.from && <div className="truncate text-[11px] text-muted" title={row.from}>{t("from", { from: row.from })}</div>}
            </div>
            {problem && <span className="shrink-0 text-error">{t(problem)}</span>}
          </div>
        );
      })}
      {rows.length > limit && <Button size="sm" onClick={() => setLimit(limit + 100)}>{t("more")}</Button>}
    </div>
  );
}

export default function CollectionExportDialog({ collection, onClose }) {
  const { t } = useTranslation("app", { keyPrefix: "collectionExport" });
  const { t: common } = useTranslation("common");
  const { t: settings } = useTranslation("settings");
  const { presets } = useExportPresets();
  const [choice, setChoice] = useState("");
  const preset = presets.find((p) => p.id === choice);
  const ask = !preset || preset.destination === "ask";
  const [plan, setPlan] = useState(null);
  const [remaining, setRemaining] = useState(null);
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState("");
  const stop = useRef(false);
  const busy = progress !== null;

  async function preview() {
    setProgress(0);
    setError("");
    stop.current = false;
    try {
      const folder = ask ? await api.pickDirectory({}) : preset.folder;
      if (stop.current || (ask && !folder)) return;
      const next = await api.planCollectionExport({ collectionId: collection.collection_id, folder, preset });
      if (stop.current) {
        if (next?.id) await api.exportCollectionItem(next.id, -1);
        return;
      }
      if (!next || next.invalid) {
        setError(t(next ? "invalid" : "empty"));
        return;
      }
      const rows = next.rows.map((row, index) => ({ ...row, index }));
      const folders = rows.filter((row) => row.folder).length;
      const missing = rows.filter((row) => row.missing).length;
      const renamed = rows.filter((row) => row.from).length;
      setPlan({ ...next, rows, folders, files: rows.length - folders, missing, renamed });
      if (next.full) setError(common("space.full"));
    } catch (err) {
      setError(err.spaceError ? err.message : t("invalid"));
    } finally {
      setProgress(null);
    }
  }

  async function run() {
    const todo = remaining || plan.rows;
    setError("");
    setProgress(0);
    stop.current = false;
    const pending = [];
    let i = 0;
    try {
      for (; i < todo.length && !stop.current; i++) {
        const row = todo[i];
        const problem = await api.exportCollectionItem(plan.id, row.index);
        if (problem) pending.push({ ...row, problem });
        setProgress(i + 1);
      }
    } catch (err) {
      setError(err.spaceError ? err.message : t("expired"));
    } finally {
      setRemaining(pending.concat(todo.slice(i)));
      setProgress(null);
    }
  }

  function reset() {
    if (plan) void api.exportCollectionItem(plan.id, -1).catch(() => {});
    setPlan(null);
    setError("");
  }

  function close() {
    if (busy) {
      stop.current = true;
      return;
    }
    reset();
    onClose();
  }

  const finished = remaining?.length === 0;
  const title = t("title", { name: collection.name });
  const size = (n) => formatBytes(n) || "0 B";
  return (
    <Modal onClose={close} cardProps={{ role: "dialog", "aria-modal": true, "aria-label": title }}
      size="w-[min(520px,90vw)] max-h-[85vh]" className="flex flex-col gap-3 p-5 text-[12px] text-text">
      <h2 className="flex items-center gap-2 text-[14px] font-semibold">
        <Download className="h-4 w-4 shrink-0 text-accent" /><span className="truncate">{title}</span>
      </h2>
      {!plan ? (
        <>
          <div className="flex items-center justify-between gap-3">
            {settings("exports.preset")}
            <Select size="md" aria-label={settings("exports.preset")} value={choice} onChange={setChoice}
              disabled={busy} className="max-w-[260px]">
              <option value="">{t("originals")}</option>
              {presets.map((p) => (
                <option key={p.id} value={p.id}>{p.name || settings("exports.untitled")} · {settings(`exports.${p.format}`)}</option>
              ))}
            </Select>
          </div>
          {preset && !ask && <div className="break-all">{preset.destination === "fixed" ? preset.folder : settings("exports.source")}</div>}
          <p className="leading-relaxed text-muted">{t(preset ? "convert" : "copy")}</p>
        </>
      ) : (
        <>
          <div className="flex items-center gap-3 text-muted">
            <span className="min-w-0 flex-1 truncate text-left" dir="rtl" title={plan.folder}><bdi dir="ltr">{plan.folder}</bdi></span>
            <span className="max-w-[45%] truncate">{preset ? (preset.name || settings("exports.untitled")) + " · " + settings(`exports.${preset.format}`) : t("originals")}</span>
          </div>
          <div role="status" className="font-medium">
            {busy ? t("progress", { done: progress, total: (remaining || plan.rows).length })
              : finished ? t("done", { files: plan.files })
              : remaining ? t("remaining", { total: remaining.length })
              : t("summary", { folders: plan.folders, files: plan.files, renamed: plan.renamed, missing: plan.missing })}
          </div>
          {!finished && <Outline key={remaining ? "retry" : "preview"} rows={remaining || plan.rows} retry={!!remaining} t={t} />}
          {!remaining && <div className="text-muted">{t(preset ? "input" : "space", { size: size(plan.bytes), free: size(plan.available) })}</div>}
          {finished && <div className="break-all">{plan.rows[0].path}</div>}
        </>
      )}
      {error && <div role="alert" className="text-error">{error}</div>}
      <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border/50 pt-3">
        {plan && !remaining && !busy && <Button className="mr-auto" onClick={reset}>{t("back")}</Button>}
        <Button variant={finished ? "primary" : "secondary"} onClick={close}>
          {busy ? t("stop") : remaining ? t("close") : common("actions.cancel")}
        </Button>
        {!finished && (
          <Button variant="primary" disabled={busy || plan?.full} aria-busy={busy || undefined} onClick={plan ? run : preview}>
            {plan ? t(remaining ? "retry" : "start") : t(busy ? "checking" : ask ? "choose" : "preview")}
          </Button>
        )}
      </div>
    </Modal>
  );
}
