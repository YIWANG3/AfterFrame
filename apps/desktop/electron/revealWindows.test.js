// Selecting several files in File Explorer: the command, what goes on stdin,
// how the answer is read, and every way it fails. The child is faked; on
// Windows the real script runs too, on a folder that isn't there, so it
// compiles and answers without opening a window.

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { selectInExplorer, explorerCommand, SCRIPT, LINGER_MS, RECALL_AFTER_MS, MAX_CALLS } = require("./revealWindows");

// `stdout` is written, then the child closes with `code` unless it `hang`s
// (a script that answered and stays on for the windows, or one that never
// answers).
function fakeChild({ stdout = "", stderr = "", code = 0, hang = false } = {}) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdin = new EventEmitter();
  child.stdin.written = "";
  child.stdin.end = (text) => { child.stdin.written += text; };
  child.killed = false;
  child.kill = () => { child.killed = true; };
  process.nextTick(() => {
    if (stdout) child.stdout.emit("data", stdout);
    if (stderr) child.stderr.emit("data", stderr);
    if (!hang) child.emit("close", code);
  });
  return child;
}

function spawner(options) {
  const spawned = [];
  const spawn = (command, args, opts) => {
    const child = fakeChild(options);
    spawned.push({ command, args, opts, child });
    return child;
  };
  return { spawn, spawned };
}

const groups = [
  { folder: "C:\\Photos\\A", files: ["C:\\Photos\\A\\1.jpg", "C:\\Photos\\A\\3.jpg"] },
  { folder: "D:\\照片 it's", files: ["D:\\照片 it's\\一.jpg"] },
];

test("explorerCommand: Windows PowerShell, hidden, the script as an encoded command with no paths in it", () => {
  const [command, args] = explorerCommand();
  assert.equal(command, "powershell.exe");
  assert.deepEqual(args.slice(0, 5), ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-EncodedCommand"]);
  assert.equal(Buffer.from(args[5], "base64").toString("utf16le"), SCRIPT);
  assert.match(SCRIPT, /SHOpenFolderAndSelectItems/);
  assert.match(SCRIPT, /ILFree\(item\)/);
  assert.match(SCRIPT, /ILFree\(dir\)/);
  // It answers, then waits for the windows, calling again for one that is up
  // without all its files selected: Server 2025's Explorer loses the
  // selection in the first window it opens for a folder.
  assert.ok(SCRIPT.indexOf("refused:") < SCRIPT.indexOf("SelectedItems()"));
  assert.match(SCRIPT, new RegExp(`ElapsedMilliseconds -lt ${LINGER_MS}\\b`));
  assert.match(SCRIPT, new RegExp(`\\$shown -ge 0 -and \\$group\\.calls -lt ${MAX_CALLS} -and .* -ge ${RECALL_AFTER_MS}\\)`));
});

test("the folders go as base64 JSON on stdin, so any path survives the console code page", async () => {
  const { spawn, spawned } = spawner({ stdout: "refused:\r\n" });
  assert.deepEqual(await selectInExplorer(groups, { spawn }), []);
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0].opts.windowsHide, true);
  const written = spawned[0].child.stdin.written;
  assert.match(written, /^[A-Za-z0-9+/=]+$/);
  assert.deepEqual(JSON.parse(Buffer.from(written, "base64").toString("utf8")), { groups });
});

test("the answer is the indices of the folders Explorer refused; anything else in it is ignored", async () => {
  assert.deepEqual(await selectInExplorer(groups, spawner({ stdout: "refused:1\r\n" })), [1]);
  assert.deepEqual(await selectInExplorer(groups, spawner({ stdout: "WARNING: x\r\nrefused:0,1\r\n" })), [0, 1]);
  assert.deepEqual(await selectInExplorer(groups, spawner({ stdout: "refused:7,-1,x,1\n" })), [1]);
});

test("it answers as soon as the line is there, while the script stays on for the windows", async () => {
  const lingering = spawner({ stdout: "refused:\r\n", hang: true });
  assert.deepEqual(await selectInExplorer(groups, { spawn: lingering.spawn, timeoutMs: 50 }), []);
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(lingering.spawned[0].child.killed, false, "not killed after it answered");
  // Closing later, whatever the code, changes nothing.
  lingering.spawned[0].child.emit("close", 1);
});

test("PowerShell exiting with an error, not starting, or not answering is a rejection", async () => {
  await assert.rejects(selectInExplorer(groups, spawner({ code: 1, stderr: "Add-Type: Cannot add type. Constrained language mode" })), /exited 1 without an answer: Add-Type/);
  await assert.rejects(selectInExplorer(groups, spawner({ stdout: "refused:" })), /exited 0 without an answer/, "half a line isn't an answer");
  await assert.rejects(selectInExplorer(groups, { spawn: () => { throw Object.assign(new Error("spawn powershell.exe ENOENT"), { code: "ENOENT" }); } }), /ENOENT/);
  const failing = spawner({ hang: true });
  const pending = selectInExplorer(groups, { spawn: failing.spawn });
  failing.spawned[0].child.emit("error", new Error("EPERM"));
  await assert.rejects(pending, /EPERM/);
  const hung = spawner({ hang: true });
  await assert.rejects(selectInExplorer(groups, { spawn: hung.spawn, timeoutMs: 20 }), /timed out/);
  assert.equal(hung.spawned[0].child.killed, true);
});

// The real thing: PowerShell compiles the P/Invoke and reads stdin. A folder
// that isn't there has no PIDL, so it comes back refused and nothing opens.
test("Windows: the script runs, and a folder that isn't there comes back refused", { timeout: 60_000 }, async (t) => {
  if (process.platform !== "win32") return t.skip("Windows only");
  const missing = `C:\\afterframe-reveal-test-${process.pid}-missing`;
  assert.deepEqual(await selectInExplorer([], { timeoutMs: 50_000 }), []);
  assert.deepEqual(await selectInExplorer([{ folder: missing, files: [`${missing}\\照片 it's.jpg`] }], { timeoutMs: 50_000 }), [0]);
});
