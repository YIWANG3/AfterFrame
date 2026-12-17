// Probe the directory which will actually hold the new file (including a
// temporary copy). Don't walk up to another volume if a mount disappears.
const fs = require("node:fs");

const GB = 1_000_000_000;

// Keep in sync with media_workspace/disk_space.py.
function backgroundReserve(total) {
  // A small volume must be able to recover even if it is smaller than 2 GB.
  return Math.min(Math.ceil(total / 10), 8 * GB, Math.max(2 * GB, Math.ceil(total / 50)));
}

function spaceError(code, directory) {
  // An Electron rejection carries the message but loses the code.
  return Object.assign(new Error(`${code} (${directory})`), { code });
}

async function spaceBudget(directory, { background = false } = {}) {
  let stat;
  try {
    stat = await fs.promises.statfs(directory);
  } catch (err) {
    // Preserve real path and permission errors, including disconnected shares.
    if (["ENOENT", "ENOTDIR", "EACCES", "EPERM", "EROFS"].includes(err.code)) throw err;
    throw spaceError("AF_SPACE_UNKNOWN", directory);
  }
  // bavail excludes blocks reserved for the system.
  const total = stat.blocks * stat.bsize;
  const available = stat.bavail * stat.bsize;
  if (!Number.isFinite(available) || !Number.isFinite(total) || total <= 0 || stat.bsize <= 0) {
    throw spaceError("AF_SPACE_UNKNOWN", directory);
  }
  // An explicit export should still fit on a small removable drive. Allow
  // for filesystem overhead and keep the larger reserve for automatic writes.
  const reserve = background ? backgroundReserve(total) : Math.min(16 * 1024 ** 2, Math.ceil(total / 100));
  return { available, reserve };
}

async function requireSpace(directory, bytes = 0, options) {
  const { available, reserve } = await spaceBudget(directory, options);
  if (available < bytes + reserve) throw spaceError("ENOSPC", directory);
}

async function canCache(directory) {
  try {
    await requireSpace(directory, 0, { background: true });
    return true;
  } catch {
    return false;
  }
}

function isSpaceError(error) {
  return ["ENOSPC", "EDQUOT", "AF_SPACE_UNKNOWN"].includes(error?.code)
    || /\b(?:ENOSPC|EDQUOT)\b|no space left on device|disk quota exceeded|not enough space on the disk/i.test(error?.message);
}

module.exports = { backgroundReserve, spaceBudget, requireSpace, canCache, isSpaceError };
