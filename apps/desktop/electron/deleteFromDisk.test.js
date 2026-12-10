const test = require("node:test");
const assert = require("node:assert/strict");

const { deleteFromDisk, isTrashUnsupportedError } = require("./deleteFromDisk");

// A sidecar whose photos are at /p/<id>.jpg, in the states given; `pairs`:
// { jpgId: rawId } merged RAWs at /p/<rawId>.dng.
function sidecar(states, pairs = {}, prefix = "/p") {
  const deletedAsked = [];
  return {
    deletedAsked,
    async rawPairFiles(ids) {
      return ids.filter((id) => pairs[id]).map((id) => ({ asset_id: id, raw_asset_id: pairs[id], raw_path: `${prefix}/${pairs[id]}.dng` }));
    },
    async checkSources({ assetIds }) {
      return Object.fromEntries(assetIds.filter((id) => states[id]).map((id) => [id, {
        image_path: `${prefix}/${id}${Object.values(pairs).includes(id) ? ".dng" : ".jpg"}`,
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
  assert.deepEqual(result.trashUnsupported, []);
});

test("a photo whose file the Trash refused keeps its record and reports trashUnsupported when volume lacks Trash", async () => {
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
  assert.deepEqual(result.trashUnsupported, ["b"]);
  assert.deepEqual(result.trashUnsupportedPaths, ["/p/b.jpg"]);
});

test("permission denied or read-only directory is NOT offered as trashUnsupported", async () => {
  const commands = sidecar({ perm: "present", ro: "present" }, {}, "/Volumes/nas");
  const permErr = Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
  const result = await deleteFromDisk({
    commands,
    assetIds: ["perm", "ro"],
    trashItem: async (file) => {
      if (file.includes("perm")) throw permErr;
      throw new Error("Failed to move item to trash");
    },
    exists: () => true,
    canUnlink: async (file) => !file.includes("ro"),
  });
  assert.deepEqual(commands.deletedAsked, []);
  assert.equal(result.failed.length, 2);
  assert.deepEqual(result.trashUnsupported, []);
  assert.deepEqual(result.trashUnsupportedPaths, []);
});

test("isTrashUnsupportedError recognizes English, Chinese, errno and SMB volume errors while excluding permission errors", () => {
  assert.equal(isTrashUnsupportedError(new Error("The volume doesn’t have a Trash"), "/p/a.jpg"), true);
  assert.equal(isTrashUnsupportedError(new Error("Failed to move item to trash"), "/p/a.jpg"), true);
  assert.equal(isTrashUnsupportedError(new Error("无法移到废纸篓，因为卷宗没有废纸篓"), "/p/a.jpg"), true);
  assert.equal(isTrashUnsupportedError(Object.assign(new Error("unsupported"), { code: "ENOSYS" }), "/p/a.jpg"), true);
  assert.equal(isTrashUnsupportedError(new Error("localized error"), "/Volumes/personal_folder/Photos/a.jpg"), true);
  assert.equal(isTrashUnsupportedError(new Error("localized error"), "\\\\nas\\photos\\a.jpg"), true);
  assert.equal(isTrashUnsupportedError(new Error("Permission denied"), "/Volumes/personal_folder/Photos/a.jpg"), false);
  assert.equal(isTrashUnsupportedError(Object.assign(new Error("read-only"), { code: "EROFS" }), "/Volumes/nas/a.jpg"), false);
});

test("permanent: true unlinks originals (including merged RAW+JPG pairs) and still guards offline drives and unlink failures", async () => {
  const commands = sidecar(
    { jpg: "present", raw: "present", offline1: "offline", locked: "present", gone: "missing" },
    { jpg: "raw" },
    "/Volumes/nas",
  );
  const unlinked = [];
  const result = await deleteFromDisk({
    commands,
    assetIds: ["jpg", "offline1", "locked", "gone"],
    permanent: true,
    trashItem: async () => assert.fail("trashItem must not be called in permanent mode"),
    exists: (file) => !file.includes("gone") && !file.includes("offline1"),
    unlinkFile: async (file) => {
      if (file.includes("locked")) throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
      unlinked.push(file);
    },
  });
  assert.deepEqual(unlinked, ["/Volumes/nas/jpg.jpg", "/Volumes/nas/raw.dng"]);
  assert.deepEqual(commands.deletedAsked, [["jpg", "gone"]]);
  assert.equal(result.trashed, 0);
  assert.equal(result.permanentlyDeleted, 2);
  assert.deepEqual(result.offline, ["offline1"]);
  assert.deepEqual(result.failed, [{ path: "/Volumes/nas/locked.jpg", error: "EACCES: permission denied" }]);
  assert.deepEqual(result.trashUnsupported, []);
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

test("when the sidecar can't say, trash falls back as before, while permanent refuses to drop records on unlink failure", async () => {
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

  const commands2 = sidecar({});
  commands2.checkSources = async () => { throw new Error("busy"); };
  const failedPermanent = await deleteFromDisk({
    commands: commands2,
    assetIds: ["a"],
    paths: ["/p/a.jpg"],
    permanent: true,
    exists: () => true,
    unlinkFile: async () => { throw new Error("unlink denied"); },
  });
  assert.deepEqual(commands2.deletedAsked, []);
  assert.equal(failedPermanent.failed.length, 1);
});

test("nothing asked, nothing done", async () => {
  const commands = sidecar({});
  assert.deepEqual(await deleteFromDisk({ commands, assetIds: [], trashItem: async () => assert.fail() }), {
    deleted: [],
    trashed: 0,
    permanentlyDeleted: 0,
    failed: [],
    offline: [],
    trashUnsupported: [],
    trashUnsupportedPaths: [],
  });
  assert.deepEqual(commands.deletedAsked, []);
});
