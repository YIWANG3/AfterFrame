// Opt-in Electron benchmark. Only a disposable E2E profile and an empty catalog.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { performance } = require("node:perf_hooks");
const { launchApp, closeApp } = require("../../apps/desktop/e2e/helpers/app");

const args = process.argv.slice(2).filter((arg) => arg !== "--background");
const count = Number(args[0] ?? 100000);
assert(args.length <= 1 && count >= 1000 && count <= 100000 && count % 100 === 0,
  "Usage: node scripts/bench-library/run.cjs [1000..100000 in hundreds] [--background]");
const background = process.argv.includes("--background");
const stats = { count, background, platform: process.platform, cpu: os.cpus()[0].model,
  dataset: "Synthetic catalog, shared fixture bytes. Measures the UI and database, excludes cold disk I/O." };
function record(key, value) {
  stats[key] = value;
  console.error(key, JSON.stringify(value));
}
const ms = (value) => Math.round(value * 10) / 10;
function distribution(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const p = (q) => ms(sorted[Math.ceil(q * sorted.length) - 1]);
  return { n: sorted.length, p50: p(.5), p95: p(.95), p99: p(.99), max: p(1) };
}

async function benchmark() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-bench-library-"));
  let ctx;
  const start = performance.now();
  let launch;
  try {
    ctx = await launchApp({
      testName: "bench-library", catalogFixture: "empty", reuseUserDataDir: profile,
      prepareCatalog(dir) {
        const args = [path.join(__dirname, "seed.py"), dir, String(count)];
        if (background) args.push("--background");
        execFileSync(process.env.AFTERFRAME_PYTHON || "python3", args, {
          env: { ...process.env, PYTHONPATH: path.resolve(__dirname, "../../services/sidecar/src") },
          stdio: "inherit",
        });
        record("seedMs", ms(performance.now() - start));
        record("dbMiB", ms(fs.statSync(path.join(dir, "catalog.sqlite3")).size / 2 ** 20));
        launch = performance.now();
      },
    });
    const { window: w, app } = ctx;
    w.setDefaultTimeout(90_000);
    const errors = [];
    w.on("pageerror", (error) => errors.push(error.message));
    const grid = w.getByTestId("gallery-scroll");
    const size = (n) => w.waitForFunction((expected) =>
      Number(document.querySelector('[data-testid="gallery-scroll"]')?.dataset.count) === expected, n);
    const loaded = () => w.waitForFunction(() => {
      const root = document.querySelector('[data-testid="gallery-scroll"]');
      if (!root) return false;
      const view = root.getBoundingClientRect();
      const cards = [...root.querySelectorAll("[data-gallery-item]")].filter((card) => {
        const box = card.getBoundingClientRect();
        return box.top < view.bottom && box.bottom > view.top;
      });
      return cards.length > 0 && cards.every((card) => card.querySelector("img")?.naturalWidth > 0);
    });
    await w.waitForFunction(() => [...document.querySelectorAll("[data-gallery-item] img")].some((img) => {
      const box = img.getBoundingClientRect();
      return box.bottom > 0 && box.top < innerHeight && img.naturalWidth > 0;
    }));
    record("firstPhotoMs", ms(performance.now() - launch));
    await loaded();
    record("gridReadyMs", ms(performance.now() - launch));
    record("window", await grid.evaluate((el) => ({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio,
      thumb: el.dataset.size, rowsPx: el.scrollHeight, card: el.querySelector("[data-gallery-item]")?.dataset.assetId })));
    const sample = async () => app.evaluate(({ app }) => {
      const processes = app.getAppMetrics();
      return { electronMiB: Math.round(processes.reduce((sum, p) => sum + p.memory.workingSetSize, 0) / 1024),
        cpuPercent: Math.round(processes.reduce((sum, p) => sum + p.cpu.percentCPUUsage, 0) * 10) / 10 };
    });
    record("startMiB", (await sample()).electronMiB);
    const timed = async (key, fn) => {
      const t = performance.now();
      await fn();
      record(key + "Ms", ms(performance.now() - t));
    };
    const show = (choice, n) => async () => {
      await choice.click();
      await size(n);
    };
    const slider = w.getByLabel("Thumbnail size");
    const sheet = w.getByTestId("contact-sheet");
    const resize = async (value) => {
      await slider.fill(String(value));
      await slider.blur();
    };
    const initial = Number(await grid.getAttribute("data-count"));
    record("firstPagePhotos", initial);
    await timed("nextPage", async () => {
      await grid.evaluate((el) => { el.scrollTop = el.scrollHeight; });
      await w.waitForFunction((n) => Number(document.querySelector('[data-testid="gallery-scroll"]').dataset.count) > n, initial);
      await loaded();
    });
    await grid.evaluate((el) => { el.scrollTop = 0; });
    await loaded();
    await timed("denseIndex", async () => {
      await resize(96);
      await sheet.waitFor();
      await size(count);
    });
    await timed("selectAll", async () => {
      await w.keyboard.press("ControlOrMeta+a");
      await w.waitForFunction((n) => Number(document.querySelector('[data-testid="gallery-scroll"]').dataset.selectedCount) === n, count);
    });
    await w.keyboard.press("ControlOrMeta+d");
    const all = w.getByRole("button", { name: /^All Assets/ }).first();
    await timed("rated", show(w.getByRole("button", { name: /^Rated/ }).first(), count / 4));
    await timed("collection", show(w.locator("[data-collection-id='half']"), count / 2));
    await timed("all", show(all, count));
    const search = w.locator("[data-toolbar-search]");
    await timed("keyword", async () => { await search.fill("beacon"); await size(count / 100); });
    await timed("clear", async () => { await search.fill(""); await size(count); });
    await search.blur();
    await timed("cards", async () => {
      await resize(180);
      await sheet.waitFor({ state: "hidden" });
      await size(count);
      await loaded();
    });
    record("indexed", await sample());
    const jump = async (fraction) => {
      await grid.evaluate(async (el, to) => {
        el.scrollTop = (el.scrollHeight - el.clientHeight) * to;
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      }, fraction);
      await loaded();
    };
    await timed("jump75", () => jump(0.75));
    const jumped = await grid.evaluate((el) => el.querySelector("[data-gallery-item]")?.dataset.assetId);
    record("jumpCard", jumped);
    assert(Math.abs(Number(jumped.split("_")[1]) - count / 4) < count * 0.1, "jump missed its target");
    // requestAnimationFrame intervals, not hardware presentation timestamps.
    // Time each interval against the preceding frame's visible cards.
    const scroll = async (label, speed) => {
      const result = await grid.evaluate(async (el, screens) => {
        const tick = () => new Promise((done) => requestAnimationFrame(done));
        const frames = [];
        const box = el.getBoundingClientRect();
        const from = el.scrollTop;
        const start = await tick();
        let last = start, gapsMs = 0, blankMs = 0, run = 0, longestGapMs = 0;
        while (last - start < 3000 && el.scrollTop + el.clientHeight < el.scrollHeight - 1) {
          const cards = [...el.querySelectorAll("[data-gallery-item]")].filter((card) => {
            const rect = card.getBoundingClientRect();
            return rect.top < box.bottom && rect.bottom > box.top;
          });
          const visible = cards.filter((card) => card.querySelector("img")?.naturalWidth > 0).length;
          el.scrollTop = from + el.clientHeight * screens * (last - start) / 1000;
          const now = await tick();
          const delta = now - last;
          frames.push(delta);
          if (!visible) blankMs += delta;
          if (!visible || visible < cards.length) {
            gapsMs += delta;
            run += delta;
            longestGapMs = Math.max(longestGapMs, run);
          } else run = 0;
          last = now;
        }
        return { frames, gapsMs, blankMs, longestGapMs, pixels: el.scrollTop - from };
      }, speed);
      const { frames, gapsMs, blankMs, longestGapMs, pixels } = result;
      assert(pixels > 0, "grid did not scroll");
      record(label, { frameMs: distribution(frames), over33ms: frames.filter((n) => n > 33.34).length,
        gapsMs: ms(gapsMs), blankMs: ms(blankMs), longestGapMs: ms(longestGapMs), pixels });
      await loaded();
    };
    await scroll("scroll", 4);
    await jump(0.1);
    await scroll("fastScroll", 14);
    await jump(0);
    const toolbar = w.locator(".app-toolbar");
    await toolbar.getByRole("button", { name: /^(Imported|Captured|Name|Rating)/ }).click();
    await timed("sort", async () => {
      await toolbar.getByRole("button", { name: "Captured ↑", exact: true }).click();
      await grid.locator('[data-asset-id="bench_000000"]').waitFor();
      await loaded();
    });
    const first = [], sharp = [], types = { jpeg: [], dng: [] };
    const lightbox = w.locator("[data-layer='lightbox']");
    // LargeImageLayer reuses a canvas. Its effect hides it between assets
    // and reveals it only after preparing the new texture. Stamp that edge,
    // so an already-visible canvas from the last photo cannot end the wait.
    await w.evaluate(() => {
      const observer = new MutationObserver((changes) => {
        for (const { target, oldValue } of changes) {
          if (target.dataset.lightboxLayer !== "gpu" || target.style.visibility !== "visible"
            || !oldValue?.includes("visibility: hidden")) continue;
          target.dataset.benchPhoto = document.querySelector("[data-lightbox-layer=preview]")?.alt;
        }
      });
      observer.observe(document.body, { subtree: true, attributeFilter: ["style"], attributeOldValue: true });
    });
    for (let i = 0; i < 100; i++) {
      const start = performance.now();
      if (i) await w.keyboard.press("ArrowRight");
      else await grid.locator('[data-asset-id="bench_000000"]').dblclick();
      const raw = i % 10 === 0;
      const stem = (i === 1 ? "beacon" : "frame") + "-" + String(i).padStart(6, "0");
      await w.waitForFunction((name) => {
        const photo = document.querySelector("[data-lightbox-layer=preview]");
        return photo?.alt === name && photo.naturalWidth > 0 && getComputedStyle(photo).visibility === "visible";
      }, stem);
      first.push(performance.now() - start);
      await w.waitForFunction(({ name, id, isRaw }) => {
        const image = document.querySelector("[data-lightbox-layer=preview]");
        if (image?.alt !== name) return false;
        const matches = (img) => img?.naturalWidth > 0 &&
          decodeURIComponent(img.src.split("?")[0]).replaceAll("\\", "/").endsWith("/" + (isRaw ? id : name) + ".jpg");
        const layer = document.querySelector("[data-lightbox-layer=gpu], [data-lightbox-layer=detail]");
        if (layer && getComputedStyle(layer).visibility === "visible") {
          return layer.dataset.lightboxLayer === "gpu" ? layer.dataset.benchPhoto === name : matches(layer);
        }
        return isRaw && image.src.includes("previews-hd") && matches(image);
      }, { name: stem, id: "bench_" + String(i).padStart(6, "0"), isRaw: raw }, { timeout: 15_000 });
      const elapsed = performance.now() - start;
      sharp.push(elapsed);
      types[raw ? "dng" : "jpeg"].push(elapsed);
    }
    record("lightbox", { previewMs: distribution(first), detailMs: distribution(sharp),
      jpegMs: distribution(types.jpeg), dngMs: distribution(types.dng) });
    await w.keyboard.press("Escape");
    await lightbox.waitFor({ state: "hidden" });
    record("end", await sample());
    await w.waitForTimeout(3000);
    await sample();
    await w.waitForTimeout(3000);
    record("idle", await sample());
    assert.deepEqual(errors, [], "renderer errors: " + errors.join(", "));
    console.log(JSON.stringify(stats, null, 2));
  } finally {
    if (ctx) await closeApp(ctx.app, profile);
    if (fs.existsSync(profile)) fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
  }
}
benchmark().catch((err) => { console.error(err); process.exitCode = 1; });
