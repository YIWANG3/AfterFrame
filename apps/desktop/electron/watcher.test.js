const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { photosOfSidecar, register, importTargets, hasSubfolder, mountRootsOf } = require("./watcher");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fdDir = process.platform === "darwin" ? "/dev/fd" : process.platform === "linux" ? "/proc/self/fd" : null;
const openFds = () => fs.readdirSync(fdDir).length;

function setup(t, { changedMedia, verifyMedia, heldOriginals, watchedDirs, mountRoots, mountDebounceMs, mountPollMs, isDirAsync } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-watch-"));
  const watched = path.join(root, "Trips");
  const catalogPath = path.join(watched, "My.afcatalog");
  fs.mkdirSync(path.join(watched, "day 1"), { recursive: true });
  fs.mkdirSync(path.join(catalogPath, "previews"), { recursive: true });
  const sent = [];
  const present = [];
  const changed = [];
  const available = [];
  const channels = {
    "workspace:watched-import": sent,
    "workspace:watched-present": present,
    "workspace:catalog-changed": changed,
    "workspace:watched-dirs-available": available,
  };
  const handlers = {};
  const api = register({
    ipcMain: { handle: (name, fn) => { handlers[name] = fn; } },
    getMainWindow: () => ({ webContents: { isDestroyed: () => false, send: (channel, payload) => channels[channel].push(payload) } }),
    catalog: { path: () => catalogPath },
    readCatalogSettings: () => ({ integrations: { watchedDirs: watchedDirs ? watchedDirs(root, watched) : [watched] } }),
    updateCatalogSettings: async () => {},
    changedMedia,
    verifyMedia,
    heldOriginals,
    quietPeriodMs: 200,
    ...(mountRoots ? { mountRoots } : {}),
    ...(mountDebounceMs !== undefined ? { mountDebounceMs } : {}),
    ...(mountPollMs !== undefined ? { mountPollMs } : {}),
    ...(isDirAsync ? { isDirAsync } : {}),
  });
  t.after(() => {
    api.stop();
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { api, root, watched, catalogPath, sent, present, changed, available };
}

test("watching a folder holds a handle per folder, not per file (#130)", { skip: !fdDir }, async (t) => {
  const { api, watched } = setup(t);
  for (let i = 0; i < 2000; i += 1) fs.writeFileSync(path.join(watched, "day 1", `IMG_${i}.CR3`), "");
  const before = openFds();
  api.start();
  await sleep(300);
  const grew = openFds() - before;
  assert.ok(grew < 20, `watching 2,000 files opened ${grew} descriptors`);
});

test("new media is imported once writes go quiet; hidden, catalog and non-media files aren't", async (t) => {
  const { api, watched, catalogPath, sent } = setup(t);
  api.start();
  await sleep(300); // FSEvents takes a moment to start reporting
  fs.writeFileSync(path.join(watched, "day 1", "DSC_0001.NEF"), "raw");
  fs.mkdirSync(path.join(watched, ".Trashes"));
  fs.writeFileSync(path.join(watched, ".Trashes", "DSC_0002.NEF"), "raw");
  fs.writeFileSync(path.join(watched, "._DSC_0003.NEF"), "appledouble");
  fs.writeFileSync(path.join(catalogPath, "previews", "raw_1.jpg"), "preview");
  fs.writeFileSync(path.join(watched, "notes.txt"), "text");
  const deadline = Date.now() + 5000;
  while (!sent.length && Date.now() < deadline) await sleep(100);
  await sleep(400);
  assert.deepEqual(sent.flat().map((p) => fs.realpathSync(p)), [fs.realpathSync(path.join(watched, "day 1", "DSC_0001.NEF"))]);
});

async function waitFor(condition, ms = 5000) {
  const deadline = Date.now() + ms;
  while (!condition() && Date.now() < deadline) await sleep(100);
}

// The sidecar's changed-media over a catalog holding `known` (path -> asset id)
// as it is on disk.
function catalogHolding(known, checked = []) {
  return async (paths) => {
    checked.push(...paths);
    return {
      changed: paths.filter((p) => !known.has(p)),
      unchanged: paths.filter((p) => known.has(p)).length,
      present_asset_ids: paths.filter((p) => known.has(p)).map((p) => known.get(p)),
    };
  };
}

test("a photo AirDrop marked as sent isn't imported again", { skip: process.platform !== "darwin" }, async (t) => {
  const known = new Map();
  const checked = [];
  const { api, watched, sent, present } = setup(t, { changedMedia: catalogHolding(known, checked) });
  api.start();
  await sleep(300);
  const photo = path.join(watched, "day 1", "sent.jpg");
  fs.writeFileSync(photo, "jpeg");
  await waitFor(() => sent.length);
  assert.deepEqual(sent.flat(), [photo]);

  // Imported: the catalog now holds it as it is on disk.
  known.set(photo, "image_sent");
  sent.length = 0;
  checked.length = 0;
  execFileSync("xattr", ["-w", "com.apple.metadata:kMDItemUserSharedSentTransport", "com.apple.AirDrop", photo]);
  await waitFor(() => checked.length);
  await sleep(400);
  assert.deepEqual(checked, [photo]);
  assert.deepEqual(sent, []);
  assert.deepEqual(present, [["image_sent"]]);
});

// Put Back from the Trash: the file returns as the catalog holds it, which
// browsing never marked missing. Nothing to import, but a card that saw it
// gone has to hear that it's back.
test("a photo moved out and put back isn't imported; the renderer hears it's there", async (t) => {
  const known = new Map();
  const { api, root, watched, sent, present } = setup(t, { changedMedia: catalogHolding(known) });
  api.start();
  await sleep(300);
  const photo = path.join(watched, "day 1", "DSC_0005.jpg");
  fs.writeFileSync(photo, "jpeg");
  await waitFor(() => sent.length);
  known.set(photo, "image_back");
  sent.length = 0;
  await sleep(400);
  const trashed = path.join(root, "DSC_0005.jpg");
  fs.renameSync(photo, trashed);
  await sleep(100);
  fs.renameSync(trashed, photo);
  await waitFor(() => present.length);
  await sleep(400);
  assert.deepEqual(sent, []);
  assert.deepEqual(present.flat(), ["image_back"]);
});

test("a photo the editor is overwriting is left to that overwrite, others aren't", async (t) => {
  const taken = [];
  const { api, watched, sent } = setup(t, {
    heldOriginals: { isTakingIn: (file) => { taken.push(file); return path.basename(file) === "edited.jpg"; } },
  });
  api.start();
  await sleep(300);
  for (const name of ["edited.jpg", "new.jpg"]) fs.writeFileSync(path.join(watched, "day 1", name), "jpeg");
  await waitFor(() => sent.length);
  await sleep(400);
  assert.deepEqual(sent.flat(), [path.join(watched, "day 1", "new.jpg")]);
  assert.ok(taken.some((file) => path.basename(file) === "edited.jpg"));
});

test("an XMP sidecar written beside a photo is that photo's change", async (t) => {
  const { api, watched, sent } = setup(t);
  api.start();
  await sleep(300);
  const raw = path.join(watched, "day 1", "DSC_0006.NEF");
  fs.writeFileSync(raw, "raw");
  await waitFor(() => sent.length);
  sent.length = 0;
  await sleep(400);
  fs.writeFileSync(path.join(watched, "day 1", "DSC_0006.xmp"), "<x:xmpmeta/>"); // Lightroom re-rates the RAW
  await waitFor(() => sent.length);
  await sleep(400);
  assert.deepEqual(sent.flat().map((p) => fs.realpathSync(p)), [fs.realpathSync(raw)]);
});

test("a sidecar names its photo by stem (Adobe) or by full name (darktable); a lone one names nothing", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-sidecar-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const name of ["IMG_0001.CR2", "img_0001.JPG", "IMG_0001.xmp", "IMG_0002.NEF", "IMG_0002.NEF.xmp", "notes.xmp"]) {
    fs.writeFileSync(path.join(dir, name), name);
  }
  assert.deepEqual(photosOfSidecar(path.join(dir, "IMG_0001.xmp")).sort(), [path.join(dir, "IMG_0001.CR2"), path.join(dir, "img_0001.JPG")]);
  assert.deepEqual(photosOfSidecar(path.join(dir, "IMG_0002.NEF.xmp")), [path.join(dir, "IMG_0002.NEF")]);
  assert.deepEqual(photosOfSidecar(path.join(dir, "notes.xmp")), []);
});

