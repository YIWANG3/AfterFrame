// A failed copy must never unlink somebody else's file. Keep the identity of
// the file we opened exclusively, including if the stream or fsync fails.
const fs = require("node:fs");
const path = require("node:path");
const { requireSpace } = require("./diskSpace");

async function copyExclusive(source, target, { keepTimes = false, sync = false } = {}) {
  const stat = await fs.promises.stat(source);
  await requireSpace(path.dirname(target), stat.size);
  // A read-only file is hard to clean up on Windows. Apply that bit
  // to the completed copy, never to a file still being written.
  const out = await fs.promises.open(target, "wx", stat.mode | 0o200);
  let owned;
  try {
    try {
      owned = await out.stat({ bigint: true });
      await out.writeFile(fs.createReadStream(source, { highWaterMark: 1024 * 1024 }));
      if (keepTimes) await out.utimes(stat.atime, stat.mtime);
      if (sync) await out.sync();
      if (!(stat.mode & 0o200)) await out.chmod(Number(owned.mode) & 0o577);
      return await out.stat({ bigint: true });
    } finally {
      await out.close();
    }
  } catch (error) {
    const current = await fs.promises.lstat(target, { bigint: true }).catch(() => null);
    if (owned?.ino && current?.dev === owned.dev && current.ino === owned.ino) {
      await fs.promises.unlink(target).catch(() => {});
    }
    throw error;
  }
}

module.exports = { copyExclusive };
