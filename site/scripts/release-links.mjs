#!/usr/bin/env node
// Write the newest installers' own links into a copy of the download pages,
// so the buttons download the file even where the browser can't reach
// GitHub's API (mainland China) and download.js can't look it up. The pages in
// site/ link to the release page; deploy-pages.yml runs this on what it
// publishes, and mirror-release-cn.mjs starts that workflow for each release.
//
//   node site/scripts/release-links.mjs <folder with download.html and download-zh.html>

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { BUILDS, REPO, assetUrl, versionOf, versionText } from "../download.js";

const PAGES = ["download.html", "download-zh.html"];

// Each build's link in the newest release that has it: the Windows installer
// is on a release some minutes after the DMGs, and until then it's the one before.
export function newestLinks(releases) {
  const published = releases
    .filter((release) => !release.draft && !release.prerelease)
    .sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at));
  return Object.fromEntries(BUILDS.map((build) => {
    const url = published.map((release) => assetUrl(release, build)).find(Boolean);
    if (!url) throw new Error(`no published release has ${build}`);
    return [build, url];
  }));
}

export function writeLinks(html, links) {
  const swap = (pattern, value) => {
    if ([...html.matchAll(pattern)].length !== 1) throw new Error(`expected one ${pattern} in the page`);
    html = html.replace(pattern, (_, before) => before + value);
  };
  for (const build of BUILDS) swap(new RegExp(`(data-github="${build.replaceAll(".", "\\.")}" href=")[^"]+`, "g"), links[build]);
  // The main button as written is the first build's; download.js changes both together.
  swap(/(data-main="github" href=")[^"]+/g, links[BUILDS[0]]);
  swap(/(<span data-release-version>)[^<]+/g, versionText(versionOf(links[BUILDS[0]]), /<html lang="zh/.test(html)));
  return html;
}

async function main(folder) {
  if (!folder) throw new Error("usage: release-links.mjs <folder with the download pages>");
  const token = process.env.GITHUB_TOKEN;
  const response = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=30`, {
    headers: { Accept: "application/vnd.github+json", ...(token && { Authorization: `Bearer ${token}` }) },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  const links = newestLinks(await response.json());
  for (const page of PAGES) {
    const file = path.join(folder, page);
    fs.writeFileSync(file, writeLinks(fs.readFileSync(file, "utf8"), links));
  }
  for (const url of Object.values(links)) console.log(`release-links: ${url}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv[2]).catch((error) => {
    console.error(`release-links: ✗ ${error.message}`);
    process.exit(1);
  });
}