test("files are imported when the catalog can't say whether they changed", async (t) => {
  const { api, watched, sent } = setup(t, {
    changedMedia: async () => { throw new Error("sidecar busy"); },
  });
  api.start();
  await sleep(300);
  const photo = path.join(watched, "day 1", "DSC_0004.NEF");
  fs.writeFileSync(photo, "raw");
  await waitFor(() => sent.length);
  assert.deepEqual(sent.flat().map((p) => fs.realpathSync(p)), [fs.realpathSync(photo)]);
});

test("many files go to the importer as their outermost folders", () => {
  const files = [
    ...Array.from({ length: 400 }, (_, i) => path.join("/Trips", "Tokyo", `${i}.CR3`)),
    ...Array.from({ length: 400 }, (_, i) => path.join("/Trips", "Tokyo", "day 2", `${i}.CR3`)),
    path.join("/Trips", "Tokyo 2", "1.CR3"),
  ];
  assert.deepEqual(importTargets(files), [path.join("/Trips", "Tokyo"), path.join("/Trips", "Tokyo 2")]);
  assert.deepEqual(importTargets(files.slice(0, 3)), files.slice(0, 3));
});

test("a dropped folder has subfolders when it holds a folder that isn't hidden", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "af-subfolders-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const flat = path.join(root, "flat");
  fs.mkdirSync(path.join(flat, ".thumbs"), { recursive: true });
  fs.writeFileSync(path.join(flat, "a.jpg"), "jpg");
  const nested = path.join(root, "nested");
  fs.mkdirSync(path.join(nested, "day1"), { recursive: true });
  assert.equal(await hasSubfolder(flat), false);
  assert.equal(await hasSubfolder(nested), true);
  assert.equal(await hasSubfolder(path.join(flat, "a.jpg")), false);
  assert.equal(await hasSubfolder(path.join(root, "missing")), false);
});

