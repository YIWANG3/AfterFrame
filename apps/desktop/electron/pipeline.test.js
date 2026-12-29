const test = require("node:test");
const assert = require("node:assert/strict");
const { createImportPipeline } = require("./pipeline");

// A catalog's jobs as the sidecar answers for them, and what the pipeline
// asked of it and of the starters.
function setup({ settings = {}, jobs = [], pending = [], annotationCount = 3, canIndex = true, hasProvider = true, importBusy = false, sweepEveryMs, sweepSoonMs, semantic } = {}) {
  const state = { jobs: [...jobs], pending: pending.map((item) => ({ followups: {}, annotation_grant: "consented", ...item })), importBusy };
  const calls = { listActive: 0, paused: [], resumed: [], marked: [], people: [], annotation: [], imports: [], started: [], announced: [], filed: [] };
  const commands = {
    getJob: async (id) => ({ job_id: id, status: state.ended || "succeeded" }),
    collectionAddPaths: async (...args) => { calls.filed.push(args); return { added: 1 }; },
    listActiveJobs: async () => {
      calls.listActive += 1;
      return state.jobs.map((job) => ({ ...job }));
    },
    pauseJob: async (jobId, options) => {
      calls.paused.push([jobId, options]);
      const job = state.jobs.find((row) => row.job_id === jobId);
      if (job) Object.assign(job, { status: "paused", paused_for_import: options?.forImport === true });
      return job;
    },
    pendingImportFollowups: async () => state.pending.map((item) => ({ ...item, followups: { ...item.followups } })),
    markImportFollowups: async (jobId, followups) => {
      calls.marked.push([jobId, followups]);
      const item = state.pending.find((row) => row.job_id === jobId);
      if (item) {
        item.followups = { ...item.followups, ...followups };
        if (item.followups.done) state.pending = state.pending.filter((row) => row !== item);
      }
      return item?.followups;
    },
    annotationCount: async ({ importJobIds }) => {
      calls.counted = importJobIds;
      return { count: annotationCount };
    },
  };
  const tasks = {
    startImportTask: async (options) => {
      calls.imports.push(options);
      if (state.importBusy) return { jobId: "running-import", running: true, busy: true };
      state.jobs.push({ job_id: `import-${calls.imports.length}`, job_type: "import", status: "running" });
      return { jobId: `import-${calls.imports.length}`, running: true };
    },
    startColorsTask: async (options) => { calls.started.push(["colors", options]); return { jobId: "colors-1", running: true }; },
    startVisualTask: async (options) => { calls.started.push(["visual", options]); return { jobId: "visual-1", running: true }; },
    startLocalOcrTask: async (options) => { calls.started.push(["text", options]); return state.textBusy ? { busy: true } : { jobId: "text-new", running: true }; },
    startOrientationTask: async () => { calls.started.push(["orientation"]); return { running: false }; },
    startPreviewTask: async (kind) => { calls.started.push(["preview", kind]); return { jobId: "preview-1", running: true }; },
    startWatchedScanTask: async (dirs) => { calls.started.push(["watched_scan", dirs]); return { jobId: "scan-1", running: true }; },
    latestJobStatus: async () => ({ status: state.ended || "succeeded" }),
  };
  const people = {
    canIndex: () => canIndex,
    startPeopleIndex: async (options) => { calls.people.push(options); return { jobId: "people-new", running: true }; },
    resumePeopleIndexJob: async (jobId) => { calls.resumed.push(jobId); return { jobId, running: true }; },
  };
  const annotation = {
    importGrant: () => settings.aiAnnotation?.autoOnImport ? "consented" : null,
    hasProvider: async () => hasProvider,
    startAnnotationTask: async (options) => { calls.annotation.push(options); return { jobId: "annotation-new", running: true }; },
  };
  const warnings = [];
  const pipeline = createImportPipeline({
    commands, tasks, people, annotation, semantic, readsText: true,
    readAppSettings: () => settings,
    getCatalogPath: () => "/demo.afcatalog",
    announce: (jobId, jobType) => calls.announced.push([jobId, jobType]),
    importFailed: () => { calls.failure = true; },
    log: { warn: (...args) => warnings.push(args) },
    ...(sweepEveryMs != null ? { sweepEveryMs } : {}),
    ...(sweepSoonMs != null ? { sweepSoonMs } : {}),
  });
  return { pipeline, state, calls, tasks, commands, annotation, people, warnings };
}

