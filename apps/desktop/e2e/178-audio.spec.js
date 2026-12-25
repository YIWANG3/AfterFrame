// Standalone music is a library asset. Auditioning is deliberate and stays
// with the catalog while the user narrows the grid and looks at pictures.
// Everything here, including the short PCM recordings, is private to this run.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, showContactSheet, galleryCards, callTool, importAndWait } = require("./helpers/app");

const { clickLightboxControl, revealLightboxControl } = require("./helpers/lightbox");

function writeTrack(file, seconds, level = (i) => Math.sin(i / 2700) ** 2) {
  const rate = 8000;
  const bytes = rate * seconds * 2;
  const wav = Buffer.alloc(44 + bytes);
  wav.write("RIFF");
  wav.writeUInt32LE(bytes + 36, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(bytes, 40);
  for (let i = 0; i < bytes / 2; i++) {
    const envelope = level(i);
    wav.writeInt16LE(Math.round(8 * envelope * Math.sin(i / 8)), 44 + i * 2);
  }
  fs.writeFileSync(file, wav);
}

// Add an ID3v2.3 APIC frame to a playable PCM WAV. No encoder, ffmpeg or
// additional audio fixture is needed on either desktop platform.
function embedCover(file, jpeg) {
  const data = Buffer.concat([Buffer.from("\0image/jpeg\0\x03\0"), jpeg]);
  const frame = Buffer.alloc(10);
  frame.write("APIC");
  frame.writeUInt32BE(data.length, 4);
  const tag = Buffer.alloc(10);
  tag.write("ID3\x03");
  const size = frame.length + data.length;
  for (let i = 0; i < 4; i++) tag[9 - i] = (size >>> (i * 7)) & 0x7f;
  const chunk = Buffer.alloc(8);
  chunk.write("id3 ");
  chunk.writeUInt32LE(tag.length + size, 4);
  const wav = Buffer.concat([fs.readFileSync(file), chunk, tag, frame, data, Buffer.alloc(size % 2)]);
  wav.writeUInt32LE(wav.length - 8, 4);
  fs.writeFileSync(file, wav);
}

async function expectArt(container, source) {
  const art = container.locator("[data-audio-artwork] img");
  await expect(art).toBeVisible();
  await expect.poll(() => art.evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
  const path = (await art.getAttribute("src")).split("?")[0];
  expect(path).toMatch(/\.jpg$/i);
  if (source) expect(path).toBe(source);
  return path;
}

// Measure both edges in device pixels. Covers and the seek bar both draw
// one-pixel lines on a 3 px pitch, from 320 measured positions.
async function expectGrid(svg) {
  const path = svg.locator("path").first();
  await expect(path).toBeVisible();
  await expect(path).toHaveCSS("vector-effect", "non-scaling-stroke");
  const { width, viewport, scale, thickness, centers } = await path.evaluate((el) => ({
    width: el.ownerSVGElement.viewBox.baseVal.width,
    viewport: el.ownerSVGElement.getBoundingClientRect().width * devicePixelRatio,
    scale: devicePixelRatio,
    thickness: parseFloat(getComputedStyle(el).strokeWidth) * devicePixelRatio,
    centers: [...el.getAttribute("d").matchAll(/M([\d.]+)/g)].map((m) => Number(m[1])),
  }));
  const pitch = Math.round(3 * scale);
  expect(width).toBeCloseTo(viewport, 1);
  expect(thickness).toBeCloseTo(Math.round(scale));
  expect(centers.length).toBe(Math.min(320, Math.floor(width / pitch)));
  expect(centers.every((x) => Number.isInteger(x - Math.round(thickness) / 2))).toBe(true);
  expect(centers.slice(1).every((x, i) => x - centers[i] >= pitch)).toBe(true);
}

test("filter a mixed shoot, seek on the waveform and audition music while viewing photos", async () => {
  test.setTimeout(120_000);
  const ctx = await launchApp({ testName: "audio", catalogFixture: "empty" });
  const page = ctx.window;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-audio-"));
  try {
    writeTrack(path.join(dir, "Morning.WAV"), 60);
    writeTrack(path.join(dir, "Sundown.wav"), 40);
    embedCover(path.join(dir, "Sundown.wav"), fs.readFileSync(path.join(__dirname, "fixtures/test-image.jpg")));
    fs.copyFileSync(path.join(__dirname, "fixtures/test-image.jpg"), path.join(dir, "Morning.jpg"));
    fs.writeFileSync(path.join(dir, "Damaged.mp3"), "unreadable recording");
    await expect(page.locator("[data-toolbar-search]")).toBeVisible({ timeout: 15_000 });
    const result = await importAndWait(ctx.mcpPort, { image_dirs: [dir] });
    expect(result.status).toBe("succeeded");
    const { assets } = await callTool(ctx.mcpPort, "search_assets", { asset_type: "audio" });
    expect(assets).toHaveLength(3);
    expect(assets.find((item) => item.image_path.endsWith("Morning.WAV")).duration).toBeCloseTo(60);
    const gallery = galleryCards(page);
    const track = page.locator('[data-gallery-item][data-image-path$="Morning.WAV"]');
    const photo = page.locator('[data-gallery-item][data-image-path$="Morning.jpg"]');
    const player = page.locator("[data-audio-player]");
    const pause = player.getByRole("button", { name: "Pause" });
    await expect(gallery).toHaveCount(4, { timeout: 15_000 });
    await expect(track.getByText("1:00")).toBeVisible();
    await expect(track.locator("img, [data-preview-pending]")).toHaveCount(0);
    const envelope = "[data-audio-envelope]";
    await expect(track.locator(envelope)).toBeVisible();
    await expect(track.locator(envelope)).toHaveCSS("opacity", "0.78");
    await expectGrid(track.locator(envelope));
    const edge = track.locator(envelope).locator("use").last();
    await expect(edge).toBeVisible();
    await expect(edge).toHaveAttribute("href", "#" + await track.locator(envelope).locator("path").getAttribute("id"));
    await expect(track.locator(".audio-playhead")).toHaveCount(0);
    await expect(page.locator('[data-image-path$="Damaged.mp3"] [data-audio-placeholder]')).toBeVisible();
    await expect(track.locator(envelope)).toHaveCSS("stroke-linecap", "round");
    await expect(track.locator("[data-audio-artwork]")).toHaveText("");
    await expect(track.getByText("Morning", { exact: true })).toBeVisible();
    const sundown = page.locator('[data-gallery-item][data-image-path$="Sundown.wav"]');
    const cover = await expectArt(sundown);
    await expect(sundown.locator(envelope)).toHaveCount(0);
    await sundown.click();
    await expectArt(page.locator("[data-inspector-variant]"), cover);
    await track.click();
    await expect(page.locator("[data-inspector-variant]").locator(envelope)).toBeVisible();
    await expect(player).toHaveCount(0);
    // A track has no picture for the photo export to render.
    await page.keyboard.press("ControlOrMeta+Shift+E");
    await expect(page.getByText("Select a photo to export")).toBeVisible();
    await expect(page.getByRole("dialog", { name: /^Export \d+ photo/ })).toHaveCount(0);
    await page.keyboard.press("4");
    await expect(page.getByTestId("inspector-rating")).toHaveAttribute("data-value", "4");

    // The smallest zoom still includes the selected audio in a mixed gallery.
    const trackId = await track.getAttribute("data-asset-id");
    await showContactSheet(page, 0);
    await expect(page.getByTestId("gallery-scroll")).toHaveAttribute("data-count", "4");
    await expect(page.getByTestId("gallery-scroll")).toHaveAttribute("data-primary", trackId);
    await expect(page.locator("[data-inspector-variant]").locator(envelope)).toBeVisible();
    await page.keyboard.press("3");
    await expect(page.getByTestId("inspector-rating")).toHaveAttribute("data-value", "3");
    await page.keyboard.press("4");
    await expect(page.getByTestId("inspector-rating")).toHaveAttribute("data-value", "4");
    await page.keyboard.press("Escape");
    await expect(track).toHaveAttribute("data-selected", "true");

    await page.getByRole("button", { name: "Filters" }).click();
    await page.getByRole("button", { name: "Add filter", exact: true }).click();
    await page.locator('[data-facet-slot="asset_type"]').click();
    await page.keyboard.press("Escape");
    const type = page.locator('[data-facet-chip="asset_type"]');
    await type.click();
    const audioOption = page.locator('[data-facet-option="audio"]');
    await audioOption.click();
    await page.keyboard.press("Escape");
    await expect(gallery).toHaveCount(3);
    await expect(photo).toHaveCount(0);

    await track.click();
    await page.keyboard.press("Space");
    await expect(pause).toBeVisible();
    const waveform = player.locator("[data-waveform]");
    await expect(waveform).toBeVisible();
    const playhead = player.locator(".audio-playhead");
    await expect(playhead).toBeVisible();
    await expect(playhead).toHaveCSS("width", "1px");
    expect(await playhead.evaluate((el) => getComputedStyle(el, "::before").content)).toBe("none");
    // Check actual motion between media events without assuming a particular refresh rate.
    await expect.poll(() => player.evaluate(async (el) => {
      const audio = el.querySelector("audio");
      const line = el.querySelector(".audio-playhead");
      const positions = new Set();
      let updates = 0;
      const count = () => updates++;
      audio.addEventListener("timeupdate", count);
      for (let i = 0; i < 12; i++) {
        await new Promise(requestAnimationFrame);
        positions.add(line.getBoundingClientRect().x);
      }
      audio.removeEventListener("timeupdate", count);
      return positions.size - updates;
    })).toBeGreaterThan(2);
    // The wide seek bar must not thicken either the played or unplayed bars.
    const strokes = waveform.locator("path");
    await expect(strokes).toHaveCount(2);
    await expectGrid(waveform);
    await expect(strokes.last()).toHaveCSS("vector-effect", "non-scaling-stroke");
    await expect(strokes.last()).toHaveCSS("stroke-width", await strokes.first().evaluate((el) => getComputedStyle(el).strokeWidth));
    await expect(strokes.last()).toHaveAttribute("d", await strokes.first().getAttribute("d"));
    await page.keyboard.press("Space");
    await expect(player.getByRole("button", { name: "Play", exact: true })).toBeVisible();
    const volume = player.getByRole("slider", { name: "Volume" });
    await volume.click();
    await expect.poll(async () => Number(await volume.inputValue())).toBeCloseTo(0.5, 1);
    const seek = player.getByRole("slider", { name: "Seek" });
    const beforeSeek = await playhead.boundingBox();
    await seek.click();
    await expect(seek).toHaveAttribute("aria-valuetext", /0:(29|30|31)/);
    const bounds = await waveform.boundingBox();
    const afterSeek = await playhead.boundingBox();
    expect(afterSeek.x).toBeGreaterThan(beforeSeek.x);
    expect(Math.abs(afterSeek.x - bounds.x - bounds.width / 2)).toBeLessThan(2);
    await playhead.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect((await playhead.boundingBox()).x).toBeCloseTo(afterSeek.x);
    await player.getByRole("button", { name: "Play", exact: true }).click();
    await expect(pause).toBeVisible();

    await type.click();
    await audioOption.click();
    await page.keyboard.press("Escape");
    await photo.dblclick();
    await expect(page.locator("[data-lightbox-viewport]")).toBeVisible();
    await expect(pause).toBeVisible();
    await expect(player).toContainText("Morning.WAV");
    await pause.click();
    const play = player.getByRole("button", { name: "Play", exact: true });
    await expect(play).toBeVisible();
    // The only photo neighbours an audio item whichever way the import
    // sorted the files. Walking past it must not start, switch or seek music.
    const stripPhoto = page.locator('button[title="Morning.jpg"]');
    const first = await stripPhoto.evaluate((el) => !el.previousElementSibling);
    const pausedAt = await seek.inputValue();
    const monochrome = page.getByRole("button", { name: "Black and white preview", includeHidden: true });
    await clickLightboxControl(page, monochrome);
    await page.keyboard.press(first ? "ArrowRight" : "ArrowLeft");
    await expect(page.locator("[data-lightbox-viewport] [data-audio-artwork]")).toBeVisible();
    await expect(monochrome).toHaveCount(0);
    await expect(page.locator("[data-lightbox-photo]")).toHaveCount(0);
    await expect(play).toBeVisible();
    await expect(player).toContainText("Morning.WAV");
    await page.keyboard.press(first ? "ArrowLeft" : "ArrowRight");
    await expect(stripPhoto).toHaveAttribute("data-on", "true");
    await expect(monochrome).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator('[data-lightbox-layer="preview"]')).toBeVisible();
    await expect(play).toBeVisible();
    await expect(seek).toHaveValue(pausedAt);
    await play.click();
    await expect(pause).toBeVisible();
    const stripTrack = page.locator('button[title="Sundown.wav"]');
    await clickLightboxControl(page, stripTrack);
    await expectArt(stripTrack, cover);
    // Thumbnails too small for a waveform show a note instead.
    await expect(page.locator('button[title="Morning.WAV"]').locator("[data-audio-note]")).toBeVisible();
    await expect(page.locator('button[title="Morning.WAV"]').locator(envelope)).toHaveCount(0);
    await expectArt(page.locator("[data-lightbox-viewport]"), cover);
    await expect(player.locator("img")).toHaveCount(0);
    await expect(player.locator("[data-audio-note]")).toBeVisible();
    await expect(player.locator(envelope)).toHaveCount(0);
    await expect(player).toContainText("Morning.WAV");
    const coverToggle = page.getByRole("button", { name: /Play or pause/ });
    await expect(coverToggle).toHaveAttribute("aria-pressed", "false");
    await coverToggle.click();
    await expect(coverToggle).toHaveAttribute("aria-pressed", "true");
    await expect(player).toContainText("Sundown.wav");
    await expectArt(player, cover);
    await expect(pause).toBeVisible();
    await seek.click();
    await clickLightboxControl(page, stripPhoto);
    await expect(page.locator('[data-lightbox-layer="preview"]')).toBeVisible();
    await expect(player).toContainText("Sundown.wav");
    await expect(pause).toBeVisible();
    await expect.poll(async () => Number(await seek.inputValue())).toBeGreaterThan(18);
    await page.keyboard.press("Escape");
    await track.dblclick();
    await expect(player).toContainText("Morning.WAV");
    await expect(pause).toBeVisible();
    await expect(page.locator("audio")).toHaveCount(1);
    await player.getByRole("button", { name: "Close player" }).click();
    await expect(page.locator("audio")).toHaveCount(0);

    await page.locator('[data-gallery-item][data-image-path$="Damaged.mp3"]').dblclick();
    await expect(player.getByRole("alert")).toContainText("Can’t play");
    await track.dblclick();
    await expect(pause).toBeVisible();
    await expect(player.getByRole("alert")).toHaveCount(0);
    const other = path.join(ctx.userDataDir, "other.afcatalog");
    fs.mkdirSync(other);
    // Stub only the native file picker. Use the app's switch so both the
    // renderer and the sidecar actually change catalogs.
    await ctx.app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
    }, other);
    await page.keyboard.press("ControlOrMeta+,");
    await page.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "Library", exact: true }).click();
    await expect(page.locator('[data-format-list="audio"]')).toContainText("mp3");
    await page.getByRole("button", { name: "Open…", exact: true }).click();
    await expect(player).toHaveCount(0, { timeout: 15_000 });
  } finally {
    await closeApp(ctx.app, ctx.userDataDir);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test("uncovered sounds get distinct cached envelopes before playback and refresh after replacement", async () => {
  const ctx = await launchApp({ testName: "audio-covers", catalogFixture: "empty" });
  const page = ctx.window;
  const dir = path.join(ctx.userDataDir, "sounds");
  fs.mkdirSync(dir);
  const hit = path.join(dir, "Attack.wav");
  const tail = path.join(dir, "Tail.wav");
  try {
    writeTrack(hit, 1, (i) => Number(i < 400));
    writeTrack(tail, 1, (i) => Number(i >= 7600));
    const attack = page.locator('[data-gallery-item][data-image-path$="Attack.wav"]');
    const release = page.locator('[data-gallery-item][data-image-path$="Tail.wav"]');
    const bars = "[data-audio-envelope] path";
    await expect(page.locator("[data-toolbar-search]")).toBeVisible({ timeout: 15_000 });
    await importAndWait(ctx.mcpPort, { image_dirs: [dir] });
    await expect(attack.locator(bars)).toBeVisible();
    const shape = await attack.locator(bars).getAttribute("d");
    expect(shape).toMatch(/^M[\d.]+ 6v60.*M[\d.]+ 36v0$/);
    await expect(release.locator(bars)).toHaveAttribute("d", /^M[\d.]+ 36v0.*M[\d.]+ 6v60$/);
    await expect(page.locator("audio")).toHaveCount(0);

    // A cold renderer can draw the covers even with decoding unavailable.
    await page.addInitScript(() => {
      window.restoreAudioDecoder = window.OfflineAudioContext;
      window.OfflineAudioContext = undefined;
    });
    await page.reload();
    await expect(attack.locator(bars)).toHaveAttribute("d", shape, { timeout: 15_000 });
    await expect(release.locator(bars)).toHaveAttribute("d", /^M[\d.]+ 36v0.*M[\d.]+ 6v60$/);

    // Replace it with a longer recording, loud only in the second half.
    await page.evaluate(() => { window.OfflineAudioContext = window.restoreAudioDecoder; });
    writeTrack(hit, 2, (i) => Number(i >= 8000));
    await importAndWait(ctx.mcpPort, { image_dirs: [dir] });
    await expect(attack.getByText("0:02")).toBeVisible({ timeout: 15_000 });
    await expect(attack.locator(bars)).toHaveAttribute("d", /^M[\d.]+ 36v0.*M[\d.]+ 6v60$/);
    const heights = [...(await attack.locator(bars).getAttribute("d")).matchAll(/v(\d+)/g)].map((m) => Number(m[1]));
    const half = Math.floor(heights.length / 2);
    expect(heights.slice(0, half)).toEqual(Array(half).fill(0));
    expect(heights.slice(-half)).toEqual(Array(half).fill(60));
    await expect(release.locator(bars)).toHaveAttribute("d", /^M[\d.]+ 36v0.*M[\d.]+ 6v60$/);
  } finally {
    await closeApp(ctx.app, ctx.userDataDir);
  }
});

test("the last row of a scrolling gallery and the filmstrip stay above the player", async () => {
  const ctx = await launchApp({ testName: "audio-layout", catalogFixture: "empty" });
  const page = ctx.window;
  try {
    const dir = path.join(ctx.userDataDir, "shoot");
    fs.mkdirSync(dir);
    writeTrack(path.join(dir, "Music.wav"), 60);
    await expect(page.locator("[data-toolbar-search]")).toBeVisible({ timeout: 15_000 });
    await importAndWait(ctx.mcpPort, { image_dirs: [dir] });
    const gallery = page.getByTestId("gallery-scroll");
    const player = page.locator("[data-audio-player]");
    const height = () => gallery.evaluate((el) => el.clientHeight);
    await expect(galleryCards(page)).toHaveCount(1);
    const fullHeight = await height();
    await galleryCards(page).first().dblclick();
    await expect(player.getByRole("button", { name: "Pause" })).toBeVisible();
    // A pane like the others: one 8px gutter on three sides and above it.
    const dock = await player.boundingBox();
    const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    expect(dock.height).toBe(56);
    expect(dock.x).toBe(8);
    expect(dock.width).toBe(viewport.width - 16);
    expect(dock.y + dock.height).toBe(viewport.height - 8);
    await expect(player).toHaveCSS("border-radius", "18px");
    await expect.poll(height).toBe(fullHeight - dock.height - 8);

    for (let i = 0; i < 36; i++) {
      fs.copyFileSync(path.join(__dirname, "fixtures/test-image.jpg"), path.join(dir, "photo-" + i + ".jpg"));
    }
    await importAndWait(ctx.mcpPort, { image_dirs: [dir] });
    await expect.poll(() => gallery.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    await gallery.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    const last = galleryCards(page).last();
    await expect(last).toBeInViewport({ ratio: 0.99 });
    const row = await last.boundingBox();
    expect(row.y + row.height).toBeLessThanOrEqual(dock.y);
    expect(await player.boundingBox()).toEqual(dock);

    await gallery.locator('[data-gallery-item][data-image-path$=".jpg"]').last().dblclick();
    const strip = page.locator(".lightbox-filmstrip");
    await revealLightboxControl(page, strip);
    const film = await strip.boundingBox();
    expect(film.y + film.height).toBeLessThanOrEqual(dock.y);
    await player.getByRole("button", { name: "Pause" }).click();
    expect(await player.boundingBox()).toEqual(dock);
    await page.keyboard.press("Escape");
    await expect(strip).toHaveCount(0);
    await expect.poll(height).toBe(fullHeight - dock.height - 8);
    await player.getByRole("button", { name: "Close player" }).click();
    await expect.poll(height).toBe(fullHeight);
  } finally {
    await closeApp(ctx.app, ctx.userDataDir);
  }
});

test("a track's cover plays it and shows which track is in the player", async () => {
  const ctx = await launchApp({ testName: "audio-now-playing", catalogFixture: "empty" });
  const page = ctx.window;
  try {
    const dir = path.join(ctx.userDataDir, "music");
    fs.mkdirSync(dir);
    writeTrack(path.join(dir, "First.wav"), 30);
    writeTrack(path.join(dir, "Second.wav"), 30);
    await expect(page.locator("[data-toolbar-search]")).toBeVisible({ timeout: 15_000 });
    await importAndWait(ctx.mcpPort, { image_dirs: [dir] });
    const first = page.locator('[data-gallery-item][data-image-path$="First.wav"]');
    const second = page.locator('[data-gallery-item][data-image-path$="Second.wav"]');
    const player = page.locator("[data-audio-player]");
    const overlay = (card) => card.locator("[data-audition-button]");
    const mark = (card) => overlay(card).locator("[data-audition-glyph]");
    const play = player.getByRole("button", { name: "Play", exact: true });
    await expect(galleryCards(page)).toHaveCount(2, { timeout: 15_000 });

    // The mark shows only under the pointer, and passing over makes no sound.
    await page.mouse.move(0, 0);
    await expect(overlay(first)).toHaveCSS("opacity", "0");
    await first.hover();
    await expect(overlay(first)).toHaveCSS("opacity", "1");
    await expect(player).toHaveCount(0);
    await mark(first).click();
    await expect(player.getByRole("button", { name: "Pause" })).toBeVisible();
    await expect(player).toContainText("First");
    await expect(first).toHaveAttribute("data-selected", "true");
    await expect(first.locator('[data-now-playing="playing"]')).toBeVisible();
    await expect(second.locator("[data-now-playing]")).toHaveCount(0);

    // Its cover lights up to where it has played; the others stay still.
    const position = (card) => card.locator(".sound-artwork").evaluate((el) => el.style.getPropertyValue("--audio-progress"));
    await expect(first.locator("[data-cover-played]")).toHaveCount(1);
    await expect(second.locator("[data-cover-played]")).toHaveCount(0);
    const started = Number(await position(first));
    await expect.poll(async () => Number(await position(first))).toBeGreaterThan(started);
    expect(await position(second)).toBe("");

    // Away from the pointer the playing track keeps its mark, as a pause.
    await page.mouse.move(0, 0);
    await expect(overlay(first)).toHaveCSS("opacity", "1");
    await expect(overlay(second)).toHaveCSS("opacity", "0");
    await expect(first.getByRole("button", { name: "Pause First" })).toBeVisible();

    // The Inspector's cover is the same control.
    const inspector = page.locator("[data-inspector-variant]");
    await inspector.getByRole("button", { name: "Pause First" }).click();
    await expect(play).toBeVisible();
    await expect(first.locator('[data-now-playing="paused"]')).toBeVisible();
    await expect(inspector.getByRole("button", { name: "Play First" })).toBeVisible();
    const pausedAt = await position(first);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect(await position(first)).toBe(pausedAt);

    // Another cover replaces the track; a double-click on it is one press.
    await second.hover();
    await mark(second).click();
    await expect(player).toContainText("Second");
    await expect(second.locator('[data-now-playing="playing"]')).toBeVisible();
    await expect(first.locator("[data-now-playing]")).toHaveCount(0);
    await expect(first.locator("[data-cover-played]")).toHaveCount(0);
    expect(await position(first)).toBe("");
    await expect(second.locator("[data-cover-played]")).toHaveCount(1);
    await mark(second).dblclick();
    await expect(play).toBeVisible();
    await expect(second.locator('[data-now-playing="paused"]')).toBeVisible();
    await expect(page.locator("audio")).toHaveCount(1);

    await player.getByRole("button", { name: "Close player" }).click();
    await expect(page.locator("[data-now-playing]")).toHaveCount(0);
    await page.mouse.move(0, 0);
    await expect(overlay(second)).toHaveCSS("opacity", "0");
  } finally {
    await closeApp(ctx.app, ctx.userDataDir);
  }
});

test("an Opus recording shows its title, length and waveform, and plays", async () => {
  const ctx = await launchApp({ testName: "audio-opus", catalogFixture: "empty" });
  const page = ctx.window;
  try {
    const dir = path.join(ctx.userDataDir, "music");
    fs.mkdirSync(dir);
    fs.copyFileSync(path.join(__dirname, "fixtures/formats/tone.opus"), path.join(dir, "download.opus"));
    await expect(page.locator("[data-toolbar-search]")).toBeVisible({ timeout: 15_000 });
    await importAndWait(ctx.mcpPort, { image_dirs: [dir] });
    const track = page.locator('[data-gallery-item][data-image-path$="download.opus"]');
    const player = page.locator("[data-audio-player]");
    await expect(track.getByText("Night Drive", { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(track.getByText("0:03")).toBeVisible();
    await expectGrid(track.locator("[data-audio-envelope]"));
    await track.dblclick();
    await expect(player).toContainText("Sea Breeze");
    await expect.poll(() => page.locator("audio").evaluate((el) => el.currentTime)).toBeGreaterThan(0.2);
    await expect(player.getByRole("alert")).toHaveCount(0);
  } finally {
    await closeApp(ctx.app, ctx.userDataDir);
  }
});
