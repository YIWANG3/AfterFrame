// What a row of Settings ▸ Photo Analysis says and offers, from the photos done
// and to do and the analysis' latest job (electron/ipc/jobs.js, analysis-status).
//   state   the text after the count (settings.json, analysis.state)
//   action  what its button does (analysis.action), null for no button
export function analysisRun({ done = 0, total = 0, job } = {}) {
  if (job?.active) {
    const state = job.pausedForImport ? "waiting" : job.paused ? "paused" : job.status === "queued" ? "queued" : "running";
    // Every photo again: those from before still count as done, so the job's
    // own count is the one that moves.
    const at = job.redo ? { done: job.result?.processed || 0, total: job.result?.total || total } : { done, total };
    return {
      ...at,
      state,
      action: { waiting: "resumeNow", paused: "resume" }[state] || "pause",
      // The bar draws the two numbers, not the job, which may have only a
      // part of the library to do.
      progress: at.total ? Math.min(1, at.done / at.total) : 0,
    };
  }
  const run = { done, total, progress: null };
  const failed = job?.status === "failed";
  if (!total) return { ...run, state: "empty", action: null };
  if (failed && (job.redo || done < total)) return { ...run, state: "failed", action: "retry", force: !!job.redo };
  if (done >= total) return { ...run, state: "done", action: null };
  // A whole pass that left some out couldn't read them: a file gone, damaged
  // or replaced since. They aren't new, and "not finished" would never end.
  const result = job?.status === "succeeded" ? job.result || {} : {};
  const unread = ["failed", "unavailable", "changed"].reduce((sum, key) => sum + (result[key] || 0), 0);
  if (total - done <= unread) return { ...run, state: "unread", count: total - done, action: "retry" };
  return { ...run, state: done ? "partial" : "idle", action: "start" };
}
