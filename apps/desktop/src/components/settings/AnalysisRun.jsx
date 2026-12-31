import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Pause, Play, RefreshCw } from "lucide-react";
import api from "../../api";
import { ProgressBar } from "../../ui";
import { ConfirmAction } from "./ModelItem";
import { analysisRun } from "./runState";
import { ErrorNote, FieldRow, SecondaryButton } from "./SettingsPrimitives";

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

// "1,234 / 5,678 photos · Analyzing"
export function RunLine({ run }) {
  const { t, i18n } = useTranslation("settings", { keyPrefix: "analysis" });
  if (!run.known) return t("loading");
  const state = t("state." + run.state, { count: run.count });
  if (run.state === "empty") return state;
  const number = (value) => value.toLocaleString(i18n.language);
  return <span className="tabular-nums">{t("progress", { done: number(run.done), total: number(run.total), state })}</span>;
}

export function RunButton({ run, disabled }) {
  const { t } = useTranslation("settings", { keyPrefix: "analysis" });
  if (!run.known || !run.action) return null;
  return (
    <SecondaryButton icon={run.action === "pause" ? Pause : run.action === "retry" ? RefreshCw : Play}
      disabled={disabled || run.busy} onClick={() => run.act(run.action)}>
      {t("action." + run.action)}
    </SecondaryButton>
  );
}

export function RunBar({ progress, label }) {
  return progress == null ? null : <ProgressBar value={progress} label={label} />;
}

export function RunError({ run }) {
  return run.error ? <ErrorNote message={run.error} /> : null;
}

// Every photo again, asked first: it takes as long as the first time.
export function useRedo(run, message) {
  const { t } = useTranslation("settings", { keyPrefix: "analysis" });
  const [asking, setAsking] = useState(false);
  const offered = run.known && run.done > 0 && run.progress == null;
  return {
    button: offered && <SecondaryButton icon={RefreshCw} disabled={run.busy || asking} onClick={() => setAsking(true)}>{t("redo")}</SecondaryButton>,
    confirm: offered && asking && (
      <ConfirmAction message={message} disabled={run.busy} onCancel={() => setAsking(false)}
        onConfirm={() => { setAsking(false); void run.act("redo", true); }} />
    ),
  };
}

// The same as a plain row, for an analysis whose models are rows of their own.
export function RunRow({ id, label, hint, progress, action, children }) {
  return (
    <div data-testid={id} className="border-b border-border/50 last:border-b-0">
      <div className="relative">
        <FieldRow label={label} hint={hint}>{action}</FieldRow>
        <div className="absolute inset-x-0 bottom-0.5"><RunBar progress={progress} label={label} /></div>
      </div>
      {children}
    </div>
  );
}
