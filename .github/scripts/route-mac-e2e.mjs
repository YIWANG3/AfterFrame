// Where this run's Mac E2E goes: GitHub's Macs, in four shards, or the Mac
// mini, the whole suite in one job. The `route` job of quality.yml asks.
//
// GitHub runs five of the account's macOS jobs at once and makes the rest
// wait (Free, Pro and Team alike), and one run's four shards take four of
// them. The repository variable MAC_E2E_RUNNER says what to do about it:
//
//   auto     Prefer an idle mini. Check its status when possible. Without
//            that token, use a recent successful job as evidence, or keep
//            the original overflow rule when fewer than four Macs are free.
//   mini     the mini, unless known to be offline.
//   unset    GitHub's Macs, always (anything else too).
//
// A fork's run never goes to the mini: a pull request runs its own copy of
// quality.yml, and the mini is the owner's machine.
//
// The repository's active jobs tell us about demand, but can't guarantee
// GitHub has Macs available. Five seemingly free Macs still left a shard
// waiting ten minutes in #688. Only RUNNER_STATUS_TOKEN (Administration:
// read) can confirm the mini is online. A recent job is a hint, so a mini
// that goes offline can still leave one run queued. Later runs see the queue.
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const HOSTED_MACS = 5;
export const SHARDS = 4;
export const MINI_LABEL = "afterframe-mini";
const HOSTED_LABEL = "macos-15";
const RECENT_MS = 24 * 60 * 60 * 1000;

// Jobs waiting for a runner or running on one, by where: GitHub's Macs
// (macos-*) and the mini. Linux and Windows jobs don't count.
export function countBusy(jobs) {
  let hosted = 0;
  let mini = 0;
  for (const job of jobs) {
    if (job.status !== "queued" && job.status !== "in_progress") continue;
    const labels = job.labels || [];
    if (labels.includes(MINI_LABEL)) mini++;
    else if (labels.some((label) => label.startsWith("macos-"))) hosted++;
  }
  return { hostedBusy: hosted, miniBusy: mini };
}

// hostedBusy / miniBusy: undefined when they couldn't be read. miniOnline:
// true, false, or undefined when not asked.
export function decide({ mode, fork, hostedBusy, miniBusy, miniOnline, earlierRoute, recentMini }) {
  const github = (why) => ({ mini: false, why });
  const mini = (why) => ({ mini: true, why });
  if (fork) return github("a fork's run never goes to the mini");
  if (mode === "mini") {
    return miniOnline === false ? github("MAC_E2E_RUNNER=mini, but the mini is offline") : mini("MAC_E2E_RUNNER=mini");
  }
  if (mode !== "auto") return github(`MAC_E2E_RUNNER=${mode || "unset"}`);
  if (hostedBusy === undefined || miniBusy === undefined) return github("the runs couldn't be read");
  if (earlierRoute) return github("an earlier run is still choosing its Mac");
  if (miniOnline === false) return github("the mini is offline");
  if (miniBusy > 0) return github(`the mini has ${miniBusy} job(s) running or waiting`);
  if (miniOnline) return mini("the mini is online and idle");
  if (recentMini) return mini("the mini has no waiting or running jobs and passed its last job within 24 hours");
  const free = Math.max(0, HOSTED_MACS - hostedBusy);
  const macs = `${free} of GitHub's ${HOSTED_MACS} Macs free in this repository`;
  if (free >= SHARDS) return github(macs);
  return mini(`${macs}, no mini jobs running or waiting`);
}

// The mini runs three workers. Keep one retry for CPU contention.
export function outputs(onMini) {
  return onMini
    ? { runner: MINI_LABEL, shards: "[1]", total: "1", args: "--workers=3 --retries=1" }
    : { runner: HOSTED_LABEL, shards: "[1, 2, 3, 4]", total: String(SHARDS), args: "" };
}

