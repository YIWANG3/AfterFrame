// Where this run's E2E goes: GitHub's machines, in shards, or a machine of our
// own, the whole suite in one job. quality.yml asks once for each system:
//
//   node .github/scripts/route-e2e.mjs mac       (the `route` job)
//   node .github/scripts/route-e2e.mjs windows   (the `route-windows` job)
//
// GitHub runs five of the account's macOS jobs at once and makes the rest
// wait (Free, Pro and Team alike), and one run's four shards take four of
// them. Its Windows machines have no such limit in practice: the PC is there
// for its real graphics and takes as long alone as the three shards together
// (25 minutes). The repository variables MAC_E2E_RUNNER and WINDOWS_E2E_RUNNER say
// what to do:
//
//   auto       Prefer our machine when it is idle. Check its status when
//              possible. Without that token, use a recent job assignment as
//              evidence, or on the Mac keep the original overflow rule when
//              fewer than four of GitHub's are free.
//   mini / pc  Ours, unless known to be offline.
//   unset      GitHub's, always (anything else too).
//
// A fork's run never goes to our machines: a pull request runs its own copy
// of quality.yml, and they are the owner's.
//
// The repository's active jobs tell us about demand, but can't guarantee
// GitHub has Macs available. Five seemingly free Macs still left a shard
// waiting ten minutes in #688. Only RUNNER_STATUS_TOKEN (Administration:
// read) can confirm our machine is online. A recent job is a hint, so one
// that goes offline can still leave one run queued. Later runs see the queue.
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const RECENT_MS = 24 * 60 * 60 * 1000;

// `npm run e2e:remote`: a few named specs, minutes long.
const ON_REQUEST = ".github/workflows/e2e-on-request.yml";

export const MAC = {
  title: "Mac",
  variable: "MAC_E2E_RUNNER",
  always: "mini",               // the variable's value that asks for ours
  label: "afterframe-mini",
  ours: "the mini",
  oursLong: "the Mac mini",
  hosted: "GitHub's Macs",
  hostedLabel: "macos-15",
  hostedPrefix: "macos-",
  hostedLimit: 5,
  shards: 4,
  routeJob: "route",
  shardJob: "electron-e2e (",
  // The mini runs three workers. Keep one retry for CPU contention.
  args: "--workers=3 --retries=1",
};

export const WINDOWS = {
  title: "Windows",
  variable: "WINDOWS_E2E_RUNNER",
  always: "pc",
  label: "afterframe-windows",
  ours: "the PC",
  oursLong: "the Windows PC",
  hosted: "GitHub's Windows machines",
  hostedLabel: "windows-latest",
  hostedPrefix: "windows-",
  hostedLimit: Infinity,
  shards: 3,
  routeJob: "route-windows",
  shardJob: "windows-e2e (",
  // Six cores and 32 GB: four workers. One retry, as in the shards.
  args: "--workers=4 --retries=1",
};

// Jobs waiting for a runner or running on one, by where: GitHub's machines
// of this system and ours. The other systems' jobs don't count.
export function countBusy(jobs, pool) {
  let hostedBusy = 0;
  let oursBusy = 0;
  for (const job of jobs) {
    if (job.status !== "queued" && job.status !== "in_progress") continue;
    const labels = job.labels || [];
    if (labels.includes(pool.label)) oursBusy++;
    else if (labels.some((label) => label.startsWith(pool.hostedPrefix))) hostedBusy++;
  }
  return { hostedBusy, oursBusy };
}