const ON = { peopleRecognition: { autoIndexOnImport: true }, aiAnnotation: { autoOnImport: true } };

test("an import that ended with new photos gets its people scan and annotation once, cancelled or not", async () => {
  const { pipeline, calls, state } = setup({
    settings: ON,
    pending: [
      { job_id: "import-a", status: "cancelled", new_assets: 12 },
      { job_id: "import-b", status: "failed", new_assets: 3 },
    ],
  });
  await pipeline.sweep();
  assert.deepEqual(calls.people, [{ auto: true }]);
  assert.deepEqual(calls.annotation, [{ scope: "import", importJobIds: ["import-a", "import-b"], onlyMissing: true, auto: true,
    catalogPath: "/demo.afcatalog", annotationGrant: "consented" }]);
  assert.deepEqual(calls.marked, [
    ["import-a", { people: "started", text: "off", annotation: "started", done: true }],
    ["import-b", { people: "started", text: "off", annotation: "started", done: true }],
  ]);
  assert.deepEqual(calls.announced, [["people-new", "people_index"], ["annotation-new", "annotation"]]);
  assert.equal(state.pending.length, 0);
  await pipeline.sweep();
  assert.equal(calls.people.length, 1);
  assert.equal(calls.annotation.length, 1);
});

test("with the settings off nothing starts, and the import is done with", async () => {
  const { pipeline, calls } = setup({ pending: [{ job_id: "import-a", status: "succeeded", new_assets: 5 }] });
  await pipeline.sweep();
  assert.deepEqual(calls.people, []);
  assert.deepEqual(calls.annotation, []);
  assert.deepEqual(calls.marked, [["import-a", { people: "off", text: "off", annotation: "off", done: true }]]);
});

test("no model, no provider: as good as off", async () => {
  const { pipeline, calls } = setup({
    settings: ON, canIndex: false, hasProvider: false,
    pending: [{ job_id: "import-a", status: "succeeded", new_assets: 5 }],
  });
  await pipeline.sweep();
  assert.deepEqual(calls.marked, [["import-a", { people: "off", text: "off", annotation: "off", done: true }]]);
});

test("an import that added nothing is done with, and one with nothing left to annotate starts no job", async () => {
  const { pipeline, calls } = setup({
    settings: ON, annotationCount: 0,
    pending: [
      { job_id: "import-a", status: "succeeded", new_assets: 0 },
      { job_id: "import-b", status: "succeeded", new_assets: 2 },
    ],
  });
  await pipeline.sweep();
  assert.deepEqual(calls.counted, ["import-b"]);
  assert.deepEqual(calls.annotation, []);
  assert.deepEqual(calls.marked, [
    ["import-a", { people: "none", text: "none", annotation: "none", done: true }],
    ["import-b", { people: "started", text: "off", annotation: "none", done: true }],
  ]);
});

test("while an import runs the people scan is paused for it and the new one waits; annotation goes ahead", async () => {
  const { pipeline, calls } = setup({
    settings: ON,
    jobs: [
      { job_id: "import-now", job_type: "import", status: "running" },
      { job_id: "people-old", job_type: "people_index", status: "running" },
    ],
    pending: [{ job_id: "import-a", status: "succeeded", new_assets: 4 }],
  });
  await pipeline.sweep();
  assert.deepEqual(calls.paused, [["people-old", { forImport: true }]]);
  assert.deepEqual(calls.people, []);
  assert.equal(calls.annotation.length, 1);
  assert.deepEqual(calls.marked, [["import-a", { text: "off", annotation: "started", done: false }]]);
});

test("when imports are over the scan the app paused goes on; the one the user paused stays", async () => {
  const { pipeline, calls } = setup({
    jobs: [
      { job_id: "people-app", job_type: "people_index", status: "paused", paused_for_import: true },
      { job_id: "people-user", job_type: "people_index", status: "paused", paused_for_import: false },
      { job_id: "people-cancelled", job_type: "people_index", status: "paused", paused_for_import: true, cancel_requested: true },
    ],
  });
  await pipeline.sweep();
  assert.deepEqual(calls.resumed, ["people-app"]);
});

