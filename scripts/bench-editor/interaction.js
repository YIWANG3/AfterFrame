// Frame timings while dragging, zooming and scrubbing in the editor, on a big
// photo imported into a throwaway catalog. node interaction.js [stem]
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { PHOTOS, helpers, installSampler, sample, metrics, fmt } = require("./lib");
const { launchApp, closeApp, callTool } = helpers;

const STEM = process.argv[2] || "p45";
const ONLY = (process.env.ONLY || "").split(",").filter(Boolean);
const want = (k) => !ONLY.length || ONLY.includes(k);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// A paced drag: one move every ~8 ms, like a 120 Hz pointer.
async function drag(window, from, to, steps = 90) {
  await window.mouse.move(from.x, from.y);
  await window.mouse.down();
  for (let i = 1; i <= steps; i++) {
    const k = i / steps;
    await window.mouse.move(from.x + (to.x - from.x) * k, from.y + (to.y - from.y) * k);
    await pause(8);
  }
  await window.mouse.up();
}
// Back and forth, for sliders and pans.
async function wiggle(window, at, dx, dy, rounds = 2, steps = 60) {
  await window.mouse.move(at.x, at.y);
  await window.mouse.down();
  for (let r = 0; r < rounds; r++) {
    for (const sign of [1, -1]) {
      for (let i = 1; i <= steps; i++) {
        const k = (i / steps) * sign;
        await window.mouse.move(at.x + dx * (sign > 0 ? k : 1 + k), at.y + dy * (sign > 0 ? k : 1 + k));
        await pause(8);
      }
    }
  }
  await window.mouse.up();
}

const state = (w) => w.evaluate(() => window.__afterframeTest.getState());

async function main() {
  const importDir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-perfphotos-"));
  for (const f of fs.readdirSync(PHOTOS)) fs.copyFileSync(path.join(PHOTOS, f), path.join(importDir, f));
  const ctx = await launchApp({ testName: "perf-interaction" });
  const { app, window } = ctx;
  const results = {};
  const record = async (key, fn, extra = false) => {
    if (!extra && (process.env.SKIPBASE || !want(key))) return;
    try {
      results[key] = await sample(window, fn);
      const s = await state(window).catch(() => null);
      const brief = s && { tool: s.tool, crop: s.cropRect && [s.cropRect.width, s.cropRect.height].map(Math.round), angle: s.freeAngle, zoom: s.imageZoom && +s.imageZoom.toFixed(3), turns: s.quarterTurns, hist: s.historyLength, layers: s.layers.length, pad: s.canvasPad };
      console.log(key, fmt(results[key]), "| state", fmt(brief));
    } catch (e) {
      console.log(key, "FAILED", e.message.split("\n")[0]);
    }
  };
  try {
    await callTool(ctx.mcpPort, "import_directory", { image_dirs: [importDir] });
    await installSampler(window);
    const rows = await window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 500 }));
    const row = rows.find((r) => r.stem === STEM);
    await window.evaluate((item) => window.__afterframeTest.openEditor(item), row);
    await window.waitForFunction(() => window.__afterframeTest.getEditReady?.() === true, null, { timeout: 30000 });
    await pause(3000);
    await window.evaluate(() => window.__afterframeTest.setTool("crop"));
    await pause(500);
    const vp = window.locator("[data-editor-viewport='true']");
    const box = await vp.boundingBox();
    const s0 = await state(window);
    const r = s0.cropRect;
    const page = (x, y) => ({ x: box.x + x, y: box.y + y });
    const centre = page(r.x + r.width / 2, r.y + r.height / 2);

    await record("idle-1s", () => pause(1000));
    await record("crop-corner-drag", () => drag(window, page(r.x + r.width - 12, r.y + r.height - 12), page(r.x + r.width - 160, r.y + r.height - 120)));
    await pause(400);
    await record("photo-pan", () => wiggle(window, centre, -60, -40));
    await pause(400);
    await record("wheel-zoom", async () => {
      await window.mouse.move(centre.x, centre.y);
      for (let i = 0; i < 40; i++) { await window.mouse.wheel(0, i < 20 ? -30 : 30); await pause(8); }
    });
    await pause(400);
    await record("angle-ruler", async () => {
      const rb = await window.getByTestId("angle-ruler").boundingBox();
      await wiggle(window, { x: rb.x + rb.width / 2, y: rb.y + rb.height / 2 }, 80, 0);
    });
    await pause(400);
    await record("zoom-slider", async () => {
      const sb = await window.getByRole("slider", { name: /image scale/i }).boundingBox();
      await wiggle(window, { x: sb.x + sb.width * 0.2, y: sb.y + sb.height / 2 }, sb.width * 0.5, 0);
    });
    await pause(400);
    await record("rotate-90-x4", async () => {
      for (let i = 0; i < 4; i++) { await window.getByRole("button", { name: /90° L/ }).click(); await pause(250); }
    });
    await pause(400);
    await record("undo-redo-x6", async () => {
      for (let i = 0; i < 3; i++) {
        await window.evaluate(() => window.__afterframeTest.undo()); await pause(150);
        await window.evaluate(() => window.__afterframeTest.redo()); await pause(150);
      }
    });
    if (process.env.EXTRA) await require(path.resolve(process.env.EXTRA))({ window, app, record: (k, fn) => record(k, fn, true), drag, wiggle, pause, state, page, box });
    console.log("metrics", fmt(await metrics(app)));
  } finally {
    await closeApp(app, ctx.userDataDir);
    fs.rmSync(importDir, { recursive: true, force: true });
  }
  return results;
}

main().catch((e) => { console.error(e); process.exit(1); });
