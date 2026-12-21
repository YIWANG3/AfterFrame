const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { spawnSync } = require("node:child_process");

// What the temporary input files are called: afterframe-input-<pid>-<uuid>.
const PREFIX = "afterframe-input-";

/**
 * execFileSync(file, args, { input, timeout }), with one difference: the
 * child reads `input` from a temporary file, not from the socket execFileSync
 * writes it into.
 *
 * On macOS a child reading that socket now and then never sees the end of
 * its input once more than the socket's buffer has gone through (64 KiB as
 * Node 25 and libuv 1.52 set it; a sender with macOS's own 8 KiB lost it too). Node
 * writes every byte and shuts its end, the child reads every byte, and then it
 * sleeps in read() for good. The e2e helpers' restoreSeededMtimes hung so on
 * CI from 2026-12-05 (70 to 260 KB of rows). With no timeout the shard froze
 * until the job's 40-minute limit; since #622 it is "spawnSync python3
 * ETIMEDOUT" after 30 s. On an M3 Pro (2026-12-19), a child that reads 260 KB
 * this way hung in 26 of 450 calls, and in 0 of 450 with the same bytes from a
 * file. A sender written without Node hung the same way, so the socket is the
 * cause, not Node. A regular file has no such state to lose.
 *
 * Like execFileSync it returns the child's stdout, passes its stderr on to
 * ours, and throws spawnSync's error (ETIMEDOUT, ENOENT…) or "Command failed"
 * with the status and stderr on it.
 * @param {string} file
 * @param {string[]} args
 * @param {{ input?: string | Buffer, timeout?: number }} [options]
 * @returns {Buffer}
 */
function execFileSyncWithInputFile(file, args, { input = "", ...options } = {}) {
  const inputFile = path.join(os.tmpdir(), `${PREFIX}${process.pid}-${randomUUID()}`);
  fs.writeFileSync(inputFile, input, { flag: "wx" });
  let result;
  try {
    const fd = fs.openSync(inputFile, "r");
    try {
      result = spawnSync(file, args, { ...options, stdio: [fd, "pipe", "pipe"] });
    } finally {
      fs.closeSync(fd);
    }
  } finally {
    try { fs.rmSync(inputFile, { force: true }); } catch { /* a leftover in the temporary folder does no harm */ }
  }
  if (result.stderr?.length) process.stderr.write(result.stderr);
  if (result.error) throw Object.assign(result.error, result);
  if (result.status !== 0) {
    const stderr = result.stderr?.length ? `\n${result.stderr}` : "";
    throw Object.assign(new Error(`Command failed: ${[file, ...args].join(" ")}${stderr}`), result);
  }
  return result.stdout;
}

module.exports = { execFileSyncWithInputFile, PREFIX };
