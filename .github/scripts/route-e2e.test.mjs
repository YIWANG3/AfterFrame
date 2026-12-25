import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { countBusy, decide as decideFor, MAC, outputs as outputsFor, WINDOWS } from "./route-e2e.mjs";

const SCRIPT = fileURLToPath(new URL("./route-e2e.mjs", import.meta.url));
const job = (status, label) => ({ status, labels: [label] });
// Most cases are about the Mac; the ones for the PC say so.
const decide = (state) => decideFor(MAC, state);
const outputs = (ours) => outputsFor(MAC, ours);

test("only this system's jobs waiting for a runner or running on one count, GitHub's and ours apart", () => {
  const jobs = [
    job("in_progress", "macos-15"), job("queued", "macos-14"), job("completed", "macos-15"),
    job("in_progress", "afterframe-mini"), job("queued", "afterframe-mini"),
    job("in_progress", "ubuntu-latest"), job("queued", "windows-latest"), { status: "queued" },
  ];
  assert.deepEqual(countBusy(jobs, MAC), { hostedBusy: 2, oursBusy: 2 });
  assert.deepEqual(countBusy([...jobs, job("queued", "afterframe-windows")], WINDOWS), { hostedBusy: 1, oursBusy: 1 });
});

test("auto prefers an online idle mini and still uses it for overflow without a status token", () => {
  const auto = (hostedBusy, oursBusy, online) => decide({ mode: "auto", fork: false, hostedBusy, oursBusy, online }).ours;
  assert.equal(auto(0, 0), false);
  assert.equal(auto(1, 0), false);
  assert.equal(auto(0, 0, true), true);
  assert.equal(auto(0, 1, true), false);
  assert.equal(auto(2, 0), true);   // three free: a shard would wait
  assert.equal(auto(9, 0), true);   // jobs already waiting for one
  assert.equal(auto(4, 1), false);  // both busy: GitHub's shards start as Macs come free
  assert.equal(auto(4, 0, false), false);   // the token says it's offline
  assert.equal(auto(4, 0, true), true);
  assert.equal(auto(undefined, undefined), false);   // nothing read: as before
  assert.equal(decide({ mode: "auto", hostedBusy: 5, oursBusy: 0, earlierRoute: true, online: true }).ours, false);
  assert.equal(decide({ mode: "auto", hostedBusy: 5, oursBusy: 0, earlierRoute: true }).ours, false);
});

test("a fork never goes to the mini, whatever the variable says", () => {
  for (const mode of ["auto", "mini", ""]) {
    assert.equal(decide({ mode, fork: true, hostedBusy: 5, oursBusy: 0, online: true, recent: true }).ours, false, mode);
  }
});

test("mini always takes it unless it is known to be offline; unset or anything else never", () => {
  assert.equal(decide({ mode: "mini", fork: false }).ours, true);
  assert.equal(decide({ mode: "mini", fork: false, online: false }).ours, false);
  assert.equal(decide({ mode: "", fork: false, hostedBusy: 5, oursBusy: 0 }).ours, false);
  assert.equal(decide({ mode: "on", fork: false, hostedBusy: 5, oursBusy: 0 }).ours, false);
});

test("the outputs: four shards on macos-15, or one job of three workers on the mini", () => {
  assert.deepEqual(outputs(false), { runner: "macos-15", shards: "[1,2,3,4]", total: "4", args: "" });
  assert.deepEqual(outputs(true), { runner: "afterframe-mini", shards: "[1]", total: "1", args: "--workers=3 --retries=1" });
  assert.deepEqual(JSON.parse(outputs(false).shards), [1, 2, 3, 4]);
});

