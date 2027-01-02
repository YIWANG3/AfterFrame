// Unified background-activity popover: every running job (import, previews,
// enrichment, AI annotation, AI repaint) with live progress and, where that
// stops it, a cancel button, plus the most recent finished job for context. Driven entirely by
// the workspace's unified job poller (workspace.jobs / lastFinishedJob).

import { useRef, useState } from "react";
import { popoverOrigin } from "../ui/surfaces";
import useDismiss from "../ui/useDismiss";
import { useTranslation } from "react-i18next";
import { createPortal } from "react-dom";
import { Button, cx, ProgressBar, Z } from "../ui";
import {
  Activity, X, Ban, FolderInput, Images, Sparkles, Wand2, FileSearch, ScanFace, Palette, Pause, Play,
  CheckCircle2, TriangleAlert, XCircle, CircleSlash, RectangleVertical,
  Copy, FileCheck, FolderSync,
} from "lucide-react";
import api from "../api";
import { PAUSABLE_JOBS, UNSTOPPABLE_JOBS } from "../../shared/jobs.mjs";
import { annotationErrorMessage } from "../utils/chatgptError";

export const JOB_META = {
  import: { label: "Import", icon: FolderInput },
  preview: { label: "Previews", icon: Images },
  enrichment: { label: "Enrichment", icon: FileSearch },
  annotation: { label: "AI Annotation", icon: Sparkles },
  ai_repaint: { label: "AI Repaint", icon: Wand2 },
  people_index: { label: "People Recognition", icon: ScanFace },
  colors: { label: "Colour Analysis", icon: Palette },
  local_ocr: { icon: FileSearch },
  semantic: { icon: Sparkles },
  visual: { label: "Look-alikes", icon: Copy },
  orientation: { label: "Photo Orientation", icon: RectangleVertical },
  watched_scan: { label: "Synced folder check", icon: FolderSync },
  verify: { label: "Verify Files", icon: FileCheck },
};

/** Whether a job has a Cancel: nothing does on the web, where the bridge can't. */
export const isCancellable = (job) => api.has("cancelJob") && !UNSTOPPABLE_JOBS.has(job.jobType);

// The sidecar names a job's phase in English ("Match with RAW"); its key is
// what gets translated, with that name as the fallback for a phase this
// build doesn't know yet.
function phaseName(job, t) {
  if (!job.phaseLabel && !job.phase) return null;
  return job.phase ? t(`activity.phases.${job.phase}`, { defaultValue: job.phaseLabel || job.phase }) : job.phaseLabel;
}

export function jobLine(job, t) {
  const phase = job.result?.current_phase?.result || {};
  const processed = Number(phase.processed || 0);
  const total = Number(phase.total || 0);
  const name = phaseName(job, t);
  if (job.status === "paused") return t(job.pausedForImport ? "activity.waitingForImport" : "activity.paused");
  const wait = job.result?.space_wait;
  if (wait) return t(wait.reason === "low" ? "activity.lowSpace" : "activity.spaceUnknown");
  if (total > 0) return t("activity.workingProgress", { label: name || t("activity.working"), processed, total });
  return name || (job.status === "queued" ? t("activity.queued") : t("activity.working"));
}

const partialImport = (job) => job.jobType === "import" && job.status === "succeeded" && job.result?.partial;

// "Import failed", "导入已取消": the status word is translated too, never the
// sidecar's own "failed"/"cancelled".
export function finishedLine(job, t) {
  if (partialImport(job)) return t("activity.importPartial");
  const label = t(`activity.jobs.${job.jobType}`, (JOB_META[job.jobType] || { label: job.jobType }).label);
  if (job.status === "succeeded") return t("activity.finished", { label });
  return t("activity.ended", { label, status: t(`activity.status.${job.status}`, { defaultValue: job.status || "" }) });
}

function FinishedRow({ job }) {
  const { t } = useTranslation("nav");
  const Icon = partialImport(job) ? TriangleAlert : job.status === "succeeded" ? CheckCircle2 : job.status === "cancelled" ? CircleSlash : XCircle;
  const tone = partialImport(job) ? "text-amber-500" : job.status === "succeeded" ? "text-green-500" : job.status === "cancelled" ? "text-muted2" : "text-red-400";
  const why = job.jobType === "annotation" && (job.error || job.result?.reason);
  return (
    <div className="flex items-center gap-2 px-2.5 py-1.5 text-[11px] text-muted2" data-testid="activity-finished">
      <Icon className={`h-4 w-4 shrink-0 ${tone}`} />
      <div className="min-w-0 flex-1">
        <span className="block truncate" title={job.result?.failed_sources?.join("\n")}>{finishedLine(job, t)}</span>
        {why && <div className="text-[10px] leading-snug">{annotationErrorMessage(t, why)}</div>}
      </div>
    </div>
  );
}

