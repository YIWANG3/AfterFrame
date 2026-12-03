// Does this pull request change documentation and nothing else? The `changes`
// job of quality.yml asks, and leaves the Mac and Windows jobs out when it does.
//
// Documentation is the list below and nothing more: text that no test, build
// or packaged app reads. One other file in the change and the answer is no,
// and so it is when the list of files can't be had. Markdown elsewhere is not
// on the list (the app installs electron/mcp/skill/SKILL.md, the feature and
// frame folders are packaged with theirs), nor is docs/assets, which the site
// publishes. Before adding a path, search the repository for what reads it.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const ROOT_DOCS = new Set(["AGENTS.md", "CLAUDE.md", "CONTRIBUTING.md", "README.md", "README.zh-CN.md"]);

export function isDoc(file) {
  return ROOT_DOCS.has(file) || (/^docs\/.+\.md$/.test(file) && !file.startsWith("docs/assets/"));
}

export function docsOnly(files) {
  return files.length > 0 && files.every(isDoc);
}

// On a pull request the runner has GitHub's merge of it into the base: the
// first parent is the base, so the difference is what merging would change.
// A rename counts as both of its paths (--no-renames): code moved into docs/
// is a change to code.
export function changedFiles(cwd = process.cwd()) {
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const [, ...parents] = git("rev-list", "--parents", "-n", "1", "HEAD").trim().split(" ");
  if (parents.length !== 2) throw new Error(`HEAD has ${parents.length} parent(s): not a pull request's merge`);
  return git("diff", "--name-only", "--no-renames", "-z", parents[0], "HEAD").split("\0").filter(Boolean);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let answer = false;
  try {
    const files = changedFiles();
    answer = docsOnly(files);
    console.log(`${files.length} changed file(s):`);
    for (const file of files) console.log(`  ${isDoc(file) ? "doc  " : "other"} ${file}`);
  } catch (error) {
    console.log(`::warning::No list of changed files, so everything runs: ${error.message.split("\n")[0]}`);
  }
  console.log(`docs_only=${answer}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `docs_only=${answer}\n`);
}
