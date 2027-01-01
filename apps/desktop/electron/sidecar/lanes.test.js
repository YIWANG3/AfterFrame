const assert = require("node:assert/strict");
const test = require("node:test");
const { BACKGROUND_COMMANDS, SOURCES_COMMANDS, LANES, laneOf, placeInLane } = require("./lanes");

test("what browsing waits on is interactive; the cards' check of their originals and the folder list have a lane of their own; scans, whole-library stats and remote calls are background", () => {
  for (const command of ["browse-images", "asset-detail", "find-similar", "summary", "facet-values", "list-active-jobs", "set-asset-rating", "photo-files", "delete-image-assets", "quick-register", "get-edit-recipe"]) {
    assert.equal(laneOf([command, "--x"]), "interactive", command);
  }
  assert.equal(laneOf(["check-sources", "--asset-ids", "[]"]), "sources");
  assert.equal(laneOf(["list-folders"]), "sources", "not behind the Missing view's check (B11)");
  for (const command of ["scan-new-media", "verify-assets", "remove-missing-assets", "changed-media", "refresh-assets", "gc-edit-assets", "annotate-asset", "annotation-test-connection"]) {
    assert.equal(laneOf([command, "--x"]), "background", command);
  }
  assert.equal(laneOf(["year-thumbnails"]), "thumbnails");
  assert.equal(laneOf(["discover-collections"]), "discover", "every photo's place, after every flag");
  for (const command of ["proof-profiles", "proof-import", "proof-table"]) assert.equal(laneOf([command, "--x"]), "proof", command);
  assert.equal(laneOf([]), "interactive");
});

test("the background lane gives a slow scan minutes, runs below normal priority and exits when idle", () => {
  assert.ok(LANES.background.timeoutMs >= 5 * 60_000);
  assert.equal(LANES.background.belowNormal, true);
  assert.ok(LANES.background.idleExitMs > 0);
  assert.equal(LANES.interactive.belowNormal, undefined);
  assert.ok(BACKGROUND_COMMANDS.size > 0);
});

test("the sources lane answers at normal priority within the interactive limit, and exits when idle", () => {
  assert.equal(LANES.sources.timeoutMs, LANES.interactive.timeoutMs);
  assert.equal(LANES.sources.belowNormal, undefined, "its answers are on the cards");
  assert.ok(LANES.sources.idleExitMs > 0);
  for (const command of SOURCES_COMMANDS) assert.equal(BACKGROUND_COMMANDS.has(command), false, command);
});

test("the search has a process of its own, which gives its memory back when idle", () => {
  assert.equal(laneOf(["find", "--text=sea"]), "search");
  assert.equal(LANES.search.belowNormal, undefined);
  assert.ok(LANES.search.idleExitMs >= 60_000);
});

test("a photo's details go before the reads that wait, never before a write or a command that isn't known", () => {
  const place = (verb, ...waiting) => placeInLane([verb], waiting.map((command) => [command]));
  assert.equal(place("asset-detail"), 0);
  assert.equal(place("asset-detail", "browse-images", "asset-detail", "find-similar"), 0);
  assert.equal(place("asset-detail", "browse-images", "set-asset-flag", "browse-images"), 2);
  assert.equal(place("asset-detail", "browse-images", "one-of-these-days"), 2);
  assert.equal(place("browse-images", "find-similar"), 1);
});
