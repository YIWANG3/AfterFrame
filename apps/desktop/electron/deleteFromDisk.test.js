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

// What shell.trashItem rejects with, measured on macOS 26 (en, zh-Hans) and
// read from Electron's platform_util_win.cc: never a `code`.
const NO_TRASH = (name) => new Error(`“${name}” couldn’t be moved to the trash because the volume “nas” doesn’t have one.`);
const NO_TRASH_ZH = (name) => new Error(`未能将“${name}”移到废纸篓，因为宗卷“nas”没有废纸篓。`);
const LOCKED = (name) => new Error(`“${name}” couldn’t be moved to the trash because you don’t have permission to access it.`);
const LOCKED_ZH = (name) => new Error(`未能将“${name}”移到废纸篓，因为你没有访问该诊断报告的许可。`);
const REFUSED = (name) => new Error(`“${name}” couldn’t be moved to the trash.`);
const REFUSED_ZH = (name) => new Error(`未能将“${name}”移到废纸篓。`);
const WIN_FAILED = () => new Error("Failed to perform delete operation");
const WIN_ABORTED = () => new Error("Operation was aborted");
const local = async () => false;
const network = async () => true;
const base = (file) => file.split("/").pop();

test("a photo whose file the Trash refused for want of one keeps its record and comes back with that file", async () => {
  const commands = sidecar({ a: "present", b: "present" });
  const result = await deleteFromDisk({
    commands,
    assetIds: ["a", "b"],
    trashItem: async (file) => { if (file === "/p/b.jpg") throw NO_TRASH("b.jpg"); },
    exists: () => true,
    canUnlink: async () => true,
    onNetworkVolume: local,
  });
  assert.deepEqual(commands.deletedAsked, [["a"]]);
  assert.equal(result.failed.length, 1);
  assert.equal(result.failed[0].path, "/p/b.jpg");
  assert.deepEqual(result.offline, []);
  assert.deepEqual(result.trashUnsupported, [{ assetId: "b", files: [{ path: "/p/b.jpg", raw: false }] }]);
});

test("a merged pair on a share without a Trash comes back with both its files, the RAW marked", async () => {
  const commands = sidecar({ jpg: "present", raw: "present" }, { jpg: "raw" }, "/Volumes/nas");
  const tried = [];
  const result = await deleteFromDisk({
    commands,
    assetIds: ["jpg"],
    trashItem: async (file) => { tried.push(file); throw NO_TRASH(base(file)); },
    exists: () => true,
    canUnlink: async () => true,
    onNetworkVolume: network,
  });
  // The RAW is offered to the Trash too, not skipped after the JPG.
  assert.deepEqual(tried, ["/Volumes/nas/jpg.jpg", "/Volumes/nas/raw.dng"]);
  assert.deepEqual(commands.deletedAsked, []);
  assert.deepEqual(result.trashUnsupported, [{
    assetId: "jpg",
    files: [{ path: "/Volumes/nas/jpg.jpg", raw: false }, { path: "/Volumes/nas/raw.dng", raw: true }],
  }]);
});

test("a pair whose RAW went to the Trash comes back with the JPG alone; one whose RAW failed otherwise isn't offered", async () => {
  const commands = sidecar({ jpg: "present", raw: "present", jpg2: "present", raw2: "present" }, { jpg: "raw", jpg2: "raw2" }, "/Volumes/nas");
  const trashed = [];
  const result = await deleteFromDisk({
    commands,
    assetIds: ["jpg", "jpg2"],
    trashItem: async (file) => {
      if (file.endsWith(".jpg")) throw NO_TRASH(base(file));
      if (file.includes("raw2")) throw LOCKED(base(file));
      trashed.push(file);
    },
    exists: () => true,
    canUnlink: async () => true,
    onNetworkVolume: network,
  });
  assert.deepEqual(trashed, ["/Volumes/nas/raw.dng"]);
  assert.deepEqual(result.trashUnsupported, [{ assetId: "jpg", files: [{ path: "/Volumes/nas/jpg.jpg", raw: false }] }]);
  assert.deepEqual(result.failed.map((entry) => entry.path), ["/Volumes/nas/jpg.jpg", "/Volumes/nas/jpg2.jpg", "/Volumes/nas/raw2.dng"]);
  assert.deepEqual(commands.deletedAsked, []);
});

test("a locked file, a damaged .Trashes or a folder that can't be written is a plain failure, never offered for permanent deletion", async () => {
  const commands = sidecar({ locked: "present", damaged: "present", ro: "present", winbusy: "present" });
  const result = await deleteFromDisk({
    commands,
    assetIds: ["locked", "damaged", "ro", "winbusy"],
    trashItem: async (file) => {
      if (file.includes("locked")) throw LOCKED(base(file));
      if (file.includes("damaged")) throw REFUSED(base(file));
      if (file.includes("winbusy")) throw WIN_FAILED();
      throw NO_TRASH(base(file));
    },
    exists: () => true,
    // A read-only volume says it has no Trash, and can't be written either.
    canUnlink: async (file) => !file.includes("ro"),
    onNetworkVolume: local,
  });
  assert.deepEqual(commands.deletedAsked, []);
  assert.equal(result.failed.length, 4);
  assert.deepEqual(result.trashUnsupported, []);
});

