import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Pause, Play, RefreshCw } from "lucide-react";
import api from "../../api";
import { ProgressBar } from "../../ui";
import AnalysisRow, { ConfirmAction, FileLine, RowButton, Status } from "./AnalysisRow";
import { analysisRun } from "./runState";
import { ErrorNote } from "./SettingsPrimitives";

// One analysis of the photos: how far it is, and starting, pausing and going
// on with it. `count`: { done, total, job }, null while it isn't known yet;
// `start({ force })` starts its job.
export function useAnalysisRun({ count, jobType, start, refresh }) {
  const [busy, setBusy] = useState(false);
  const [pausing, setPausing] = useState(false);
  const [error, setError] = useState("");
  const run = analysisRun(count || undefined);
  // A pause takes effect after the photo in hand.
  if (pausing && !count?.job?.running) setPausing(false);

  async function act(action, force = run.force) {
    setBusy(true);
    setError("");
    try {
      if (action === "pause") {
        await api.pauseJob(count.job.jobId);
        setPausing(true);
      } else if (action === "resume" || action === "resumeNow") {
        await api.resumeJob(count.job.jobId);
      } else {
        const started = await start({ force: !!force });
        if (started?.jobId) window.dispatchEvent(new CustomEvent("analysis:started", { detail: { jobId: started.jobId, jobType } }));
      }
      await refresh();
    } catch (reason) {
      setError(reason?.message || String(reason));
    } finally {
      setBusy(false);
    }
  }
  return { ...run, state: pausing ? "pausing" : run.state, busy: busy || pausing, known: !!count, error, act };
}

// "Analyzing 320 of 1,200 photos"
export function RunStatus({ run }) {
  const { t, i18n } = useTranslation("settings", { keyPrefix: "analysis" });
  if (!run.known) return <Status>{t("loading")}</Status>;
  const number = (value) => value.toLocaleString(i18n.language);
  return (
    <Status failed={run.state === "failed"}>
      {t("state." + run.state, { count: run.done, done: number(run.done), total: number(run.total), left: number(run.count || 0) })}
    </Status>
  );
}

export function RunButton({ run, disabled }) {
  const { t } = useTranslation("settings", { keyPrefix: "analysis" });
  if (!run.known || !run.action) return null;
  return (
    <RowButton icon={run.action === "pause" ? Pause : run.action === "retry" ? RefreshCw : Play}
      disabled={disabled || run.busy} onClick={() => run.act(run.action)}>
      {t("action." + run.action)}
    </RowButton>
  );
}

export function RunBar({ progress, label }) {
  return progress == null ? null : <ProgressBar value={progress} label={label} />;
}

// Every photo again, asked first: it takes as long as the first time.
export function useRedo(run, note = "") {
  const { t } = useTranslation("settings", { keyPrefix: "analysis" });
  const [asking, setAsking] = useState(false);
  const offered = run.known && run.done > 0 && run.progress == null;
  return {
    button: offered && <RowButton small disabled={run.busy || asking} onClick={() => setAsking(true)}>{t("redo")}</RowButton>,
    confirm: offered && asking && (
      <ConfirmAction message={t("sure.redo") + note} verb={t("action.start")} disabled={run.busy} onCancel={() => setAsking(false)}
        onConfirm={() => { setAsking(false); void run.act("redo", true); }} />
    ),
  };
}

// An analysis with nothing of its own to download or choose.
export function RunRow({ id, icon, feature, run, pausable = true, children }) {
  const { t } = useTranslation("settings", { keyPrefix: "analysis" });
  const redo = useRedo(run);
  return (
    <AnalysisRow id={id} icon={icon} feature={feature} status={<RunStatus run={run} />}
      action={<>{(pausable || run.action !== "pause") && <RunButton run={run} />}{children}</>}
      bar={<RunBar progress={run.progress} label={t(feature + ".name")} />}
      files={redo.button && <FileLine>{redo.button}</FileLine>}>
      {redo.confirm}
      {run.error && <ErrorNote message={run.error} />}
    </AnalysisRow>
  );
}
