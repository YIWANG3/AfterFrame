const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createRevealer, planReveal, firstPerFolder, groupByFolder } = require("./revealFiles");

const on = (files) => (file) => files.includes(file);

test("firstPerFolder: the first file of each folder, in order; Windows paths by their own separator", () => {
  assert.deepEqual(firstPerFolder(["/a/1.jpg", "/b/1.jpg", "/a/2.jpg", "/c/1.jpg", "/b/2.jpg"], "darwin"), ["/a/1.jpg", "/b/1.jpg", "/c/1.jpg"]);
  assert.deepEqual(firstPerFolder(["C:\\a\\1.jpg", "C:\\a\\2.jpg", "D:\\a\\1.jpg"], "win32"), ["C:\\a\\1.jpg", "D:\\a\\1.jpg"]);
});

test("groupByFolder: each folder's files in the order given, folders in the order first seen", () => {
  assert.deepEqual(groupByFolder(["C:\\a\\1.jpg", "D:\\b\\1.jpg", "C:\\a\\2.jpg"], "win32"), [
    { folder: "C:\\a", files: ["C:\\a\\1.jpg", "C:\\a\\2.jpg"] },
    { folder: "D:\\b", files: ["D:\\b\\1.jpg"] },
  ]);
  assert.deepEqual(groupByFolder(["/a/1.jpg", "/a/2.jpg"], "darwin"), [{ folder: "/a", files: ["/a/1.jpg", "/a/2.jpg"] }]);
});

test("planReveal: missing files and repeats are dropped; nothing left is null", () => {
  const exists = on(["/a/1.jpg", "/a/2.jpg"]);
  assert.equal(planReveal([], { platform: "darwin", selectsMany: true, exists }), null);
  assert.equal(planReveal(["/gone.jpg", "", null], { platform: "darwin", selectsMany: true, exists }), null);
  assert.deepEqual(planReveal(["/a/1.jpg", "/gone.jpg", "/a/1.jpg", "/a/2.jpg"], { platform: "darwin", selectsMany: true, exists }),
    { files: ["/a/1.jpg", "/a/2.jpg"], finder: ["/a/1.jpg", "/a/2.jpg"] });
});

test("planReveal: one file is showItemInFolder on macOS and Linux, and on Windows without the Explorer call", () => {
  for (const [platform, selectsMany] of [["darwin", true], ["darwin", false], ["linux", false], ["win32", false]]) {
    assert.deepEqual(planReveal(["/a/1.jpg"], { platform, selectsMany, exists: () => true }),
      { files: ["/a/1.jpg"], showItemInFolder: ["/a/1.jpg"] }, platform);
  }
});

// Windows 11's Explorer drops the selection the first time it opens a
// folder, showItemInFolder's too; the Explorer call checks and calls again.
test("planReveal: one file on Windows is the Explorer call too, its folder with it", () => {
  assert.deepEqual(planReveal(["C:\\a\\1.jpg"], { platform: "win32", selectsMany: true, exists: () => true }),
    { files: ["C:\\a\\1.jpg"], explorer: [{ folder: "C:\\a", files: ["C:\\a\\1.jpg"] }] });
  // A folder (Settings › Library's catalog, a disk folder): selected in its parent.
  assert.deepEqual(planReveal(["D:\\Photos\\main.afcatalog"], { platform: "win32", selectsMany: true, exists: () => true }),
    { files: ["D:\\Photos\\main.afcatalog"], explorer: [{ folder: "D:\\Photos", files: ["D:\\Photos\\main.afcatalog"] }] });
});

test("planReveal: several on Windows are one Explorer call per folder, with that folder's files", () => {
  const files = ["C:\\a\\1.jpg", "C:\\b\\1.jpg", "C:\\a\\2.jpg"];
  assert.deepEqual(planReveal(files, { platform: "win32", selectsMany: true, exists: () => true }), {
    files,
    explorer: [{ folder: "C:\\a", files: ["C:\\a\\1.jpg", "C:\\a\\2.jpg"] }, { folder: "C:\\b", files: ["C:\\b\\1.jpg"] }],
  });
});