export default function ActivityCenter({ jobs, lastFinishedJob, onCancel, onPause, onResume }) {
  const { t } = useTranslation("nav");
  const [open, setOpen] = useState(false);
  const btnRef = useRef(null);
  const panelRef = useRef(null);
  const count = jobs?.length || 0;

  useDismiss([btnRef, panelRef], () => setOpen(false), { enabled: open });

  const rect = open ? btnRef.current?.getBoundingClientRect() : null;
  const left = rect && Math.max(8, Math.min(rect.left, window.innerWidth - 308));

  return (
    <>
      <div className="relative">
        <Button
          ref={btnRef}
          variant="icon"
          title={t("activity.tip")}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className={cx("cursor-pointer", (count > 0 || open) && "bg-selected text-accent")}
        >
          <Activity className="h-4 w-4" />
        </Button>
        {count > 0 && (
          <span className="pointer-events-none absolute -right-0.5 -top-0.5 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-accent px-1 text-[9px] font-semibold text-accentInk">
            {count}
          </span>
        )}
      </div>

      {open && rect && createPortal(
        <div
          ref={panelRef}
          className="motion-popover fixed w-[300px] rounded-lg border border-border/60 bg-chrome shadow-overlay"
          style={{ zIndex: Z.popover, top: rect.bottom + 6, left, transformOrigin: popoverOrigin(rect, left, rect.bottom + 6) }}
        >
          <div className="flex items-center justify-between border-b border-border/40 px-3 py-2">
            <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted2">
              {t("activity.title")}
            </span>
            <button
              type="button"
              className="rounded-full p-0.5 text-muted2 hover:bg-hover hover:text-text"
              onClick={() => setOpen(false)}
            >
              <X className="h-3 w-3" />
            </button>
          </div>

          {count === 0 ? (
            <div className="px-3 py-4 text-center text-[11px] text-muted2">{t("activity.none")}</div>
          ) : (
            <div className="max-h-[320px] overflow-y-auto py-1">
              {jobs.map((job) => {
                const meta = JOB_META[job.jobType] || { label: job.jobType, icon: Activity };
                const Icon = meta.icon;
                const cancelling = !!job.cancel_requested;
                const pausable = PAUSABLE_JOBS.has(job.jobType) && !cancelling;
                const paused = job.status === "paused";
                return (
                  <div key={job.jobId} data-testid="activity-job" className="px-2.5 py-2">
                    <div className="flex items-center gap-2">
                      <Icon className="h-4 w-4 shrink-0 text-accent" />
                      <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-text">{t(`activity.jobs.${job.jobType}`, meta.label)}</span>
                      <span className="shrink-0 text-[10px] tabular-nums text-muted2">
                        {Math.round((job.progress || 0) * 100)}%
                      </span>
                      {pausable && (
                        <button
                          type="button"
                          title={paused ? t("activity.resume") : t("activity.pause")}
                          onClick={() => (paused ? onResume?.(job.jobId) : onPause?.(job.jobId))}
                          className="shrink-0 rounded-full p-0.5 text-muted2 transition-colors hover:bg-hover hover:text-text"
                        >
                          {paused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
                        </button>
                      )}
                      {isCancellable(job) && (
                        <button
                          type="button"
                          title={cancelling ? t("activity.cancelling") : t("activity.cancel")}
                          disabled={cancelling}
                          onClick={() => onCancel?.(job.jobId)}
                          className={cx(
                            "shrink-0 rounded-full p-0.5 transition-colors",
                            cancelling ? "cursor-default text-muted2 opacity-50" : "text-muted2 hover:bg-hover hover:text-red-400",
                          )}
                        >
                          <Ban className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                    <div title={job.result?.space_wait?.path} className="mt-1 pl-[22px] text-[10px] text-muted2">
                      {cancelling ? t("activity.cancelling") : jobLine(job, t)}
                    </div>
                    <ProgressBar className="ml-[22px] mt-1" value={job.progress} label={t(`activity.jobs.${job.jobType}`, meta.label)} />
                  </div>
                );
              })}
            </div>
          )}

          {lastFinishedJob && (
            <div className="border-t border-border/40 py-0.5">
              <FinishedRow job={lastFinishedJob} />
            </div>
          )}
        </div>,
        document.body,
      )}
    </>
  );
}
