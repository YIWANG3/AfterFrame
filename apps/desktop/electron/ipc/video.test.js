// Where there is no video-tool (Windows), the playback proxy and the hover
// filmstrip come from the sidecar running the same commands with FFmpeg. With
// one (macOS), a tool that hangs is killed at the timeout.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { register } = require("./video");

function setup(runVideoTool, { videoToolPath = null, timeouts, budgets } = {}) {
  const handlers = new Map();
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-video-ipc-"));
  const clip = path.join(userData, "clip.mp4");
  fs.writeFileSync(clip, "a clip");
  made.push(userData);
  register({
    ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) },
    app: { getPath: () => userData },
    media: { isAllowedMediaPathLoaded: async () => true, addAllowedMediaDir: () => {} },
    videoToolPath: videoToolPath || path.join(userData, "no-video-tool"),
    runVideoTool,
    timeouts,
    budgets,
  });
  const ask = (channel, ...args) => handlers.get(channel)(null, ...args);
  return { ask, userData, clip };
}

// Every folder setup() makes goes when the file is done (review 2026-11-27:
// each run left its folders in the temp dir).
const made = [];
test.after(() => { for (const dir of made) fs.rmSync(dir, { recursive: true, force: true }); });

test("the proxy is the sidecar's transcode, made once", async () => {
  const calls = [];
  const { ask, userData, clip } = setup(async (args, timeoutMs) => {
    calls.push({ args, timeoutMs });
    fs.writeFileSync(args[2], "an mp4");
    return { path: args[2] };
  });
  const proxy = await ask("app:video-proxy", clip);
  assert.equal(path.dirname(proxy), path.join(userData, "video-proxies"));
  assert.deepEqual(calls[0].args, ["transcode", path.resolve(clip), proxy]);
  assert.ok(calls[0].timeoutMs >= 10 * 60_000, "minutes, for a long clip on a slow PC");
  assert.equal(await ask("app:video-proxy", clip), proxy);
  assert.equal(calls.length, 1);
});

test("a transcode that fails gives no proxy and leaves nothing behind", async () => {
  const { ask, userData, clip } = setup(async (args) => {
    fs.writeFileSync(args[2], "half an mp4");
    throw new Error("video-tool transcode: this FFmpeg has no H.264 encoder");
  });
  assert.equal(await ask("app:video-proxy", clip), null);
  assert.deepEqual(fs.readdirSync(path.join(userData, "video-proxies")), []);
});

test("the filmstrip is the sidecar's frames, in order", async () => {
  const calls = [];
  const { ask, clip } = setup(async (args) => {
    calls.push(args);
    for (const name of ["frame_10.jpg", "frame_2.jpg", "frame_0.jpg", "manifest.json"]) {
      fs.writeFileSync(path.join(args[2], name), "x");
    }
    return {};
  });
  const frames = await ask("app:video-keyframes", clip, 12);
  assert.deepEqual(frames.map((frame) => path.basename(frame)), ["frame_0.jpg", "frame_2.jpg", "frame_10.jpg"]);
  assert.deepEqual(calls[0].slice(3), ["--count", "12", "--max-edge", "320"]);
});

