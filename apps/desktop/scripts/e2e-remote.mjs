// Runs Electron specs on another machine when one is free, so their windows
// don't open on this one, and here when none is: `npm run e2e:remote --
// 227-cutout`. USAGE (lib/e2e-remote.mjs) has the arguments,
// docs/developer-setup.md the rest.
//
// The checkout goes to GitHub as refs/e2e/<id>, which is no branch and is
// deleted at the end; .github/workflows/e2e-on-request.yml checks it out,
// builds it and runs the specs. GitHub hands our machines one job at a time,
// so these never share a desktop with a pull request's run.
//
// The exit code is the specs'. What they left (screenshots, traces, the whole
// output) is in e2e/.remote/<id>/: Playwright empties e2e/.artifacts whenever it
// starts here.
import { execFile, execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { countBusy, readJobs, readOurs } from "../../../.github/scripts/route-e2e.mjs";
import { OUTPUT_STARTS, POOLS, USAGE, chooseMachine, digest, isStale, parseArguments, requestId, snapshot, specsOutput, takeTurn, whenAllowed } from "./lib/e2e-remote.mjs";

const WORKFLOW = "e2e-on-request.yml";
const WORKFLOW_BRANCH = "main";
const POLL_MS = 30_000; // several checkouts ask at once, out of one 5,000 calls an hour
const LONGEST_WAIT_MS = 45 * 60_000; // for a machine

const desktop = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const remoteResults = path.join(desktop, "e2e", ".remote");
const run = promisify(execFile);

// On the other machine: the specs, as `npx playwright test` would run them.
function runHere() {
  const args = JSON.parse(process.env.E2E_ARGS);
  const env = { ...process.env, FORCE_COLOR: "0" };
  // Our machines have a graphics chip and a disk of their own: the specs that
  // skip themselves on GitHub's (maps, watched folders) run there.
  if (env.RUNNER_ENVIRONMENT === "self-hosted") delete env.CI;
  console.log(OUTPUT_STARTS);
  const cli = createRequire(import.meta.url).resolve("@playwright/test/cli");
  return spawnSync(process.execPath, [cli, "test", ...args], { cwd: desktop, env, stdio: "inherit" }).status ?? 1;
}

function git(args, env = {}) {
  return execFileSync("git", args, { cwd: desktop, encoding: "utf8", env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] }).trim();
}

async function ghOnce(...args) {
  return (await run("gh", args, { cwd: desktop, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 })).stdout;
}

const gh = (...args) => whenAllowed(() => ghOnce(...args), { onWait: () => console.log("GitHub's calls for this hour are used up: asking again every minute") });

// The network goes away now and then during a run of many minutes.
async function patiently(call) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await call();
    } catch (error) {
      if (attempt === 6) throw error;
      await sleep(attempt * 2_000);
    }
  }
}

function deleteRefs(ids) {
  if (ids.length) git(["push", "--quiet", "origin", ...ids.map((id) => `:refs/e2e/${id}`)]);
}

// What earlier requests left here and at GitHub, after three days.
function sweep() {
  mkdirSync(remoteResults, { recursive: true });
  for (const id of readdirSync(remoteResults).filter((name) => isStale(name))) rmSync(path.join(remoteResults, id), { recursive: true, force: true });
  const refs = git(["ls-remote", "origin", "refs/e2e/*"]).split("\n").filter(Boolean).map((line) => line.split("refs/e2e/")[1]);
  deleteRefs(refs.filter((id) => isStale(id)));
}

async function pickMachine(system, on, account) {
  const pool = POOLS[system];
  if (on === "github") return chooseMachine(pool, { on });
  const where = { base: "https://api.github.com", ...account };
  await gh("api", `repos/${account.repo}`, "--silent"); // waits here while GitHub refuses, which the next two don't
  const [ours, { jobs }] = await Promise.all([readOurs(pool, where), readJobs(pool, where)]);
  const canRunHere = system === "mac" && process.platform === "darwin";
  return chooseMachine(pool, { on, ...ours, suite: countBusy(jobs, pool).oursBusy > 0, canRunHere });
}

// As `npm run e2e` does: built first, output straight to the terminal.
async function runOnThisComputer({ system, args, why, children }) {
  const giveBack = await takeTurn({ onWait: () => console.log(`[${system}] ${why}, and other specs are running on this computer: waiting for them`) });
  console.log(`[${system}] ${why}: the specs run on this computer, and their windows open here`);
  const child = spawn("npm", ["run", "e2e", "--", ...args], { cwd: desktop, env: { ...process.env, AFTERFRAME_E2E_HERE: "1" }, stdio: "inherit" });
  children.push(child);
  const code = await new Promise((resolve, reject) => child.once("error", reject).once("close", resolve)).finally(giveBack);
  console.log(`\n===== ${system}, this computer: ${code === 0 ? "success" : "failure"} =====\nFiles: ${path.relative(process.cwd(), path.join(desktop, "e2e", ".artifacts"))}\n`);
  return code === 0;
}