function api({ base, repo, token }) {
  return async (path) => {
    const response = await fetch(`${base}/repos/${repo}/${path}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
    return response.json();
  };
}

// Every job of the repository's queued and running runs, but this run's.
export async function readJobs({ base, repo, token, runId }) {
  const get = api({ base, repo, token });
  const runs = new Map();
  for (const status of ["queued", "in_progress"]) {
    for (const run of (await get(`actions/runs?status=${status}&per_page=100`)).workflow_runs) runs.set(String(run.id), run);
  }
  runs.delete(String(runId));
  const jobs = [];
  for (const id of runs.keys()) jobs.push(...(await get(`actions/runs/${id}/jobs?filter=latest&per_page=100`)).jobs);
  return jobs;
}

// A mini job can finish while Windows is still running. Include those jobs
// with the last five completed Quality runs. Look back far enough for an
// overnight break, but don't rely on an old success after a newer failure
// or cancellation. Ignore this run's previous attempt on a rerun.
async function recentlyPassed(options, jobs) {
  const since = Date.now() - RECENT_MS;
  const get = api(options);
  const { workflow_runs } = await get("actions/workflows/quality.yml/runs?status=completed&per_page=5");
  const recent = workflow_runs.filter((run) => String(run.id) !== options.runId && Date.parse(run.updated_at) >= since);
  const history = await Promise.all(recent.map((run) => get(`actions/runs/${run.id}/jobs?filter=latest&per_page=100`)));
  const [last] = jobs.concat(...history.map((run) => run.jobs))
    .filter((job) => job.labels?.includes(MINI_LABEL) && Date.parse(job.completed_at) >= since)
    .sort((a, b) => Date.parse(b.completed_at) - Date.parse(a.completed_at));
  return last?.conclusion === "success";
}

export async function readMini({ base, repo, token }) {
  const { runners } = await api({ base, repo, token })("actions/runners?per_page=100");
  const runner = runners.find((r) => r.labels.some((label) => label.name === MINI_LABEL));
  return { online: runner?.status === "online", busy: Boolean(runner?.busy) };
}

export async function route(env) {
  const mode = env.MAC_E2E_RUNNER || "";
  const fork = env.FORK === "true";
  const where = { base: env.GITHUB_API_URL || "https://api.github.com", repo: env.GITHUB_REPOSITORY };
  const state = { mode, fork };
  if (!fork && mode === "auto") {
    const options = { ...where, token: env.GITHUB_TOKEN, runId: env.GITHUB_RUN_ID };
    try {
      const jobs = await readJobs(options);
      Object.assign(state, countBusy(jobs));
      // When two route jobs overlap, let the older run choose first. Its
      // mini job may not exist yet, so checking the runner alone can miss it.
      state.earlierRoute = jobs.some((job) => job.name === "route" && job.run_id < Number(options.runId) &&
        (job.status === "queued" || job.status === "in_progress"));
      const enoughHosted = HOSTED_MACS - state.hostedBusy >= SHARDS;
      if (!env.RUNNER_STATUS_TOKEN && !state.earlierRoute && state.miniBusy === 0 && enoughHosted) {
        state.recentMini = await recentlyPassed(options, jobs);
      }
    } catch (error) {
      console.log(`::warning::The runs couldn't be read, so GitHub's Macs: ${error.message}`);
    }
  }
  if (!fork && (mode === "auto" || mode === "mini") && env.RUNNER_STATUS_TOKEN) {
    try {
      const mini = await readMini({ ...where, token: env.RUNNER_STATUS_TOKEN });
      state.miniOnline = mini.online;
      if (mini.busy && state.miniBusy === 0) state.miniBusy = 1;
    } catch (error) {
      console.log(`::warning::The mini's status couldn't be read: ${error.message}`);
      if (mode === "auto") return { mini: false, why: "the mini's status couldn't be read", state };
    }
  }
  return { ...decide(state), state };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { mini, why, state } = await route(process.env);
  const line = `Mac E2E on ${mini ? "the Mac mini" : "GitHub's Macs"}: ${why}.`;
  console.log(line);
  console.log(`(GitHub Mac jobs busy: ${state.hostedBusy ?? "-"}, mini jobs: ${state.miniBusy ?? "-"}, mini online: ${state.miniOnline ?? "not asked"})`);
  const out = outputs(mini);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(out).map(([k, v]) => `${k}=${v}\n`).join(""));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
}
