import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ScanSearch } from "lucide-react";
import api from "../../api";
import useSemanticStatus from "../../hooks/useSemanticStatus";
import { RunButton, RunRow, useAnalysisRun } from "./AnalysisRun";
import { ConfirmAction, DownloadBar, DownloadHint, ModelItem, TransferButton } from "./ModelItem";
import { ErrorNote, FieldRow, SecondaryButton, Toggle } from "./SettingsPrimitives";

const refresh = () => window.dispatchEvent(new Event("semantic:changed"));

export default function SemanticSettings({ catalogPath }) {
  const { t } = useTranslation("settings", { keyPrefix: "semantic" });
  const info = useSemanticStatus(catalogPath, true);
  const [pending, setPending] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [error, setError] = useState("");
  const [failed, setFailed] = useState(false);
  // Its own words for starting; pausing and going on are everyone's.
  const work = useAnalysisRun({
    count: info && !info.failed ? { done: info.indexed, total: info.total, job: info.job } : null, jobType: "semantic", refresh: async () => refresh(),
  });
  if (!info) return <ModelItem id="semantic-loading" icon={ScanSearch} title={t("title")} hint={t(catalogPath ? "loading" : "openCatalog")} />;
  if (info.failed) return (
    <ModelItem id="semantic-error" icon={ScanSearch} title={t("title")} hint={t("statusError")}
      action={<SecondaryButton onClick={refresh}>{t("retry")}</SecondaryButton>} />
  );
  const { installed, available, present, progress, indexed, total, stored, job } = info;
  const busy = pending || progress != null;

  async function run(action) {
    if (["remove", "clear"].includes(action) && confirm !== action) {
      setConfirm(action);
      return;
    }
    setConfirm(null);
    setError("");
    setFailed(false);
    setPending(action);
    const timer = ["download", "import"].includes(action) ? setInterval(refresh, 1000) : null;
    try {
      const result = await api.semanticAction({ catalogPath, action });
      if (action === "index" && result?.jobId) {
        window.dispatchEvent(new CustomEvent("semantic:started", { detail: result }));
      }
    } catch (err) {
      // A download that was cut off is said in the row, where it goes on.
      if (action === "download" && !err.spaceError) setFailed(true);
      else setError(err.spaceError ? err.message : t(action === "import" ? "installError" : "error"));
    } finally {
      clearInterval(timer);
      setPending(null);
      refresh();
    }
  }
  const download = { name: "SigLIP 2", bytes: info.files.reduce((sum, [, bytes]) => sum + bytes, 0), progress, begun: info.begun, present, failed: failed && !busy };
  const transfer = (present || available) && (
    <TransferButton download={download} disabled={!!busy || job?.active}
      onAction={(action) => {
        if (action !== "cancel") return run(action);
        api.semanticAction({ action, catalogPath }).then(refresh).catch(() => setError(t("error")));
      }} />
  );
  return (
    <div className="border-b border-border/50 last:border-b-0">
      <ModelItem id="semantic-model" icon={ScanSearch} title={t("title")}
        hint={available && !present ? <DownloadHint download={download} /> : t(!available ? "unavailable" : installed ? "installed" : "incomplete")}
        action={!installed && transfer} bar={available && <DownloadBar download={download} />}>
        <p className="text-[11px] text-muted">{t(installed ? "installedHint" : "subtitle")}</p>
        {available && (
          <div className="flex items-center gap-3 py-2">
            <div className="flex-1 text-[11px] text-muted2">
              {!installed && <p>{t("sourceHint")}</p>}
              <button type="button" className="text-accent hover:underline" disabled={!!busy}
                onClick={() => run("source")}>{t("source")}</button>
            </div>
            {!present && <SecondaryButton disabled={!!busy} onClick={() => run("import")}>{t("import")}</SecondaryButton>}
            {installed && transfer}
          </div>
        )}
        {installed && !available && <div className="py-2">{transfer}</div>}
      </ModelItem>
      {(stored > 0 || installed) && (
        <RunRow id="semantic-index" label={t("count", { indexed, total })} progress={work.progress}
          hint={t(job?.active ? "running" : job?.status === "failed" ? "failed" : "indexHint")}
          action={<>
            {job?.active && <RunButton run={work} disabled={!!busy} />}
            {available && installed && <SecondaryButton disabled={!!busy || job?.active || indexed >= total} onClick={() => run("index")}>
              {t(indexed ? "update" : "index")}
            </SecondaryButton>}
            {stored > 0 && <SecondaryButton disabled={!!busy || job?.active} onClick={() => run("clear")}>{t("clear")}</SecondaryButton>}
          </>} />
      )}
      {available && installed && (
        <FieldRow data-testid="semantic-auto" label={t("auto")} hint={t("autoHint")}>
          <Toggle label={t("auto")} on={!!info.auto} disabled={!!busy || (!info.auto && !!job?.active)} onChange={(on) => run(on ? "auto-on" : "auto-off")} />
        </FieldRow>
      )}
      {installed && info.waitingForPreview > 0 && (
        <p className="pb-3 text-[11px] text-muted">{t("waiting", { total: info.waitingForPreview })}</p>
      )}
      {confirm && (
        <ConfirmAction message={t(confirm === "clear" ? "confirmClear" : "confirmRemove")}
          disabled={!!busy || job?.active} onCancel={() => setConfirm(null)} onConfirm={() => run(confirm)} />
      )}
      {(error || work.error) && <ErrorNote message={error || work.error} />}
    </div>
  );
}
