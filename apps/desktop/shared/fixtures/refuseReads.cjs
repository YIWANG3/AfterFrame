// Reads of `file` refused as Windows refuses them while another program has it locked: all of
// them until release(), or those `refused(n)` says, the first read being 1. Look at the file
// with fs.promises meanwhile. What waits to try again waits no time in the test `t`.
const fs = require("node:fs");

function refuseReads(t, file, { code = "EBUSY", refused = () => true } = {}) {
  const { readFileSync } = fs;
  const { setTimeout: later } = globalThis;
  const held = { reads: 0, on: true, release: () => { held.on = false; } };
  t.mock.method(globalThis, "setTimeout", (run, _ms, ...rest) => later(run, 0, ...rest));
  t.mock.method(fs, "readFileSync", (from, ...rest) => {
    if (from === file && held.on) {
      held.reads += 1;
      if (refused(held.reads)) throw Object.assign(new Error(`${code}: resource busy or locked, open '${file}'`), { code });
    }
    return readFileSync(from, ...rest);
  });
  return held;
}

module.exports = { refuseReads };