test("a scan the user resumes during an import is left to run, until imports are over", async () => {
  const { pipeline, calls, state } = setup({
    jobs: [
      { job_id: "import-now", job_type: "import", status: "running" },
      { job_id: "people-resumed", job_type: "people_index", status: "running" },
    ],
  });
  pipeline.jobResumed("people-resumed");
  await pipeline.sweep();
  assert.deepEqual(calls.paused, []);
  // Once imports are over, the next import pauses it like any other.
  state.jobs = [{ job_id: "people-resumed", job_type: "people_index", status: "running" }];
  await pipeline.sweep();
  state.jobs.push({ job_id: "import-next", job_type: "import", status: "running" });
  await pipeline.sweep();
  assert.deepEqual(calls.paused, [["people-resumed", { forImport: true }]]);
});

test("a scan under way when the import ended doesn't see its photos: a new one starts after it", async () => {
  const { pipeline, calls, state } = setup({
    settings: { peopleRecognition: { autoIndexOnImport: true } },
    jobs: [{ job_id: "people-old", job_type: "people_index", status: "running" }],
    pending: [{ job_id: "import-a", status: "succeeded", new_assets: 4 }],
  });
  await pipeline.sweep();
  assert.deepEqual(calls.people, []);
  assert.deepEqual(calls.marked, [["import-a", { text: "off", annotation: "off", done: false }]]);
  state.jobs = [];
  await pipeline.sweep();
  assert.deepEqual(calls.people, [{ auto: true }]);
  assert.deepEqual(calls.marked.at(-1), ["import-a", { people: "started", done: true }]);
});

test("text recognition after an import reads the photos those imports added, once no import or other recognition runs", async () => {
  const { pipeline, calls, state } = setup({
    settings: { textRecognition: { autoOnImport: true } },
    jobs: [{ job_id: "import-now", job_type: "import", status: "running" }],
    pending: [
      { job_id: "import-a", status: "succeeded", new_assets: 4 },
      { job_id: "import-b", status: "succeeded", new_assets: 0 },
    ],
  });
  await pipeline.sweep();
  assert.deepEqual(calls.started, []);
  // One the user paused keeps it waiting: there is only ever one.
  state.jobs = [{ job_id: "text-old", job_type: "local_ocr", status: "paused" }];
  await pipeline.sweep();
  assert.deepEqual(calls.started, []);
  assert.equal(state.pending.length, 1);
  state.jobs = [];
  await pipeline.sweep();
  assert.deepEqual(calls.started, [["text", { importJobIds: ["import-a"], auto: true }]]);
  assert.deepEqual(calls.announced, [["text-new", "local_ocr"]]);
  assert.deepEqual(calls.marked.at(-1), ["import-a", { text: "started", done: true }]);
  await pipeline.sweep();
  assert.equal(calls.started.length, 1);
});

test("text recognition someone else just started is waited for, not taken as done", async () => {
  const { pipeline, calls, state } = setup({
    settings: { textRecognition: { autoOnImport: true } }, pending: [{ job_id: "import-a", status: "succeeded", new_assets: 4 }],
  });
  state.textBusy = true;
  await pipeline.sweep();
  assert.equal(state.pending.length, 1);
  assert.equal(calls.marked.at(-1)[1].text, undefined);
  state.textBusy = false;
  await pipeline.sweep();
  assert.equal(state.pending.length, 0);
});

test("an agent's import behind a running one is queued and starts when that one ends", async () => {
  const { pipeline, calls, state } = setup({ importBusy: true });
  const status = await pipeline.startImport({ mode: "processed_only", imageDirs: ["/photos"] });
  assert.equal(status.queued, true);
  assert.equal(status.jobId, "running-import");
  assert.equal(pipeline.queuedImports(), 1);

  state.jobs = [{ job_id: "running-import", job_type: "import", status: "running" }];
  await pipeline.sweep();
  assert.equal(calls.imports.length, 1, "nothing new starts while one runs");

  state.jobs = [];
  state.importBusy = false;
  await pipeline.sweep();
  assert.deepEqual(calls.imports.at(-1), { mode: "processed_only", imageDirs: ["/photos"] });
  assert.equal(pipeline.queuedImports(), 0);
  assert.deepEqual(calls.announced, [["import-2", "import"]]);
});