// What left a synced folder is checked (docs/collections-and-folders-design.md
// §5.6): the verify the watcher asks for, by paths or under a folder.
function verifyRecorder(calls, newlyMissing = 1, folded = 0) {
  return async (options) => {
    calls.push(options);
    return { newly_missing: newlyMissing, folded };
  };
}

// #504: the deleted photo's copy, imported first, was folded into its record:
// nothing is missing, but the copy left the grid.
test("a deleted photo whose copy took its place tells the window too", async (t) => {
  const calls = [];
  const { api, watched, changed } = setup(t, { verifyMedia: verifyRecorder(calls, 0, 1) });
  const photo = path.join(watched, "day 1", "moved.jpg");
  fs.writeFileSync(photo, "jpeg");
  await sleep(1000); // so FSEvents doesn't report the write once watching starts
  api.start();
  await sleep(300);
  fs.rmSync(photo);
  await waitFor(() => changed.length > 0);
  assert.equal(calls.length, 1);
  assert.deepEqual(changed, [{ scope: "assets", reason: "watcher" }]);
});

test("a photo deleted from a synced folder is checked, and the window told", async (t) => {
  const calls = [];
  const { api, watched, changed, sent } = setup(t, { verifyMedia: verifyRecorder(calls) });
  const photo = path.join(watched, "day 1", "gone.jpg");
  fs.writeFileSync(photo, "jpeg");
  await sleep(1000); // so FSEvents doesn't report the write once watching starts
  api.start();
  await sleep(300);
  fs.rmSync(photo);
  await waitFor(() => changed.length > 0);
  assert.deepEqual(calls.map((call) => (call.paths || []).map((p) => fs.realpathSync(path.dirname(p)) + path.sep + path.basename(p))), [[fs.realpathSync(path.join(watched, "day 1")) + path.sep + "gone.jpg"]]);
  assert.deepEqual(changed, [{ scope: "assets", reason: "watcher" }]);
  assert.deepEqual(sent, []);
});

