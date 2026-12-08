// The resident sidecar stays quiet while the app sits idle
// (docs/review/2026-12-05-前后台资源争用梳理.md, C3).
//
// Sitting in the People & Pets view with no scan running used to call
// `latest-job --job-type people_index` every 2 s forever (fetching and
// formatting the last scan's entire resolved_asset_ids payload on every tick,
// ~17 ms per call on an 11k-photo library). Now the view checks scan status
// once on open and polls only while a scan is actually active.

const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards, lacks } = require("./helpers/app");

test.describe("idle views do not keep polling the sidecar", () => {
  test.skip(lacks("people"), "people recognition is macOS-only for now (electron/capabilities.js)");
  let ctx;
  const trace = []; // { at, command }

  test.afterAll(async () => {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  });

  test("the People & Pets view makes no periodic status calls when no scan is running", async () => {
    test.setTimeout(90_000);
    ctx = await launchApp({ testName: "idle-no-polling" });
    ctx.app.process().stdout.on("data", (chunk) => {
      for (const line of String(chunk).split("\n")) {
        const match = /\[sidecar:resident\] done (\S+) in \d+ms/.exec(line);
        if (match) trace.push({ at: Date.now(), command: match[1] });
      }
    });
    const w = ctx.window;
    await expect(galleryCards(w).first()).toBeVisible({ timeout: 15_000 });

    await w.getByRole("navigation").getByRole("button", { name: "People & Pets", exact: true }).click();
    await expect(w.getByRole("heading", { name: "People & Pets", exact: true })).toBeVisible({ timeout: 10_000 });

    // Wait for the view's initial load (list-people-groups + one latest-job) to finish.
    await expect.poll(
      () => trace.some((entry) => entry.command === "latest-job"),
      { timeout: 10_000, intervals: [100] },
    ).toBe(true);
    await w.waitForTimeout(1_000);

    // Over 6.5 s of sitting idle (> 3× the old 2 s poll interval), the view
    // should not poll latest-job again.
    const mark = trace.length;
    await w.waitForTimeout(6_500);
    const duringIdle = trace.slice(mark).filter((entry) => entry.command === "latest-job");
    expect(duringIdle, `latest-job calls during 6.5 s idle: ${duringIdle.length}`).toEqual([]);
  });
});
