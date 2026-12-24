// cancel_job answers with the job as the sidecar has it once it is flagged. What that says is
// so where the runner looks at the flag; one that waits for a provider's picture never does.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createTools } = require("./tools");

function cancelTool(job) {
  const flagged = [];
  const tools = createTools({
    deps: {},
    requireCatalog: () => "/lib.afcatalog",
    commands: {
      getJob: async () => job,
      cancelJob: async (id) => { flagged.push(id); return job && { ...job, cancel_requested: true }; },
    },
  });
  const { handler } = tools.find(({ name }) => name === "cancel_job");
  return { flagged, cancel: () => handler({ job_id: "j1" }) };
}

test("a job that waits for a provider's picture is not cancelled, and cancel_job says so", async () => {
  for (const job_type of ["ai_repaint", "text_image"]) {
    for (const status of ["queued", "running"]) {
      const { flagged, cancel } = cancelTool({ job_id: "j1", job_type, status });
      await assert.rejects(cancel, /j1 .*can't be cancelled.* goes on to its end/);
      assert.deepEqual(flagged, []);
    }
  }
});

test("any other job is flagged, and one that is over is answered with how it ended", async () => {
  for (const job of [{ job_type: "import", status: "running" }, { job_type: "ai_repaint", status: "succeeded" }]) {
    const { flagged, cancel } = cancelTool({ job_id: "j1", ...job });
    assert.equal((await cancel()).status, job.status);
    assert.deepEqual(flagged, ["j1"]);
  }
  assert.equal(await cancelTool(null).cancel(), null); // no job has the id
});
