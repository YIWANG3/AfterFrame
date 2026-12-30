const test = require("node:test");
const assert = require("node:assert/strict");

const { deleteFromDisk: deletePhotos, isTrashUnsupportedError } = require("./deleteFromDisk");

// A sidecar whose photos are at /p/<id>.jpg, in the states given; `pairs`:
// { jpgId: rawId } merged RAWs at /p/<rawId>.dng. `agreed`: the files each
// photo has now, as a question about them would have named them.
function sidecar(states, pairs = {}, prefix = "/p") {
  const raws = new Set(Object.values(pairs));
  const fileOf = (id) => `${prefix}/${id}${raws.has(id) ? ".dng" : ".jpg"}`;
  const ownOf = (id) => [id, pairs[id]].filter(Boolean);
  const commands = {
    deletedAsked: [],
    kept: new Set(), // no longer rejected
    async photoFiles(ids) {
      return Object.fromEntries(ids.filter((id) => states[id]).map((id) => [id, {
        files: ownOf(id).map((own) => ({ asset_id: own, path: fileOf(own), raw: own !== id })), rejected: !commands.kept.has(id),
      }]));
    },
    async checkSources({ assetIds }) {
      return Object.fromEntries(assetIds.filter((id) => states[id]).map((id) => [id, { image_path: fileOf(id), state: states[id] }]));
    },
    async deleteImageAssets(ids, { files }) {
      assert.deepEqual(files, commands.agreed(ids));
      commands.deletedAsked.push(ids);
      return { removed: ids.map((id) => ({ asset_id: id })), kept: [] };
    },
    agreed: (ids) => Object.fromEntries(ids.map((id) => [id, ownOf(id).map(fileOf)])),
  };
  return commands;
}
// Everything asked about, as it is now, unless the test says otherwise.
const deleteFromDisk = (options) => deletePhotos({ files: options.commands.agreed(options.assetIds), ...options });

