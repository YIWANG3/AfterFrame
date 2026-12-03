import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { docsOnly, isDoc } from "./docs-only.mjs";

const SCRIPT = fileURLToPath(new URL("./docs-only.mjs", import.meta.url));

test("isDoc: the listed Markdown only", () => {
  for (const file of [
    "README.md", "README.zh-CN.md", "AGENTS.md", "CLAUDE.md", "CONTRIBUTING.md",
    "docs/refto-research.md", "docs/releases/v0.5.29.md", "docs/review/2026-12-01-编辑管线梳理.md",
  ]) assert.ok(isDoc(file), file);
  for (const file of [
    "LICENSE", "package.json", ".mcp.json", "docs", "docs/.md/x.js", "docs/prototypes/split-ui.html",
    "docs/prototypes/lut/raw_bases.py", "docs/assets/logo.png", "docs/assets/notes.md", "docs/notes.mdx", "docs/x.md.js",
    "site/index.html", "README.md/x", "other/docs/x.md", "apps/desktop/electron/mcp/skill/SKILL.md",
    "apps/desktop/features/README.md", "apps/desktop/frame-mockups/TRADEMARKS.md", ".github/workflows/quality.yml",
  ]) assert.ok(!isDoc(file), file);
});

test("docsOnly: one other file, or none at all, is a full run", () => {
  assert.equal(docsOnly(["docs/a.md", "README.md"]), true);
  assert.equal(docsOnly(["docs/a.md", "apps/desktop/src/main.jsx"]), false);
  assert.equal(docsOnly([]), false);
});

// A repository with a base commit and a change merged into it the way GitHub
// builds refs/pull/N/merge; the script's answer as the job reads it.
function answerFor(t, change, { merge = true, baseMoves = false } = {}) {
  const cwd = mkdtempSync(path.join(tmpdir(), "docs-only-"));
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

test("a change to documentation", (t) => {
  assert.equal(answerFor(t, ({ write }) => { write("docs/a.md", "b\n"); write("docs/新.md", "c\n"); }), "docs_only=true");
});

test("what landed on the base meanwhile is not the pull request's", (t) => {
  assert.equal(answerFor(t, ({ write }) => write("docs/a.md", "b\n"), { baseMoves: true }), "docs_only=true");
});

test("documentation and one other file", (t) => {
  assert.equal(answerFor(t, ({ write }) => { write("docs/a.md", "b\n"); write("src/code.js", "x\n"); }), "docs_only=false");
});

test("deleting a document, and deleting code", (t) => {
  assert.equal(answerFor(t, ({ cwd }) => rmSync(path.join(cwd, "docs/a.md"))), "docs_only=true");
  assert.equal(answerFor(t, ({ cwd }) => rmSync(path.join(cwd, "src/code.js"))), "docs_only=false");
});

test("code moved into docs/ is a change to code", (t) => {
  assert.equal(answerFor(t, ({ cwd }) => renameSync(path.join(cwd, "src/code.js"), path.join(cwd, "docs/code.md"))), "docs_only=false");
});

test("an empty change, and a checkout that is not a merge", (t) => {
  assert.equal(answerFor(t, () => {}), "docs_only=false");
  assert.equal(answerFor(t, ({ write }) => write("docs/a.md", "b\n"), { merge: false }), "docs_only=false");
});
