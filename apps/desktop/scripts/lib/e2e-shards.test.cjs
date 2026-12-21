const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { plan, otherShards } = require("./e2e-shards.cjs");
const seconds = require("./e2e-seconds.json");

test("each runner gets the same plan, with the longest files on different runners", () => {
  const estimates = { a: [5, 1], b: [5, 5], c: [9, 3], d: [1, 3] };
  const files = Object.keys(estimates);
  const mac = plan(files, 2, "mac", estimates);
  assert.deepEqual(mac, [
    { files: ["c", "d"], seconds: 10 },
    { files: ["a", "b"], seconds: 10 },
  ]);
  assert.deepEqual(plan(files.reverse(), 2, "mac", estimates), mac);
  assert.deepEqual(plan(files, 2, "win", estimates), [
    { files: ["b", "a"], seconds: 6 },
    { files: ["c", "d"], seconds: 6 },
  ]);
});

test("discover new files without timings, forget removed ones and match paths literally", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-shards [new] "));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, "nested"));
  fs.mkdirSync(path.join(dir, "not-a-file.spec.js"));
  for (const ignored of [".artifacts", "node_modules"]) {
    fs.mkdirSync(path.join(dir, ignored));
    fs.writeFileSync(path.join(dir, ignored, "ignored.spec.js"), "");
  }
  const files = ["a[1].spec.js", "a1.spec.js", "nested/a1.spec.js", "new.test.ts"];
  for (const file of files) fs.writeFileSync(path.join(dir, file), "");
  const shards = [1, 2].map((n) => otherShards(path.relative(process.cwd(), dir), "win:" + n + "/2"));
  for (const ignored of shards) assert.equal(ignored.length, 2);
  for (const file of files) {
    const owners = shards.filter((ignored) => !ignored.some((re) => re.test(path.join(dir, file))));
    assert.equal(owners.length, 1, file);
  }
});

test("both hosted matrices cover each file once in its original Playwright project", (t) => {
  const config = require.resolve("../../playwright.config.js");
  const original = process.env.AFTERFRAME_E2E_SHARD;
  t.after(() => {
    delete require.cache[config];
    if (original === undefined) delete process.env.AFTERFRAME_E2E_SHARD;
    else process.env.AFTERFRAME_E2E_SHARD = original;
  });

  function selection(shard) {
    process.env.AFTERFRAME_E2E_SHARD = shard;
    delete require.cache[config];
    const { testDir, projects } = require(config);
    const files = fs.readdirSync(testDir).filter((f) => f.endsWith(".spec.js"));
    const [electron, clipboard] = projects;
    assert.equal(clipboard.workers, 1);
    assert.deepEqual(electron.testIgnore, [...clipboard.testMatch, ...clipboard.testIgnore]);
    // These specs are at the root of testDir. The two kinds of filters in
    // the config are **/filename for clipboard ownership and exact paths
    // for shard exclusions. No file here lives under .artifacts.
    const matches = (file, pattern) => typeof pattern === "string"
      ? pattern === "**/" + path.basename(file) : pattern.test(file);
    return projects.flatMap((project) => files.filter((name) => {
      const file = path.join(testDir, name);
      return (!project.testMatch || project.testMatch.some((p) => matches(file, p)))
        && !project.testIgnore.some((p) => matches(file, p));
    }).map((name) => project.name + "/" + name));
  }

  const all = selection("mac:1/1").sort();
  assert.ok(all.includes("clipboard/05-catalog.spec.js"));
  assert.ok(all.includes("electron/01-launch.spec.js"));
  for (const [platform, total] of [["mac", 4], ["win", 3]]) {
    const covered = [];
    for (let n = 1; n <= total; n++) {
      covered.push(...selection(platform + ":" + n + "/" + total));
    }
    assert.deepEqual(covered.sort(), all);
  }
});

test("all recorded times are positive for both platforms", () => {
  for (const [file, durations] of Object.entries(seconds)) {
    assert.equal(durations.length, 2, file);
    assert.ok(durations.every((n) => Number.isFinite(n) && n > 0), file);
  }
});

test("local, nightly and mini runs keep all files, invalid coordinates fail loudly", () => {
  assert.deepEqual(otherShards(__dirname, undefined), []);
  assert.deepEqual(otherShards(__dirname, "mac:1/1"), []);
  for (const shard of ["", "mac:0/4", "2/4", "win:4/3", "win:1/0", "mac:1/4x", "mac:1/999"]) {
    assert.throws(() => otherShards(__dirname, shard), shard);
  }
});