test("a photo whose drive isn't connected keeps its file and its record; the others go to the Trash", async () => {
  const commands = sidecar({ here: "present", nas: "offline", slow: "unknown", gone: "missing" });
  const trashed = [];
  const result = await deleteFromDisk({
    commands,
    assetIds: ["here", "nas", "slow", "gone"],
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

// What went, in order, and what the answer says of the ones that didn't.
async function deleting(commands, options) {
  const gone = [];
  const result = await deleteFromDisk({
    commands, exists: () => true, onNetworkVolume: local, canUnlink: async () => true,
    trashItem: async (file) => { gone.push(file); }, unlinkFile: async (file) => { gone.push(file); }, ...options,
  });
  return { gone, changed: result.changed, offline: result.offline, failed: result.failed.length, records: commands.deletedAsked.flat() };
}

for (const permanent of [false, true]) {
  const how = permanent ? "for good" : "to the Trash";

  test(`nothing of a photo goes ${how} that has a file the question didn't name, or not one it named, one of its files moved, or left the library`, async () => {
    const commands = sidecar({ jpg: "present", raw: "present", moved: "present", more: "present", solo: "present" }, { jpg: "raw" });
    // `more` was a pair, and is shown as two photos since.
    const files = { jpg: ["/p/jpg.jpg"], moved: ["/old/moved.jpg"], more: ["/p/more.jpg", "/p/more.dng"], solo: ["/p/solo.jpg"], left: ["/p/left.jpg"] };
    assert.deepEqual(await deleting(commands, { assetIds: ["jpg", "moved", "more", "left", "unnamed", "solo"], files, permanent }),
      { gone: ["/p/solo.jpg"], changed: ["jpg", "moved", "more", "left", "unnamed"], offline: [], failed: 0, records: ["solo"] });
  });

  test(`a photo that changes while others go ${how} is left alone`, async () => {
    for (const change of ["is kept after all", "gets a RAW", "is moved", "is the RAW of another now", "left the library"]) {
      const commands = sidecar({ a: "present", b: "present", c: "present" });
      const { photoFiles } = commands;
      let done = false;
      commands.photoFiles = async (ids) => {
        const photos = await photoFiles(ids);
        if (!done || !photos.b) return photos;
        const [file] = photos.b.files;
        if (change === "is kept after all") photos.b.rejected = false;
        if (change === "gets a RAW") photos.b.files = [file, { asset_id: "raw", path: "/p/b.dng", raw: true }];
        if (change === "is moved") photos.b.files = [{ ...file, path: "/elsewhere/b.jpg" }];
        if (["is the RAW of another now", "left the library"].includes(change)) delete photos.b;
        return photos;
      };
      const gone = [];
      const remove = async (file) => { gone.push(file); done = true; };
      const answer = await deleting(commands, { assetIds: ["a", "b", "c"], only: "rejected", permanent, trashItem: remove, unlinkFile: remove });
      assert.deepEqual([gone, answer.changed, answer.records], [["/p/a.jpg", "/p/c.jpg"], ["b"], ["a", "c"]], change);
    }
  });

  test(`that a photo isn't rejected matters only where that is why it goes ${how}`, async () => {
    for (const only of [null, "rejected"]) {
      const commands = sidecar({ a: "present" });
      commands.kept.add("a");
      assert.deepEqual((await deleting(commands, { assetIds: ["a"], only, permanent })).gone, only ? [] : ["/p/a.jpg"]);
    }
  });

  test(`nothing goes ${how} once another library is open, and nothing leaves that one`, async () => {
    for (const lastly of ["photoFiles", "checkSources", "the file"]) {
      const commands = sidecar({ a: "present", b: "present" });
      let open = "A";
      const then = (call, when) => async (...args) => {
        const answer = await call(...args);
        if (when(...args)) open = "B";
        return answer;
      };
      if (lastly === "photoFiles") commands.photoFiles = then(commands.photoFiles, (ids) => ids.length === 1);
      if (lastly === "checkSources") commands.checkSources = then(commands.checkSources, () => true);
      const gone = [];
      const remove = async (file) => { gone.push(file); if (lastly === "the file") open = "B"; };
      const answer = await deleting(commands, { assetIds: ["a", "b"], permanent, isCurrent: () => open === "A", trashItem: remove, unlinkFile: remove });
      assert.deepEqual([gone, answer.changed.sort(), answer.offline, answer.records], [lastly === "the file" ? ["/p/a.jpg"] : [], ["a", "b"], [], []], lastly);
    }
  });
}

test("a record that was given another file while its own went to the Trash stays", async () => {
  const commands = sidecar({ a: "present", b: "present" });
  commands.deleteImageAssets = async (ids) => ({ removed: [{ asset_id: "a" }], kept: ids.filter((id) => id !== "a") });
  const result = await deleteFromDisk({ commands, assetIds: ["a", "b"], exists: () => true, trashItem: async () => {} });
  assert.deepEqual([result.deleted, result.changed], [[{ asset_id: "a" }], ["b"]]);
});

test("a JPG trashed before its RAW was refused leaves with the RAW alone once that is deleted for good", async () => {
  const commands = sidecar({ jpg: "missing", raw: "present" }, { jpg: "raw" }, "/Volumes/nas");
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

test("checks every file across the 500-id limit, including merged RAWs", async () => {
  const ids = Array.from({ length: 502 }, (_, n) => String(n));
  const commands = sidecar(Object.fromEntries([...ids, "raw"].map((id) => [id, "present"])), { 0: "raw" });
  const asked = [];
  commands.checkSources = async ({ assetIds }) => {
    asked.push(assetIds);
    return Object.fromEntries(assetIds.slice(0, 500).map((id) => [id, {
      image_path: id === "raw" ? "/p/raw.dng" : `/p/${id}.jpg`,
      state: id === "0" || id === "501" ? "present" : "offline",
    }]));
  };
  const trashed = [];
  const result = await deleteFromDisk({
    commands, assetIds: ids, exists: () => true, trashItem: async (file) => trashed.push(file),
  });
  assert.ok(asked.every((batch) => batch.length <= 500));
  assert.deepEqual(asked.flat().sort(), [...ids, "raw"].sort());
  assert.deepEqual(trashed, ["/p/501.jpg"]);
  assert.deepEqual(result.offline, ids.slice(0, 501));
  assert.deepEqual(commands.deletedAsked.flat(), ["501"]);
});

test("a failed source or RAW lookup never falls back to deleting the supplied paths or records", async () => {
  for (const lookup of ["checkSources", "photoFiles"]) {
    for (const permanent of [false, true]) {
      const commands = sidecar({ a: "present", b: "present" });
      commands[lookup] = async () => { throw new Error("busy"); };
      const touched = [];
      const result = await deleteFromDisk({
        commands, assetIds: ["a", "b", "a"],
        permanent, files: { a: ["/p/a.jpg"], b: ["/p/b.jpg"] },
        trashItem: async (file) => touched.push(file), unlinkFile: async (file) => touched.push(file),
        exists: () => true,
      });
      assert.deepEqual(touched, []);
      assert.deepEqual(commands.deletedAsked, []);
      assert.deepEqual(result.offline, ["a", "b"]);
      assert.equal(result.permanentlyDeleted, 0);
    }
  }
});

test("missing replies keep both halves of a pair and every unchecked record", async () => {
  const commands = sidecar({ jpg: "present", other: "present" }, { jpg: "raw" });
  const trashed = [];
  const result = await deleteFromDisk({
    commands, assetIds: ["no-row", "jpg", "other"], exists: () => true,
    trashItem: async (file) => trashed.push(file),
  });
  assert.deepEqual(trashed, ["/p/other.jpg"]);
  assert.deepEqual([result.offline, result.changed], [["jpg"], ["no-row"]]);
  assert.deepEqual(commands.deletedAsked, [["other"]]);
});

test("a drive lost after check-sources keeps the photo and its RAW, even after permanent confirmation", async () => {
  for (const permanent of [false, true]) {
    const commands = sidecar({ jpg: "present", raw: "present", solo: "present" }, { jpg: "raw" });
    const touched = [];
    const result = await deleteFromDisk({
      commands, assetIds: ["jpg", "solo"], permanent,
      files: { jpg: ["/p/jpg.jpg", "/p/raw.dng"], solo: ["/p/solo.jpg"] },
      exists: (file) => file === "/p/jpg.jpg",
      trashItem: async (file) => touched.push(file), unlinkFile: async (file) => touched.push(file),
    });
    assert.deepEqual(touched, []);
    assert.deepEqual(commands.deletedAsked, []);
    assert.deepEqual(result.offline, ["jpg", "solo"]);
  }
});

test("an unlink that loses the file after both checks keeps its record", async () => {
  const commands = sidecar({ a: "present" });
  const result = await deleteFromDisk({
    commands, assetIds: ["a"], permanent: true, files: { a: ["/p/a.jpg"] },
    exists: () => true,
    unlinkFile: async () => { throw Object.assign(new Error("gone"), { code: "ENOENT" }); },
  });
  assert.deepEqual(commands.deletedAsked, []);
  assert.equal(result.permanentlyDeleted, 0);
  assert.deepEqual(result.failed.map((entry) => entry.path), ["/p/a.jpg"]);
});

test("nothing asked, nothing done", async () => {
  const commands = sidecar({});
  assert.deepEqual(await deleteFromDisk({ commands, assetIds: [], trashItem: async () => assert.fail() }), {
    deleted: [],
    trashed: 0,
    permanentlyDeleted: 0,
    failed: [],
    offline: [],
    changed: [],
    trashUnsupported: [],
  });
  assert.deepEqual(commands.deletedAsked, []);
});