// The script as the route job runs it, against a stand-in for GitHub's API.
async function run(env, api, system = "mac") {
  const server = createServer((request, response) => {
    const body = api(new URL(request.url, "http://x"), request.headers.authorization);
    response.writeHead(body ? 200 : 500, { "Content-Type": "application/json" }).end(JSON.stringify(body || {}));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const dir = mkdtempSync(path.join(tmpdir(), "route-e2e-"));
  try {
    const output = path.join(dir, "output");
    const { stdout } = await promisify(execFile)(process.execPath, [SCRIPT, system], {
      env: {
        PATH: process.env.PATH, GITHUB_OUTPUT: output, GITHUB_API_URL: `http://127.0.0.1:${server.address().port}`,
        GITHUB_REPOSITORY: "owner/repo", GITHUB_RUN_ID: "100", GITHUB_TOKEN: "github-token", ...env,
      },
    });
    return { stdout, out: Object.fromEntries(readFileSync(output, "utf8").trim().split("\n").map((line) => line.split(/=(.*)/s).slice(0, 2))) };
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

// Run 100 is this one; 101 holds three of GitHub's Macs, 102 waits for one.
function busyRepo(url) {
  if (url.pathname === "/repos/owner/repo/actions/runs") {
    return { workflow_runs: url.searchParams.get("status") === "queued" ? [{ id: 102 }] : [{ id: 100 }, { id: 101 }] };
  }
  const jobs = {
    100: [job("queued", "macos-15"), job("queued", "macos-15")],
    101: [job("in_progress", "macos-15"), job("in_progress", "macos-15"), job("in_progress", "macos-15"), job("completed", "macos-15")],
    102: [job("queued", "macos-15")],
  }[/runs\/(\d+)\/jobs/.exec(url.pathname)?.[1]];
  return jobs && { jobs };
}

test("auto with GitHub's Macs taken: the mini, read off the repository's runs, this run left out", async () => {
  const { stdout, out } = await run({ MAC_E2E_RUNNER: "auto" }, busyRepo);
  assert.match(stdout, /on the Mac mini: 1 of GitHub's 5 Macs free/);
  assert.deepEqual(out, outputs(true));
});

test("auto: this run's own jobs don't count against it", async () => {
  const api = (url) => {
    if (url.pathname.endsWith("/workflows/quality.yml/runs")) return { workflow_runs: [] };
    if (url.pathname === "/repos/owner/repo/actions/runs") {
      return { workflow_runs: url.searchParams.get("status") === "queued" ? [] : [{ id: 100 }, { id: 101 }] };
    }
    const id = /runs\/(\d+)\/jobs/.exec(url.pathname)?.[1];
    return { jobs: id === "100" ? [job("queued", "macos-15"), job("queued", "macos-15"), job("queued", "macos-15")] : [job("in_progress", "macos-15")] };
  };
  const { stdout, out } = await run({ MAC_E2E_RUNNER: "auto" }, api);
  assert.match(stdout, /on GitHub's Macs: 4 of GitHub's 5 Macs free/);
  assert.doesNotMatch(stdout, /::warning::/);
  assert.deepEqual(out, outputs(false));
});

// This run is 100. Run 99 can still be waiting for its Windows jobs.
// Run 98 has finished.
function quietRepo(active = [], previous = [], other = {}) {
  const run = { id: 99, path: ".github/workflows/quality.yml", ...other };
  return (url, auth) => {
    if (auth !== "Bearer github-token") return null;
    if (url.pathname.endsWith("/actions/runs")) {
      return { workflow_runs: url.searchParams.get("status") === "queued" ? [] : [run, { id: 100 }] };
    }
    if (url.pathname.endsWith(`/runs/${run.id}/jobs`)) return { jobs: active };
    if (url.pathname.endsWith("/workflows/quality.yml/runs")) {
      return { workflow_runs: [{ id: 98, updated_at: new Date().toISOString() }] };
    }
    if (url.pathname.endsWith("/runs/98/jobs")) return { jobs: previous };
    return null;
  };
}

test("auto uses a recent mini success with all hosted Macs free, even after an overnight gap", async () => {
  const overnight = new Date(Date.now() - 12 * 60 * 60 * 1000).toISOString();
  const passed = { ...job("completed", "afterframe-mini"), conclusion: "success", completed_at: overnight };
  for (const api of [quietRepo([passed]), quietRepo([], [passed])]) {
    const { out, stdout } = await run({ MAC_E2E_RUNNER: "auto" }, api);
    assert.match(stdout, /ran a job within 24 hours/);
    assert.deepEqual(out, outputs(true));
  }
  const cancelled = { ...passed, conclusion: "cancelled", completed_at: new Date().toISOString() };
  const assigned = { ...cancelled, runner_name: "mini", steps: [{ name: "Set up job" }] };
  for (const previous of [assigned, { ...assigned, conclusion: "failure" }]) {
    const { out } = await run({ MAC_E2E_RUNNER: "auto" }, quietRepo([], [previous]));
    assert.deepEqual(out, outputs(true));
  }
  for (const previous of [
    [{ ...passed, conclusion: "failure" }],
    [{ ...passed, completed_at: "2020-01-01T00:00:00Z" }],
    [passed, cancelled],
  ]) {
    const { out, stdout } = await run({ MAC_E2E_RUNNER: "auto" }, quietRepo([], previous));
    assert.doesNotMatch(stdout, /::warning::/);
    assert.deepEqual(out, outputs(false));
  }
});

test("auto falls back when history is unreadable and never uses a previous attempt of this run", async () => {
  for (const body of [null, { workflow_runs: [{ id: 100, updated_at: new Date().toISOString() }] }]) {
    const api = (url, auth) => url.pathname.endsWith("/workflows/quality.yml/runs") ? body : quietRepo()(url, auth);
    const { out, stdout } = await run({ MAC_E2E_RUNNER: "auto" }, api);
    assert.deepEqual(out, outputs(false));
    assert.equal(stdout.includes("::warning::"), body === null);
  }
});

test("auto checks beyond five runs and uses job times even when workflows end out of order", async () => {
  const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
  const runs = Array.from({ length: 12 }, (_, i) => ({ id: i + 1, updated_at: ago(i + 1) }));
  const requested = [];
  const api = (url, auth) => {
    if (url.pathname.endsWith("/workflows/quality.yml/runs")) {
      return { workflow_runs: [...runs].reverse().concat({ id: 13, updated_at: ago(1500) }) };
    }
    const id = Number(/runs\/(\d+)\/jobs/.exec(url.pathname)?.[1]);
    if (!id || id === 99) return quietRepo()(url, auth);
    requested.push(id);
    const mini = job("completed", "afterframe-mini");
    if (id === 1) return { jobs: [{ ...mini, conclusion: "cancelled", completed_at: ago(30) }] };
    if (id === 7) return { jobs: [{ ...mini, conclusion: "success", completed_at: ago(8) }] };
    return { jobs: [] };
  };
  const { out } = await run({ MAC_E2E_RUNNER: "auto" }, api);
  assert.deepEqual(out, outputs(true));
  assert.deepEqual(requested.sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
});

test("auto respects the mini queue and the handoff from an earlier Quality route to its Mac job", async () => {
  const passed = { ...job("completed", "afterframe-mini"), conclusion: "success", completed_at: new Date().toISOString() };
  const routing = { ...job("in_progress", "ubuntu-latest"), name: "route" };
  const picked = { ...routing, status: "completed", conclusion: "success", completed_at: new Date().toISOString() };
  for (const [jobs, other, expected] of [
    [[job("queued", "afterframe-mini")], {}, false],
    [[job("in_progress", "afterframe-mini")], { path: ".github/workflows/e2e-on-request.yml" }, true],
    [[routing], {}, false],
    [[routing], { id: 101 }, true],
    [[routing], { head_repository: { fork: true } }, true],
    [[routing], { path: ".github/workflows/other.yml" }, true],
    [[picked], {}, false],
    [[picked, { ...job("queued", "macos-15"), name: "electron-e2e (1/4)" }], {}, true],
    [[{ ...picked, completed_at: "2020-01-01T00:00:00Z" }], {}, true],
  ]) {
    const { out } = await run({ MAC_E2E_RUNNER: "auto" }, quietRepo(jobs, [passed], other));
    assert.deepEqual(out, outputs(expected));
  }
});

test("auto checks live status before preferring an idle mini and respects a busy runner", async () => {
  for (const busy of [false, true]) {
    const api = (url, auth) => {
      if (url.pathname.endsWith("/workflows/quality.yml/runs")) return null;
      if (!url.pathname.endsWith("/actions/runners")) return quietRepo()(url, auth);
      return auth === "Bearer status-token" && { runners: [{ status: "online", busy, labels: [{ name: "afterframe-mini" }] }] };
    };
    const { out, stdout } = await run({ MAC_E2E_RUNNER: "auto", RUNNER_STATUS_TOKEN: "status-token" }, api);
    assert.doesNotMatch(stdout, /::warning::/);
    assert.deepEqual(out, outputs(!busy));
  }
});

test("auto: the mini busy with specs run on request takes the suite after them", async () => {
  const requested = quietRepo([job("in_progress", "afterframe-mini")], [], { path: ".github/workflows/e2e-on-request.yml" });
  const api = (url, auth) => url.pathname.endsWith("/actions/runners")
    ? { runners: [{ status: "online", busy: true, labels: [{ name: "afterframe-mini" }] }] }
    : requested(url, auth);
  assert.deepEqual((await run({ MAC_E2E_RUNNER: "auto", RUNNER_STATUS_TOKEN: "status-token" }, api)).out, outputs(true));
});

test("auto with the mini asked and offline: GitHub's Macs", async () => {
  const api = (url, auth) => url.pathname.endsWith("/actions/runners")
    ? auth === "Bearer status-token" && { runners: [{ status: "offline", busy: false, labels: [{ name: "afterframe-mini" }] }] }
    : busyRepo(url);
  const { stdout, out } = await run({ MAC_E2E_RUNNER: "auto", RUNNER_STATUS_TOKEN: "status-token" }, api);
  assert.match(stdout, /on GitHub's Macs: the mini is offline/);
  assert.deepEqual(out, outputs(false));
  const forced = { MAC_E2E_RUNNER: "mini", RUNNER_STATUS_TOKEN: "status-token" };
  assert.deepEqual((await run(forced, api)).out, outputs(false));
  assert.deepEqual((await run(forced, () => null)).out, outputs(true));
});

test("auto when the API fails: GitHub's Macs, with a warning", async () => {
  const { stdout, out } = await run({ MAC_E2E_RUNNER: "auto" }, () => null);
  assert.match(stdout, /::warning::The runs couldn't be read/);
  assert.deepEqual(out, outputs(false));
});

test("auto falls back to GitHub when a configured status check fails, even under load", async () => {
  const { out, stdout } = await run({ MAC_E2E_RUNNER: "auto", RUNNER_STATUS_TOKEN: "status-token" }, busyRepo);
  assert.match(stdout, /::warning::The status of the mini couldn't be read/);
  assert.deepEqual(out, outputs(false));
});

test("a fork's run asks nothing and stays on GitHub's Macs", async () => {
  let asked = 0;
  const env = { MAC_E2E_RUNNER: "auto", RUNNER_STATUS_TOKEN: "status-token", FORK: "true" };
  const { out } = await run(env, (url) => { asked++; return busyRepo(url); });
  assert.equal(asked, 0);
  assert.deepEqual(out, outputs(false));
});

test("the PC: three shards on windows-latest, or one job of four workers; it takes no overflow", () => {
  assert.deepEqual(outputsFor(WINDOWS, false), { runner: "windows-latest", shards: "[1,2,3]", total: "3", args: "" });
  assert.deepEqual(outputsFor(WINDOWS, true), { runner: "afterframe-windows", shards: "[1]", total: "1", args: "--workers=4 --retries=1" });
  const auto = (state) => decideFor(WINDOWS, { mode: "auto", fork: false, hostedBusy: 0, oursBusy: 0, ...state }).ours;
  assert.equal(auto({ recent: true }), true);
  assert.equal(auto({ hostedBusy: 40 }), false);   // GitHub has more; no reason to try a PC that may be off
  assert.equal(auto({ recent: true, oursBusy: 1 }), false);
  assert.equal(auto({ online: true }), true);
  assert.equal(auto({ online: false }), false);
  assert.equal(decideFor(WINDOWS, { mode: "pc" }).ours, true);
  assert.equal(decideFor(WINDOWS, { mode: "mini" }).ours, false);
  for (const mode of ["auto", "pc", ""]) assert.equal(decideFor(WINDOWS, { mode, fork: true, hostedBusy: 0, oursBusy: 0, recent: true }).ours, false);
});

test("the PC goes by its own variable, route job and recent jobs, not the mini's", async () => {
  const ago = new Date(Date.now() - 60_000).toISOString();
  const passed = (label) => ({ ...job("completed", label), conclusion: "success", completed_at: ago });
  const pc = { WINDOWS_E2E_RUNNER: "auto" };
  const onPc = await run(pc, quietRepo([], [passed("afterframe-windows")]), "windows");
  assert.match(onPc.stdout, /Windows E2E on the Windows PC: the PC has no waiting or running jobs and ran a job within 24 hours/);
  assert.deepEqual(onPc.out, outputsFor(WINDOWS, true));
  const hosted = outputsFor(WINDOWS, false);
  assert.deepEqual((await run(pc, quietRepo([], [passed("afterframe-mini")]), "windows")).out, hosted);
  assert.deepEqual((await run({ MAC_E2E_RUNNER: "auto" }, quietRepo([], [passed("afterframe-windows")]), "windows")).out, hosted);
  const choosing = { ...job("in_progress", "ubuntu-latest"), name: "route-windows" };
  assert.deepEqual((await run(pc, quietRepo([choosing], [passed("afterframe-windows")]), "windows")).out, hosted);
  assert.deepEqual((await run(pc, quietRepo([{ ...choosing, name: "route" }], [passed("afterframe-windows")]), "windows")).out, outputsFor(WINDOWS, true));
});
