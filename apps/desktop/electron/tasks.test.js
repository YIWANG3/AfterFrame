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

for (const [what, start] of [
  ["an import", (tasks) => tasks.startImportTask({ mode: "processed_only", imageDirs: ["/watched"] })],
  ["a check of the watched folders", (tasks) => tasks.startWatchedScanTask(["/watched"])],
]) {
  test(`a catalog switch can wait for the row and runner of ${what}: jobLaunch covers the hand-off, also a failed one`, async () => {
    let answer;
    const launched = [];
    const tasks = starters({
      commands: { latestJob: async () => null, createJob: () => new Promise((resolve, reject) => { answer = { resolve, reject }; }) },
      launchSidecarJob: (argv) => { launched.push(argv); },
    });
    const turn = () => new Promise((resolve) => setImmediate(resolve));
    assert.equal(tasks.jobLaunch(), null);

    const started = start(tasks);
    await turn();
    const launch = tasks.jobLaunch();
    assert.ok(launch, "the row is asked for, the runner not started");
    answer.resolve({ job_id: "job", status: "queued" });
    await launch;
    assert.equal(launched.length, 1, "whoever waited finds the runner started");
    assert.equal((await started).jobId, "job");
    assert.equal(tasks.jobLaunch(), null);

    const failing = assert.rejects(start(tasks), /no row/);
    await turn();
    answer.reject(new Error("no row"));
    await failing;
    assert.equal(tasks.jobLaunch(), null, "a failed one doesn't hold up a switch");
    assert.equal(launched.length, 1);
  });
}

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

test("a repaint's job says whose it is, by the photo's id and its path as it was given", async () => {
  const rows = [];
  const launched = [];
  const tasks = starters({
    commands: {
      latestJob: async () => null,
      createJob: async (type, payload) => { rows.push({ job_id: "r1", job_type: type, status: "queued", payload }); return rows[0]; },
      listActiveJobs: async () => rows,
    },
    launchSidecarJob: (argv) => launched.push(argv),
    providerCredentials: async () => ({ apiKey: "test", baseUrl: null }),
  });
  // Made from the version in use, of the photo.
  const started = await tasks.startAiRepaintTask({
    sourcePath: "/photos/trip/../v2.png", outputBasePath: "/photos/trip/../photo.jpg", originAssetId: "image_1", prompt: "brighter",
  });
  const origin = { assetId: "image_1", path: "/photos/trip/../photo.jpg" };
  assert.deepEqual([started.jobId, started.origin, started.alreadyRunning], ["r1", origin, undefined]);
  assert.equal(launched[0][launched[0].indexOf("--origin-path") + 1], origin.path);
  // And in the list the app follows its jobs by.
  assert.deepEqual((await tasks.listActiveJobsFormatted()).map((job) => job.origin), [origin]);
  assert.equal(tasks.formatJobStatus(null).origin, null);
  assert.equal(tasks.formatJobStatus({ job_id: "i1", status: "running", payload: {} }).origin, null);
});

test("two repaints started at once make one job: the second start is answered with the first's", async () => {
  const keys = [null, "test", "test"]; // The first of all fails, and is in no one's way.
  let latest = null;
  const created = [];
  const launched = [];
  const tasks = starters({
    commands: {
      latestJob: async () => latest,
      createJob: async (type, payload) => {
        latest = { job_id: `r${created.push(payload)}`, status: "queued", payload };
        return latest;
      },
    },
    launchSidecarJob: (argv) => launched.push(argv),
    providerCredentials: async () => ({ apiKey: keys.shift(), baseUrl: null }),
  });
  const start = (name) => tasks.startAiRepaintTask({ sourcePath: `/photos/${name}.jpg`, originAssetId: name, prompt: "p" });
  const [failed, first, second] = await Promise.allSettled([start("a"), start("b"), start("c")]);
  assert.match(failed.reason.message, /No API token/);
  assert.deepEqual([first.value.jobId, first.value.alreadyRunning, first.value.origin.assetId], ["r1", undefined, "b"]);
  assert.deepEqual([second.value.jobId, second.value.alreadyRunning, second.value.origin.assetId], ["r1", true, "b"]);
  assert.deepEqual([created.length, launched.length], [1, 1]);

  latest = { ...latest, status: "succeeded" };
  assert.equal((await start("c")).jobId, "r2");
});

