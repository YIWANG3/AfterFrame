// What scripts/e2e-remote.mjs decides and reads, without the calls to git and
// GitHub around it.
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { stripVTControlCharacters } from "node:util";
import { MAC, WINDOWS } from "../../../../.github/scripts/route-e2e.mjs";

export const POOLS = { mac: MAC, windows: WINDOWS };

// The line the specs' output starts after, in the job's log.
export const OUTPUT_STARTS = "===== the specs' output =====";

export const USAGE = `Runs Electron specs on another machine and prints what they said.

  npm run e2e:remote -- [mac|windows|both] [--on ours|github] <spec> [playwright arguments]

  npm run e2e:remote -- 227-cutout 173-preview     on a Mac
  npm run e2e:remote -- windows 14-video           on Windows
  npm run e2e:remote -- both 76-file -g "Trash"    on each

The other machine gets this checkout as it is: its commits and the changes to
files git tracks. For a Mac that is the Mac mini. While it runs a whole suite
(25 minutes) or is offline, the specs run on this Mac instead, and their
windows open here. For Windows it is the PC, and GitHub's machine when the PC
is busy. Leave the choice to it: --on ours and --on github are for what fails
on that machine only. The whole suite is what a pull request runs.`;

export function parseArguments(argv) {
  const rest = [...argv];
  let systems = ["mac"];
  if (rest[0] === "both") systems = ["mac", "windows"];
  else if (POOLS[rest[0]]) systems = [rest[0]];
  if (rest[0] === "both" || POOLS[rest[0]]) rest.shift();
  let on = "any";
  const at = rest.indexOf("--on");
  if (at >= 0) {
    on = rest[at + 1];
    if (on !== "ours" && on !== "github") throw new Error("--on takes ours or github");
    rest.splice(at, 2);
  }
  // A path as one completes it on this machine is a pattern that matches
  // nothing on the other system: "e2e/14-video.spec.js", with Windows's "\".
  const args = rest.map((arg) => arg.replace(/^(?:\.\/)?(?:apps\/desktop\/)?e2e\/(?=\d)/, ""));
  if (!args.some((arg) => /^\d/.test(arg))) throw new Error("Name the specs to run, by number or file name");
  return { systems, on, args };
}

// How long to stand in line for our machine before the specs run here.
const PATIENCE_MS = 5 * 60_000;

// online / busy: our machine of this system. suite: a pull request's run is on
// it or waiting for it, so busy without one means specs like these, minutes
// long. canRunHere: this computer has the same system.
//
// A Mac's specs don't go to GitHub by themselves: of 67 Mac jobs sent there, 28
// never got a machine and a tenth of the others waited over 28 minutes
// (2026-12-22 to 24). It has Windows machines enough.
export function chooseMachine(pool, { on, online, busy, suite, canRunHere }) {
  const ours = { ours: true, runner: pool.label, name: pool.oursLong, args: pool.args.split(" ") };
  const github = { ours: false, runner: pool.hostedLabel, name: pool.hosted, args: ["--retries=1"] };
  const scarce = pool.hostedLimit !== Infinity;
  if (on === "github") return github;
  if (on === "any" && scarce && canRunHere) {
    if (!online) return { here: true, why: `${pool.oursLong} is offline` };
    if (suite) return { here: true, why: `${pool.oursLong} is busy with a whole suite` };
    return { ...ours, patience: PATIENCE_MS, why: busy ? "busy with a few specs, so this waits for its turn" : undefined };
  }
  if (!online) {
    if (on === "ours") throw new Error(`${pool.oursLong} is offline`);
    return { ...github, why: `${pool.oursLong} is offline` };
  }
  if (!busy && !suite) return ours;
  if (on === "ours" || scarce) return { ...ours, why: "busy, so this waits for its turn" };
  return { ...github, why: `${pool.oursLong} is busy` };
}

