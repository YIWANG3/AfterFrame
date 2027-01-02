const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const test = require("node:test");
const { PassThrough } = require("node:stream");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createSidecarTransport } = require("./transport");
const { devPython, devPythonLaunch } = require("./devPython");
const { createSidecarCommands } = require("./commands");
const { createRecipeFiles } = require("../editRecipes");
const EXAMPLES = require("../../shared/fixtures/edit-document.json");
const { findNode } = require("../../shared/editDocument.mjs");
const { createRecipe } = require("../../shared/editRecipe.mjs");

function harness(options = {}) {
  const children = [];
  const transport = createSidecarTransport({
    rootDir: "/tmp", sidecarSrc: "/tmp", isPackaged: false,
    getCatalogPath: () => "/sample.afcatalog",
    spawnProcess: () => {
      const child = new EventEmitter();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.stdin = new PassThrough();
      child.kill = () => { child.killed = true; };
      child.unref = () => {};
      children.push(child);
      return child;
    },
    ...options,
  });
  return { transport, children };
}

test("word of the text index comes between answers and answers nothing", async () => {
  const indexed = [];
  const { transport, children } = harness({ onIndexed: (catalogPath) => indexed.push(catalogPath) });
  const pending = transport.callAsync(["list-collections"]);
  children[0].stdout.write(`${JSON.stringify({ indexed: true })}\n${JSON.stringify({ id: 1, code: 0, stdout: "[]" })}\n`);
  assert.equal(await pending, "[]");
  assert.deepEqual(indexed, ["/sample.afcatalog"]);
  transport.stopResident();
  children[0].stdout.write(`${JSON.stringify({ indexed: true })}\n`);
  await new Promise(setImmediate);
  assert.equal(indexed.length, 1, "a process let go of has nothing to say");
  children[0].emit("close");
});

test("reset waits for resident exit, blocks new requests, and never retries old requests", async () => {
  const { transport, children } = harness();
  const pending = assert.rejects(transport.callAsync(["summary"]), /catalog switched or reset/);
  let removed = false;
  const reset = transport.withCatalogPaused("/sample.afcatalog", () => { removed = true; });
  await pending;
  assert.equal(children[0].killed, true);
  assert.equal(removed, false, "sending SIGTERM alone does not release SQLite handles");
  await assert.rejects(transport.callAsync(["summary"]), /reset in progress/);
  assert.throws(() => transport.launchJob(["run-import-job"]), /reset in progress/);
  assert.equal(children.length, 1, "no one-shot fallback may reopen the old catalog");
  children[0].emit("close");
  await reset;
  assert.equal(removed, true);
  const fresh = transport.callAsync(["summary"]);
  children[1].stdout.write(JSON.stringify({ id: 1, code: 0, stdout: "new catalog" }) + "\n");
  assert.equal(await fresh, "new catalog");
  transport.stopResident();
  children[1].emit("close");
});

// The process that is to read a recipe can die with the request; a new one is then given
// the same command (callAsync), and the same file.
test("a recipe's file is there for the process that takes over, and gone once that is done", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "af-recipe-files-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const recipeFiles = createRecipeFiles({ dir });
  const waiting = () => fs.readdirSync(dir, { recursive: true }).filter((name) => name.endsWith(".json"));
  const { transport, children } = harness();
  const commands = createSidecarCommands(transport.callJsonAsync, transport.callJsonOneShot, transport.callAsync, undefined, recipeFiles);
  const doc = structuredClone(EXAMPLES.framed);
  doc.sources.s1.fingerprint = null;
  findNode(doc, "photo").node.children.splice(1);
  const recipe = createRecipe({ doc, file: { format: "jpeg", quality: 92, width: 60, height: 40, fingerprint: { size: 3, mtimeMs: 1, quick: "0".repeat(40) } } });

  const registering = commands.quickRegister({ imagePath: "/b.jpg", editRecipe: recipe });
  while (!children.length) await new Promise(setImmediate);
  await new Promise((resolve) => { setTimeout(resolve, 20); }); // time enough to take it away
  assert.equal(waiting().length, 1);
  children[0].emit("exit", 1);
  children[0].emit("close", 1);
  while (children.length < 2) await new Promise(setImmediate);
  assert.equal(waiting().length, 1, "the second process has it to read");
  children[1].stdout.write('{"asset_id":"a1","edit_recipe":{"stored":true}}');
  children[1].stdout.end();
  children[1].emit("close", 0);
  assert.deepEqual(await registering, { asset_id: "a1", edit_recipe: { stored: true } });
  assert.deepEqual(waiting(), []);
});