test("planReveal: several that can't all be selected are one showItemInFolder per folder", () => {
  const files = ["C:\\a\\1.jpg", "C:\\a\\2.jpg", "C:\\b\\1.jpg"];
  assert.deepEqual(planReveal(files, { platform: "win32", selectsMany: false, exists: () => true }),
    { files, showItemInFolder: ["C:\\a\\1.jpg", "C:\\b\\1.jpg"] });
});

// The revealer with stand-ins for shell, the addon and the Explorer call.
// `explorer(groups)` answers what selectInExplorer would: the indices that
// failed, or a rejection.
function revealer({ platform = "darwin", addon, explorer, exists = () => true, log } = {}) {
  const calls = { shown: [], finder: [], explorer: [], loads: 0, log: [] };
  const reveal = createRevealer({
    platform, exists, log,
    shell: { showItemInFolder: (file) => calls.shown.push(file) },
    loadAddon: () => { calls.loads += 1; return addon ? addon(calls) : null; },
    selectInExplorer: explorer && (async (groups) => { calls.explorer.push(groups); return explorer(groups); }),
    appendFile: (file, text) => calls.log.push([file, JSON.parse(text)]),
  });
  return { calls, reveal };
}

test("macOS: several files go to Finder in one call; one file stays showItemInFolder", async () => {
  const { calls, reveal } = revealer({ addon: (c) => ({ reveal: ({ files }) => c.finder.push(files) }) });
  assert.equal(await reveal(["/a/1.jpg", "/b/1.jpg", "/a/2.jpg"]), true);
  assert.deepEqual(calls.finder, [["/a/1.jpg", "/b/1.jpg", "/a/2.jpg"]]);
  assert.deepEqual(calls.shown, []);
  assert.equal(await reveal(["/a/1.jpg"]), true);
  assert.deepEqual(calls.shown, ["/a/1.jpg"]);
  assert.equal(calls.finder.length, 1);
});

test("macOS: an addon without reveal (built before it), none, or one that throws: a file per folder", async () => {
  for (const addon of [() => ({ start() {} }), undefined, () => ({ reveal() { throw new Error("no"); } })]) {
    const { calls, reveal } = revealer({ addon });
    assert.equal(await reveal(["/a/1.jpg", "/b/1.jpg", "/a/2.jpg"]), true);
    assert.deepEqual(calls.shown, ["/a/1.jpg", "/b/1.jpg"]);
  }
});

const winFiles = ["C:\\a\\1.jpg", "C:\\b\\1.jpg", "C:\\a\\2.jpg"];
const winGroups = [{ folder: "C:\\a", files: ["C:\\a\\1.jpg", "C:\\a\\2.jpg"] }, { folder: "C:\\b", files: ["C:\\b\\1.jpg"] }];

test("Windows: several files are one Explorer call per folder, never the addon; one file is an Explorer call too", async () => {
  const { calls, reveal } = revealer({ platform: "win32", explorer: () => [], addon: (c) => ({ reveal: ({ files }) => c.finder.push(files) }) });
  assert.equal(await reveal(winFiles), true);
  assert.equal(calls.loads, 0);
  assert.deepEqual(calls.finder, []);
  assert.deepEqual(calls.explorer, [winGroups]);
  assert.deepEqual(calls.shown, []);
  assert.equal(await reveal(["C:\\a\\1.jpg"]), true);
  assert.deepEqual(calls.explorer[1], [{ folder: "C:\\a", files: ["C:\\a\\1.jpg"] }]);
  assert.deepEqual(calls.shown, []);
});

test("Windows: a folder Explorer refused shows its first file; the others stay as selected", async () => {
  const { calls, reveal } = revealer({ platform: "win32", explorer: () => [1] });
  assert.equal(await reveal(winFiles), true);
  assert.deepEqual(calls.shown, ["C:\\b\\1.jpg"]);
});

