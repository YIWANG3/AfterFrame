// Where this run's Mac E2E goes: GitHub's Macs, in four shards, or the Mac
// mini, the whole suite in one job. The `route` job of quality.yml asks.
//
// GitHub runs five of the account's macOS jobs at once and makes the rest
// wait (Free, Pro and Team alike), and one run's four shards take four of
// them. The repository variable MAC_E2E_RUNNER says what to do about it:
//
//   auto     GitHub's Macs while four of the five are free; when they aren't,
//            the mini if it is idle; when it isn't either, GitHub's Macs,
//            whose shards start one by one as Macs come free, where the mini
//            takes a whole run at a time.
//   mini     the mini, always.
//   unset    GitHub's Macs, always (anything else too).
//
// A fork's run never goes to the mini: a pull request runs its own copy of
// quality.yml, and the mini is the owner's machine.
//
// How busy each is, is read off this repository's runs (GITHUB_TOKEN, with
// actions: read): the jobs queued or running, by the runner their runs-on
// names. Two things don't show there. The five Macs are the account's, and
// another repository's Mac jobs take them too. And an offline mini looks idle:
// with the secret RUNNER_STATUS_TOKEN (Administration: read on this
// repository, which GITHUB_TOKEN can't have) it is asked; without it, an
// offline mini takes one run, which waits for it, and the runs after see that
// one queued and go to GitHub. Two runs routed in the same second see the
// same picture, and the second waits. What can't be read leaves the Mac E2E
// on GitHub's Macs, where it always was.
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const HOSTED_MACS = 5;
export const SHARDS = 4;
export const MINI_LABEL = "afterframe-mini";
const HOSTED_LABEL = "macos-15";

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
export function decide({ mode, fork, hostedBusy, miniBusy, miniOnline }) {
  const github = (why) => ({ mini: false, why });
  const mini = (why) => ({ mini: true, why });
  if (fork) return github("a fork's run never goes to the mini");
  if (mode === "mini") {
    return miniOnline === false ? github("MAC_E2E_RUNNER=mini, but the mini is offline") : mini("MAC_E2E_RUNNER=mini");
  }
  if (mode !== "auto") return github(`MAC_E2E_RUNNER=${mode || "unset"}`);
  if (hostedBusy === undefined || miniBusy === undefined) return github("the runs couldn't be read");
  const free = Math.max(0, HOSTED_MACS - hostedBusy);
  const macs = `${free} of GitHub's ${HOSTED_MACS} Macs free`;
  if (free >= SHARDS) return github(macs);
  if (miniOnline === false) return github(`${macs}, and the mini is offline`);
  if (miniBusy > 0) return github(`${macs}, and the mini has ${miniBusy} job(s) running or waiting`);
  return mini(`${macs}; the mini is idle`);
}

// The route job's outputs. On the mini, three workers: two took 4.5 minutes
// for a quarter of the suite, three 3.4, and left a quarter of the memory
// free. One retry: in the whole suite at three workers one spec in 1375 (69)
// timed out for the CPU, and passed alone (2026-12-14).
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
    try {
      Object.assign(state, countBusy(await readJobs({ ...where, token: env.GITHUB_TOKEN, runId: env.GITHUB_RUN_ID })));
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
