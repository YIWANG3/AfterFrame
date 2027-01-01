const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { largestPng, showIconOfNewVersion } = require("./dockIcon");

const APP_ICNS = path.join(__dirname, "..", "build", "icon.icns");

// The packaged Mac app on `version`, with the icon the build gives it. `set` is what the Dock got.
function withApp(t, { icns = APP_ICNS, packaged = true, empty = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-dock-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const resourcesPath = path.join(root, "Resources");
  const folder = path.join(root, "user-data", "afterframe");
  fs.mkdirSync(resourcesPath);
  if (icns) fs.copyFileSync(icns, path.join(resourcesPath, "icon.icns"));
  const made = { file: path.join(folder, "dock-icon.json"), folder, set: [], warned: [] };
  made.run = (version, options = {}) => showIconOfNewVersion({
    app: {
      isPackaged: packaged, getVersion: () => version, getPath: () => path.join(root, "user-data"),
      dock: { setIcon: (image) => made.set.push(image) },
    },
    nativeImage: { createFromBuffer: (png) => ({ png, isEmpty: () => empty }) },
    platform: "darwin", env: {}, resourcesPath,
    log: { warn: (...args) => made.warned.push(args.join(" ")) },
    ...options,
  });
  made.recorded = () => JSON.parse(fs.readFileSync(made.file, "utf-8"));
  return made;
}

test("the first run of a version sets its icon, and the next ones leave the Dock's", async (t) => {
  const made = withApp(t);
  // No record: an update from a version that kept none, or a new install.
  await made.run("0.6.4");
  assert.equal(made.set.length, 1);
  assert.deepEqual(made.recorded(), { version: "0.6.4" });
  await made.run("0.6.4");
  assert.equal(made.set.length, 1);

  await made.run("0.6.5");
  assert.equal(made.set.length, 2);
  await made.run("0.6.5");
  assert.equal(made.set.length, 2);
  // Back to the one before is another icon too.
  await made.run("0.6.4");
  assert.equal(made.set.length, 3);
  assert.deepEqual(made.warned, []);
});

test("the icon is the app's own, at its largest", async (t) => {
  const made = withApp(t);
  await made.run("0.6.4");
  const [{ png }] = made.set;
  assert.equal(png.subarray(1, 4).toString(), "PNG");
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1024, 1024]);
  assert.ok(fs.readFileSync(APP_ICNS).includes(png));
});

test("Windows, dev and e2e leave the Dock alone, and keep no record", async (t) => {
  for (const [packaged, options] of [
    [true, { platform: "win32" }],
    [true, { platform: "win32", env: { AFTERFRAME_DOCK_ICON: APP_ICNS } }],
    [false, {}],
    [true, { env: { AFTERFRAME_USER_DATA: "/tmp/e2e" } }],
  ]) {
    const made = withApp(t, { packaged });
    await made.run("0.6.4", options);
    assert.deepEqual([made.set, made.warned, fs.existsSync(made.file)], [[], [], false]);
  }
});

test("AFTERFRAME_DOCK_ICON turns it on for a spec", async (t) => {
  const made = withApp(t, { packaged: false, icns: null });
  await made.run("0.6.4", { env: { AFTERFRAME_USER_DATA: "/tmp/e2e", AFTERFRAME_DOCK_ICON: APP_ICNS } });
  assert.equal(made.set.length, 1);
});

test("a record that can't be read is as none, and is written again", async (t) => {
  for (const text of ["", '{"vers', "null", "[1]", '{"version":1}']) {
    const made = withApp(t);
    fs.mkdirSync(made.folder, { recursive: true });
    fs.writeFileSync(made.file, text);
    await made.run("0.6.4");
    assert.equal(made.set.length, 1);
    assert.deepEqual(made.recorded(), { version: "0.6.4" });
    assert.deepEqual(made.warned, []);
  }
  const made = withApp(t);
  await made.run("0.6.4");
  const { readFileSync } = fs;
  const reads = t.mock.method(fs, "readFileSync", (file, ...rest) => {
    if (file === made.file) throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
    return readFileSync(file, ...rest);
  });
  await made.run("0.6.5");
  assert.equal(made.set.length, 2);
  assert.deepEqual(made.warned, []);
  reads.mock.restore();
  assert.deepEqual(made.recorded(), { version: "0.6.5" });
});

test("a record that can't be written is said and no more, and the settings stay as they are", async (t) => {
  const made = withApp(t);
  const settings = path.join(made.folder, "settings.json");
  fs.mkdirSync(made.folder, { recursive: true });
  fs.writeFileSync(settings, '{"locale":  "en"}');
  const open = t.mock.method(fs.promises, "open", async () => { throw Object.assign(new Error("ENOSPC: no space left"), { code: "ENOSPC" }); });
  await made.run("0.6.4");
  assert.equal(made.set.length, 1);
  assert.equal(made.warned.length, 1);
  assert.match(made.warned[0], /ENOSPC/);
  assert.deepEqual(fs.readdirSync(made.folder), ["settings.json"]);

  // The next launch does it again, and once it is written no more.
  open.mock.restore();
  await made.run("0.6.4");
  await made.run("0.6.4");
  assert.equal(made.set.length, 2);
  assert.equal(fs.readFileSync(settings, "utf-8"), '{"locale":  "en"}');
});

test("an icon that is missing or has no picture is not set, nor recorded as set", async (t) => {
  const broken = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-icns-")), "broken.icns");
  t.after(() => fs.rmSync(path.dirname(broken), { recursive: true, force: true }));
  fs.writeFileSync(broken, Buffer.from("icns\0\0\0\x10ic10\0\0\0\0", "latin1"));
  for (const options of [{ icns: null }, { icns: broken }, { empty: true }]) {
    const made = withApp(t, options);
    await made.run("0.6.4");
    assert.deepEqual([made.set, made.warned.length, fs.existsSync(made.file)], [[], 1, false]);
  }
});

test("an empty file, half an entry's header or no PNG is no picture", () => {
  const icns = fs.readFileSync(APP_ICNS);
  for (const bytes of [Buffer.alloc(0), Buffer.from("icns"), icns.subarray(0, 12), Buffer.alloc(64)]) {
    assert.equal(largestPng(bytes), null);
  }
});