test("a queue and the analysis put off belong to their catalog", async () => {
  const { pipeline, calls, state } = setup({ importBusy: true });
  await pipeline.startImport({ mode: "processed_only", imageDirs: ["/photos"] });
  pipeline.deferUntilImportsEnd("colors", { auto: true });
  pipeline.catalogChanged();
  pipeline.stop();
  state.importBusy = false;
  await pipeline.sweep();
  assert.equal(pipeline.queuedImports(), 0);
  assert.equal(calls.imports.length, 1);
  assert.deepEqual(calls.started, []);
});

test("simultaneous window and agent requests run one at a time, in order, with each request's own flags", async () => {
  const { pipeline, state, tasks } = setup();
  const launched = [];
  tasks.startImportTask = async (options) => {
    // As in tasks.js there is an await between looking and creating.
    const running = state.jobs[0];
    await Promise.resolve();
    if (running) return { busy: true, jobId: running.job_id };
    launched.push(options);
    const jobId = String(launched.length);
    state.jobs.push({ job_id: jobId, job_type: "import", status: "running" });
    return { jobId };
  };
  const manual = { mode: "processed_only", imageDirs: ["/manual"], auto: false };
  const watched = { mode: "processed_only", imageDirs: ["/watch"], auto: true };
  const agent = { mode: "source_only", rawDirs: ["/raw"] };
  const [a, b, c] = await Promise.all([
    pipeline.startImport(manual, { fromWindow: true }),
    pipeline.startImport(watched, { fromWindow: true }),
    pipeline.startImport(agent),
  ]);
  assert.deepEqual(launched, [manual]);
  assert.equal(a.jobId, "1");
  assert.deepEqual([b.queuedImports, c.queuedImports], [1, 2]);
  assert.deepEqual(pipeline.queuedChanges(a.jobId), { media: 1, sources: 1 });

  // The runner is gone but the sweep hasn't yet taken the next request.
  state.jobs = [];
  const later = { imageDirs: ["/last"] };
  await pipeline.startImport(later);
  for (const next of [watched, agent, later]) {
    await pipeline.sweep();
    assert.deepEqual(launched.at(-1), next);
    state.jobs = [];
  }
  assert.deepEqual(launched, [manual, watched, agent, later]);
  assert.equal(pipeline.queuedChanges("4"), null);
});

test("cancelling stops queued window changes and leaves the agent's independent import", async () => {
  const { pipeline, state, calls } = setup({ importBusy: true });
  await pipeline.startImport({ imageDirs: ["/window"] }, { fromWindow: true });
  await pipeline.startImport({ imageDirs: ["/agent"] });
  await pipeline.startImport({ imageDirs: ["/watch"], auto: true }, { fromWindow: true });
  state.importBusy = false;
  state.ended = "cancelled";
  await pipeline.sweep();
  assert.equal(pipeline.queuedImports(), 0);
  assert.deepEqual(calls.imports.slice(1), [{ imageDirs: ["/agent"] }]);
});

test("a queued import that fails to start reports the error and gives the next request its turn", async () => {
  const { pipeline, state, tasks, calls } = setup({ importBusy: true });
  await pipeline.startImport({ imageDirs: ["/bad"] });
  await pipeline.startImport({ imageDirs: ["/good"] });
  const start = tasks.startImportTask;
  state.importBusy = false;
  tasks.startImportTask = async (options) => {
    if (options.imageDirs[0] === "/bad") throw new Error("cannot start");
    return start(options);
  };
  await pipeline.sweep();
  assert.equal(calls.failure, true);
  assert.equal(pipeline.queuedImports(), 0);
  assert.deepEqual(calls.imports.at(-1), { imageDirs: ["/good"] });
});

