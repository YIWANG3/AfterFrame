// Browsing doesn't wait behind slow background work
// (docs/review/2026-12-05-前后台资源争用梳理.md, B1). The resident sidecar
// answers one command at a time; when a folder scan, a Verify or an AI call
// ran in it, every grid page and every photo's detail queued behind it, for
// 30 s and more on a network share. Those now run in a second process, the
// background lane, and the grid and the Inspector keep theirs.
//
// The slow command here is a connection test against an AI service that
// accepts the connection and never answers: the sidecar waits its full 15 s.

const http = require("node:http");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");

let ctx;
const trace = []; // resident sidecar trace lines (launchApp turns the trace on)

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "sidecar-lanes" });
  ctx.app.process().stdout.on("data", (chunk) => {
    for (const line of String(chunk).split("\n")) if (line.includes("[sidecar:resident]")) trace.push(line);
  });
  await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
});

async function silentServer() {
  const sockets = new Set();
  const server = http.createServer(() => { /* never answers */ });
  server.on("connection", (socket) => sockets.add(socket));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}/v1`,
    connected: () => sockets.size > 0,
    close: () => new Promise((resolve) => {
      for (const socket of sockets) socket.destroy();
      server.close(resolve);
    }),
  };
}

test("grid pages, a photo's detail and the Inspector answer while an AI service keeps the sidecar waiting", async () => {
  const window = ctx.window;
  const service = await silentServer();
  try {
    const testing = window.evaluate(
      (baseUrl) => window.mediaWorkspace.testAnnotationConnection({ provider: "openai_compatible", baseUrl }),
      service.url,
    );
    await expect.poll(service.connected, { timeout: 10_000 }).toBe(true);
    const startedAt = Date.now();

    const timings = await window.evaluate(async () => {
      const out = [];
      const timed = async (call) => {
        const t = performance.now();
        const result = await call();
        out.push(Math.round(performance.now() - t));
        return result;
      };
      const rows = await timed(() => window.mediaWorkspace.browseImages({ status: "all", limit: 5 }));
      for (const row of rows) {
        await timed(() => window.mediaWorkspace.browseImages({ status: "all", limit: 60 }));
        await timed(() => window.mediaWorkspace.getAssetDetailById(row.asset_id));
      }
      return out;
    });
    expect(timings.length).toBeGreaterThan(2);
    expect(Math.max(...timings), `grid pages and details, ms: ${timings.join(", ")}`).toBeLessThan(2_000);

    // The Inspector follows a click on a card, as the user sees it.
    const card = galleryCards(window).nth(1);
    const imagePath = await card.getAttribute("data-image-path");
    await card.click();
    await expect(window.getByTestId("inspector-source-path").first()).toHaveAttribute("data-path", imagePath, { timeout: 3_000 });

    // All of it while the connection test was still waiting on the service.
    expect(service.connected()).toBe(true);
    expect(Date.now() - startedAt).toBeLessThan(12_000);

    await service.close();
    const result = await testing;
    expect(result.ok).toBe(false);
  } finally {
    await service.close().catch(() => {});
  }
  await expect.poll(() => trace.some((line) => /done|FAILED/.test(line) && line.includes("annotation-test-connection") && line.includes("(background,"))).toBe(true);
  expect(trace.filter((line) => /browse-images|asset-detail/.test(line)).every((line) => line.includes("(interactive,"))).toBe(true);
});