// The specs take the focus and the clipboard, so on this computer they take
// turns, whichever checkout they come from. A port is the lock: the system frees
// it however its holder ends. Resolves to what gives the turn back.
export async function takeTurn({ port = 42_099, limit = 45 * 60_000, every = 2_000, onWait } = {}) {
  for (const asked = Date.now(); ;) {
    const server = await new Promise((resolve, reject) => {
      const candidate = createServer((socket) => socket.destroy());
      candidate.once("error", (error) => (error.code === "EADDRINUSE" ? resolve(null) : reject(error)));
      candidate.listen({ port, host: "127.0.0.1", exclusive: true }, () => resolve(candidate));
    });
    if (server) return () => new Promise((resolve) => server.close(resolve));
    if (Date.now() - asked >= limit) throw new Error(`Other specs have been running on this computer for ${Math.round(limit / 60_000)} minutes (port ${port})`);
    onWait?.();
    onWait = undefined;
    await sleep(every);
  }
}

// GitHub answers 5,000 calls an hour to everything a person runs, together. One
// over that isn't carried out, so it can be made again, whatever it does. How
// many are left isn't asked: /rate_limit has said thousands while every call
// was refused.
export async function whenAllowed(call, { every = 60_000, limit = 65 * 60_000, onWait } = {}) {
  for (let waited = 0; ; waited += every) {
    try {
      return await call();
    } catch (error) {
      if (waited >= limit || !/rate limit/i.test(`${error.message}\n${error.stderr ?? ""}`)) throw error;
      if (!waited) onWait?.();
      await sleep(every);
    }
  }
}

// A request's name starts with when it was made, so what an interrupted one
// left can be told by its name.
export function requestId(now = Date.now()) {
  return `${now.toString(36)}-${Math.random().toString(36).slice(2, 6).padEnd(4, "0")}`;
}

export function isStale(id, now = Date.now()) {
  const made = /^[a-z0-9]{8}-[a-z0-9]{4}(?:-mac|-windows)?$/.test(id) ? parseInt(id.slice(0, 8), 36) : NaN;
  return now - made > 3 * 24 * 60 * 60 * 1000;
}

// The checkout as it is, as a commit: HEAD, or a commit on top of it with the
// changes to tracked files and what was added to the index. Made with a copy
// of the index, so neither the branch nor what is staged moves. Files git
// doesn't track are left out and listed: the repository is public.
export function snapshot(git) {
  const untracked = git(["ls-files", "--others", "--exclude-standard", "--full-name", "--", ":/apps", ":/services"]).split("\n").filter(Boolean);
  const head = git(["rev-parse", "HEAD"]);
  const folder = mkdtempSync(path.join(tmpdir(), "e2e-remote-"));
  try {
    const env = { GIT_INDEX_FILE: path.join(folder, "index") };
    copyFileSync(git(["rev-parse", "--path-format=absolute", "--git-path", "index"]), env.GIT_INDEX_FILE);
    git(["add", "--update", ":/"], env);
    const tree = git(["write-tree"], env);
    if (tree === git(["rev-parse", "HEAD^{tree}"])) return { sha: head, uncommitted: false, untracked };
    return { sha: git(["commit-tree", tree, "-p", head, "-m", "E2E on request: uncommitted changes"]), uncommitted: true, untracked };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

// The specs' part of a job's log, without GitHub's time before each line and
// the colours expect() puts in its errors.
export function specsOutput(log) {
  const lines = stripVTControlCharacters(log).replace(/^\uFEFF/, "").split(/\r?\n/).map((line) => line.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z ?/, ""));
  const start = lines.lastIndexOf(OUTPUT_STARTS);
  if (start < 0) return null;
  const end = lines.findIndex((line, i) => i > start && /^##\[(?:group|error)\]/.test(line));
  return lines.slice(start + 1, end < 0 ? undefined : end).join("\n").trim();
}

// What to print of it: all but the passing tests' own lines, and the end when
// that is still long.
export function digest(output, limit = 200) {
  const lines = output.split("\n").filter((line) => !/^\s*(?:✓|ok)\s+\d+ \[/.test(line));
  if (lines.length <= limit) return lines.join("\n").trim();
  return [`… ${lines.length - limit} lines before these`, ...lines.slice(-limit)].join("\n");
}