test("only Jimeng's upscaler does without a prompt, and not a model a compatible service has under its name", async () => {
  const tasks = starters({ commands: { latestJob: async () => null }, providerCredentials: async () => ({ apiKey: null }) });
  const start = (providerType) => tasks.startAiRepaintTask({ sourcePath: "/photos/a.jpg", providerType, model: "jimeng_i2i_seed3_tilesr_cvtob", prompt: "" });
  await assert.rejects(start("openai_compatible"), /Missing prompt/);
  await assert.rejects(start("jimeng"), /No API token/);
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

test("the watched-folder catch-up waits for a running import, and leaves out folders the open catalog doesn't watch", async () => {
  const created = [];
  const noted = [];
  let importing = "running";
  let watched = ["/Exports", "/Phone"];
  const tasks = starters({
    commands: {
      latestJob: async (type) => (type === "import" ? { job_id: "i1", job_type: type, status: importing } : null),
      createJob: async (type, payload) => {
        created.push(payload.dirs);
        return { job_id: "w1", job_type: type, status: "queued", payload };
      },
    },
    deferUntilImportsEnd: (...args) => noted.push(args),
    isWatchedDir: (dir) => watched.includes(dir),
  });

  // What the import hasn't got to yet would read as new: announced and imported again.
  const waiting = await tasks.startWatchedScanTask(["/Exports", "/Phone"]);
  assert.deepEqual([waiting.running, waiting.deferred], [false, true]);
  assert.deepEqual([noted, created], [[["watched_scan", { dirs: ["/Exports", "/Phone"] }]], []]);

  importing = "succeeded";
  assert.equal((await tasks.startWatchedScanTask(["/Exports", "/Phone"])).running, true);
  assert.deepEqual(created, [["/Exports", "/Phone"]]);

  // The catalog was switched after the window asked: the other one's folders stay its own.
  watched = ["/Phone"];
  await tasks.startWatchedScanTask(["/Exports", "/Phone"]);
  assert.deepEqual(created.at(-1), ["/Phone"]);
  watched = [];
  assert.equal((await tasks.startWatchedScanTask(["/Exports"])).running, false);
  assert.equal(created.length, 2);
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

test("text recognition of the library, and of what an import added, say so in the job", async () => {
  const created = [];
  const tasks = starters({
    commands: {
      latestJob: async () => null,
      createJob: async (type, payload, options) => { created.push([payload, options]); return { job_id: "ocr", job_type: type, status: "queued", payload }; },
    },
  });
  assert.equal((await tasks.startLocalOcrTask({ library: true, force: true })).redo, true);
  assert.equal(tasks.formatJobStatus({ job_type: "local_ocr", status: "queued", payload: { asset_ids: ["a"], force: true } }).redo, false);
  await tasks.startLocalOcrTask({ importJobIds: ["import-a"], auto: true });
  assert.deepEqual(created, [
    [{ library: true, force: true }, { priority: 1 }],
    [{ import_job_ids: ["import-a"], force: false, auto: true }, { priority: 0 }],
  ]);
});

test("a paused look-alike job is the answer to starting one, and its worker is launched again on resume", async () => {
  const launched = [];
  const job = { job_id: "look-1", job_type: "visual", status: "paused", progress: 0.5, payload: {} };
  const tasks = starters({
    commands: {
      latestJob: async () => job,
      getJob: async () => job,
      createJob: async () => assert.fail("no second job"),
      resumeJob: async () => ({ ...job, status: "queued" }),
    },
    launchSidecarJob: (argv) => launched.push(argv),
  });
  const status = await tasks.startVisualTask({ auto: true });
  assert.deepEqual([status.jobId, status.paused, launched.length], ["look-1", true, 0]);
  await tasks.resumeJob("look-1");
  assert.deepEqual(launched, [["run-visual-job", "--job-id", "look-1"]]);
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
