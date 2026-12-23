#!/usr/bin/env node
// Copy a published release's installers to the mainland-China download
// mirror (scripts/lib/cos.mjs). Run it once the GitHub release has all four:
// the three Mac DMGs from release.sh and the Windows installer from its
// workflow.
//
//   node scripts/mirror-release-cn.mjs v0.5.30              # download from GitHub, upload, check
//   node scripts/mirror-release-cn.mjs v0.5.30 --dir <path> # use files already on disk
//   node scripts/mirror-release-cn.mjs v0.5.30 --dry-run    # everything but the upload
//
// Every file is checked against the SHA-256 GitHub lists for it before it goes
// up, so the mirror serves the same bytes as the release. After the upload each
// one is fetched back anonymously and its size and MD5 compared. Then the site is
// deployed again, so its download pages link this release's files
// (site/scripts/release-links.mjs).
//
// Needs COS_SECRET_ID and COS_SECRET_KEY, in the environment or in the
// repository's .env: a CAM sub-user's key that can write this bucket only.

import crypto from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { MIRROR, authorization, installers, mirrorBase, mirrorHost } from "./lib/cos.mjs";

const REPO = "YIWANG3/AfterFrame";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function log(message) {
  console.log(`mirror-release-cn: ${message}`);
}

function fail(message) {
  console.error(`mirror-release-cn: ✗ ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  const args = { tag: null, dir: null, dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") args.dryRun = true;
    else if (arg === "--dir") args.dir = argv[++i];
    else if (!args.tag && /^v\d+\.\d+\.\d+$/.test(arg)) args.tag = arg;
    else fail(`unknown argument: ${arg}`);
  }
  if (!args.tag) fail("usage: mirror-release-cn.mjs v<version> [--dir <path>] [--dry-run]");
  return args;
}

function credentials() {
  const envFile = path.join(ROOT, ".env");
  if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
  const secretId = process.env.COS_SECRET_ID;
  const secretKey = process.env.COS_SECRET_KEY;
  if (!secretId || !secretKey) fail("set COS_SECRET_ID and COS_SECRET_KEY (environment or .env)");
  return { secretId, secretKey };
}

function releaseDigests(tag) {
  const json = execFileSync("gh", ["release", "view", tag, "--repo", REPO, "--json", "assets,isDraft"], {
    encoding: "utf8",
  });
  const release = JSON.parse(json);
  if (release.isDraft) fail(`${tag} is still a draft; mirror it once it is published`);
  return new Map(release.assets.map((asset) => [asset.name, asset.digest?.replace(/^sha256:/, "")]));
}

function hashFile(file, algorithm) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash(algorithm);
    fs.createReadStream(file)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", reject)
      .on("end", () => resolve(hash.digest("hex")));
  });
}

// Signs the Host header, which https.request and fetch both send by themselves.
function signedHeaders(keys, { method, key, headers = {} }) {
  return {
    ...headers,
    Authorization: authorization({ ...keys, method, pathname: `/${key}`, headers: { host: mirrorHost() } }),
  };
}

function put(keys, key, file, headers) {
  const size = fs.statSync(file).size;
  return new Promise((resolve, reject) => {
    const request = https.request({
      host: mirrorHost(),
      path: `/${key}`,
      method: "PUT",
      headers: signedHeaders(keys, { method: "PUT", key, headers: { ...headers, "Content-Length": size } }),
      timeout: 120_000,
    });
    let sent = 0;
    let shown = 0;
    const stream = fs.createReadStream(file);
    stream.on("data", (chunk) => {
      sent += chunk.length;
      const percent = Math.floor((sent / size) * 100);
      if (percent >= shown + 10) {
        shown = percent - (percent % 10);
        process.stdout.write(` ${shown}%`);
      }
    });
    request.on("response", (response) => {
      let body = "";
      response.on("data", (chunk) => (body += chunk));
      response.on("end", () => {
        process.stdout.write("\n");
        if (response.statusCode === 200) resolve();
        else reject(new Error(`PUT ${key}: HTTP ${response.statusCode} ${body.slice(0, 400)}`));
      });
    });
    request.on("timeout", () => request.destroy(new Error(`PUT ${key}: timed out`)));
    request.on("error", reject);
    stream.pipe(request);
  });
}

// Server-side copy, with the headers replaced (the latest/ copy gets its own).
async function copy(keys, fromKey, toKey, headers) {
  const response = await fetch(`${mirrorBase()}/${toKey}`, {
    method: "PUT",
    headers: signedHeaders(keys, {
      method: "PUT",
      key: toKey,
      headers: {
        ...headers,
        "x-cos-copy-source": `${mirrorHost()}/${fromKey}`,
        "x-cos-metadata-directive": "Replaced",
      },
    }),
  });
  const body = await response.text();
  if (response.status !== 200 || !body.includes("<CopyObjectResult>")) {
    throw new Error(`copy ${fromKey} → ${toKey}: HTTP ${response.status} ${body.slice(0, 400)}`);
  }
}

// What anyone gets: no credentials.
async function checkPublic(key, size, md5) {
  const response = await fetch(`${mirrorBase()}/${key}`, { method: "HEAD" });
  if (response.status !== 200) throw new Error(`${key}: anonymous HEAD answered ${response.status}`);
  const length = Number(response.headers.get("content-length"));
  const etag = (response.headers.get("etag") ?? "").replaceAll('"', "");
  if (length !== size) throw new Error(`${key}: ${length} bytes on the mirror, ${size} expected`);
  if (etag !== md5) throw new Error(`${key}: ETag ${etag}, MD5 ${md5} expected`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const version = args.tag.slice(1);
  const files = installers(version);
  const keys = args.dryRun ? null : credentials();

  const digests = releaseDigests(args.tag);
  const missing = files.filter((file) => !digests.has(file.name)).map((file) => file.name);
  if (missing.length) fail(`not on the GitHub release yet: ${missing.join(", ")}`);

  const dir = args.dir ?? fs.mkdtempSync(path.join(os.tmpdir(), `afterframe-${version}-`));
  for (const file of files) {
    file.path = path.join(dir, file.name);
    if (!fs.existsSync(file.path)) {
      log(`downloading ${file.name} from GitHub`);
      execFileSync("gh", ["release", "download", args.tag, "--repo", REPO, "--pattern", file.name, "--dir", dir], {
        stdio: "inherit",
      });
    }
    const sha256 = await hashFile(file.path, "sha256");
    if (sha256 !== digests.get(file.name)) fail(`${file.name}: SHA-256 ${sha256} is not the one GitHub lists`);
    file.size = fs.statSync(file.path).size;
    file.md5 = await hashFile(file.path, "md5");
    log(`✓ ${file.name} matches GitHub (${(file.size / 1048576).toFixed(1)} MB)`);
  }

  if (args.dryRun) {
    for (const file of files) log(`would upload ${file.versionedKey} and copy it to ${file.latestKey}`);
    return;
  }

  for (const file of files) {
    process.stdout.write(`mirror-release-cn: uploading ${file.versionedKey}`);
    await put(keys, file.versionedKey, file.path, {
      "Content-Type": file.contentType,
      "Cache-Control": "public, max-age=31536000, immutable",
    });
  }
  // Only once every versioned file is up, so latest/ never mixes two releases.
  for (const file of files) {
    log(`copying to ${file.latestKey}`);
    await copy(keys, file.versionedKey, file.latestKey, {
      "Content-Type": file.contentType,
      "Content-Disposition": `attachment; filename="${file.name}"`,
      "Cache-Control": "no-cache",
    });
  }

  for (const file of files) {
    await checkPublic(file.versionedKey, file.size, file.md5);
    await checkPublic(file.latestKey, file.size, file.md5);
    log(`✓ ${mirrorBase()}/${file.versionedKey}`);
  }
  log(`done: ${MIRROR.bucket} serves ${args.tag}, and latest/ points at it`);

  try {
    execFileSync("gh", ["workflow", "run", "deploy-pages.yml", "--repo", REPO, "--ref", "main"], { stdio: "pipe" });
    log("started the site's deploy, for the download pages' links");
  } catch (error) {
    log(`note: couldn't start the site's deploy (${String(error.stderr || error.message).trim()}); run it by hand: gh workflow run deploy-pages.yml --ref main`);
  }

  const notes = path.join(ROOT, "docs", "releases", `${args.tag}.md`);
  if (fs.existsSync(notes)) {
    const text = fs.readFileSync(notes, "utf8");
    const unlinked = files.filter((file) => !text.includes(`${mirrorBase()}/${file.versionedKey}`));
    if (unlinked.length) log(`note: ${path.relative(ROOT, notes)} doesn't link ${unlinked.map((f) => f.name).join(", ")} on the mirror`);
  }
}

main().catch((error) => fail(error.message));
