// The job projection, the resume routing and the default repaint provider
// are read by both the IPC handlers and the MCP tools; they live once in
// tasks.js so the two surfaces cannot drift (review 2026-10-14 §D).
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { createTaskStarters } = require("./tasks");

function starters({ settings = {}, commands = {}, resumePeopleIndexJob, ...rest } = {}) {
  return createTaskStarters({
    app: { getPath: () => "/tmp" },
    readAppSettings: () => settings,
    commands,
    launchSidecarJob: () => {},
    addAllowedMediaDir: () => {},
    providerCredentials: async () => ({ apiKey: null, baseUrl: null }),
    resumePeopleIndexJob,
    ...rest,
  });
}

test("listActiveJobsFormatted: every active job in the renderer's shape, with its type and cancel flag", async () => {
  const tasks = starters({
    commands: {
      listActiveJobs: async () => [
        { job_id: "j1", job_type: "import", status: "running", progress: 0.5, payload: { phase: "scan" }, cancel_requested: 1 },
        { job_id: "j2", job_type: "people_index", status: "paused", progress: 0.2, payload: {} },
      ],
    },
  });
  const jobs = await tasks.listActiveJobsFormatted();
  assert.deepEqual(jobs.map((j) => [j.jobId, j.jobType, j.running, j.paused, j.cancel_requested]), [
    ["j1", "import", true, false, true],
    ["j2", "people_index", false, true, false],
  ]);
  assert.equal(jobs[0].phase, "scan");
});

test("switching catalogs during import startup cannot create a row or launch a runner in the next catalog", async () => {
  for (const switchAt of ["latest", "create"]) {
    let switched = false;
    let created = false;
    const tasks = starters({
      commands: {
        latestJob: async () => { switched = switchAt === "latest"; return null; },
        createJob: async () => { created = true; switched = true; return { job_id: "job" }; },
      },
      launchSidecarJob: () => assert.fail("must not launch"),
    });
    await assert.rejects(tasks.startImportTask({ mode: "processed_only", imageDirs: ["/old"] }, () => {
      if (switched) throw new Error("catalog switched");
    }), /catalog switched/);
    assert.equal(created, switchAt === "create");
  }
});

test("resumeJob: people_index goes through the people worker relaunch, everything else resumes in the sidecar", async () => {
  const sidecar = [];
  const people = [];
  const commands = {
    getJob: async (id) => ({ job_id: id, job_type: id === "p1" ? "people_index" : "import" }),
    resumeJob: async (id) => { sidecar.push(id); return { job_id: id, status: "queued" }; },
  };
  const tasks = starters({ commands, resumePeopleIndexJob: async (id) => { people.push(id); return { jobId: id, status: "queued" }; } });
  assert.deepEqual(await tasks.resumeJob("p1"), { jobId: "p1", status: "queued" });
  assert.deepEqual(await tasks.resumeJob("i1"), { job_id: "i1", status: "queued" });
  assert.deepEqual([people, sidecar], [["p1"], ["i1"]]);

  // The people bridge is wired after the starters (main.js); a null answer
  // from it falls through to the sidecar rather than resuming nothing.
  const unwired = starters({ commands, resumePeopleIndexJob: async () => null });
  await unwired.resumeJob("p1");
  assert.deepEqual(sidecar, ["i1", "p1"]);
});

test("activeRepaintProvider: the active provider (else the first) with the model picked for it, or null", () => {
  const providers = [{ id: "a", type: "openai", name: "A" }, { id: "b", type: "nanobanana", name: "B" }];
  assert.deepEqual(
    starters({ settings: { aiPreferences: { providers, activeProvider: "b", selectedModels: { b: "flash" } } } }).activeRepaintProvider(),
    { provider: providers[1], model: "flash" },
  );
  assert.deepEqual(
    starters({ settings: { aiPreferences: { providers, activeProvider: "gone" } } }).activeRepaintProvider(),
    { provider: providers[0], model: "" },
  );
  assert.equal(starters({ settings: {} }).activeRepaintProvider(), null);
});

test("a repaint keeps the copy it reads, and its result goes beside the original", async () => {
  const pinned = [];
  const created = [];
  const tasks = starters({
    commands: {
      latestJob: async () => null,
      createJob: async (type, payload) => { created.push(payload); return { job_id: "r1", status: "queued", payload }; },
    },
    providerCredentials: async () => ({ apiKey: "test", baseUrl: null }),
    pinRepaintInput: (file) => pinned.push(file),
  });
  const copy = path.resolve("userData", "edit-originals", "1", "1", "photo.jpg");
  const original = path.resolve("photos", "photo.jpg");
  const started = tasks.startAiRepaintTask({ sourcePath: copy, outputBasePath: original, prompt: "brighter" });
  // Already: the editor may close while the job is being set up.
  assert.deepEqual(pinned, [copy]);
  await started;
  assert.deepEqual(pinned, [copy]);
  assert.equal(path.dirname(created[0].output_path), path.dirname(original));
});

