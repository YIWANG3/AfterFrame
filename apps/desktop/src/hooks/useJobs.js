// Unified background-job polling, extracted from useWorkspace (review P3-6).
// One self-stopping timer covers ALL job types (import, preview, enrichment,
// annotation, ai_repaint): UI actions and agent broadcasts wake it with
// pokeJobs(seed), it polls while anything is active, dispatches finish side
// effects exactly once per job, then goes back to sleep.
//
// The hook owns polling mechanics only. Domain reactions stay in the caller
// and arrive through `bridgeRef.current` (re-assigned every render, so the
// timer chain never sees stale closures):
//   refreshAll(opts)              reload browser/collections/facets

import { useEffect, useRef, useState } from "react";
import api from "../api";

/**
 * The running jobs the dock has a card for: no repaint while the editor is open, as
 * the card would lie over its panel. The photo's own, whoever asked for it, is said in the
 * AI Repaint panel and in Properties with the photo selected, another photo's where Generate
 * finds it in the way, and neither in the other tools.
 */
export const dockedJobs = (jobs, isEditing) => (isEditing ? jobs.filter((job) => job.jobType !== "ai_repaint") : jobs);

export default function useJobs(bridgeRef) {
  const [activeJobs, setActiveJobs] = useState([]);
  // Several jobs can finish in one poll. React can batch their updates, so
  // keep each result until the effects watching lastFinishedJob have seen
  // it. Leave the final one in place for the activity center.
  const [finishedJobs, setFinishedJobs] = useState([]);
  const lastFinishedJob = finishedJobs[0] ?? null;
  useEffect(() => {
    if (finishedJobs.length > 1) {
      setFinishedJobs((queue) => queue[0] === lastFinishedJob ? queue.slice(1) : queue);
    }
  }, [finishedJobs, lastFinishedJob]);
  const jobsTimerRef = useRef(null);
  const lastJobsJsonRef = useRef("");
  const jobsPollingRef = useRef(false);
  const knownActiveRef = useRef(new Map()); // jobId -> { jobId, jobType, kind }

  async function handleJobFinished(meta, known) {
    const bridge = bridgeRef.current;
    let final = null;
    try {
      if (meta.jobType === "import") final = await api.getImportStatus(meta.jobId);
      else if (meta.jobType === "preview") final = await api.getPreviewStatus();
      else if (meta.jobType === "enrichment") final = await api.getEnrichmentStatus();
      else if (meta.jobType === "annotation") final = await api.getAnnotationJobStatus();
      else if (meta.jobType === "ai_repaint") final = await api.getAiRepaintStatus({ jobId: meta.jobId });
      else if (meta.jobType === "people_index") final = await api.getPeopleIndexStatus();
      else if (meta.jobType === "colors") final = await api.getColorsStatus();
      else if (meta.jobType === "semantic") final = await api.getSemanticJob(meta.jobId);
      else if (meta.jobType === "local_ocr") final = await api.getLocalOcrStatus(meta.jobId);
      else if (meta.jobType === "visual") final = await api.getVisualStatus();
      else if (meta.jobType === "orientation") final = await api.getOrientationStatus();
      else if (meta.jobType === "watched_scan") final = await api.getWatchedScanStatus();
      else if (meta.jobType === "verify") final = await api.getVerifyStatus();
    } catch { /* sidecar hiccup — still emit the finish event below */ }
    if (known !== knownActiveRef.current) return;
    const cancelled = final?.status === "cancelled";

    if (meta.jobType === "import" || meta.jobType === "enrichment") {
      await bridge.refreshAll({ preserveView: true });
    } else if (meta.jobType === "preview") {
      // Chain preview-hd only after a SUCCESSFUL small-preview pass — a failed
      // or indeterminate run would just fail again at HD size. HD is opt-in
      // (Settings ▸ Library), so skip the chain when it's off.
      const hdEnabled = (await api.getPreviewSettings().catch(() => null))?.generateHd === true;
      if (hdEnabled && (meta.kind || "preview") === "preview" && final?.status === "succeeded") {
        const hdTask = await api.startPreviewGeneration("preview-hd");
        pokeJobs(hdTask?.jobId ? { jobId: hdTask.jobId, jobType: "preview", kind: "preview-hd" } : undefined);
      } else {
        await bridge.refreshAll({ preserveView: true });
      }
    } else if (meta.jobType === "colors") {
      if (!cancelled) bridge.colorsReady?.();
    } else if (meta.jobType === "local_ocr") {
      // Cancellation keeps completed rows. Both ordinary searches and
      // smart collections may have gained or lost matches.
      await bridge.refreshAll({ preserveView: true });
    } else if (meta.jobType === "visual") {
      if (!cancelled) bridge.visualReady?.();
    } else if (meta.jobType === "verify") {
      // Missing badges and the Missing view follow what it found. The cards
      // in view ask about their originals again too, as after the toolbar's
      // Refresh (a drive that isn't connected, say), but the place is kept:
      // the job runs while the user browses on, and a full refresh put the
      // grid back at its top with the first photo selected. In a view of
      // missing originals that kept place is browsed again from the flags
      // Verify just wrote, without checking the disk once more.
      if (!cancelled) await bridge.refreshAll({ preserveView: true, recheckSources: true });
    } else if (meta.jobType === "orientation") {
      // The shapes reach the grid: the orientation filter and the layouts.
      // Nothing else of the photos changed, so their rows aren't built again.
      if (!cancelled) await bridge.refreshAll({ preserveView: true, changedIds: [], reshaped: true });
    } else if (meta.jobType === "ai_repaint") {
      // The job runner registers the repainted file as a new version asset —
      // reload so it appears in the grid without a manual refresh.
      if (!cancelled) await bridge.refreshAll({ preserveView: true });
    }
    // Generic finish event — App-level consumers (annotation toast/cache,
    // activity center) react to this.
    if (known !== knownActiveRef.current) return;
    if (["import", "preview", "watched_scan", "semantic"].includes(meta.jobType)) window.dispatchEvent(new Event("semantic:changed"));
    window.dispatchEvent(new Event("analysis:changed"));
    const finished = { ...(final || {}), jobType: meta.jobType, jobId: meta.jobId, finishedAtMs: Date.now() };
    setFinishedJobs((queue) => [...queue, finished]);
  }

  async function pollActiveJobsOnce() {
    // A new import can be announced while this poll is in flight.
    // Only a job known when the poll started can have finished in it.
    const known = knownActiveRef.current;
    const previous = [...known];
    let jobs;
    try {
      jobs = (await api.getActiveJobs()) || [];
    } catch (error) {
      if (known !== knownActiveRef.current) return;
      // A failed query is NOT "no active jobs". Treating it as one would
      // dispatch finish side effects for every running job and then stop the
      // loop (jobs.length === 0), so a single sidecar hiccup during a long
      // import makes it vanish from the JobDock. Keep knownActiveRef intact
      // and try again, backing off so a wedged sidecar isn't hammered.
      console.warn("[jobs] active-jobs poll failed:", error?.message || error);
      if (knownActiveRef.current.size) {
        jobsTimerRef.current = window.setTimeout(pollActiveJobsOnce, 3000);
      } else {
        // Nothing was in flight — no state to protect, so go back to sleep
        // exactly as a successful empty poll would.
        jobsPollingRef.current = false;
        jobsTimerRef.current = null;
      }
      return;
    }
    if (known !== knownActiveRef.current) return;
    // Skip the state churn when nothing actually changed — otherwise every
    // 1.2s tick re-renders the whole tree for the lifetime of a job.
    const jobsJson = JSON.stringify(jobs);
    const changed = jobsJson !== lastJobsJsonRef.current;
    lastJobsJsonRef.current = jobsJson;
    if (changed) setActiveJobs(jobs);

    // Finish detection: anything we knew about that's no longer active.
    const liveIds = new Set(jobs.map((j) => j.jobId));
    for (const [id, meta] of previous) {
      if (!liveIds.has(id)) {
        knownActiveRef.current.delete(id);
        void handleJobFinished(meta, known);
      }
    }
    // One the app or an agent started: Settings ▸ Photo Analysis follows it.
    if (jobs.some((j) => !known.has(j.jobId))) window.dispatchEvent(new Event("analysis:changed"));
    for (const j of jobs) {
      const prev = knownActiveRef.current.get(j.jobId);
      knownActiveRef.current.set(j.jobId, { jobId: j.jobId, jobType: j.jobType, kind: j.kind || prev?.kind });
    }

    if (known.size > 0) {
      jobsTimerRef.current = window.setTimeout(pollActiveJobsOnce, 1200);
    } else {
      jobsPollingRef.current = false;
      jobsTimerRef.current = null;
    }
  }

  function noteJob(job) {
    if (job?.jobId) knownActiveRef.current.set(job.jobId, { jobId: job.jobId, jobType: job.jobType, kind: job.kind });
  }

  // Kick (or re-kick) the poll loop. `seed` pre-registers a just-started job
  // so even one that finishes before the first poll still gets its finish
  // side effects dispatched.
  function pokeJobs(seed) {
    noteJob(seed);
    if (jobsPollingRef.current) return;
    jobsPollingRef.current = true;
    jobsTimerRef.current = window.setTimeout(pollActiveJobsOnce, 250);
  }

  async function cancelJob(jobId) {
    if (!jobId) return null;
    const res = await api.cancelJob(jobId);
    pokeJobs();
    return res;
  }

  async function pauseJob(jobId) {
    if (!jobId) return null;
    const res = await api.pauseJob(jobId);
    pokeJobs();
    return res;
  }

  async function resumeJob(jobId) {
    if (!jobId) return null;
    const res = await api.resumeJob(jobId);
    pokeJobs();
    return res;
  }

  // Catalog switches must not carry job state across libraries. `seed`: a job
  // of the new one that is running already, as for pokeJobs, but without
  // waking the poll. Not left to the pokeJobs after the switch's refresh: a
  // poll something else woke meanwhile may have reported its end by then, and
  // seeding it again would report it twice.
  function resetJobs(seed) {
    if (jobsTimerRef.current) clearTimeout(jobsTimerRef.current);
    jobsTimerRef.current = null;
    jobsPollingRef.current = false;
    knownActiveRef.current = new Map();
    noteJob(seed);
    lastJobsJsonRef.current = "";
    setActiveJobs([]);
    setFinishedJobs([]);
  }

  // Recover mid-run jobs after a reload/app start, and clean up on unmount.
  useEffect(() => {
    pokeJobs();
    return () => {
      if (jobsTimerRef.current) clearTimeout(jobsTimerRef.current);
      jobsPollingRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { activeJobs, lastFinishedJob, pokeJobs, cancelJob, pauseJob, resumeJob, resetJobs };
}
