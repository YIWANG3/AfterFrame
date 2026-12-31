import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { OUTPUT_STARTS, POOLS, chooseMachine, digest, isStale, parseArguments, requestId, snapshot, specsOutput, takeTurn, whenAllowed } from "./e2e-remote.mjs";

test("the arguments: a Mac unless told otherwise, and specs by any path", () => {
  assert.deepEqual(parseArguments(["227-cutout"]), { systems: ["mac"], on: "any", args: ["227-cutout"] });
  assert.deepEqual(parseArguments(["windows", "14-video", "--on", "ours", "-g", "a clip"]), { systems: ["windows"], on: "ours", args: ["14-video", "-g", "a clip"] });
  assert.deepEqual(parseArguments(["both", "apps/desktop/e2e/76-file-lifecycle.spec.js", "e2e/14-video.spec.js:20"]).args, ["76-file-lifecycle.spec.js", "14-video.spec.js:20"]);
  assert.throws(() => parseArguments(["mac"]), /Name the specs/);
  assert.throws(() => parseArguments(["-g", "a title"]), /Name the specs/);
  assert.throws(() => parseArguments(["14-video", "--on", "studio"]), /--on takes/);
});

test("the machine: a Mac's specs run here when the mini has a suite or is offline", () => {
  const pick = (state) => chooseMachine(POOLS.mac, { on: "any", online: true, busy: false, suite: false, canRunHere: true, ...state });
  assert.equal(pick().runner, "afterframe-mini");
  assert.equal(pick({ busy: true, suite: true }).here, true);
  assert.equal(pick({ suite: true }).here, true, "the suite waits for the mini");
  assert.equal(pick({ online: false }).here, true);
  // A few specs like these are on it: they take minutes, so stand in line.
  assert.equal(pick({ busy: true }).runner, "afterframe-mini");
  assert.ok(pick({ busy: true }).patience > 0);
  // Asked for by name, it is waited for.
  assert.equal(pick({ on: "ours", busy: true, suite: true }).runner, "afterframe-mini");
  assert.equal(pick({ on: "ours", busy: true, suite: true }).patience, undefined);
  assert.throws(() => pick({ on: "ours", online: false }), /offline/);
  assert.equal(pick({ on: "github" }).runner, "macos-15");
});

test("the machine, where the specs can't run here", () => {
  const pick = (system, state) => chooseMachine(POOLS[system], { on: "any", online: true, busy: false, ...state }).runner;
  assert.equal(pick("mac"), "afterframe-mini");
  assert.equal(pick("mac", { busy: true }), "afterframe-mini");
  assert.equal(pick("mac", { online: false }), "macos-15");
  assert.equal(pick("mac", { on: "github" }), "macos-15");
  assert.equal(pick("windows"), "afterframe-windows");
  assert.equal(pick("windows", { busy: true }), "windows-latest");
  assert.equal(pick("windows", { suite: true }), "windows-latest");
  assert.equal(pick("windows", { busy: true, on: "ours" }), "afterframe-windows");
  assert.throws(() => pick("mac", { on: "ours", online: false }), /offline/);
});

test("specs on this computer take turns", async () => {
  const port = await new Promise((resolve) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const free = server.address().port;
      server.close(() => resolve(free));
    });
  });
  const order = [];
  const giveBack = await takeTurn({ port });
  const second = takeTurn({ port, every: 5, onWait: () => order.push("waits") }).then((done) => {
    order.push("second");
    return done;
  });
  await assert.rejects(takeTurn({ port, every: 5, limit: 20 }), /Other specs/);
  order.push("first is done");
  await giveBack();
  await (await second)();
  assert.deepEqual(order, ["waits", "first is done", "second"]);
});

test("a call GitHub refuses for the hour's limit is made again, any other failure isn't", async () => {
  const refused = Object.assign(new Error("Command failed: gh api"), { stderr: "gh: API rate limit exceeded for user ID 1. (HTTP 403)" });
  let calls = 0;
  let waits = 0;
  const answer = await whenAllowed(async () => { if (++calls < 4) throw refused; return "run"; }, { every: 1, onWait: () => waits++ });
  assert.deepEqual([answer, calls, waits], ["run", 4, 1]);

  calls = 0;
  await assert.rejects(whenAllowed(async () => { calls++; throw refused; }, { every: 1, limit: 3 }), refused);
  assert.equal(calls, 4, "it gives up in the end");

  calls = 0;
  const forbidden = Object.assign(new Error("Command failed: gh api"), { stderr: "gh: Resource not accessible (HTTP 403)" });
  await assert.rejects(whenAllowed(async () => { calls++; throw forbidden; }, { every: 1 }), forbidden);
  assert.equal(calls, 1);
});