test("a folder moved into a synced folder is imported whole; an empty new one isn't", async (t) => {
  const { api, root, watched, sent } = setup(t);
  const outside = path.join(root, "Shoot");
  fs.mkdirSync(path.join(outside, "Day 2"), { recursive: true });
  fs.writeFileSync(path.join(outside, "Day 2", "a.jpg"), "jpeg");
  api.start();
  await sleep(300);
  fs.mkdirSync(path.join(watched, "untitled folder"));
  fs.renameSync(outside, path.join(watched, "Shoot"));
  await waitFor(() => sent.length > 0);
  await sleep(400);
  const targets = sent.flat().map((p) => fs.realpathSync(p));
  // FSEvents (macOS) reports the folder alone, so it goes in whole; Linux's
  // recursive watch reports the files inside it as well. Either way the
  // photo comes in.
  const shoot = fs.realpathSync(path.join(watched, "Shoot"));
  assert.ok(targets.some((p) => p === shoot || p.startsWith(shoot + path.sep)), JSON.stringify(targets));
  assert.ok(!targets.some((p) => p.endsWith("untitled folder")), JSON.stringify(targets));
});

test("a folder moved out of a synced folder has its photos checked", async (t) => {
  const calls = [];
  const { api, root, watched, changed } = setup(t, { verifyMedia: verifyRecorder(calls) });
  const shoot = path.join(watched, "Shoot");
  fs.mkdirSync(shoot);
  fs.writeFileSync(path.join(shoot, "a.jpg"), "jpeg");
  api.start();
  await sleep(300);
  fs.renameSync(shoot, path.join(root, "Elsewhere"));
  await waitFor(() => changed.length > 0);
  const under = calls.filter((call) => call.under).map((call) => path.basename(call.under));
  assert.deepEqual(under, ["Shoot"]);
});

test("mountRootsOf picks removable/network mount parents only", () => {
  assert.deepEqual(mountRootsOf(["/Volumes/NAS/Exports", "/Users/me/Photos"], "darwin"), ["/Volumes"]);
  assert.deepEqual(mountRootsOf(["/Users/me/Photos"], "darwin"), []);
  assert.deepEqual(mountRootsOf(["/mnt/nas/Photos", "/run/media/alice/Card/DCIM"], "linux").sort(), ["/mnt", "/run/media/alice"]);
  assert.deepEqual(mountRootsOf(["D:\\Photos", "\\\\nas\\share\\Exports"], "win32"), []);
});

test("a watched folder whose volume mounts after start begins watching and notifies catch-up", async (t) => {
  let mountDir;
  let lateDir;
  const { api, sent, available } = setup(t, {
    watchedDirs: (root) => {
      mountDir = path.join(root, "Volumes");
      fs.mkdirSync(mountDir, { recursive: true });
      lateDir = path.join(mountDir, "NAS", "Exports");
      return [lateDir];
    },
    mountRoots: () => [mountDir],
    mountDebounceMs: 40,
    mountPollMs: 0,
  });
  api.start();
  await sleep(200);
  assert.deepEqual(available, []);

  // Volume mounts later: mount root watcher fires, attaches fs.watch, and notifies renderer.
  fs.mkdirSync(lateDir, { recursive: true });
  await waitFor(() => available.length > 0);
  assert.deepEqual(available, [[lateDir]]);

  // Live watch is now active on the late-mounted dir.
  await sleep(200);
  const photo = path.join(lateDir, "DSC_9001.jpg");
  fs.writeFileSync(photo, "jpeg");
  await waitFor(() => sent.length > 0);
  assert.deepEqual(sent.flat().map((p) => fs.realpathSync(p)), [fs.realpathSync(photo)]);
});

test("fallback poll catches an offline folder without a mount root, and disarms once online", async (t) => {
  let lateDir;
  let checks = 0;
  const { api, available } = setup(t, {
    watchedDirs: (root) => {
      lateDir = path.join(root, "OfflineDrive", "Exports");
      return [lateDir];
    },
    mountRoots: () => [],
    mountPollMs: 40,
    isDirAsync: async (p) => {
      checks += 1;
      try { return (await fs.promises.stat(p)).isDirectory(); } catch { return false; }
    },
  });
  api.start();
  await waitFor(() => checks >= 2);
  assert.deepEqual(available, []);

  fs.mkdirSync(lateDir, { recursive: true });
  await waitFor(() => available.length > 0);
  assert.deepEqual(available, [[lateDir]]);

  // Once every watched dir is online, the poll timer disarms (no idle checks).
  const afterOnline = checks;
  await sleep(160);
  assert.equal(checks, afterOnline);
});
