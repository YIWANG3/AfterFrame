// While the Frame tool's template thumbnails are being drawn, and while a save runs,
// nothing in the editor is animated smoothly without end. An animation that changes every
// frame has the GPU draw the window every frame; on a slow GPU (the macOS CI machine's, a
// software one) the save's readback and the thumbnails' waited behind those frames, and
// the thumbnails' pulsing dots and the save's spinner were what kept them coming: the saves
// stood still for up to a minute and a half (PR #610, 2026-12-13). So the pending dot is
// still and the "Saving…" spinner turns a spoke at a time (steps), and this checks every
// animation that runs in the editor meanwhile, on every frame: an endless one is in steps,
// and the dots have none. (What runs outside it, behind it, is noted: a gallery card whose
// picture has not loaded pulses, PreviewImage.)

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, waitForEditor } = require("./helpers/app");

// libvips keeps the files it read open; Windows can't replace an open file.
sharp.cache(false);

// Must live in e2e/fixtures/: the app's media:// allowlist covers it. Large enough that
// a save of it shows its spinner for a few frames.
const FIX = path.join(__dirname, "fixtures", "steady-animations-3000.jpg");

let app, window, userDataDir, tmp;
const call = (name, ...args) => window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-steady-animations-"));
  const [W, H] = [3000, 2000];
  const pixels = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3;
      pixels[i] = Math.round(128 + 90 * Math.sin(x / 37));
      pixels[i + 1] = Math.round(128 + 90 * Math.sin(y / 29));
      pixels[i + 2] = Math.round(60 + (x / W) * 150);
    }
  }
  await sharp(pixels, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: 90 }).toFile(FIX);
  ({ app, window, userDataDir } = await launchApp({ testName: "steady-animations" }));
  await window.evaluate((p) => window.__afterframeTest.openEditor(p), FIX);
  await expect(window.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 15_000 });
  await waitForEditor(window, { preview: true });
});

test.afterAll(async () => {
  await closeApp(app, userDataDir);
  fs.rmSync(FIX, { force: true });
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

// Looks at every frame until stopped: how many had a pending thumbnail's dot and how many
// the save's spinner, every endless animation running that is not in steps (in the editor,
// and outside it), any animation on a dot, and the spinner's own timing.
async function watchFrames() {
  await window.evaluate(() => {
    const log = { frames: 0, pendingFrames: 0, spinnerFrames: 0, smooth: [], smoothOutside: [], dotAnimated: [], spinner: [] };
    window.__frameWatch = log;
    const nameOf = (animation) => {
      const el = animation.effect?.target;
      const classes = String(el?.className?.baseVal ?? el?.className ?? "").trim().split(/\s+/).filter(Boolean).join(".");
      return `${animation.animationName || animation.constructor.name} on ${el?.tagName?.toLowerCase() ?? "?"}${classes ? `.${classes}` : ""}`;
    };
    // A CSS animation's timing function is its keyframes' (the effect's own is linear).
    const easingsOf = (animation) => {
      const own = animation.effect?.getTiming?.().easing ?? "linear";
      const frames = animation.effect?.getKeyframes?.() ?? [];
      return { own, keyframes: frames.slice(0, -1).map((frame) => frame.easing ?? "linear") };
    };
    const stepped = (animation) => {
      const { own, keyframes } = easingsOf(animation);
      return /^steps\(/.test(own) || (keyframes.length > 0 && keyframes.every((easing) => /^steps\(/.test(easing)));
    };
    const note = (list, what) => { if (!list.includes(what)) list.push(what); };
    const tick = () => {
      if (!window.__frameWatch) return;
      log.frames += 1;
      const dots = document.querySelectorAll("[data-frame-thumb-pending]");
      if (dots.length) log.pendingFrames += 1;
      for (const dot of dots) for (const animation of dot.getAnimations()) note(log.dotAnimated, nameOf(animation));
      const spinner = document.querySelector("[data-saving-spinner]");
      if (spinner) {
        log.spinnerFrames += 1;
        for (const animation of spinner.getAnimations()) {
          note(log.spinner, `${animation.playState} ${animation.effect.getComputedTiming().iterations} ${JSON.stringify(easingsOf(animation))}`);
        }
      }
      for (const animation of document.getAnimations()) {
        if (animation.playState !== "running") continue;
        if (animation.effect?.getComputedTiming?.().iterations !== Infinity) continue;
        if (stepped(animation)) continue;
        const inEditor = !!animation.effect?.target?.closest?.("[data-layer='editor']");
        note(inEditor ? log.smooth : log.smoothOutside, `${nameOf(animation)} ${JSON.stringify(easingsOf(animation))}`);
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  return {
    now: () => window.evaluate(() => ({ ...window.__frameWatch })),
    stop: () => window.evaluate(() => {
      const log = window.__frameWatch;
      window.__frameWatch = null;
      return log;
    }),
  };
}

test("while the template thumbnails are pending and while a save runs, no endless animation changes every frame", async () => {
  const watch = await watchFrames();
  await window.evaluate(() => window.__afterframeTest.setTool("frame"));
  const cells = window.locator("[data-frame-template]");
  await expect(cells.first()).toBeVisible();
  await expect.poll(async () => (await watch.now()).pendingFrames, { message: "a frame with the thumbnails pending" }).toBeGreaterThan(0);

  // A template applied and saved at once, the thumbnails still on their way where the
  // machine is slow (150's reference test).
  await call("applyFramePreset", "bar-id");
  const before = await call("getLastEncode");
  const file = path.join(tmp, "saved.png");
  await call("saveAs", file);
  await expect.poll(() => fs.existsSync(file), { timeout: 30_000 }).toBe(true);
  const after = await call("getLastEncode");
  expect(after.count, "the save encoded in the page").toBe(before.count + 1);

  const count = await cells.count();
  expect(count).toBeGreaterThan(10);
  await expect(cells.locator("img")).toHaveCount(count, { timeout: 30_000 });
  const log = await watch.stop();

  expect(log.pendingFrames, "frames with a thumbnail pending").toBeGreaterThan(0);
  expect(log.spinnerFrames, "frames with the save's spinner").toBeGreaterThan(0);
  expect(log.dotAnimated, "a pending thumbnail's dot is still").toEqual([]);
  expect(log.smooth, "endless animations in the editor not in steps").toEqual([]);
  // The spinner turns: an endless animation, a spoke at a time.
  expect(log.spinner.length, "the spinner's animation").toBeGreaterThan(0);
  for (const seen of log.spinner) expect(seen).toMatch(/^running Infinity .*steps\(8/);
  test.info().annotations.push({ type: "frames", description: `${log.frames} watched, ${log.pendingFrames} with thumbnails pending, ${log.spinnerFrames} with the spinner` });
  if (log.smoothOutside.length) test.info().annotations.push({ type: "outside the editor", description: log.smoothOutside.join("; ") });
});
