// The video HTTP server must survive a read error on the file it streams.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { createMediaHttpServer } = require("./httpServer");

test("a read error mid-request cuts the response and is not an uncaught exception", async () => {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-http-")));
  // Opens and stats fine, then fails to read: a folder where a video was.
  const target = path.join(dir, "clip.mp4");
  fs.mkdirSync(target);
  const uncaught = [];
  const onUncaught = (error) => uncaught.push(error);
  process.on("uncaughtException", onUncaught);
  const { server, port } = createMediaHttpServer({ allowlist: { isAllowedMediaPathLoaded: async () => true } });
  try {
    await new Promise((resolve) => (server.listening ? resolve() : server.once("listening", resolve)));
    await new Promise((resolve) => {
      const req = http.get(`http://127.0.0.1:${port()}/media?path=${encodeURIComponent(target)}`, (res) => {
        res.on("error", () => {});
        res.on("close", resolve);
        res.resume();
      });
      req.on("error", resolve);
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(uncaught.map((e) => e.code), []);
  } finally {
    process.off("uncaughtException", onUncaught);
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