test("a drop files existing photos now, then follows just its own job, including the final arrivals", async () => {
  const { pipeline, calls, state } = setup({ importBusy: true });
  const target = { collectionId: "shoot", paths: ["/shoot"], mirror: true };
  await pipeline.startImport({ imageDirs: ["/shoot"], fileInto: [target] }, { fromWindow: true });
  assert.deepEqual(calls.filed, [["shoot", ["/shoot"], { mirror: true }]]);
  state.importBusy = false;
  await pipeline.sweep(); // started
  await pipeline.sweep(); // live
  assert.equal(calls.filed.length, 2);
  state.jobs = [];
  await pipeline.sweep(); // finished
  assert.equal(calls.filed.length, 3);
  await pipeline.startImport({ imageDirs: ["/elsewhere"] });
  await pipeline.sweep();
  assert.equal(calls.filed.length, 3);
});

test("switching catalogs invalidates both a busy reply in flight and a request still waiting for it", async () => {
  const { pipeline, tasks } = setup();
  let release;
  let starts = 0;
  tasks.startImportTask = () => new Promise((resolve) => { starts++; release = resolve; });
  const first = pipeline.startImport({ imageDirs: ["/old"] });
  const second = pipeline.startImport({ imageDirs: ["/old2"] });
  const windowRequest = pipeline.startImport({ imageDirs: ["/old3"] }, { fromWindow: true });
  await Promise.resolve();
  pipeline.catalogChanged();
  pipeline.stop();
  release({ busy: true, jobId: "old" });
  await Promise.all([assert.rejects(first, /Catalog changed/), assert.rejects(second, /Catalog changed/)]);
  assert.equal(await windowRequest, null);
  assert.equal(await pipeline.startImport({ imageDirs: ["/old4"], catalogPath: "/old.afcatalog" }, { fromWindow: true }), null);
  assert.equal(starts, 1);
  assert.equal(pipeline.queuedImports(), 0);
});

test("analysis asked for during an import starts once imports are over", async () => {
  const { pipeline, calls, state } = setup({ jobs: [{ job_id: "import-now", job_type: "import", status: "running" }] });
  pipeline.deferUntilImportsEnd("colors", { auto: true });
  pipeline.deferUntilImportsEnd("visual", { auto: true });
  pipeline.deferUntilImportsEnd("preview", { kind: "preview-hd" });
  pipeline.deferUntilImportsEnd("nonsense", {});
  await pipeline.sweep();
  assert.deepEqual(calls.started, []);
  state.jobs = [];
  await pipeline.sweep();
  assert.deepEqual(calls.started, [["colors", { auto: true }], ["visual", { auto: true }], ["preview", "preview-hd"]]);
  await pipeline.sweep();
  assert.equal(calls.started.length, 3);
});

test("a check of the watched folders asked for during an import covers every folder asked for, and goes with a cancelled one", async () => {
  const { pipeline, calls, state } = setup({ jobs: [{ job_id: "import-now", job_type: "import", status: "running" }] });
  // The catalog was opened, then a drive connected.
  pipeline.deferUntilImportsEnd("watched_scan", { dirs: ["/Exports", "/Phone"] });
  pipeline.deferUntilImportsEnd("watched_scan", { dirs: ["/Volumes/Card"] });
  await pipeline.sweep();
  assert.deepEqual(calls.started, []);
  state.jobs = [];
  await pipeline.sweep();
  assert.deepEqual(calls.started, [["watched_scan", ["/Exports", "/Phone", "/Volumes/Card"]]]);
  assert.deepEqual(calls.announced, [["scan-1", "watched_scan"]]);

  // Cancelled half-way: a check would bring in the rest of its folder.
  pipeline.deferUntilImportsEnd("watched_scan", { dirs: ["/Exports"] });
  state.ended = "cancelled";
  await pipeline.sweep();
  await pipeline.sweep();
  assert.equal(calls.started.length, 1);
});

test("no catalog, no sweep", async () => {
  const pipeline = createImportPipeline({
    commands: { listActiveJobs: async () => { throw new Error("must not be asked"); } },
    tasks: {}, people: {}, annotation: {},
    readAppSettings: () => ({}), getCatalogPath: () => null, log: { warn() { throw new Error("no warning expected"); } },
  });
  await pipeline.sweep();
});

