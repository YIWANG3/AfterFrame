// Does this pull request leave the app alone? The `changes` job of quality.yml
// asks, and leaves the Mac and Windows jobs out when it does.
//
// Outside the app is the list below and nothing more: the documents, the site
// and the scripts run by hand, none of which a build, a packaged app or a Mac
// or Windows job needs to read. (Two unit tests read site/ download pages;
// `core` runs them on every pull request.) One other file in the change and
// the answer is no, and so it is when the list of files can't be had: a folder
// added tomorrow counts as the app's until it is listed. The site's try page
// is built from apps/desktop, so a change to it is a change to the app. Before
// adding a path, search the repository for what reads it.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const ROOT_FILES = new Set(["AGENTS.md", "CLAUDE.md", "CONTRIBUTING.md", "LICENSE", "README.md", "README.zh-CN.md"]);
const FOLDERS = ["docs/", "site/", "scripts/"];

export function isOutsideApp(file) {
  return ROOT_FILES.has(file) || FOLDERS.some((folder) => file.startsWith(folder));
}

export function leavesAppAlone(files) {
  return files.length > 0 && files.every(isOutsideApp);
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
    answer = leavesAppAlone(files);
    console.log(`${files.length} changed file(s):`);
    for (const file of files) console.log(`  ${isOutsideApp(file) ? "outside" : "app    "} ${file}`);
  } catch (error) {
    console.log(`::warning::No list of changed files, so everything runs: ${error.message.split("\n")[0]}`);
  }
  console.log(`outside_app=${answer}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `outside_app=${answer}\n`);
}
