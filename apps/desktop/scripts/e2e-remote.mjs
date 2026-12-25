// Runs Electron specs on another machine, so none of their windows opens on
// this one: `npm run e2e:remote -- 227-cutout`. USAGE (lib/e2e-remote.mjs) has
// the arguments, docs/developer-setup.md the rest.
//
// The checkout goes to GitHub as refs/e2e/<id>, which is no branch and is
// deleted at the end; .github/workflows/e2e-on-request.yml checks it out,
// builds it and runs the specs. GitHub hands our machines one job at a time,
// so these never share a desktop with a pull request's run.
//
// The exit code is the specs'. What they left (screenshots, traces, the whole
// output) is in e2e/.artifacts/remote/<id>/.
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { readOurs } from "../../../.github/scripts/route-e2e.mjs";
import { OUTPUT_STARTS, POOLS, USAGE, chooseMachine, digest, isStale, parseArguments, requestId, snapshot, specsOutput } from "./lib/e2e-remote.mjs";

const WORKFLOW = "e2e-on-request.yml";
const WORKFLOW_BRANCH = "main";
const POLL_MS = 5_000;
const LONGEST_WAIT_MS = 45 * 60_000; // for a machine

const desktop = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const remoteResults = path.join(desktop, "e2e", ".artifacts", "remote");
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

async function gh(...args) {
  return (await run("gh", args, { cwd: desktop, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 })).stdout;
}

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

async function pickMachine(pool, on, account) {
  if (on === "github") return chooseMachine(pool, { on });
  return chooseMachine(pool, { on, ...await readOurs(pool, { base: "https://api.github.com", ...account }) });
}

async function request({ system, on, args, id, sha, account, started }) {
  const pool = POOLS[system];
  const say = (text) => console.log(`[${system}] ${text}`);
  const machine = await pickMachine(pool, on, account);
  const name = `${id}-${system}`;
  await gh("workflow", "run", WORKFLOW, "--ref", WORKFLOW_BRANCH, "-f", `id=${name}`, "-f", `sha=${sha}`,
    "-f", `runner=${machine.runner}`, "-f", `args=${JSON.stringify([...machine.args, ...args])}`);
  const api = `repos/${account.repo}/actions`;
  let runId;
  for (let i = 0; !runId; i++) {
    if (i === 30) throw new Error("GitHub didn't start the run within a minute");
    await sleep(2_000);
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
    if (now === "waiting for the machine" && Date.now() - asked > LONGEST_WAIT_MS) {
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
  sweep();
  const id = requestId();
  const { sha, uncommitted, untracked } = snapshot(git);
  if (untracked.length) console.log(`Not sent, as git doesn't track them (git add them first):\n  ${untracked.slice(0, 10).join("\n  ")}${untracked.length > 10 ? `\n  and ${untracked.length - 10} more` : ""}`);
  git(["push", "--quiet", "origin", `${sha}:refs/e2e/${id}`]);
  console.log(`Sent ${sha.slice(0, 8)}${uncommitted ? ", with the uncommitted changes" : ""}. The repository is public: anyone with its address can read it, also afterwards.`);

  const started = [];
  const stop = async () => {
    await Promise.allSettled(started.map((runId) => gh("run", "cancel", String(runId), "--repo", repo)));
    deleteRefs([id]);
  };
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => void stop().finally(() => process.exit(130)));
  }
  let results;
  try {
    results = await Promise.all(systems.map((system) => request({ system, on, args, id, sha, account, started })));
  } catch (error) {
    await stop();
    throw error;
  }
  deleteRefs([id]);
  return results.every(Boolean) ? 0 : 1;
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
