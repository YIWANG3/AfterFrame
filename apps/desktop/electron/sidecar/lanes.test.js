const assert = require("node:assert/strict");
const test = require("node:test");
const { BACKGROUND_COMMANDS, LANES, laneOf } = require("./lanes");

test("what browsing waits on is interactive; scans, whole-library stats and remote calls are background", () => {
  for (const command of ["browse-images", "asset-detail", "find-similar", "summary", "facet-values", "check-sources", "list-active-jobs", "set-asset-rating"]) {
    assert.equal(laneOf([command, "--x"]), "interactive", command);
  }
  for (const command of ["scan-new-media", "verify-assets", "list-folders", "changed-media", "refresh-assets", "annotate-asset", "annotation-test-connection"]) {
    assert.equal(laneOf([command, "--x"]), "background", command);
  }
  assert.equal(laneOf([]), "interactive");
});

test("the background lane gives a slow scan minutes, runs below normal priority and exits when idle", () => {
  assert.ok(LANES.background.timeoutMs >= 5 * 60_000);
  assert.equal(LANES.background.belowNormal, true);
  assert.ok(LANES.background.idleExitMs > 0);
  assert.equal(LANES.interactive.belowNormal, undefined);
  assert.ok(BACKGROUND_COMMANDS.size > 0);
});
