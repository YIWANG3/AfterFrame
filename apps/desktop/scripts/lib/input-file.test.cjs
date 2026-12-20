const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const test = require("node:test");
const { execFileSyncWithInputFile, PREFIX } = require("./input-file.cjs");

const node = (script) => [process.execPath, ["-e", script]];
const leftovers = () => fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith(`${PREFIX}${process.pid}-`));

test("the child reads all of its input from a file, past the socket's 64 KiB", () => {
  // 270 KB of rows like restoreSeededMtimes' (160's are 260 KB), the paths not ASCII.
  const input = Array.from({ length: 4000 }, (_, i) => `/tmp/clone-images/bulk-${i}-é.jpg\t2026-07-26T05:46:43.264192+00:00`).join("\n");
  const [file, args] = node(`
    const fs = require("node:fs");
    const bytes = fs.readFileSync(0);
    process.stdout.write(JSON.stringify({
      isFile: fs.fstatSync(0).isFile(),
      length: bytes.length,
      sha: require("node:crypto").createHash("sha256").update(bytes).digest("hex"),
    }));
  `);
  const out = execFileSyncWithInputFile(file, args, { input, timeout: 20_000 });
  assert.ok(Buffer.isBuffer(out));
  const expected = Buffer.from(input, "utf8");
  assert.ok(expected.length > 256 * 1024);
  assert.deepEqual(JSON.parse(out), {
    isFile: true,
    length: expected.length,
    sha: crypto.createHash("sha256").update(expected).digest("hex"),
  });
  assert.deepEqual(leftovers(), []);
});

test("a child that fails throws as execFileSync would: status, stdout and stderr on the error", () => {
  const [file, args] = node(`process.stdout.write("partial"); process.stderr.write("[input-file.test] expected stderr\\n"); process.exit(3)`);
  assert.throws(() => execFileSyncWithInputFile(file, args, { input: "x", timeout: 20_000 }), (err) => {
    assert.match(err.message, /^Command failed: .*\n\[input-file\.test\] expected stderr/s);
    assert.equal(err.status, 3);
    assert.equal(String(err.stdout), "partial");
    return true;
  });
  assert.deepEqual(leftovers(), []);
});

test("a child that never ends is killed at the timeout, and the call throws ETIMEDOUT", () => {
  const [file, args] = node("setInterval(() => {}, 1000)");
  const started = Date.now();
  assert.throws(() => execFileSyncWithInputFile(file, args, { input: "x".repeat(100_000), timeout: 1_000 }), (err) => {
    assert.equal(err.code, "ETIMEDOUT");
    assert.match(err.message, /ETIMEDOUT/);
    return true;
  });
  assert.ok(Date.now() - started < 15_000, "killed near its 1 s limit, not left to run");
  assert.deepEqual(leftovers(), []);
});

test("a program that isn't there throws ENOENT, and leaves no input file behind", () => {
  assert.throws(() => execFileSyncWithInputFile("afterframe-no-such-program", [], { input: "x" }), { code: "ENOENT" });
  assert.deepEqual(leftovers(), []);
});
