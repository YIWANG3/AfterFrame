// cancel_job and pause_job answer with the job as the sidecar has it once it is flagged. What
// that says is so where the runner looks at the flag; one that waits for a provider's picture
// never does.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createTools } = require("./tools");

/** The tools for the one job there is, and what was asked of the sidecar. */
function stopTools(job) {
  const asked = [];
  const flags = (verb, flag) => async (id) => { asked.push([verb, id]); return job && { ...job, [flag]: true }; };
  const tools = createTools({
    deps: {},
    requireCatalog: () => "/lib.afcatalog",
    commands: {
      getJob: async () => job,
      cancelJob: flags("cancel", "cancel_requested"),
      pauseJob: flags("pause", "pause_requested"),
    },
  });
  const calls = (tool) => () => tools.find(({ name }) => name === tool).handler({ job_id: "j1" });
  return { asked, cancel: calls("cancel_job"), pause: calls("pause_job") };
}

test("a job that waits for a provider's picture is neither cancelled nor paused, and its tool says so", async () => {
  for (const job_type of ["ai_repaint", "text_image"]) {
    for (const status of ["queued", "running"]) {
      const { asked, cancel, pause } = stopTools({ job_id: "j1", job_type, status });
      await assert.rejects(cancel, /j1 .*can't be cancelled.* goes on to its end/);
      await assert.rejects(pause, /j1 .*can't be paused.* goes on to its end/);
      assert.deepEqual(asked, []);
    }
  }
});

test("any other job is flagged, and one that is over is answered with how it ended", async () => {
  for (const job of [{ job_type: "import", status: "running" }, { job_type: "ai_repaint", status: "succeeded" }]) {
    const { asked, cancel, pause } = stopTools({ job_id: "j1", ...job });
    assert.equal((await cancel()).status, job.status);
    assert.equal((await pause()).status, job.status);
    assert.deepEqual(asked, [["cancel", "j1"], ["pause", "j1"]]);
  }
  const none = stopTools(null); // no job has the id
  assert.deepEqual([await none.cancel(), await none.pause()], [null, null]);
});