// hostedBusy / oursBusy: undefined when they couldn't be read. online: true,
// false, or undefined when not asked.
export function decide(pool, { mode, fork, hostedBusy, oursBusy, online, earlierRoute, recent }) {
  const github = (why) => ({ ours: false, why });
  const ours = (why) => ({ ours: true, why });
  if (fork) return github(`a fork's run never goes to ${pool.ours}`);
  if (mode === pool.always) {
    return online === false ? github(`${pool.variable}=${mode}, but ${pool.ours} is offline`) : ours(`${pool.variable}=${mode}`);
  }
  if (mode !== "auto") return github(`${pool.variable}=${mode || "unset"}`);
  if (hostedBusy === undefined || oursBusy === undefined) return github("the runs couldn't be read");
  if (earlierRoute) return github("an earlier run is still choosing its machine");
  if (online === false) return github(`${pool.ours} is offline`);
  if (oursBusy > 0) return github(`${pool.ours} has ${oursBusy} job(s) running or waiting`);
  if (online) return ours(`${pool.ours} is online and idle`);
  if (recent) return ours(`${pool.ours} has no waiting or running jobs and ran a job within 24 hours`);
  if (pool.hostedLimit === Infinity) return github(`${pool.ours} hasn't run a job within 24 hours`);
  const free = Math.max(0, pool.hostedLimit - hostedBusy);
  const room = `${free} of GitHub's ${pool.hostedLimit} Macs free in this repository`;
  if (free >= pool.shards) return github(room);
  return ours(`${room}, no jobs running or waiting on ${pool.ours}`);
}

export function outputs(pool, onOurs) {
  return onOurs
    ? { runner: pool.label, shards: "[1]", total: "1", args: pool.args }
    : { runner: pool.hostedLabel, shards: JSON.stringify(Array.from({ length: pool.shards }, (_, i) => i + 1)), total: String(pool.shards), args: "" };
}

