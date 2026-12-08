// The video HTTP server must survive a read error on the file it streams, and
// close the file when the player gives up on a response.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { createMediaHttpServer } = require("./httpServer");

// A regression must fail the test, not hang it.
function within(ms, what, promise) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what}: not within ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function withServer(t, run) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-http-")));
  const { server, port } = createMediaHttpServer({ allowlist: { isAllowedMediaPathLoaded: async () => true } });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await new Promise((resolve) => (server.listening ? resolve() : server.once("listening", resolve)));
  const url = (file) => `http://127.0.0.1:${port()}/media?path=${encodeURIComponent(file)}`;
  await run({ dir, url });
}

test("a read error mid-request cuts the response and is not an uncaught exception", async (t) => {
  const uncaught = [];
  const onUncaught = (error) => uncaught.push(error);
  process.on("uncaughtException", onUncaught);
  t.after(() => process.off("uncaughtException", onUncaught));
  await withServer(t, async ({ dir, url }) => {
    // Opens and stats fine, then fails to read: a folder where a video was.
    const target = path.join(dir, "clip.mp4");
    fs.mkdirSync(target);
    // The headers may or may not have left before the cut: either a response
    // that ends short, or the server resetting the connection. Not connecting at
    // all (no server, no network) proves nothing, so that fails.
    await within(2000, "the cut response", new Promise((resolve, reject) => {
      const req = http.get(url(target), (res) => {
        res.on("error", () => {});
        res.on("close", resolve);
        res.resume();
      });
      req.on("error", (error) => (error.code === "ECONNRESET" ? resolve() : reject(error)));
    }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(uncaught.map((e) => e.code), []);
  });
});

test("a player that gives up on a response closes the file", async (t) => {
  const opened = t.mock.method(fs, "createReadStream");
  await withServer(t, async ({ dir, url }) => {
    // Far more than the socket buffers hold, so the stream can't just finish.
    const target = path.join(dir, "clip.mp4");
    fs.closeSync(fs.openSync(target, "w"));
    fs.truncateSync(target, 64 * 1024 * 1024);
    await within(2000, "the first bytes", new Promise((resolve, reject) => {
      const req = http.get(url(target), (res) => {
        if (res.statusCode !== 200) { reject(new Error(`status ${res.statusCode}`)); return; }
        // A seek: the player drops this response after the first bytes.
        res.once("data", () => { req.destroy(); resolve(); });
      });
      req.on("error", (error) => { if (error.code !== "ECONNRESET") reject(error); });
    }));
    assert.equal(opened.mock.callCount(), 1);
    const stream = opened.mock.calls[0].result;
    await within(2000, "the file closing", new Promise((resolve) => {
      if (stream.closed) resolve();
      else stream.once("close", resolve);
    }));
    assert.equal(stream.destroyed, true);
  });
});