test("isTrashUnsupportedError: the system saying the volume has none, or a network share; never permission or a bare refusal", async () => {
  assert.equal(await isTrashUnsupportedError(NO_TRASH("a.jpg"), "/p/a.jpg", local), true);
  assert.equal(await isTrashUnsupportedError(NO_TRASH_ZH("a.jpg"), "/p/a.jpg", local), true);
  // A refusal that doesn't say why: only on a network share.
  assert.equal(await isTrashUnsupportedError(REFUSED("a.jpg"), "/p/a.jpg", local), false);
  assert.equal(await isTrashUnsupportedError(REFUSED_ZH("a.jpg"), "/Volumes/T7/a.jpg", local), false);
  assert.equal(await isTrashUnsupportedError(REFUSED("a.jpg"), "/Volumes/nas/a.jpg", network), true);
  // Before: any "couldn't be moved to the trash", 移到废纸篓 or "Failed to move
  // item to trash", or any refusal on /Volumes/* or another drive letter.
  assert.equal(await isTrashUnsupportedError(new Error("Failed to move item to trash"), "/p/a.jpg", local), false);
  assert.equal(await isTrashUnsupportedError(WIN_FAILED(), "D:\\Photos\\a.jpg", local), false);
  assert.equal(await isTrashUnsupportedError(WIN_ABORTED(), "\\\\nas\\photos\\a.jpg", network), true);
  // Permission, in the words macOS uses, or with a code: never.
  assert.equal(await isTrashUnsupportedError(LOCKED("a.jpg"), "/Volumes/nas/a.jpg", network), false);
  assert.equal(await isTrashUnsupportedError(LOCKED_ZH("a.jpg"), "/Volumes/nas/a.jpg", network), false);
  assert.equal(await isTrashUnsupportedError(Object.assign(new Error("read-only"), { code: "EROFS" }), "/Volumes/nas/a.jpg", network), false);
});

test("the mounts are looked at once per folder", async () => {
  const commands = sidecar({ a: "present", b: "present", c: "present" });
  const asked = [];
  const result = await deleteFromDisk({
    commands,
    assetIds: ["a", "b", "c"],
    trashItem: async (file) => { throw REFUSED(base(file)); },
    exists: () => true,
    canUnlink: async () => true,
    onNetworkVolume: async (file) => { asked.push(file); return true; },
  });
  assert.equal(asked.length, 1);
  assert.deepEqual(result.trashUnsupported.map((entry) => entry.assetId), ["a", "b", "c"]);
});

test("permanent: true unlinks exactly the files named, a pair's RAW with its JPG, and still guards offline drives and unlink failures", async () => {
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
    files: {
      jpg: ["/Volumes/nas/jpg.jpg", "/Volumes/nas/raw.dng"],
      offline1: ["/Volumes/nas/offline1.jpg"],
      locked: ["/Volumes/nas/locked.jpg"],
      gone: ["/Volumes/nas/gone.jpg"],
    },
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

test("permanent: true never unlinks a file the confirmation didn't name: a path not the photo's is ignored, an unnamed file of its keeps the photo", async () => {
  const commands = sidecar({ jpg: "present", raw: "present", solo: "present" }, { jpg: "raw" }, "/Volumes/nas");
  const unlinked = [];
  const result = await deleteFromDisk({
    commands,
    assetIds: ["jpg", "solo"],
    permanent: true,
    // The pair's RAW wasn't counted; solo's own file wasn't either, only a
    // path that isn't its.
    files: { jpg: ["/Volumes/nas/jpg.jpg"], solo: ["/Users/me/Documents/thesis.pdf"] },
    trashItem: async () => assert.fail(),
    exists: () => true,
    unlinkFile: async (file) => { unlinked.push(file); },
  });
  assert.deepEqual(unlinked, ["/Volumes/nas/jpg.jpg"]);
  assert.deepEqual(commands.deletedAsked, []);
  assert.deepEqual(result.failed.map((entry) => entry.path), ["/Volumes/nas/raw.dng", "/Volumes/nas/solo.jpg"]);
  assert.equal(result.permanentlyDeleted, 1);
});

test("a JPG trashed before its RAW was refused leaves with the RAW alone once that is deleted for good", async () => {
  const commands = sidecar({ jpg: "present", raw: "present" }, { jpg: "raw" }, "/Volumes/nas");
  const unlinked = [];
  const result = await deleteFromDisk({
    commands,
    assetIds: ["jpg"],
    permanent: true,
    files: { jpg: ["/Volumes/nas/raw.dng"] },
    trashItem: async () => assert.fail(),
    // The JPG is in the Trash already.
    exists: (file) => !file.endsWith(".jpg"),
    unlinkFile: async (file) => { unlinked.push(file); },
  });
  assert.deepEqual(unlinked, ["/Volumes/nas/raw.dng"]);
  assert.deepEqual(commands.deletedAsked, [["jpg"]]);
  assert.deepEqual(result.failed, []);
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

test("when the sidecar can't say, trash falls back as before, while permanent deletes nothing", async () => {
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
  const refused = await deleteFromDisk({
    commands: commands2,
    assetIds: ["a"],
    paths: ["/p/a.jpg"],
    permanent: true,
    files: { a: ["/p/a.jpg"] },
    exists: () => true,
    unlinkFile: async () => assert.fail("nothing is deleted for good unchecked"),
  });
  assert.deepEqual(commands2.deletedAsked, []);
  assert.deepEqual(refused.failed.map((entry) => entry.path), ["/p/a.jpg"]);
  assert.equal(refused.permanentlyDeleted, 0);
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
  });
  assert.deepEqual(commands.deletedAsked, []);
});
