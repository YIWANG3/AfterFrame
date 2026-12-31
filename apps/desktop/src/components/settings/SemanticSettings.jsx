import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ScanSearch, Trash2 } from "lucide-react";
import api from "../../api";
import useSemanticStatus from "../../hooks/useSemanticStatus";
import { formatDownload } from "../../utils/format";
import AnalysisRow, { ConfirmAction, DownloadBar, DownloadButton, DownloadStatus, FileLine, RowButton, RowSwitch, Status } from "./AnalysisRow";
import { RunBar, RunButton, RunStatus, useAnalysisRun } from "./AnalysisRun";
import { ErrorNote } from "./SettingsPrimitives";

const refresh = () => window.dispatchEvent(new Event("semantic:changed"));

export default function SemanticSettings({ catalogPath }) {
  const { t } = useTranslation("settings", { keyPrefix: "analysis" });
  const info = useSemanticStatus(catalogPath, true);
  const [pending, setPending] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [error, setError] = useState("");
  const [failed, setFailed] = useState(false);
  const work = useAnalysisRun({
    count: info && !info.failed ? { done: info.indexed, total: info.total, job: info.job } : null, jobType: "semantic", refresh: async () => refresh(),
    start: () => api.semanticAction({ catalogPath, action: "index" }).catch(() => { throw new Error(t("error.other")); }),
  });
  if (!info) return <AnalysisRow id="semantic-loading" icon={ScanSearch} feature="scene" status={<Status>{t(catalogPath ? "loading" : "openCatalog")}</Status>} />;
  if (info.failed) return (
    <AnalysisRow id="semantic-error" icon={ScanSearch} feature="scene" status={<Status>{t("statusError")}</Status>}
      action={<RowButton onClick={refresh}>{t("action.retry")}</RowButton>} />
  );
  const { installed, available, present, progress, stored, job } = info;
  const busy = pending || progress != null;
  const working = !!job?.active;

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
      await api.semanticAction({ catalogPath, action });
    } catch (err) {
      // A download that was cut off is said in the row, where it goes on.
      if (action === "download" && !err.spaceError) setFailed(true);
      else setError(err.spaceError ? err.message : t(action === "import" ? "error.importScene" : "error.other"));
    } finally {
      clearInterval(timer);
      setPending(null);
      refresh();
    }
  }
  function transfer(action) {
    if (action !== "cancel") return run(action);
    api.semanticAction({ action, catalogPath }).then(refresh).catch(() => setError(t("error.other")));
  }
  const bytes = info.files.reduce((sum, [, size]) => sum + size, 0);
  const download = { bytes, progress, begun: info.begun, present, failed: failed && !busy };
  const downloading = !present && (progress != null || info.begun > 0 || download.failed);
  // The results are counted all the same without the model, or where it can't
  // run: they stay when it is removed, and come along from another computer.
  const status = working || (installed && available) ? <RunStatus run={work} />
    : available && present ? <Status>{t("file.incomplete")}</Status>
      : available && downloading ? <DownloadStatus download={download} />
        : stored > 0 ? <RunStatus run={work} />
          : !available && <Status>{t("file.unavailable")}</Status>;
  return (
    <AnalysisRow id="semantic-model" icon={ScanSearch} feature="scene" status={status}
      action={(
        <>
          {working || (installed && available) ? <RunButton run={work} disabled={!!busy} />
            : available && (present
              ? <RowButton icon={Trash2} disabled={!!busy} onClick={() => run("remove")}>{t("file.remove")}</RowButton>
              : <DownloadButton download={download} disabled={!!busy} onAction={transfer} />)}
          {available && installed && (
            <RowSwitch feature="scene" word="auto" on={!!info.auto} disabled={!!busy || (!info.auto && working)}
              onChange={(on) => run(on ? "auto-on" : "auto-off")} />
          )}
        </>
      )}
      bar={working ? <RunBar progress={work.progress} label={t("scene.name")} /> : available && <DownloadBar download={download} />}
      files={(available || installed || stored > 0) && (
        <FileLine note={installed && t("file.uses", { size: formatDownload(bytes) })}>
          {available && <RowButton small disabled={!!busy} onClick={() => run("source")}>{t("file.source")}</RowButton>}
          {available && !present && <RowButton small disabled={!!busy} onClick={() => run("import")}>{t("file.import")}</RowButton>}
          {stored > 0 && <RowButton small disabled={!!busy || working} onClick={() => run("clear")}>{t("file.clear")}</RowButton>}
          {installed && <RowButton small disabled={!!busy || working} onClick={() => run("remove")}>{t("file.remove")}</RowButton>}
        </FileLine>
      )}>
      {!available && stored > 0 && <p>{t("file.unavailable")}</p>}
      {installed && work.state === "failed" && <p>{t("sceneFailed")}</p>}
      {installed && info.waitingForPreview > 0 && <p>{t("sceneWaiting", { count: info.waitingForPreview })}</p>}
      {confirm && (
        <ConfirmAction message={confirm === "clear" ? t("sure.clear") + (info.auto ? t("sure.clearAuto") : "") : t("sure.removeScene")}
          verb={t(confirm === "clear" ? "file.clearVerb" : "file.remove")}
          disabled={!!busy || working} onCancel={() => setConfirm(null)} onConfirm={() => run(confirm)} />
      )}
      {(error || work.error) && <ErrorNote message={error || work.error} />}
    </AnalysisRow>
  );
}
