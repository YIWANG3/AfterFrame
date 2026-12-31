const readline = require("node:readline");
const { expect } = require("@playwright/test");

// Each of the sidecar's answers: when it came (`at`), and when it was asked for (`since`).
function traceImport(app) {
  const asked = [];
  const trace = readline.createInterface({ input: app.process().stdout, crlfDelay: Infinity });
  trace.on("line", (line) => {
    const match = /\[sidecar:resident\] (\S+) (\S+) in (\d+)ms/.exec(line);
    const at = Date.now();
    if (match) asked.push({ at, since: at - Number(match[3]), command: match[2], done: match[1] === "done" });
  });
  return asked;
}

// Wait for a successful refresh after completion and count the requests
// for the same command that preceded it.
async function requestsDuringImport(asked, traceStart, command) {
  // The window can refresh before our next latest-job poll sees the end.
  // With one import and no queue, only useJobs asks for its result by ID
  // (get-job). Split the trace there, even if both lines arrived together.
  let finish;
  await expect.poll(() => {
    finish = asked.findIndex((entry, i) => i >= traceStart && entry.command === "get-job" && entry.done);
    if (finish < 0) return 0;
    return asked.slice(finish + 1).filter((entry) => entry.command === command && entry.done).length;
  }, { timeout: 10_000 }).toBeGreaterThanOrEqual(1);
  return asked.slice(traceStart, finish).filter((entry) => entry.command === command);
}

module.exports = { traceImport, requestsDuringImport };
