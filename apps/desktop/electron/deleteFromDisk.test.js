const test = require("node:test");
const assert = require("node:assert/strict");

const { deleteFromDisk } = require("./deleteFromDisk");

// A sidecar whose photos are at /p/<id>.jpg, in the states given; `pairs`:
// { jpgId: rawId } merged RAWs at /p/<rawId>.dng.
function sidecar(states, pairs = {}) {
  const deletedAsked = [];
  return {
    deletedAsked,
    async rawPairFiles(ids) {
      return ids.filter((id) => pairs[id]).map((id) => ({ asset_id: id, raw_asset_id: pairs[id], raw_path: `/p/${pairs[id]}.dng` }));
    },
    async checkSources({ assetIds }) {
      return Object.fromEntries(assetIds.filter((id) => states[id]).map((id) => [id, {
        image_path: `/p/${id}${Object.values(pairs).includes(id) ? ".dng" : ".jpg"}`,
        state: states[id],
      }]));
    },
    async deleteImageAssets(ids) {
      deletedAsked.push(ids);
      return ids.map((id) => ({ asset_id: id }));
    },
  };
}

test("a photo whose drive isn't connected keeps its file and its record; the others go to the Trash", async () => {
  const commands = sidecar({ here: "present", nas: "offline", slow: "unknown", gone: "missing" });
  const trashed = [];
  const result = await deleteFromDisk({
    commands,
    assetIds: ["here", "nas", "slow", "gone"],
    paths: ["/p/here.jpg", "/p/nas.jpg", "/p/slow.jpg", "/p/gone.jpg"],
    trashItem: async (file) => { trashed.push(file); },
    exists: (file) => file !== "/p/gone.jpg" && file !== "/p/nas.jpg",
  });
  assert.deepEqual(trashed, ["/p/here.jpg"]);
  // A file already gone just leaves the catalog, as before.
  assert.deepEqual(commands.deletedAsked, [["here", "gone"]]);
  assert.deepEqual(result.offline, ["nas", "slow"]);
  assert.deepEqual(result.deleted.map((row) => row.asset_id), ["here", "gone"]);
  assert.equal(result.trashed, 1);
});

test("a photo whose file the Trash refused keeps its record", async () => {
  const commands = sidecar({ a: "present", b: "present" });
  const result = await deleteFromDisk({
    commands,
    assetIds: ["a", "b"],
    trashItem: async (file) => { if (file === "/p/b.jpg") throw new Error("no Trash on this share"); },
    exists: () => true,
  });
  assert.deepEqual(commands.deletedAsked, [["a"]]);
  assert.deepEqual(result.failed, [{ path: "/p/b.jpg", error: "no Trash on this share" }]);
  assert.deepEqual(result.offline, []);
});

test("a merged pair goes together, and stays together when its RAW's drive isn't connected", async () => {
  const commands = sidecar({ jpg: "present", raw: "present", jpg2: "present", raw2: "offline" }, { jpg: "raw", jpg2: "raw2" });
  const trashed = [];
  const result = await deleteFromDisk({
    commands,
    assetIds: ["jpg", "jpg2"],
    trashItem: async (file) => { trashed.push(file); },
    exists: () => true,
  });
  assert.deepEqual(trashed, ["/p/jpg.jpg", "/p/raw.dng"]);
  assert.deepEqual(commands.deletedAsked, [["jpg"]]);
  assert.deepEqual(result.offline, ["jpg2"]);
});

test("when the sidecar can't say, the paths sent are trashed and every photo goes, as before", async () => {
  const commands = sidecar({});
  commands.checkSources = async () => { throw new Error("busy"); };
  const trashed = [];
  const result = await deleteFromDisk({
    commands,
    assetIds: ["a", "b", "a"],
    paths: ["/p/a.jpg", "/p/b.jpg"],
    trashItem: async (file) => { trashed.push(file); },
    exists: () => true,
  });
  assert.deepEqual(trashed, ["/p/a.jpg", "/p/b.jpg"]);
  assert.deepEqual(commands.deletedAsked, [["a", "b"]]);
  assert.deepEqual(result.offline, []);
});

test("nothing asked, nothing done", async () => {
  const commands = sidecar({});
  assert.deepEqual(await deleteFromDisk({ commands, assetIds: [], trashItem: async () => assert.fail() }), { deleted: [], trashed: 0, failed: [], offline: [] });
  assert.deepEqual(commands.deletedAsked, []);
});