test("a request's name tells how old it is", () => {
  const now = Date.parse("2026-12-25T00:00:00Z");
  const id = requestId(now);
  assert.equal(isStale(id, now + 2 * 86_400_000), false);
  assert.equal(isStale(id, now + 4 * 86_400_000), true);
  assert.equal(isStale(`${id}-mac`, now + 4 * 86_400_000), true, "a result folder's name");
  assert.equal(isStale("something-else", now), false);
});

test("the snapshot has the uncommitted changes, and moves neither the branch nor the index", () => {
  const folder = mkdtempSync(path.join(tmpdir(), "e2e-snapshot-"));
  try {
    const git = (args, env = {}) => execFileSync("git", ["-c", "user.name=A", "-c", "user.email=a@example.com", ...args], { cwd: folder, encoding: "utf8", env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] }).trim();
    git(["init", "--quiet"]);
    mkdirSync(path.join(folder, "apps"));
    writeFileSync(path.join(folder, "apps", "kept.js"), "1\n");
    git(["add", "."]);
    git(["commit", "--quiet", "-m", "first"]);
    const head = git(["rev-parse", "HEAD"]);
    assert.deepEqual(snapshot(git), { sha: head, uncommitted: false, untracked: [] });

    writeFileSync(path.join(folder, "apps", "kept.js"), "2\n");
    writeFileSync(path.join(folder, "apps", "added.js"), "3\n");
    git(["add", "apps/added.js"]);
    writeFileSync(path.join(folder, "apps", "private.txt"), "4\n");
    const before = git(["status", "--porcelain"]);
    const { sha, uncommitted, untracked } = snapshot(git);
    assert.equal(uncommitted, true);
    assert.deepEqual(untracked, ["apps/private.txt"]);
    assert.equal(git(["show", `${sha}:apps/kept.js`]), "2");
    assert.equal(git(["show", `${sha}:apps/added.js`]), "3");
    assert.throws(() => git(["show", `${sha}:apps/private.txt`]));
    assert.equal(git(["rev-parse", `${sha}^`]), head);
    assert.equal(git(["rev-parse", "HEAD"]), head);
    assert.equal(git(["status", "--porcelain"]), before);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("the specs' output is read out of the job's log", () => {
  const at = "2026-12-25T01:02:03.1234567Z ";
  const log = [
    "\uFEFF" + at + "##[group]Run node apps/desktop/scripts/e2e-remote.mjs --on-this-runner",
    at + "##[endgroup]",
    at + OUTPUT_STARTS,
    at + "Running 2 tests using 1 worker",
    at + "  ✓  1 [electron] › e2e/14-video.spec.js:20:1 › plays (2.1s)",
    at + "  ok 2 [electron] > e2e\\14-video.spec.js:30:1 > stops (2.1s)",
    at + "  x  3 [electron] > e2e\\14-video.spec.js:40:1 > seeks (2.1s)",
    at + "  1 failed",
    at + "##[error]Process completed with exit code 1.",
    at + "Post job cleanup.",
  ].join("\r\n");
  const output = specsOutput(log);
  assert.match(output, /^Running 2 tests/);
  assert.match(output, /1 failed$/);
  assert.equal(digest(output), "Running 2 tests using 1 worker\n  x  3 [electron] > e2e\\14-video.spec.js:40:1 > seeks (2.1s)\n  1 failed");
  assert.equal(digest("a\nb\nc", 2), "… 1 lines before these\nb\nc");
  assert.equal(specsOutput(at + "npm error"), null);
  assert.equal(specsOutput(`${at}${OUTPUT_STARTS}\n${at}Error: \u001b[2mexpect(\u001b[22m\u001b[31mlocator\u001b[39m`), "Error: expect(locator");
});

test("where the specs try another machine first, Playwright doesn't start by itself", () => {
  const desktop = path.join(import.meta.dirname, "..", "..");
  const cli = createRequire(import.meta.url).resolve("@playwright/test/cli");
  const run = (args, env) => spawnSync(process.execPath, args, {
    cwd: desktop, encoding: "utf8", env: { ...process.env, AFTERFRAME_E2E_HERE: "", AFTERFRAME_E2E_REMOTE_FIRST: "1", ...env },
  });
  const nothing = ["test", "no-such-spec"];
  const refused = run([cli, ...nothing]);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr + refused.stdout, /npm run e2e:remote/);
  for (const env of [{ AFTERFRAME_E2E_HERE: "1" }, { AFTERFRAME_E2E_REMOTE_FIRST: "" }]) {
    const { stderr, stdout } = run([cli, ...nothing], env);
    assert.match(stderr + stdout, /No tests found/);
  }
  assert.equal(run(["-e", "require('./playwright.config.js')"]).status, 0, "reading the config is no start");
});