test("reset also drains an already-running one-shot fallback", async () => {
  const { transport, children } = harness();
  const pending = transport.callAsync(["summary"]);
  children[0].emit("exit", 1);
  children[0].emit("close", 1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(children.length, 2, "normal transport failures still use fallback");
  const rejected = assert.rejects(pending, /catalog switched or reset/);
  let removed = false;
  const reset = transport.withCatalogPaused("/sample.afcatalog", () => { removed = true; });
  assert.equal(children[1].killed, true);
  assert.equal(removed, false);
  children[1].emit("close", 0);
  await Promise.all([reset, rejected]);
  assert.equal(removed, true);
});

test("failed reset releases the pause so the catalog can be recovered", async () => {
  const { transport, children } = harness();
  await assert.rejects(transport.withCatalogPaused("/sample.afcatalog", () => {
    throw new Error("delete failed");
  }), /delete failed/);
  const pending = transport.callAsync(["summary"]);
  children[0].stdout.write(JSON.stringify({ id: 1, code: 0, stdout: "recovered" }) + "\n");
  assert.equal(await pending, "recovered");
  transport.stopResident();
  children[0].emit("close");
});

test("reset waits for detached jobs, suppresses their failure callbacks, and leaves other catalogs alone", async () => {
  const children = [];
  let catalogPath = "/sample.afcatalog";
  const transport = createSidecarTransport({
    rootDir: process.cwd(), sidecarSrc: process.cwd(), isPackaged: false,
    getCatalogPath: () => catalogPath,
    spawnProcess: (_cmd, _args, options) => {
      const child = spawn(process.execPath, ["-e", `
        process.on('SIGTERM', () => process.exit(9));
        setInterval(() => {}, 1000);
        process.stdout.write('ready');
      `], { ...options, stdio: ["ignore", "pipe", "pipe"] });
      children.push(child);
      return child;
    },
  });
  try {
    transport.launchJob(["run-import-job", "--job-id", "old-import"]);
    await once(children[0].stdout, "data");
    catalogPath = "/other.afcatalog";
    transport.launchJob(["run-import-job", "--job-id", "other-import"]);
    await once(children[1].stdout, "data");
    catalogPath = "/sample.afcatalog";
    await transport.withCatalogPaused(catalogPath, () => {
      // Exited before the action runs: on POSIX through the job's SIGTERM
      // handler (9); Windows has no signals, so kill() ends it outright.
      if (process.platform === "win32") assert.equal(children[0].signalCode, "SIGTERM", "wait for the job's actual exit before deletion");
      else assert.equal(children[0].exitCode, 9, "wait for the job's actual exit before deletion");
      assert.equal(children[1].exitCode, null, "unrelated catalog job is untouched");
    });
    assert.equal(children.length, 2, "the killed job must not send fail-job into the rebuilt DB");
  } finally {
    await transport.withCatalogPaused("/sample.afcatalog", () => {});
    await transport.withCatalogPaused("/other.afcatalog", () => {});
  }
});

function recordingTransport(options = {}) {
  const calls = [];
  const transport = createSidecarTransport({
    rootDir: "/tmp", sidecarSrc: "/tmp/src", isPackaged: false, resourcesPath: "/res",
    getCatalogPath: () => "/sample.afcatalog",
    setPriority: () => {}, // the process ids are made up, and may be somebody's
    spawnProcess: (cmd, args, opts) => {
      const child = new EventEmitter();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.stdin = new PassThrough();
      child.kill = () => {};
      child.unref = () => {};
      child.pid = 4000 + calls.length;
      calls.push({ cmd, args, opts, child });
      return child;
    },
    ...options,
  });
  return { transport, calls };
}

test("a job runs below normal priority; the resident sidecar and one-shots keep the app's", async () => {
  const lowered = [];
  const { transport, calls } = recordingTransport({ setPriority: (pid, priority) => lowered.push([pid, priority]) });
  const pending = transport.callAsync(["summary"]); // the resident serve process
  calls[0].child.emit("exit", 1);                   // ...dies, so the call falls back to a one-shot
  calls[0].child.emit("close", 1);
  await new Promise((resolve) => setImmediate(resolve));
  calls[1].child.stdout.end(JSON.stringify({ ok: 1 }));
  calls[1].child.emit("close", 0);
  await pending;
  transport.launchJob(["run-import-job", "--job-id", "j1"]);
  assert.deepEqual(lowered, [[calls[2].child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL]]);
  assert.deepEqual(calls[2].args.slice(-3), ["run-import-job", "--job-id", "j1"]);
  transport.stopResident();
});

test("a one-shot asked for in the background runs below normal priority, as a job does", async () => {
  const lowered = [];
  const { transport, calls } = recordingTransport({ setPriority: (pid, priority) => lowered.push([pid, priority]) });
  const pending = transport.callJsonOneShot(["generate-previews", "--kind", "preview"], 1000, { background: true });
  calls[0].child.stdout.end(JSON.stringify({ generated: 1 }));
  calls[0].child.emit("close", 0);
  assert.deepEqual(await pending, { generated: 1 });
  assert.deepEqual(lowered, [[calls[0].child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL]]);
  assert.deepEqual(calls[0].args.slice(-3), ["generate-previews", "--kind", "preview"]);
});

test("a job that is gone before its priority is set still runs its course", () => {
  const { transport, calls } = recordingTransport({ setPriority: () => { throw Object.assign(new Error("no such process"), { code: "ESRCH" }); } });
  assert.doesNotThrow(() => transport.launchJob(["run-import-job", "--job-id", "j1"]));
  assert.equal(calls.length, 1);
});

test("every sidecar process gets UTF-8 pipes and no console window", async () => {
  const { transport, calls } = recordingTransport({ platform: "win32" });
  const pending = transport.callAsync(["summary"]);       // the resident serve process
  calls[0].child.emit("exit", 1);                          // ...dies, so the call falls back
  calls[0].child.emit("close", 1);
  await new Promise((resolve) => setImmediate(resolve));
  transport.launchJob(["run-import-job", "--job-id", "j1"]); // a detached runner
  assert.equal(calls.length, 3, "resident, one-shot fallback, detached job");
  for (const { opts } of calls) {
    assert.equal(opts.windowsHide, true);
    assert.equal(opts.env.PYTHONUTF8, "1");
    assert.equal(opts.env.PYTHONIOENCODING, "utf-8");
  }
  assert.equal(calls[2].opts.detached, true);
  calls[1].child.stdout.end(JSON.stringify({ ok: 1 }));
  calls[1].child.emit("close", 0);
  await pending;
  transport.stopResident();
});

test("a provider's models are asked for without a catalog too, and its address stays out of the log and the command line", async (t) => {
  let catalog = null;
  const { transport, calls } = recordingTransport({ getCatalogPath: () => catalog });
  const logged = [];
  for (const method of ["log", "error"]) t.mock.method(console, method, (...words) => logged.push(words.join(" ")));
  const pending = transport.callAsync(["list-ai-models", "--provider", "openai_compatible", "--api-key", "key", "--base-url", "https://service/secret"]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls[0].args.slice(-3), ["list-ai-models", "--provider", "openai_compatible"]);
  assert.equal(calls[0].opts.env.MEDIA_WORKSPACE_API_KEY, "key");
  assert.equal(calls[0].opts.env.MEDIA_WORKSPACE_BASE_URL, "https://service/secret");
  assert.equal(calls[0].args.includes("--catalog"), false);
  await assert.rejects(transport.callAsync(["summary"]), /No catalog is open/);
  assert.equal(calls.length, 1);
  catalog = "/sample.afcatalog"; // one that is opened meanwhile doesn't matter to the answer
  calls[0].child.stdout.end("[]");
  calls[0].child.emit("close", 0);
  assert.equal(await pending, "[]");
  assert.match(logged.join(), /list-ai-models/);
  assert.doesNotMatch(logged.join(), /secret/);
});

test("the dev sidecar runs python on Windows, python3 elsewhere, AFTERFRAME_PYTHON over both", () => {
  assert.equal(devPython("win32", {}), "python", "python3 on Windows is the Microsoft Store stub");
  assert.equal(devPython("darwin", {}), "python3");
  assert.equal(devPython("linux", {}), "python3");
  assert.equal(devPython("win32", { AFTERFRAME_PYTHON: "C:\\venv\\Scripts\\python.exe" }), "C:\\venv\\Scripts\\python.exe");

  const { transport, calls } = recordingTransport({ platform: "win32" });
  transport.launchJob(["run-import-job", "--job-id", "j1"]);
  assert.equal(calls[0].cmd, devPythonLaunch("win32", process.env).cmd);
  assert.deepEqual(calls[0].args.slice(0, 2), ["-m", "media_workspace"]);
});

// The launcher would start the real one as a second process, and Windows 11 opens a
// console in Windows Terminal for that one, for every job.
test("on Windows a venv's Python is started without its launcher", () => {
  const VENV = "C:\\venv\\Scripts\\python.exe";
  const BASE = "C:\\Python312\\python.exe";
  const STORE = "C:\\WindowsApps\\python.exe";
  const disk = (contents) => {
    const read = (file) => {
      if (!(file in contents)) throw Object.assign(new Error(`ENOENT: ${file}`), { code: "ENOENT" });
      return contents[file];
    };
    return { lstatSync: read, readFileSync: read };
  };
  const files = {
    [VENV]: "", [BASE]: "", [STORE]: "",
    "C:\\venv\\pyvenv.cfg": "home = C:\\Python312\r\ninclude-system-site-packages = false\r\nversion = 3.12.10\r\n",
  };
  const venv = { cmd: BASE, env: { __PYVENV_LAUNCHER__: VENV } };
  const launch = (env, contents = files) => devPythonLaunch("win32", env, disk(contents));

  assert.deepEqual(launch({ AFTERFRAME_PYTHON: VENV }), venv);
  assert.deepEqual(launch({ Path: "C:\\none;C:\\venv\\Scripts;C:\\Python312" }), venv, "an activated venv, from the PATH");

  const plain = { cmd: "python", env: {} };
  assert.deepEqual(launch({ Path: "C:\\Python312;C:\\venv\\Scripts" }), plain, "the first on the PATH, as Windows picks it");
  assert.deepEqual(launch({ Path: "C:\\WindowsApps;C:\\venv\\Scripts" }), plain, "the Microsoft Store's too");
  assert.deepEqual(launch({}), plain);
  assert.deepEqual(launch({ AFTERFRAME_PYTHON: BASE }), { cmd: BASE, env: {} });

  // A venv whose Python is gone fails as it did, with the launcher's own message.
  const { [BASE]: _gone, ...without } = files;
  assert.deepEqual(launch({ AFTERFRAME_PYTHON: VENV }, without), { cmd: VENV, env: {} });
  // Elsewhere a venv's python is the interpreter itself.
  assert.deepEqual(devPythonLaunch("darwin", { AFTERFRAME_PYTHON: "/venv/bin/python" }), { cmd: "/venv/bin/python", env: {} });
});

test("the packaged sidecar is media-workspace.exe on Windows", () => {
  const packaged = (platform) => {
    const { transport, calls } = recordingTransport({ platform, isPackaged: true });
    transport.launchJob(["run-import-job", "--job-id", "j1"]);
    return calls[0].cmd;
  };
  assert.match(packaged("win32"), /media-workspace[\\/]media-workspace\.exe$/);
  assert.match(packaged("darwin"), /media-workspace[\\/]media-workspace$/);
});

// ── lanes ─────────────────────────────────────────────────────────────────
// A fake `serve` process for each spawn, recording the requests written to it.
function laneHarness(options = {}) {
  const children = [];
  const lowered = [];
  const transport = createSidecarTransport({
    rootDir: "/tmp", sidecarSrc: "/tmp", isPackaged: false,
    getCatalogPath: () => "/sample.afcatalog",
    setPriority: (pid, priority) => lowered.push([pid, priority]),
    spawnProcess: (_cmd, args) => {
      const child = new EventEmitter();
      child.args = args;
      child.pid = 5000 + children.length;
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.stdin = new PassThrough();
      child.requests = [];
      child.stdin.on("data", (chunk) => {
        for (const line of String(chunk).split("\n").filter(Boolean)) child.requests.push(JSON.parse(line));
      });
      child.answer = (id, stdout = "ok") => child.stdout.write(JSON.stringify({ id, code: 0, stdout }) + "\n");
      child.kill = () => { child.killed = true; };
      child.unref = () => {};
      children.push(child);
      return child;
    },
    ...options,
  });
  return { transport, children, lowered };
}
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

test("browsing does not wait behind a background command: each lane has its own process", async () => {
  const { transport, children, lowered } = laneHarness();
  const verify = transport.callAsync(["verify-assets", "--scope", "all"]);
  const page = transport.callAsync(["browse-images", "--limit", "180"]);
  await tick();
  assert.equal(children.length, 2, "a background process and an interactive one");
  const [background, interactive] = children;
  assert.deepEqual(background.requests.map((r) => r.argv[0]), ["verify-assets"]);
  assert.deepEqual(interactive.requests.map((r) => r.argv[0]), ["browse-images"]);
  interactive.answer(interactive.requests[0].id, "rows");
  assert.equal(await page, "rows", "the grid page is answered while Verify still runs");
  assert.deepEqual(lowered, [[background.pid, os.constants.priority.PRIORITY_BELOW_NORMAL]], "only the background lane runs below normal priority");
  background.answer(background.requests[0].id, "verified");
  assert.equal(await verify, "verified");
  transport.stopResident();
});

test("a click's detail does not wait behind the grid's check of the originals in view", async () => {
  const { transport, children, lowered } = laneHarness();
  const check = transport.callAsync(["check-sources", "--asset-ids", JSON.stringify(["a", "b"])]);
  const detail = transport.callAsync(["asset-detail", "--asset-id", "a"]);
  await tick();
  assert.equal(children.length, 2, "a sources process and an interactive one");
  const [sources, interactive] = children;
  assert.deepEqual(sources.requests.map((r) => r.argv[0]), ["check-sources"]);
  assert.deepEqual(interactive.requests.map((r) => r.argv[0]), ["asset-detail"]);
  interactive.answer(interactive.requests[0].id, "detail");
  assert.equal(await detail, "detail", "answered while the check still runs");
  assert.deepEqual(lowered, [], "the cards' answers come at normal priority");
  sources.answer(sources.requests[0].id, "{}");
  assert.equal(await check, "{}");
  transport.stopResident();
});

test("the photo looked at is read next, whatever reads wait, and no earlier than a write before it", async () => {
  const { transport, children } = laneHarness();
  const calls = [["browse-images"], ["set-asset-flag"], ["browse-images"], ["asset-detail", "--asset-id", "a"], ["facet-values"], ["asset-detail", "--asset-id", "b"]]
    .map((command) => transport.callAsync(command));
  const [interactive] = children;
  for (let i = 0; i < calls.length; i += 1) {
    await tick();
    interactive.answer(interactive.requests[i].id, String(i));
  }
  // Each has its own answer, in the order they were read.
  assert.deepEqual(interactive.requests.map(({ argv }) => argv.at(-1)), ["browse-images", "set-asset-flag", "b", "a", "browse-images", "facet-values"]);
  assert.deepEqual(await Promise.all(calls), ["0", "1", "4", "3", "5", "2"]);
  transport.stopResident();
});

test("a library's places are worked out beside browsing, and once more for all who ask meanwhile", async () => {
  const { transport, children, lowered } = laneHarness();
  const ask = () => transport.callAsync(["discover-collections"]);
  const first = ask();
  await tick();
  const later = [ask(), ask(), ask()];
  const detail = transport.callAsync(["asset-detail", "--asset-id", "a"]);
  await tick();
  const [discover, interactive] = children;
  assert.deepEqual(lowered, [[discover.pid, os.constants.priority.PRIORITY_BELOW_NORMAL]]);
  interactive.answer(interactive.requests[0].id, "detail");
  assert.equal(await detail, "detail", "answered while the places are worked out");
  discover.answer(discover.requests[0].id, "before");
  assert.equal(await first, "before");
  await tick();
  discover.answer(discover.requests[1].id, "after");
  assert.deepEqual(await Promise.all(later), ["after", "after", "after"]);
  assert.equal(discover.requests.length, 2);
  // Browsing's requests are each answered by themselves: what is asked for again is read again.
  const pages = [1, 2, 3].map(() => transport.callAsync(["browse-images"]));
  for (const i of [1, 2, 3]) {
    await tick();
    interactive.answer(interactive.requests[i].id, String(i));
  }
  assert.deepEqual(await Promise.all(pages), ["1", "2", "3"]);
  transport.stopResident();
});

test("the folder list does not wait behind the Missing view's check of the library", async () => {
  const { transport, children } = laneHarness();
  const sweep = transport.callAsync(["verify-assets", "--scope", "all"]);
  const tree = transport.callAsync(["list-folders"]);
  await tick();
  assert.equal(children.length, 2, "a background process and a sources one");
  const [background, sources] = children;
  assert.deepEqual(background.requests.map((r) => r.argv[0]), ["verify-assets"]);
  assert.deepEqual(sources.requests.map((r) => r.argv[0]), ["list-folders"]);
  sources.answer(sources.requests[0].id, "folders");
  assert.equal(await tree, "folders", "answered while the check still runs");
  background.answer(background.requests[0].id, "checked");
  assert.equal(await sweep, "checked");
  transport.stopResident();
});

test("a command's time limit counts from when it starts, not from when it was queued", async () => {
  const { transport, children } = laneHarness();
  const first = transport.callAsync(["summary"], 100);
  const second = transport.callAsync(["facet-values"], 100);
  await tick();
  const [child] = children;
  assert.equal(child.requests.length, 1, "one request at a time");
  await tick(70);
  child.answer(child.requests[0].id, "summary");
  assert.equal(await first, "summary");
  await tick(70); // 140 ms since it was queued, 70 ms since it started
  assert.equal(child.requests.length, 2);
  child.answer(child.requests[1].id, "facets");
  assert.equal(await second, "facets");
  transport.stopResident();
});

test("the command that upgrades a catalog is not stopped at its lane's limit", async () => {
  const { transport, children } = laneHarness({ laneConfig: { interactive: { timeoutMs: 20 } } });
  const upgrade = createSidecarCommands(transport.callJsonAsync).splitSharedAssets();
  await tick(60); // copying a large catalog on a slow drive
  const [child] = children;
  assert.equal(child.killed, undefined);
  child.answer(child.requests[0].id, '{"ok":true}');
  assert.deepEqual(await upgrade, { ok: true });
  transport.stopResident();
});

test("a command past its limit restarts its lane's process; the requests behind it carry on there", async () => {
  const { transport, children } = laneHarness();
  const stuck = transport.callAsync(["scan-new-media", "--image-dir", "/Volumes/nas"], 50);
  const next = transport.callAsync(["changed-media", "--path", "/Volumes/nas/a.jpg"]);
  await assert.rejects(stuck, /timed out after 50ms/);
  assert.equal(children[0].killed, true);
  await tick();
  assert.equal(children.length, 2, "a new process, no one-shot per queued request");
  assert.deepEqual(children[1].requests.map((r) => r.argv[0]), ["changed-media"]);
  children[1].answer(children[1].requests[0].id, "changed");
  assert.equal(await next, "changed");
  transport.stopResident();
});

test("a lane's process that dies fails only the request it was running", async () => {
  const { transport, children } = laneHarness();
  const running = transport.callAsync(["browse-images"]);
  const queued = transport.callAsync(["summary"]);
  await tick();
  children[0].emit("exit", 1);
  await tick();
  // The queued one goes to the lane's new process; the running one falls
  // back to a process of its own.
  assert.equal(children.length, 3);
  const lane = children.find((child) => child.requests.some((r) => r.argv[0] === "summary"));
  const oneShot = children.find((child) => child !== children[0] && child !== lane);
  lane.answer(lane.requests[0].id, "summary");
  assert.equal(await queued, "summary");
  oneShot.stdout.end("rows");
  oneShot.emit("close", 0);
  assert.equal(await running, "rows");
  transport.stopResident();
});

test("a shared request whose process dies is run once more for all who share it", async () => {
  const { transport, children } = laneHarness();
  const ask = () => transport.callAsync(["discover-collections"]);
  const first = ask();
  await tick();
  const shared = [ask(), ask(), ask()];
  children[0].answer(children[0].requests[0].id, "before");
  assert.equal(await first, "before");
  await tick();
  children[0].emit("exit", 1);
  await tick();
  assert.equal(children.length, 2, "one process of its own, not one for each");
  children[1].stdout.end("after");
  children[1].emit("close", 0);
  assert.deepEqual(await Promise.all(shared), ["after", "after", "after"]);
  transport.stopResident();
});

test("one lane can be stopped, and is gone when that is said; the others stay", async () => {
  const { transport, children } = laneHarness();
  await transport.stopLane("search");
  const find = transport.callAsync(["find", "--text=sea"]);
  const page = transport.callAsync(["browse-images"]);
  await tick();
  const [search, interactive] = children;
  search.answer(search.requests[0].id, "found");
  assert.equal(await find, "found");
  let stopped = false;
  const stopping = transport.stopLane("search").then(() => { stopped = true; });
  await tick();
  assert.equal(search.killed, true);
  assert.equal(stopped, false, "its files may still be open");
  search.emit("close", 0);
  await stopping;
  assert.equal(interactive.killed, undefined);
  interactive.answer(interactive.requests[0].id, "rows");
  assert.equal(await page, "rows");
  transport.stopResident();
});

test("the background lane goes away once idle, and comes back when needed", async () => {
  const { transport, children } = laneHarness({
    laneConfig: { interactive: { timeoutMs: 1000 }, background: { timeoutMs: 1000, belowNormal: true, idleExitMs: 20 } },
  });
  const first = transport.callAsync(["refresh-assets"]);
  await tick();
  children[0].answer(children[0].requests[0].id, "a");
  assert.equal(await first, "a");
  await tick(50);
  assert.equal(children[0].killed, true, "idle for longer than idleExitMs");
  const second = transport.callAsync(["refresh-assets"]);
  await tick();
  assert.equal(children.length, 2);
  children[1].answer(children[1].requests[0].id, "b");
  assert.equal(await second, "b");
  transport.stopResident();
});

test("a one-shot fallback of a background command runs below normal priority", async () => {
  const { transport, children, lowered } = laneHarness();
  const pending = transport.callAsync(["verify-assets"]);
  await tick();
  children[0].emit("exit", 1);
  await tick();
  assert.equal(children.length, 2);
  assert.deepEqual(lowered.map(([pid]) => pid), [children[0].pid, children[1].pid]);
  children[1].stdout.end("{}");
  children[1].emit("close", 0);
  assert.equal(await pending, "{}");
  transport.stopResident();
});

test("a search that found the whole library fits a one-shot fallback too: over its stdin, and not into the log", async () => {
  const { transport, children } = laneHarness();
  const found = JSON.stringify({ words: "海", ids: Array.from({ length: 50_000 }, (_, i) => `photo-${i}`) });
  const pending = transport.callAsync(["browse-images", `--found=${found}`, "--sort", "relevance"]);
  await tick();
  assert.equal(children[0].requests[0].argv.includes(`--found=${found}`), true);
  children[0].emit("exit", 1);
  await tick();
  assert.deepEqual(children[1].args.slice(-4), ["browse-images", "--found=-", "--sort", "relevance"]);
  assert.deepEqual(children[1].requests, [JSON.parse(found)]);
  children[1].stdout.end("[]");
  children[1].emit("close", 0);
  assert.equal(await pending, "[]");
  transport.stopResident();
});

test("reference image bytes travel only on the short-lived worker's stdin", async () => {
  const { transport, calls } = recordingTransport();
  const input = Buffer.from("private-image-bytes");
  const controller = new AbortController();
  const pending = transport.callJsonOneShot(["search-reference"], 1000, { input, signal: controller.signal });
  const { child, args, opts } = calls[0];
  assert.equal(args.at(-1), "search-reference");
  assert.equal(args.join(" ").includes("private-image-bytes"), false);
  assert.equal(opts.signal, controller.signal);
  assert.equal(opts.detached, process.platform === "darwin");
  assert.deepEqual(child.stdin.read(), input);
  assert.equal(child.stdin.writableEnded, true);
  child.stdout.end(JSON.stringify({ ids: ["a"] }));
  child.emit("close", 0);
  assert.deepEqual(await pending, { ids: ["a"] });
});

test("media bursts signal analysis once, never imports, and tolerate an exiting worker", () => {
  const { transport, children } = harness();
  const jobs = require("./jobArgv");
  for (const job of [jobs.colorsJob, jobs.visualJob, jobs.semanticJob, jobs.localOcrJob]) {
    transport.launchJob(job({ jobId: "test" }));
  }
  transport.launchJob(["run-import-job"]);
  transport.noteMediaRead();
  transport.noteMediaRead();
  assert.deepEqual(children.map((child) => child.stdin.readableLength), [1, 1, 1, 1, 0]);
  children[0].stdin.emit("error", new Error("EPIPE"));
  for (const child of children) child.emit("close", 0);
});
