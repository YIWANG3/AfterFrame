// Folders named after the app that made them (its process id), for files that are of use only
// while it runs: the copies of originals being overwritten (./heldOriginals.js), the recipes
// on their way to the sidecar (./editRecipes.js). What a crash left goes at the next start.

const fs = require("node:fs");
const path = require("node:path");

const removal = { recursive: true, force: true, maxRetries: 3 };

function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === "EPERM"; // running, and not ours to signal
  }
}

// The folders in `dir` of apps that are gone. Another instance's (dev beside the
// release) are its own.
async function removeLeftovers(dir, pid = process.pid) {
  const names = await fs.promises.readdir(dir).catch(() => []);
  for (const name of names) {
    if (!/^\d+$/.test(name) || (Number(name) !== pid && isRunning(Number(name)))) continue;
    await fs.promises.rm(path.join(dir, name), removal).catch(() => {});
  }
}

module.exports = { removeLeftovers, removal };