test("Windows: PowerShell failing, or no Explorer call at all: a file per folder", async () => {
  for (const explorer of [() => { throw new Error("powershell.exe exited 1"); }, undefined]) {
    const { calls, reveal } = revealer({ platform: "win32", explorer });
    assert.equal(await reveal(winFiles), true);
    assert.deepEqual(calls.shown, ["C:\\a\\1.jpg", "C:\\b\\1.jpg"]);
  }
});

// One photo falls back to what it was before the Explorer call: Electron's
// showItemInFolder on it.
test("Windows: one file whose Explorer call fails or is refused is showItemInFolder", async () => {
  const fails = [
    () => { throw new Error("spawn powershell.exe ENOENT"); },
    () => { throw new Error("powershell.exe timed out"); },
    () => [0],
    undefined,
  ];
  for (const explorer of fails) {
    const { calls, reveal } = revealer({ platform: "win32", explorer });
    assert.equal(await reveal(["C:\\a\\1.jpg"]), true);
    assert.deepEqual(calls.shown, ["C:\\a\\1.jpg"]);
    assert.equal(calls.explorer.length, explorer ? 1 : 0);
  }
});

test("nothing on disk: false, no window", async () => {
  for (const platform of ["darwin", "win32"]) {
    const { calls, reveal } = revealer({ platform, exists: () => false, explorer: () => [], addon: (c) => ({ reveal: ({ files }) => c.finder.push(files) }) });
    assert.equal(await reveal(["/a/1.jpg", "/a/2.jpg"]), false);
    assert.equal(await reveal([]), false);
    assert.deepEqual([calls.shown, calls.finder, calls.explorer], [[], [], []]);
  }
});

test("the e2e log records what was asked and what would be done, and opens nothing", async () => {
  const { calls, reveal } = revealer({ log: "/tmp/reveal.log", exists: on(["/a/1.jpg", "/a/2.jpg"]), addon: (c) => ({ reveal: ({ files }) => c.finder.push(files) }) });
  assert.equal(await reveal(["/a/1.jpg", "/a/2.jpg", "/gone.jpg"]), true);
  assert.equal(await reveal(["/gone.jpg"]), false);
  assert.deepEqual([calls.shown, calls.finder], [[], []]);
  assert.deepEqual(calls.log, [
    ["/tmp/reveal.log", { requested: ["/a/1.jpg", "/a/2.jpg", "/gone.jpg"], files: ["/a/1.jpg", "/a/2.jpg"], finder: ["/a/1.jpg", "/a/2.jpg"] }],
    ["/tmp/reveal.log", { requested: ["/gone.jpg"] }],
  ]);

  const win = revealer({ platform: "win32", log: "C:\\reveal.log", explorer: () => [] });
  assert.equal(await win.reveal(winFiles), true);
  assert.equal(await win.reveal(["C:\\a\\1.jpg"]), true);
  assert.deepEqual([win.calls.shown, win.calls.explorer], [[], []]);
  assert.deepEqual(win.calls.log, [
    ["C:\\reveal.log", { requested: winFiles, files: winFiles, explorer: winGroups }],
    ["C:\\reveal.log", { requested: ["C:\\a\\1.jpg"], files: ["C:\\a\\1.jpg"], explorer: [{ folder: "C:\\a", files: ["C:\\a\\1.jpg"] }] }],
  ]);
});

// The built addon (npm run build:native) has the Finder call. Calling it with
// files would open Finder windows, so only its refusal of none is run here;
// the e2e spec 145-reveal-several goes as far as the call.
test("the built file-drag addon has reveal, and refuses an empty list", (t) => {
  const built = path.join(__dirname, "..", "native", "bin", "file-drag.node");
  if (process.platform !== "darwin" || !fs.existsSync(built)) return t.skip("file-drag.node isn't built");
  const addon = require(built);
  assert.equal(typeof addon.reveal, "function", "rebuild the native helpers: npm run build:native");
  assert.throws(() => addon.reveal({ files: [] }), /No files to reveal/);
});
