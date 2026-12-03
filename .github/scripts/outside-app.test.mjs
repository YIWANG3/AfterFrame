import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { isOutsideApp, leavesAppAlone } from "./outside-app.mjs";

const SCRIPT = fileURLToPath(new URL("./outside-app.mjs", import.meta.url));

test("isOutsideApp: the listed folders and root files only", () => {
  for (const file of [
    "README.md", "README.zh-CN.md", "AGENTS.md", "CLAUDE.md", "CONTRIBUTING.md", "LICENSE",
    "docs/refto-research.md", "docs/review/2026-12-01-编辑管线梳理.md", "docs/prototypes/split-ui.html", "docs/assets/logo.png",
    "site/index.html", "site/download.js", "scripts/bench-editor/README.md", "scripts/windows/setup-dev.ps1",
  ]) assert.ok(isOutsideApp(file), file);
  for (const file of [
    "package.json", ".mcp.json", ".gitignore", "docs", "site", "docs-new/x.md", "sites/index.html", "tools/x.mjs", "new/x.md",
    "README.md/x", "other/docs/x.md", "apps/desktop/scripts/lib/cos.mjs", "apps/desktop/electron/mcp/skill/SKILL.md",
    "apps/desktop/features/README.md", "apps/desktop/web.html", "services/sidecar/pyproject.toml", "tests/test_formats.py",
    ".github/workflows/quality.yml", ".github/workflows/deploy-pages.yml", ".github/scripts/outside-app.mjs",
  ]) assert.ok(!isOutsideApp(file), file);
});

test("leavesAppAlone: one other file, or none at all, is a full run", () => {
  assert.equal(leavesAppAlone(["docs/a.md", "README.md", "site/index.html"]), true);
  assert.equal(leavesAppAlone(["docs/a.md", "apps/desktop/src/main.jsx"]), false);
  assert.equal(leavesAppAlone([]), false);
});

// A repository with a base commit and a change merged into it the way GitHub
// builds refs/pull/N/merge; the script's answer as the job reads it.
function answerFor(t, change, { merge = true, baseMoves = false } = {}) {
  const cwd = mkdtempSync(path.join(tmpdir(), "outside-app-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, stdio: "pipe" });
  const write = (file, text) => {
    mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    writeFileSync(path.join(cwd, file), text);
  };
  git("init", "-q", "-b", "main");
  write("docs/a.md", "a\n");
  write("src/code.js", "code\n".repeat(20));
  git("add", "-A");
  git("commit", "-qm", "base");
  git("checkout", "-qb", "feature");
  change({ write, cwd });
  git("add", "-A");
  git("commit", "-qm", "change", "--allow-empty");
  if (merge) {
    git("checkout", "-q", "main");
    if (baseMoves) {
      write("src/other.js", "landed meanwhile\n");
      git("add", "-A");
      git("commit", "-qm", "base moves");
    }
    git("merge", "-q", "--no-ff", "-m", "merge", "feature");
  }
  const output = path.join(cwd, "output");
  writeFileSync(output, "");
  const run = spawnSync(process.execPath, [SCRIPT], { cwd, encoding: "utf8", env: { ...process.env, GITHUB_OUTPUT: output } });
  assert.equal(run.status, 0, run.stderr);
  return readFileSync(output, "utf8").trim();
}

test("a change to the site and its pictures", (t) => {
  assert.equal(answerFor(t, ({ write }) => { write("site/index.html", "x\n"); write("docs/assets/en/a.txt", "y\n"); }), "outside_app=true");
  assert.equal(answerFor(t, ({ write }) => { write("site/index.html", "x\n"); write("apps/desktop/web.html", "y\n"); }), "outside_app=false");
});

test("a change to documentation", (t) => {
  assert.equal(answerFor(t, ({ write }) => { write("docs/a.md", "b\n"); write("docs/新.md", "c\n"); }), "outside_app=true");
});

test("what landed on the base meanwhile is not the pull request's", (t) => {
  assert.equal(answerFor(t, ({ write }) => write("docs/a.md", "b\n"), { baseMoves: true }), "outside_app=true");
});

test("documentation and one other file", (t) => {
  assert.equal(answerFor(t, ({ write }) => { write("docs/a.md", "b\n"); write("src/code.js", "x\n"); }), "outside_app=false");
});

test("deleting a document, and deleting code", (t) => {
  assert.equal(answerFor(t, ({ cwd }) => rmSync(path.join(cwd, "docs/a.md"))), "outside_app=true");
  assert.equal(answerFor(t, ({ cwd }) => rmSync(path.join(cwd, "src/code.js"))), "outside_app=false");
});

test("code moved into docs/ is a change to code", (t) => {
  assert.equal(answerFor(t, ({ cwd }) => renameSync(path.join(cwd, "src/code.js"), path.join(cwd, "docs/code.md"))), "outside_app=false");
});

test("an empty change, and a checkout that is not a merge", (t) => {
  assert.equal(answerFor(t, () => {}), "outside_app=false");
  assert.equal(answerFor(t, ({ write }) => write("docs/a.md", "b\n"), { merge: false }), "outside_app=false");
});
