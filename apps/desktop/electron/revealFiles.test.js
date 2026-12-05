const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createRevealer, planReveal, firstPerFolder } = require("./revealFiles");

const on = (files) => (file) => files.includes(file);

test("firstPerFolder: the first file of each folder, in order; Windows paths by their own separator", () => {
  assert.deepEqual(firstPerFolder(["/a/1.jpg", "/b/1.jpg", "/a/2.jpg", "/c/1.jpg", "/b/2.jpg"], "darwin"), ["/a/1.jpg", "/b/1.jpg", "/c/1.jpg"]);
  assert.deepEqual(firstPerFolder(["C:\\a\\1.jpg", "C:\\a\\2.jpg", "D:\\a\\1.jpg"], "win32"), ["C:\\a\\1.jpg", "D:\\a\\1.jpg"]);
});

test("planReveal: missing files and repeats are dropped; nothing left is null", () => {
  const exists = on(["/a/1.jpg", "/a/2.jpg"]);
  assert.equal(planReveal([], { platform: "darwin", selectsMany: true, exists }), null);
  assert.equal(planReveal(["/gone.jpg", "", null], { platform: "darwin", selectsMany: true, exists }), null);
  assert.deepEqual(planReveal(["/a/1.jpg", "/gone.jpg", "/a/1.jpg", "/a/2.jpg"], { platform: "darwin", selectsMany: true, exists }),
    { files: ["/a/1.jpg", "/a/2.jpg"], finder: ["/a/1.jpg", "/a/2.jpg"] });
});

test("planReveal: one file is showItemInFolder, whatever the platform", () => {
  for (const [platform, selectsMany] of [["darwin", true], ["darwin", false], ["win32", false]]) {
    assert.deepEqual(planReveal(["/a/1.jpg"], { platform, selectsMany, exists: () => true }),
      { files: ["/a/1.jpg"], showItemInFolder: ["/a/1.jpg"] }, platform);
  }
});

test("planReveal: several without the Finder call are one showItemInFolder per folder", () => {
  const files = ["C:\\a\\1.jpg", "C:\\a\\2.jpg", "C:\\b\\1.jpg"];
  assert.deepEqual(planReveal(files, { platform: "win32", selectsMany: false, exists: () => true }),
    { files, showItemInFolder: ["C:\\a\\1.jpg", "C:\\b\\1.jpg"] });
});

// The revealer with stand-ins for shell and the addon.
function revealer({ platform = "darwin", addon, exists = () => true, log } = {}) {
  const calls = { shown: [], finder: [], loads: 0, log: [] };
  const reveal = createRevealer({
    platform, exists, log,
    shell: { showItemInFolder: (file) => calls.shown.push(file) },
    loadAddon: () => { calls.loads += 1; return addon ? addon(calls) : null; },
    appendFile: (file, text) => calls.log.push([file, JSON.parse(text)]),
  });
  return { calls, reveal };
}

test("macOS: several files go to Finder in one call; one file stays showItemInFolder", () => {
  const { calls, reveal } = revealer({ addon: (c) => ({ reveal: ({ files }) => c.finder.push(files) }) });
  assert.equal(reveal(["/a/1.jpg", "/b/1.jpg", "/a/2.jpg"]), true);
  assert.deepEqual(calls.finder, [["/a/1.jpg", "/b/1.jpg", "/a/2.jpg"]]);
  assert.deepEqual(calls.shown, []);
  assert.equal(reveal(["/a/1.jpg"]), true);
  assert.deepEqual(calls.shown, ["/a/1.jpg"]);
  assert.equal(calls.finder.length, 1);
});

test("macOS: an addon without reveal (built before it), none, or one that throws: a file per folder", () => {
  for (const addon of [() => ({ start() {} }), undefined, () => ({ reveal() { throw new Error("no"); } })]) {
    const { calls, reveal } = revealer({ addon });
    assert.equal(reveal(["/a/1.jpg", "/b/1.jpg", "/a/2.jpg"]), true);
    assert.deepEqual(calls.shown, ["/a/1.jpg", "/b/1.jpg"]);
  }
});

test("Windows never loads the addon: a file per folder", () => {
  const { calls, reveal } = revealer({ platform: "win32", addon: (c) => ({ reveal: ({ files }) => c.finder.push(files) }) });
  assert.equal(reveal(["C:\\a\\1.jpg", "C:\\a\\2.jpg", "C:\\b\\1.jpg"]), true);
  assert.equal(calls.loads, 0);
  assert.deepEqual(calls.finder, []);
  assert.deepEqual(calls.shown, ["C:\\a\\1.jpg", "C:\\b\\1.jpg"]);
});

test("nothing on disk: false, no window", () => {
  const { calls, reveal } = revealer({ exists: () => false, addon: (c) => ({ reveal: ({ files }) => c.finder.push(files) }) });
  assert.equal(reveal(["/a/1.jpg", "/a/2.jpg"]), false);
  assert.equal(reveal([]), false);
  assert.deepEqual([calls.shown, calls.finder], [[], []]);
});

test("the e2e log records what was asked and what would be done, and opens nothing", () => {
  const { calls, reveal } = revealer({ log: "/tmp/reveal.log", exists: on(["/a/1.jpg", "/a/2.jpg"]), addon: (c) => ({ reveal: ({ files }) => c.finder.push(files) }) });
  assert.equal(reveal(["/a/1.jpg", "/a/2.jpg", "/gone.jpg"]), true);
  assert.equal(reveal(["/gone.jpg"]), false);
  assert.deepEqual([calls.shown, calls.finder], [[], []]);
  assert.deepEqual(calls.log, [
    ["/tmp/reveal.log", { requested: ["/a/1.jpg", "/a/2.jpg", "/gone.jpg"], files: ["/a/1.jpg", "/a/2.jpg"], finder: ["/a/1.jpg", "/a/2.jpg"] }],
    ["/tmp/reveal.log", { requested: ["/gone.jpg"] }],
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