async function request({ system, machine, args, id, sha, account, started, children }) {
  const say = (text) => console.log(`[${system}] ${text}`);
  const name = `${id}-${system}`;
  await gh("workflow", "run", WORKFLOW, "--ref", WORKFLOW_BRANCH, "-f", `id=${name}`, "-f", `sha=${sha}`,
    "-f", `runner=${machine.runner}`, "-f", `args=${JSON.stringify([...machine.args, ...args])}`);
  const api = `repos/${account.repo}/actions`;
  let runId;
  for (let i = 0; !runId; i++) {
    if (i === 12) throw new Error("GitHub didn't start the run within a minute");
    await sleep(5_000);
    const { workflow_runs } = JSON.parse(await patiently(() => gh("api", `${api}/workflows/${WORKFLOW}/runs?per_page=30`)));
    runId = workflow_runs.find((candidate) => candidate.display_title.endsWith(` ${name}`))?.id;
  }
  started.push(runId);
  say(`${machine.name}${machine.why ? ` (${machine.why})` : ""}: https://github.com/${account.repo}/actions/runs/${runId}`);

  const asked = Date.now();
  let job;
  let shown = "";
  while (job?.status !== "completed") {
    await sleep(POLL_MS);
    [job] = JSON.parse(await patiently(() => gh("api", `${api}/runs/${runId}/jobs`))).jobs;
    const step = job?.steps?.find(({ status }) => status === "in_progress")?.name;
    const now = !job || job.status === "queued" ? "waiting for the machine" : step || shown;
    if (now !== shown && job?.status !== "completed") say(now);
    shown = now;
    const waited = now === "waiting for the machine" ? Date.now() - asked : 0;
    if (waited > machine.patience) {
      await gh("run", "cancel", String(runId), "--repo", account.repo);
      return runOnThisComputer({ system, args, why: `${machine.name} wasn't free within ${machine.patience / 60_000} minutes`, children });
    }
    if (waited > LONGEST_WAIT_MS) {
      throw new Error(`No machine for ${LONGEST_WAIT_MS / 60_000} minutes`);
    }
  }

  const folder = path.join(remoteResults, name);
  mkdirSync(folder, { recursive: true });
  const log = await patiently(() => gh("api", `${api}/jobs/${job.id}/logs`));
  const output = specsOutput(log);
  writeFileSync(path.join(folder, "output.txt"), output ?? log);
  // Nothing to download when the specs left nothing.
  await gh("run", "download", String(runId), "--repo", account.repo, "--name", "e2e-on-request", "--dir", folder).catch(() => {});
  const passed = job.conclusion === "success";
  console.log(`\n===== ${system}, ${machine.name}: ${job.conclusion} =====`);
  if (output === null) {
    const failedStep = job.steps.find(({ conclusion }) => conclusion === "failure")?.name;
    console.log(`The specs didn't start: ${failedStep || job.conclusion}.\n${digest(log, 60)}`);
  } else {
    console.log(digest(output));
  }
  console.log(`Files: ${path.relative(process.cwd(), folder) || folder}\n`);
  return passed;
}

async function main(argv) {
  const { systems, on, args } = parseArguments(argv);
  const { nameWithOwner: repo, viewerPermission } = JSON.parse(await gh("repo", "view", "--json", "nameWithOwner,viewerPermission"));
  if (!["ADMIN", "MAINTAIN", "WRITE"].includes(viewerPermission)) {
    throw new Error(`This needs write access to ${repo}. Run the specs here: npx playwright test e2e/<spec>.spec.js`);
  }
  const account = { repo, token: (await gh("auth", "token")).trim() };
  const machines = await Promise.all(systems.map((system) => pickMachine(system, on, account)));
  const id = requestId();
  const remote = machines.some(({ here }) => !here);
  const sha = remote ? send(id) : undefined;

  const started = [];
  const children = [];
  const stop = async () => {
    for (const child of children) child.kill();
    await Promise.allSettled(started.map((runId) => ghOnce("run", "cancel", String(runId), "--repo", repo)));
    if (remote) deleteRefs([id]);
  };
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => void stop().finally(() => process.exit(130)));
  }
  let results;
  try {
    results = await Promise.all(systems.map((system, i) => (machines[i].here
      ? runOnThisComputer({ system, args, why: machines[i].why, children })
      : request({ system, machine: machines[i], args, id, sha, account, started, children }))));
  } catch (error) {
    await stop();
    throw error;
  }
  if (remote) deleteRefs([id]);
  return results.every(Boolean) ? 0 : 1;
}

function send(id) {
  sweep();
  const { sha, uncommitted, untracked } = snapshot(git);
  if (untracked.length) console.log(`Not sent, as git doesn't track them (git add them first):\n  ${untracked.slice(0, 10).join("\n  ")}${untracked.length > 10 ? `\n  and ${untracked.length - 10} more` : ""}`);
  git(["push", "--quiet", "origin", `${sha}:refs/e2e/${id}`]);
  console.log(`Sent ${sha.slice(0, 8)}${uncommitted ? ", with the uncommitted changes" : ""}. The repository is public: anyone with its address can read it, also afterwards.`);
  return sha;
}

const argv = process.argv.slice(2);
if (argv[0] === "--on-this-runner") {
  process.exitCode = runHere();
} else if (!argv.length || argv.includes("--help")) {
  console.log(USAGE);
  process.exitCode = argv.length ? 0 : 1;
} else {
  try {
    process.exitCode = await main(argv);
  } catch (error) {
    console.error(error.stderr?.toString().trim() || error.message);
    process.exitCode = 1;
  }
}