test("a video-tool that hangs is killed at the timeout and gives no proxy", async (t) => {
  // The "video-tool" is node itself, made to stall before it reads its argv
  // (a --require'd script that waits longer than the timeout).
  const stallDir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-video-stall-"));
  const stall = path.join(stallDir, "stall.cjs");
  fs.writeFileSync(stall, "Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30_000);\n");
  const previous = process.env.NODE_OPTIONS;
  process.env.NODE_OPTIONS = `--require "${stall}"`;
  t.after(() => {
    if (previous === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = previous;
    fs.rmSync(stallDir, { recursive: true, force: true });
  });
  const { ask, userData, clip } = setup(null, { videoToolPath: process.execPath, timeouts: { transcode: 500 } });
  const started = Date.now();
  assert.equal(await ask("app:video-proxy", clip), null);
  assert.ok(Date.now() - started < 20_000, "resolved by the timeout, not by the tool finishing");
  assert.deepEqual(fs.readdirSync(path.join(userData, "video-proxies")), []);
});

// Last used `secondsAgo` (a file, or a filmstrip's folder).
function usedAgo(entry, secondsAgo) {
  const at = new Date(Date.now() - secondsAgo * 1000);
  fs.utimesSync(entry, at, at);
}

test("proxies past the budget: the least recently played goes, one played again stays", async () => {
  const { ask, userData } = setup(async (args) => {
    fs.writeFileSync(args[2], Buffer.alloc(100));
    return { path: args[2] };
  }, { budgets: { proxies: 250 } });
  const clips = ["a.mov", "b.mov", "c.mov"].map((name) => {
    const clip = path.join(userData, name);
    fs.writeFileSync(clip, name);
    return clip;
  });
  const first = await ask("app:video-proxy", clips[0]);
  usedAgo(first, 30);
  const second = await ask("app:video-proxy", clips[1]);
  usedAgo(second, 20);
  assert.equal(await ask("app:video-proxy", clips[0]), first, "played again: now the most recent");
  const third = await ask("app:video-proxy", clips[2]);
  assert.deepEqual(fs.readdirSync(path.join(userData, "video-proxies")).sort(), [path.basename(first), path.basename(third)].sort());
  assert.ok(!fs.existsSync(second));
});

test("filmstrips past the budget: the least recently hovered folder goes", async () => {
  const { ask, userData } = setup(async (args) => {
    for (const name of ["frame_0.jpg", "frame_1.jpg", "manifest.json"]) fs.writeFileSync(path.join(args[2], name), Buffer.alloc(100));
    return {};
  }, { budgets: { keyframes: 400 } });
  const clips = ["a.mov", "b.mov"].map((name) => {
    const clip = path.join(userData, name);
    fs.writeFileSync(clip, name);
    return clip;
  });
  const [firstFrame] = await ask("app:video-keyframes", clips[0], 12);
  usedAgo(path.dirname(firstFrame), 30);
  const [secondFrame] = await ask("app:video-keyframes", clips[1], 12);
  assert.deepEqual(fs.readdirSync(path.join(userData, "video-keyframes")), [path.basename(path.dirname(secondFrame))]);
});

// docs/review/2026-12-05-前后台资源争用梳理.md, B12: a hover over a video card
// asks for its filmstrip, and the clip, often on a network share, was statted
// in step: the main process, and every request of the renderer's, stopped
// for seconds while the link was busy.
test("the filmstrip and the proxy look at the clip off the main thread", async (t) => {
  const { ask, clip } = setup(async (args) => {
    if (args[0] === "frames") fs.writeFileSync(path.join(args[2], "frame_1.jpg"), "a frame");
    else fs.writeFileSync(args[2], "an mp4");
    return {};
  });
  const inStep = [];
  for (const name of ["statSync", "existsSync", "lstatSync", "accessSync"]) {
    const original = fs[name];
    fs[name] = (file, ...rest) => { inStep.push(`${name} ${file}`); return original(file, ...rest); };
    t.after(() => { fs[name] = original; });
  }
  assert.equal((await ask("app:video-keyframes", clip, 2)).length, 1);
  assert.ok(await ask("app:video-proxy", clip));
  assert.deepEqual(inStep.filter((call) => call.endsWith(` ${path.resolve(clip)}`)), []);
  assert.deepEqual(await ask("app:video-keyframes", `${clip}.gone`, 2), []);
  assert.equal(await ask("app:video-proxy", `${clip}.gone`), null);
});

test("hovering a video with a full cache volume leaves no filmstrip folder", async (t) => {
  const run = t.mock.fn();
  const { ask, userData, clip } = setup(run);
  t.mock.method(fs.promises, "statfs", async () => ({ bsize: 4096, blocks: 1e8, bavail: 0 }));
  assert.deepEqual(await ask("app:video-keyframes", clip), []);
  assert.deepEqual(fs.readdirSync(path.join(userData, "video-keyframes")), []);
  assert.equal(run.mock.callCount(), 0);
});