test("an idle sweep queries listActiveJobs once and disarms its timer until work arrives", async () => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const { pipeline, calls, state } = setup({ sweepEveryMs: 35, sweepSoonMs: 5 });
  try {
    pipeline.start();
    await wait(140);
    // One startup sweep, one listActiveJobs query (not two), and no periodic ticks while idle.
    assert.equal(calls.listActive, 1);

    // While a job is active, the periodic sweep stays armed (for an unseen exit).
    state.jobs = [{ job_id: "import-old", job_type: "import", status: "running" }];
    pipeline.importStarted();
    await wait(120);
    assert.ok(calls.listActive >= 3, `expected periodic sweeps while busy, got ${calls.listActive}`);

    // Once idle again, one final sweep disarms the timer.
    state.jobs = [];
    pipeline.jobExited();
    await wait(50);
    const settled = calls.listActive;
    await wait(140);
    assert.equal(calls.listActive, settled, "no further sweeps once idle");
  } finally {
    pipeline.stop();
  }
});

test("a new catalog can start importing while the previous one is still syncing", async () => {
  const { pipeline } = setup();
  let release;
  let began;
  const entered = new Promise((resolve) => { began = resolve; });
  const old = pipeline.runCatalogImport(() => new Promise((resolve) => { release = resolve; began(); }));
  await entered;
  pipeline.catalogChanged();
  try {
    const result = await pipeline.runCatalogImport(() => "ready");
    assert.equal(result, "ready");
  } finally {
    release("finished");
    await assert.rejects(old, /Catalog changed/);
    pipeline.stop();
  }
});

test("only imports requested under this grant qualify, even with legacy auto-on-import set", async () => {
  const { pipeline, calls } = setup({ settings: ON, pending: [
    { job_id: "legacy", new_assets: 4, annotation_grant: null },
    { job_id: "before-revocation", new_assets: 5, annotation_grant: "old" },
    { job_id: "new", new_assets: 2 },
  ] });
  await pipeline.sweep();
  assert.deepEqual(calls.counted, ["new"]);
  assert.deepEqual(calls.annotation.map((item) => item.importJobIds), [["new"]]);
  assert.deepEqual(calls.marked.map(([, item]) => item.annotation), ["off", "off", "started"]);
});

test("changing libraries while counting prevents both dispatch and marking the other library", async () => {
  const { pipeline, calls, commands } = setup({ settings: ON, pending: [{ job_id: "old", new_assets: 4 }] });
  commands.annotationCount = async () => { pipeline.catalogChanged(); return { count: 4 }; };
  await pipeline.sweep();
  pipeline.stop();
  assert.deepEqual(calls.annotation, []);
  assert.deepEqual(calls.marked, []);
});

test("switching libraries mid-follow-up aborts the old sweep even if the worker rejects", async () => {
  for (const phase of ["semantic", "people", "annotation"]) {
    const semantic = {};
    const { pipeline, calls, people, annotation, warnings } = setup({
      settings: ON, semantic,
      pending: phase === "semantic" ? [] : [{ job_id: "old", new_assets: 4, followups: { people: phase === "annotation" } }],
    });
    const switchLibrary = async () => {
      pipeline.catalogChanged();
      throw new Error("stale worker");
    };
    semantic.catchUp = people.startPeopleIndex = annotation.startAnnotationTask = switchLibrary;
    await pipeline.sweep();
    pipeline.stop();
    assert.deepEqual(calls.marked, []);
    assert.deepEqual(calls.announced, []);
    assert.deepEqual(warnings, [["[pipeline] sweep failed:", "Catalog changed during follow-up"]], phase);
  }
});

test("queued requests retain their original decision when the user opts in", async () => {
  const { pipeline, tasks, state, annotation } = setup({ importBusy: true });
  const grants = [];
  const start = tasks.startImportTask;
  tasks.startImportTask = (options, check, grant) => {
    grants.push(grant);
    return start(options, check);
  };
  await pipeline.startImport({ imageDirs: ["/before"] });
  annotation.importGrant = () => "later";
  state.importBusy = false;
  await pipeline.sweep();
  assert.deepEqual(grants, [null, null]);
});
