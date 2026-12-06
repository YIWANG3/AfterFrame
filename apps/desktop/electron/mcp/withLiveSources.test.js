const test = require("node:test");
const assert = require("node:assert/strict");

const { withLiveSources } = require("./tools/shared");

const row = (assetId, fields = {}) => ({ asset_id: assetId, image_path: `/Volumes/NAS/${assetId}.jpg`, exists_on_disk: true, source_changed: false, ...fields });
const answer = (assetId, state, fields = {}) => ({ image_path: `/Volumes/NAS/${assetId}.jpg`, state, source_changed: false, ...fields });

test("a page an agent reads says whether its originals are there now", async () => {
  const asked = [];
  const commands = {
    async checkSources({ assetIds }) {
      asked.push(assetIds);
      return {
        here: answer("here", "present", { source_changed: true }),
        gone: answer("gone", "missing"),
        unplugged: answer("unplugged", "offline"),
        slow: answer("slow", "unknown"),
        moved: { ...answer("moved", "missing"), image_path: "/old/moved.jpg" },
      };
    },
  };
  const rows = [row("here"), row("gone"), row("unplugged"), row("slow", { exists_on_disk: false }), row("moved"), row("unasked")];
  const shown = await withLiveSources(commands, rows);
  assert.deepEqual(asked, [["here", "gone", "unplugged", "slow", "moved", "unasked"]]);
  assert.deepEqual(shown.map((item) => [item.asset_id, item.exists_on_disk, item.source_changed]), [
    ["here", true, true],
    ["gone", false, false],
    ["unplugged", false, false],
    // No answer in time, or one about another file: the catalog's word stands.
    ["slow", false, false],
    ["moved", true, false],
    ["unasked", true, false],
  ]);
});

test("the catalog's word stands when the check fails, or there is nothing to check", async () => {
  const rows = [row("a")];
  assert.equal(await withLiveSources({ checkSources: async () => { throw new Error("busy"); } }, rows), rows);
  assert.equal(await withLiveSources({}, rows), rows);
  const empty = [];
  assert.equal(await withLiveSources({ checkSources: async () => assert.fail("asked about nothing") }, empty), empty);
});

test("a search for missing originals sweeps the library first; any other search doesn't", async () => {
  const { asksForMissing, sweepIfAskingForMissing } = require("./tools/shared");
  assert.equal(asksForMissing({ status: "missing" }), true);
  assert.equal(asksForMissing({ status: "all", filters: { missing: true } }), true);
  assert.equal(asksForMissing({ status: "all", filters: { missing: false } }), true, "present ones: the same flag");
  assert.equal(asksForMissing({ status: "all", filters: { any_of: [{ rating_min: 4 }, { missing: true }] } }), true);
  assert.equal(asksForMissing({ status: "all", filters: { rating_min: 4 }, base: { status: "all", filters: { missing: "true" } } }), true);
  assert.equal(asksForMissing({ status: "all", filters: { rating_min: 4 } }), false);
  assert.equal(asksForMissing({ status: "all" }), false);
  assert.equal(asksForMissing(undefined), false);

  const swept = [];
  const commands = { verifyAssets: async (options) => { swept.push(options); return { checked: 3 }; } };
  await sweepIfAskingForMissing(commands, { status: "all", filters: { missing: true } });
  await sweepIfAskingForMissing(commands, { status: "all", filters: { rating_min: 4 } });
  assert.deepEqual(swept, [{}]);
  // A sweep that fails leaves the stored flags to answer.
  await sweepIfAskingForMissing({ verifyAssets: async () => { throw new Error("timed out"); } }, { status: "missing" });
  await sweepIfAskingForMissing({}, { status: "missing" });
});
