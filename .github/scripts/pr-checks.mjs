import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { changedFiles } from "./outside-app.mjs";

export function validTitle(title) {
  return /^[a-z][a-z0-9-]*(?:\([^()\s]+\))?!?: \S/.test(title);
}

export function fixtureProblem(files, labels) {
  const count = files.filter((file) => file.startsWith("apps/desktop/e2e/fixtures/")).length;
  if (count <= 5 || labels.some(({ name }) => name === "fixture-update")) return null;
  return `${count} E2E fixture paths changed. Use prepareCatalog for a private copy, or apply the fixture-update label after reviewing an intentional update.`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { pull_request: pr } = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  if (!validTitle(pr.title)) {
    console.error("Use a pull request title like 'fix(import): resume after reconnecting' or 'docs: explain setup'.");
    process.exitCode = 1;
  }
  const problem = fixtureProblem(changedFiles(), pr.labels);
  if (problem) {
    console.error(problem);
    process.exitCode = 1;
  }
}