test("the watched-folder catch-up runs as a job of its own, listed below the user's work, one at a time", async () => {
  const created = [];
  const launched = [];
  let latest = null;
  const tasks = starters({
    commands: {
      latestJob: async () => latest,
      createJob: async (type, payload, options) => {
        created.push([type, payload, options]);
        return { job_id: "w1", job_type: type, status: "queued", payload };
      },
    },
    launchSidecarJob: (argv) => launched.push(argv),
  });

  const started = await tasks.startWatchedScanTask(["/Volumes/NAS/Exports", "/Volumes/NAS/Exports", "/Users/me/Phone"]);
  assert.deepEqual(created, [["watched_scan", { dirs: ["/Volumes/NAS/Exports", "/Users/me/Phone"] }, { priority: 0 }]]);
  // The folders go on the job row; the runner reads them from there.
  assert.deepEqual(launched, [["run-watched-scan-job", "--job-id", "w1"]]);
  assert.deepEqual([started.jobId, started.running], ["w1", true]);

  // One still going (from before the app was last quit, say) is the one to follow.
  latest = { job_id: "w0", job_type: "watched_scan", status: "running", payload: { dirs: ["/Volumes/NAS/Exports"] } };
  const following = await tasks.startWatchedScanTask(["/Volumes/NAS/Exports"]);
  assert.deepEqual([following.jobId, following.running, following.alreadyRunning, created.length, launched.length], ["w0", true, true, 1, 1]);

  // No watched folders: nothing to start.
  latest = null;
  const none = await tasks.startWatchedScanTask([]);
  assert.deepEqual([none.jobId, none.running, created.length], [null, false, 1]);
});

test("Verify Files runs as a job of its own, the user's, one at a time", async () => {
  const created = [];
  const launched = [];
  let latest = null;
  const tasks = starters({
    commands: {
      latestJob: async () => latest,
      createJob: async (type, payload, options) => {
        created.push([type, payload, options]);
        return { job_id: "v1", job_type: type, status: "queued", payload };
      },
    },
    launchSidecarJob: (argv) => launched.push(argv),
  });
  const started = await tasks.startVerifyTask();
  assert.deepEqual(created, [["verify", { scope: "all" }, { priority: 1 }]]);
  assert.deepEqual(launched, [["run-verify-job", "--job-id", "v1"]]);
  assert.deepEqual([started.jobId, started.running], ["v1", true]);
  // An unknown scope is the whole library.
  await tasks.startVerifyTask({ scope: "everything" });
  assert.deepEqual(created[1][1], { scope: "all" });

  latest = { job_id: "v0", job_type: "verify", status: "running", payload: { scope: "all" } };
  const following = await tasks.startVerifyTask({ scope: "raw" });
  assert.deepEqual([following.jobId, created.length, launched.length], ["v0", 2, 2]);
});

test("local OCR stores only the requested scope, launches by id, and resumes a paused worker", async () => {
  const jobs = [];
  const launched = [];
  const tasks = starters({
    commands: {
      latestJob: async () => jobs.at(-1),
      createJob: async (job_type, payload) => {
        const row = { job_id: "ocr-1", job_type, payload, status: "queued" };
        jobs.push(row);
        return row;
      },
      getJob: async () => jobs[0],
      resumeJob: async () => ({ job_id: "ocr-1", status: "queued" }),
    },
    launchSidecarJob: (args) => launched.push(args),
  });
  await assert.rejects(tasks.startLocalOcrTask({ assetIds: [] }));
  await assert.rejects(tasks.startLocalOcrTask({ collectionId: "folder" }, () => { throw new Error("switched"); }), /switched/);
  const started = await tasks.startLocalOcrTask({ assetIds: ["a", "b"] });
  assert.equal(started.jobId, "ocr-1");
  assert.deepEqual(jobs[0].payload, { asset_ids: ["a", "b"], force: false });
  assert.deepEqual(launched, [["run-local-ocr-job", "--job-id", "ocr-1"]]);
  jobs[0].status = "paused";
  assert.equal((await tasks.startLocalOcrTask({ collectionId: "folder" })).busy, true);
  await tasks.resumeJob("ocr-1");
  assert.equal(jobs.length, 1);
  assert.deepEqual(launched[1], launched[0]);
});

test("semantic launch covers the queued handoff, then tracks workers after a catalog switch", async () => {
  const { EventEmitter } = require("node:events");
  let catalog = "A";
  let release;
  const queued = new Promise((resolve) => { release = resolve; });
  const workers = [];
  let idle = 0;
  const tasks = starters({
    onSemanticIdle: () => { idle++; },
    getCatalogPath: () => catalog,
    commands: {
      latestJob: async () => null,
      semanticStatus: async () => ({ available: true, installed: true }),
      createJob: async () => queued,
      getJob: async (id) => ({ job_id: id, status: "paused", job_type: "semantic" }),
      resumeJob: async (id) => ({ job_id: id, status: "queued" }),
    },
    launchSidecarJob(argv) {
      const worker = new EventEmitter();
      workers.push({ worker, argv, catalog });
      return worker;
    },
  });
  const start = tasks.startSemanticTask(() => assert.equal(catalog, "A"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(tasks.semanticLaunch());
  assert.equal(tasks.semanticInUse(), true);
  release({ job_id: "one", status: "queued" });
  await tasks.semanticLaunch();
  catalog = "B";
  assert.equal((await start).jobId, "one");
  assert.equal(tasks.semanticInUse(), true);
  const resume = tasks.resumeJob("two");
  catalog = "C";
  await assert.rejects(resume, /Catalog changed/);
  assert.equal(workers.length, 1);
  await tasks.resumeJob("three");
  assert.deepEqual(workers.map(({ catalog, argv }) => [catalog, argv]), [
    ["A", ["run-semantic-job", "--job-id", "one"]],
    ["C", ["run-semantic-job", "--job-id", "three"]],
  ]);
  workers[0].worker.emit("error", new Error("spawn failed"));
  workers[1].worker.pid = 123;
  workers[1].worker.emit("error", new Error("signal failed"));
  assert.equal(tasks.semanticInUse(), true);
  assert.equal(idle, 0);
  workers[1].worker.emit("close");
  assert.equal(tasks.semanticInUse(), false);
  assert.equal(idle, 1);
  workers[0].worker.emit("close");
  assert.equal(tasks.semanticInUse(), false);
  assert.equal(idle, 1);
});