function api({ base, repo, token }) {
  // A slow API gets one budget for the whole lookup, including all batches.
  const signal = AbortSignal.timeout(20_000);
  return async (path) => {
    const response = await fetch(`${base}/repos/${repo}/${path}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
      signal,
    });
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
    return response.json();
  };
}

// Let an earlier run choose first. After its route finishes, allow a short
// handoff until the E2E job becomes visible. Once it is visible countBusy
// can tell us which runner it took. A fork always takes GitHub's machines.
function choosing(pool, run, jobs, runId) {
  if (run.id >= Number(runId) || run.path !== ".github/workflows/quality.yml" || run.head_repository?.fork) return false;
  const pick = jobs.find((job) => job.name === pool.routeJob);
  if (!pick || jobs.some((job) => job.name?.startsWith(pool.shardJob))) return false;
  return pick.status === "queued" || pick.status === "in_progress" ||
    (pick.conclusion === "success" && Date.now() - Date.parse(pick.completed_at) < 15_000);
}

// Every job of the repository's queued and running runs, but this run's.
// Specs run on request don't make a machine busy: a suite is better off
// behind them than at GitHub, where 28 of 67 Mac jobs never got a machine
// (2026-12-22 to 24). `onRequest` says one is on our machine.
export async function readJobs(pool, { base, repo, token, runId }) {
  const get = api({ base, repo, token });
  const runs = new Map();
  for (const status of ["queued", "in_progress"]) {
    for (const run of (await get(`actions/runs?status=${status}&per_page=100`)).workflow_runs) runs.set(String(run.id), run);
  }
  runs.delete(String(runId));
  const jobs = [];
  let earlierRoute = false;
  let onRequest = false;
  for (const [id, run] of runs) {
    const batch = await get(`actions/runs/${id}/jobs?filter=latest&per_page=100`);
    if (run.path === ON_REQUEST) {
      onRequest ||= countBusy(batch.jobs, pool).oursBusy > 0;
      jobs.push(...batch.jobs.filter(({ labels }) => !labels?.includes(pool.label)));
      continue;
    }
    earlierRoute ||= choosing(pool, run, batch.jobs, runId);
    jobs.push(...batch.jobs);
  }
  return { jobs, earlierRoute, onRequest };
}

// The other system can still be running after our machine finishes. Check
// those jobs and recent completed runs in batches, newest first. Once every
// remaining run predates our machine's latest job we can stop.
async function recentlyActive(pool, options, jobs) {
  const since = Date.now() - RECENT_MS;
  const get = api(options);
  const { workflow_runs } = await get("actions/workflows/quality.yml/runs?status=completed&per_page=20");
  const recent = workflow_runs
    .filter((run) => String(run.id) !== String(options.runId) && Date.parse(run.updated_at) >= since)
    .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
  let last;
  let latest = since;
  function inspect(batch) {
    for (const job of batch) {
      const ended = Date.parse(job.completed_at);
      if (job.labels?.includes(pool.label) && ended >= latest) {
        latest = ended;
        last = job;
      }
    }
  }
  inspect(jobs);
  for (let i = 0; i < recent.length; i += 5) {
    if (last && latest >= Date.parse(recent[i].updated_at)) break;
    const batch = await Promise.all(recent.slice(i, i + 5).map((run) =>
      get(`actions/runs/${run.id}/jobs?filter=latest&per_page=100`)));
    for (const run of batch) inspect(run.jobs);
  }
  // A push cancels the previous PR run. An assigned job still confirms the
  // runner was alive. A job cancelled in the queue gives no such evidence.
  return last?.conclusion === "success" || Boolean(last?.runner_name && last.steps?.length);
}

export async function readOurs(pool, { base, repo, token }) {
  const { runners } = await api({ base, repo, token })("actions/runners?per_page=100");
  const runner = runners.find((r) => r.labels.some((label) => label.name === pool.label));
  return { online: runner?.status === "online", busy: Boolean(runner?.busy) };
}

export async function route(pool, env) {
  const mode = env[pool.variable] || "";
  const fork = env.FORK === "true";
  const where = { base: env.GITHUB_API_URL || "https://api.github.com", repo: env.GITHUB_REPOSITORY };
  const state = { mode, fork };
  if (!fork && mode === "auto") {
    const options = { ...where, token: env.GITHUB_TOKEN, runId: env.GITHUB_RUN_ID };
    try {
      const { jobs, earlierRoute, onRequest } = await readJobs(pool, options);
      Object.assign(state, countBusy(jobs, pool), { earlierRoute, onRequest });
      const enoughHosted = pool.hostedLimit - state.hostedBusy >= pool.shards;
      if (!env.RUNNER_STATUS_TOKEN && !state.earlierRoute && state.oursBusy === 0 && enoughHosted) {
        state.recent = await recentlyActive(pool, options, jobs);
      }
    } catch (error) {
      console.log(`::warning::The runs couldn't be read, so ${pool.hosted}: ${error.message}`);
    }
  }
  if (!fork && (mode === "auto" || mode === pool.always) && env.RUNNER_STATUS_TOKEN) {
    try {
      const ours = await readOurs(pool, { ...where, token: env.RUNNER_STATUS_TOKEN });
      state.online = ours.online;
      if (ours.busy && state.oursBusy === 0 && !state.onRequest) state.oursBusy = 1;
    } catch (error) {
      console.log(`::warning::The status of ${pool.ours} couldn't be read: ${error.message}`);
      if (mode === "auto") return { ours: false, why: `the status of ${pool.ours} couldn't be read`, state };
    }
  }
  return { ...decide(pool, state), state };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const pool = { mac: MAC, windows: WINDOWS }[process.argv[2]];
  if (!pool) throw new Error("Expected mac or windows");
  const { ours, why, state } = await route(pool, process.env);
  const line = `${pool.title} E2E on ${ours ? pool.oursLong : pool.hosted}: ${why}.`;
  console.log(line);
  console.log(`(jobs busy on ${pool.hosted}: ${state.hostedBusy ?? "-"}, on ${pool.ours}: ${state.oursBusy ?? "-"}, online: ${state.online ?? "not asked"})`);
  const out = outputs(pool, ours);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(out).map(([k, v]) => `${k}=${v}\n`).join(""));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
}
