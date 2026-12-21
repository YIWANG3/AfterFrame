// Schedule whole files, longest first. Each runner computes the same plan
// from this checkout, without downloading timings or waiting on another job.
const fs = require("node:fs");
const path = require("node:path");
const seconds = require("./e2e-seconds.json"); // [hosted Mac, Windows]

function plan(files, total, platform, estimates = seconds) {
  const column = platform === "mac" ? 0 : 1;
  const fallback = [12, 8][column]; // Median seconds for a new file.
  const duration = (file) => estimates[file]?.[column] ?? fallback;
  const shards = Array.from({ length: total }, () => ({ files: [], seconds: 0 }));
  // Break ties by name, independent of filesystem order and runner locale.
  const ordered = [...files].sort();
  for (const file of ordered.sort((a, b) => duration(b) - duration(a))) {
    const lightest = shards.reduce((a, b) => a.seconds <= b.seconds ? a : b);
    lightest.files.push(file);
    lightest.seconds += duration(file);
  }
  return shards;
}

// Match Playwright's default test extensions and skip generated output.
// Relative keys use the same separator as the checked-in timing table.
function specs(dir, prefix = "") {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = prefix + entry.name;
    if (entry.isDirectory() && !["node_modules", ".artifacts"].includes(entry.name)) {
      files.push(...specs(path.join(dir, entry.name), file + "/"));
    } else if (entry.isFile() && /\.(spec|test)\.[cm]?[jt]sx?$/i.test(entry.name)) {
      files.push(file);
    }
  }
  return files;
}

// Exclude the other runners' files from both Playwright projects.
function otherShards(dir, shard) {
  if (shard === undefined) return [];
  const match = /^(mac|win):([1-9]\d*)\/([1-9]\d*)$/.exec(shard);
  if (!match) throw new Error("Expected AFTERFRAME_E2E_SHARD like mac:2/4 or win:1/3");
  const [, platform, number, count] = match;
  const current = Number(number);
  const total = Number(count);
  if (current > total) throw new Error("Shard number exceeds shard count");
  if (total === 1) return []; // Mac mini: the whole suite with three workers.

  const files = specs(dir);
  if (total > files.length) throw new Error("More shards than test files");
  const shards = plan(files, total, platform);
  // Playwright applies testIgnore to absolute paths. Match literally, even
  // for a Windows checkout or a filename containing glob/regexp characters.
  return shards.filter((_, i) => i !== current - 1).flatMap((s) => s.files)
    .map((file) => new RegExp("^" + path.resolve(dir, file).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$"));
}

module.exports = { plan, otherShards };
