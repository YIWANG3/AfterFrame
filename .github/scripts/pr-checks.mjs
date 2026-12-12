import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export function validTitle(title) {
  return /^[a-z][a-z0-9-]*(?:\([^()\s]+\))?!?: \S/.test(title);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { pull_request: pr } = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  if (!validTitle(pr.title)) {
    console.error("Use a pull request title like 'fix(import): resume after reconnecting' or 'docs: explain setup'.");
    process.exitCode = 1;
  }
}
