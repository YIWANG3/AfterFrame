// Batch collage — select many images, split into several collages, export all.
// Covers: batch default for large selections, grouping controls (size /
// remainder), per-page layout override, and the folder export pipeline
// (pick-directory IPC → per-page offscreen render → saveImage → quickRegister).

const { test, expect } = require("@playwright/test");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const sharp = require("sharp");
const { launchApp, closeApp, callTool, galleryCards } = require("./helpers/app");

// Real catalogs have HD previews off by default; the collage generates them
// lazily and patches them into the open canvases. The fixture ships with HD
// pre-baked, so strip it to exercise that thumbnail→HD swap path.
function stripHdPreviews(catalogDir) {
  execFileSync("sqlite3", [path.join(catalogDir, "catalog.sqlite3"), "DELETE FROM preview_entries WHERE kind = 'preview-hd'"]);
  fs.rmSync(path.join(catalogDir, "previews-hd"), { recursive: true, force: true });
}

// A page canvas repaints a frame after whatever changed it (a layout pick, a
// regroup, a swap, a preview finishing its decode), so a read taken right
// after the action can still see the old picture. Take a value once three
// reads in a row agree.
async function settled(read) {
  const reads = [];
  await expect.poll(async () => {
    reads.push(await read());
    return reads.length >= 3 && reads.slice(-3).every((v) => v === reads.at(-1));
  }, { timeout: 15_000, intervals: [300] }).toBe(true);
  return reads.at(-1);
}

// Every test past the second continues the batch session the one before it
// set up (grouping, per-page layout, swapped cells). Serial: one failure ends
// the chain instead of restarting the app and failing the rest for a state
// they never had.
test.describe.configure({ mode: "serial" });

test.describe("Batch collage", () => {
  let app, window, userDataDir, mcpPort;
  const exportDir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-collage-out-"));

  test.beforeAll(async () => {
    ({ app, window, userDataDir, mcpPort } = await launchApp({ testName: "collage-batch", prepareCatalog: stripHdPreviews }));
  });
  test.afterAll(async () => {
    await closeApp(app, userDataDir);
    fs.rmSync(exportDir, { recursive: true, force: true });
  });

  test("selection within the single-template limit opens in single mode", async () => {
    const cards = galleryCards(window);
    await cards.first().waitFor({ timeout: 15_000 });

    // 4 images ≤ 12 (single-canvas template max) → single mode
    await cards.nth(0).click();
    await cards.nth(3).click({ modifiers: ["Shift"] });
    await cards.nth(0).click({ button: "right" });
    await window.getByText(/^Collage$/).click();
    await expect(window.getByRole("button", { name: "Single", exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(window.locator("[data-testid='batch-page-card']")).toHaveCount(0);
    await expect(window.getByText("Images", { exact: true })).toBeVisible();
    await window.keyboard.press("Escape");
    await expect(window.getByRole("button", { name: "Single", exact: true })).not.toBeVisible();
  });

  test("selection beyond the single-template limit opens in batch mode", async () => {
    const cards = galleryCards(window);
    // All 14 seeded assets > 12 → batch mode by default: 14 ÷ 4 = 3 pages + 2 leftover
    await cards.nth(0).click();
    await cards.nth(13).click({ modifiers: ["Shift"] });
    await cards.nth(0).click({ button: "right" });
    await window.getByText(/^Collage$/).click();

    await expect(window.getByText("14 images · 4 per collage · 4 collages")).toBeVisible({ timeout: 10_000 });
    await expect(window.getByText("Page 1 · 4 images")).toBeVisible();

    // No flash while HD previews are generated and patched in: once page 1
    // has painted real photos, it must never fall back to placeholder-only
    // frames (that was the thumbnail→HD swap flashing grey).
    const frames = await window.evaluate(async () => {
      const c = document.querySelector("[data-testid='batch-page-card'] canvas");
      const ctx = c.getContext("2d");
      const sample = () => {
        const { data } = ctx.getImageData(0, 0, c.width, c.height);
        let bright = 0, n = 0;
        for (let i = 0; i < data.length; i += 4 * 61) { n++; if (data[i] + data[i + 1] + data[i + 2] > 60) bright++; }
        return bright / n;
      };
      const out = [];
      const t0 = performance.now();
      while (performance.now() - t0 < 3000) {
        out.push(sample());
        await new Promise((r) => setTimeout(r, 40));
      }
      return out;
    });
    const firstReal = frames.findIndex((f) => f > 0.3);
    expect(firstReal).toBeGreaterThanOrEqual(0);
    const regressions = frames.slice(firstReal).filter((f) => f < 0.1);
    expect(regressions).toEqual([]);
    await expect(window.getByText("Page 4 · 2 images")).toBeVisible();
    await expect(window.getByRole("button", { name: /Export 4 to folder/ })).toBeVisible();

    // Batch panel lists every image (like single mode) in a capped, internally
    // scrolling list — 14 rows would otherwise push the rest of the panel away.
    const list = window.locator("[data-testid='batch-panel'] [data-testid='collage-image-list']");
    await expect(list.locator("img")).toHaveCount(14);
    const { clientHeight, scrollHeight } = await list.evaluate((el) => ({ clientHeight: el.clientHeight, scrollHeight: el.scrollHeight }));
    expect(clientHeight).toBeLessThanOrEqual(264);
    expect(scrollHeight).toBeGreaterThan(clientHeight);

    // Grid is centered as a block, but rows fill left→right: the lone page on
    // the last row lines up with the first page's left edge (not centered).
    const pages = window.locator("[data-testid='batch-page-card']");
    const boxes = [];
    for (let i = 0; i < 4; i++) boxes.push(await pages.nth(i).boundingBox());
    const area = await pages.first().locator("xpath=../..").boundingBox();
    const row1 = boxes.filter((b) => Math.abs(b.y - boxes[0].y) < 2);
    // How many cards the grid can fit per row follows from the measured
    // widths, not from the window this was written on: the CI VM is narrower
    // than a laptop and previously wrapped where this assumed it would not.
    const gap = row1.length > 1 ? row1[1].x - (row1[0].x + row1[0].width) : 0;
    const fit = Math.max(1, Math.floor((area.width + gap) / (boxes[0].width + gap)));
    expect(row1.length).toBe(Math.min(4, fit));
    if (fit < 4) {
      // The first page of the second row starts under the first page of the
      // first — rows fill left to right; the block is centered, the rows are
      // not (page 4 is only at that column when three fit per row).
      const firstOnRow2 = boxes[fit];
      expect(firstOnRow2.y).toBeGreaterThan(boxes[0].y + boxes[0].height - 1); // wrapped to a new row
      expect(Math.abs(firstOnRow2.x - boxes[0].x)).toBeLessThan(2);            // …left-aligned with row 1
    }
    const rowRight = Math.max(...row1.map((b) => b.x + b.width));
    const leftGap = boxes[0].x - area.x;
    const rightGap = area.x + area.width - rowRight;
    expect(Math.abs(leftGap - rightGap)).toBeLessThan(40); // block roughly centered
  });

  test("group size and remainder controls regroup pages", async () => {
    // 14 ÷ 3 → 4 full pages + 2 leftover on their own page
    await window.getByRole("button", { name: "3", exact: true }).click();
    await expect(window.getByText("14 images · 3 per collage · 5 collages")).toBeVisible();
    await expect(window.getByText("Page 5 · 2 images")).toBeVisible();

    // Merge leftover into the last page → 4 pages, last one has 5
    await window.getByRole("button", { name: "Merge into last" }).click();
    await expect(window.getByText("14 images · 3 per collage · 4 collages")).toBeVisible();
    await expect(window.getByText("Page 4 · 5 images")).toBeVisible();

    // Drop leftover → 4 pages of 3
    await window.getByRole("button", { name: "Don't use" }).click();
    await expect(window.getByText("14 images · 3 per collage · 4 collages")).toBeVisible();
    await expect(window.getByText("Page 4 · 3 images")).toBeVisible();

    // Settle on 7-per-page → exactly 2 pages, no leftover, for the tests below
    await window.getByRole("button", { name: "Own page" }).click();
    await window.locator("input[type='number'][max='12']").fill("7");
    await expect(window.getByText("14 images · 7 per collage · 2 collages")).toBeVisible();
    await expect(window.getByText("Page 2 · 7 images")).toBeVisible();
  });

  test("panel layout applies to all pages; card button tweaks one page", async () => {
    // Pixel hash of a page canvas — lets us prove which pages re-rendered.
    const pixelsOf = (idx) => window.evaluate((i) => {
      const c = document.querySelectorAll("[data-testid='batch-page-card'] canvas")[i];
      const ctx = c.getContext("2d");
      const d = ctx.getImageData(0, 0, c.width, Math.min(c.height, 40)).data;
      let h = 0;
      for (let k = 0; k < d.length; k += 97) h = (h * 31 + d[k]) >>> 0;
      return h;
    }, idx);
    // The pages may still be drawing after the regroup above (on a slow CI VM
    // page 1 was read half drawn).
    const cards = window.locator("[data-testid='batch-page-card']");
    const p1a = await settled(() => pixelsOf(0));
    const p2a = await settled(() => pixelsOf(1));

    // Card button (hover-revealed) → popover scoped to that page
    await cards.nth(1).hover();
    await cards.nth(1).locator("[data-testid='page-layout-btn']").click();
    const popover = window.locator("[data-testid='page-layout-popover']");
    await expect(popover).toBeVisible();
    await expect(popover.getByText("Page 2 · 7 images")).toBeVisible();
    await popover.locator(".grid button").nth(2).click();
    await expect.poll(() => pixelsOf(1), { timeout: 3000 }).not.toBe(p2a);
    // A redraw of page 1 from the same update would be on screen by now:
    // the canvases paint on the next animation frame.
    await window.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect(await pixelsOf(0)).toBe(p1a); // page 1 untouched

    // Esc closes the popover; overlay stays open
    await window.keyboard.press("Escape");
    await expect(popover).toHaveCount(0);
    await expect(window.getByText("14 images · 7 per collage · 2 collages")).toBeVisible();

    // Panel layout → every page (page 2's tweak is replaced too)
    const p2b = await pixelsOf(1);
    const panelGrid = window.locator("[data-testid='batch-panel'] .grid").first();
    await panelGrid.locator("button").nth(1).click();
    await expect.poll(() => pixelsOf(0), { timeout: 3000 }).not.toBe(p1a);
    await expect.poll(() => pixelsOf(1), { timeout: 3000 }).not.toBe(p2b);
    // Restore the default template so export assertions below stay stable
    await panelGrid.locator("button").nth(0).click();
  });

  test("dragging a cell onto another page swaps the two images", async () => {
    const cards = window.locator("[data-testid='batch-page-card']");
    // Read back which image sits in a cell: the mean colour of the middle of
    // the cell (half its width and height), in backing-store pixels so the
    // DPR doesn't matter. A mean, not one pixel: inside a photo a single
    // pixel moves a lot with any change in how it is resampled (thumbnail →
    // HD, another crop); the mean of a patch barely does.
    const cellColor = (page, cell) => window.evaluate(([p, ci]) => {
      const c = document.querySelectorAll("[data-testid='batch-page-card'] canvas")[p];
      // 7-image default template "3 top + 4 bottom": cells 0–2 are the top
      // thirds, 3–6 the bottom quarters.
      const w = c.width / (ci < 3 ? 3 : 4), h = c.height / 2;
      const x0 = ((ci < 3 ? ci : ci - 3) + 0.25) * w, y0 = (ci < 3 ? 0.25 : 1.25) * h;
      const { data } = c.getContext("2d").getImageData(Math.floor(x0), Math.floor(y0), Math.floor(w / 2), Math.floor(h / 2));
      const sum = [0, 0, 0];
      for (let i = 0; i < data.length; i += 4) for (let k = 0; k < 3; k++) sum[k] += data[i + k];
      return sum.map((v) => Math.round(v / (data.length / 4))).join(",");
    }, [page, cell]);
    const near = (a, b) => a.split(",").every((v, i) => Math.abs(Number(v) - Number(b.split(",")[i])) <= 24);
    // The panel lists the pool in page order: page 1 is rows 0–6, page 2 rows 7–13.
    const listNames = () => window.locator("[data-testid='batch-panel'] [data-testid='collage-image-list'] span").allTextContents();

    // The test above ends by picking the default layout again, and the pages
    // repaint a frame after that. Read straight away, page 1 / cell 0 was
    // still the other layout's crop of its photo — never what the swap
    // brings back (every local run; on CI whenever the read beat the frame).
    const [before1, before2] = (await settled(async () => `${await cellColor(0, 0)}/${await cellColor(1, 0)}`)).split("/");
    expect(near(before1, before2)).toBe(false); // the two cells can be told apart
    const namesBefore = await listNames();

    // Drag page 1 / cell 0 → page 2 / cell 0
    const src = await cards.nth(0).locator("canvas").boundingBox();
    const dst = await cards.nth(1).locator("canvas").boundingBox();
    const from = { x: src.x + src.width / 6, y: src.y + src.height / 4 };
    const to = { x: dst.x + dst.width / 6, y: dst.y + dst.height / 4 };
    await window.mouse.move(from.x, from.y);
    await window.mouse.down();
    await window.mouse.move(from.x + 10, from.y + 10);
    await window.mouse.move(to.x, to.y, { steps: 8 });
    // Ghost thumbnail follows the cursor while dragging
    await expect(window.locator("img.object-cover.h-full.w-full").last()).toBeVisible();
    await window.mouse.up();

    // The two images traded places in the pool…
    const swapped = [...namesBefore];
    [swapped[0], swapped[7]] = [swapped[7], swapped[0]];
    await expect.poll(listNames, { timeout: 3000 }).toEqual(swapped);
    // …and both pages redrew with them. Within a tolerance: a page that just
    // received a photo draws its thumbnail until the HD preview decodes.
    await expect.poll(() => cellColor(0, 0).then((c) => near(c, before2)), { timeout: 3000 }).toBe(true);
    await expect.poll(() => cellColor(1, 0).then((c) => near(c, before1)), { timeout: 3000 }).toBe(true);
    // Page structure unchanged
    await expect(window.getByText("14 images · 7 per collage · 2 collages")).toBeVisible();
  });

  test("dragging inside a cell pans it; wheel zooms; the state follows the image", async () => {
    const cards = window.locator("[data-testid='batch-page-card']");
    const canvasHash = (page, x0, y0, w, h) => window.evaluate(([p, a, b, cw, ch]) => {
      const c = document.querySelectorAll("[data-testid='batch-page-card'] canvas")[p];
      const dpr = window.devicePixelRatio || 1;
      const d = c.getContext("2d").getImageData(Math.floor(a * dpr), Math.floor(b * dpr), Math.floor(cw * dpr), Math.floor(ch * dpr)).data;
      let hsh = 0;
      for (let k = 0; k < d.length; k += 53) hsh = (hsh * 31 + d[k]) >>> 0;
      return hsh;
    }, [page, x0, y0, w, h]);
    const box = await cards.nth(1).locator("canvas").boundingBox();
    // page 2 / cell 0 (top-left third in the 7-image "3 top + 4 bottom" template)
    const cellW = box.width / 3, cellH = box.height / 2;
    const region = [4, 4, cellW - 8, cellH - 8];
    const before = await canvasHash(1, ...region);
    const otherBefore = await canvasHash(1, cellW + 4, 4, cellW - 8, cellH - 8);

    // Small drag that stays inside the cell → pan, no swap
    const cx = box.x + cellW / 2, cy = box.y + cellH / 2;
    await window.mouse.move(cx, cy);
    await window.mouse.down();
    await window.mouse.move(cx + 6, cy + 4);
    await window.mouse.move(cx + 22, cy + 14, { steps: 4 });
    await window.mouse.up();
    await expect.poll(() => canvasHash(1, ...region), { timeout: 2000 }).not.toBe(before);
    expect(await canvasHash(1, cellW + 4, 4, cellW - 8, cellH - 8)).toBe(otherBefore); // neighbour untouched
    await expect(window.getByText("14 images · 7 per collage · 2 collages")).toBeVisible();
    const panned = await canvasHash(1, ...region);

    // Wheel over the cell → zoom. A small one (deltaY 20 is about ×1.06): the
    // next test counts on the 22px pan still leaving the cell's left edge bare.
    await window.mouse.move(cx, cy);
    await window.mouse.wheel(0, -20);
    await expect.poll(() => canvasHash(1, ...region), { timeout: 2000 }).not.toBe(panned);

    // Swap this (panned+zoomed) image with page 1 / cell 0. Pan/zoom is keyed
    // by image and shared across pages, so the exact same rendering must show
    // up in page 1 / cell 0 (both canvases share size + template).
    const tweaked = await canvasHash(1, ...region);
    const box1 = await cards.nth(0).locator("canvas").boundingBox();
    const p1DefaultOtherCell = await canvasHash(0, cellW + 4, 4, cellW - 8, cellH - 8);
    await window.mouse.move(cx, cy);
    await window.mouse.down();
    await window.mouse.move(cx + 8, cy + 8);
    await window.mouse.move(box1.x + cellW / 2, box1.y + cellH / 2, { steps: 8 });
    await window.mouse.up();
    await expect.poll(() => canvasHash(0, ...region), { timeout: 3000 }).toBe(tweaked);
    expect(await canvasHash(0, cellW + 4, 4, cellW - 8, cellH - 8)).toBe(p1DefaultOtherCell);
  });

  test("Highlight uncovered areas counts the panned cell across the pages", async () => {
    // The test above panned a photo 22px right and left it on page 1 / cell 0,
    // so the cell's left edge shows background. Every other cell is full.
    const cards = window.locator("[data-testid='batch-page-card']");
    const box = window.getByTestId("collage-show-gaps");
    const count = window.getByTestId("collage-gap-count");
    await expect(box).not.toBeChecked();
    await box.check();
    await expect(count).toHaveText("1 cell not fully covered");

    const canvasBox = await cards.nth(0).locator("canvas").boundingBox();
    const cellH = canvasBox.height / 2;
    // Mean colour of the left edge of page 1 / cell 0 (display px → backing store).
    const edge = () => window.evaluate(([h]) => {
      const c = document.querySelector("[data-testid='batch-page-card'] canvas");
      const dpr = window.devicePixelRatio || 1;
      const { data } = c.getContext("2d").getImageData(0, Math.round(h * 0.3 * dpr), Math.max(1, Math.round(3 * dpr)), Math.round(h * 0.4 * dpr));
      const sum = [0, 0, 0];
      for (let i = 0; i < data.length; i += 4) for (let k = 0; k < 3; k++) sum[k] += data[i + k];
      return sum.map((v) => Math.round(v / (data.length / 4)));
    }, [cellH]);
    await expect.poll(async () => {
      const [r, g, b] = await edge();
      return r > 120 && r - Math.max(g, b) > 40;
    }).toBe(true);

    await box.uncheck();
    await expect(count).toHaveCount(0);
    await expect.poll(async () => {
      const [r, g, b] = await edge();
      return r - Math.max(g, b) > 40;
    }).toBe(false);
  });

  // After the colour-reading tests above: they count on the fixture's order.
  test("Shuffle deals the pool into another order; the pages keep their structure", async () => {
    const listNames = () => window.locator("[data-testid='batch-panel'] [data-testid='collage-image-list'] span").allTextContents();
    const before = await listNames();
    await window.getByTestId("collage-shuffle").click();
    // Another order of the same photos, every time.
    await expect.poll(listNames).not.toEqual(before);
    const after = await listNames();
    expect([...after].sort()).toEqual([...before].sort());
    await window.getByTestId("collage-shuffle").click();
    await expect.poll(listNames).not.toEqual(after);
    await expect(window.getByText("14 images · 7 per collage · 2 collages")).toBeVisible();
    // A sort set afterwards wins; shuffling again drops back to a manual order.
    await window.getByRole("button", { name: "Filename", exact: true }).click();
    await expect.poll(listNames).toEqual([...before].sort());
    await window.getByTestId("collage-shuffle").click();
    await expect.poll(listNames).not.toEqual([...before].sort());
  });

  // Esc in the file-name field used to close the whole collage.
  test("Esc in the file-name field leaves the field, and the folder dialog follows the app's language", async () => {
    const naming = window.locator("[data-testid='batch-panel'] input[placeholder='collage']");
    await naming.click();
    await expect(naming).toBeFocused();
    await window.keyboard.press("Escape");
    await expect(naming).not.toBeFocused();
    await expect(window.getByText("14 images · 7 per collage · 2 collages")).toBeVisible();

    await window.evaluate(() => window.__afterframeTest.setLocale("zh-CN"));
    try {
      // The panel's layouts for seven photos, by their Chinese names.
      await expect(window.locator("[data-testid='batch-panel']").getByTitle("上 3 + 下 4", { exact: true })).toBeVisible({ timeout: 5_000 });
      // Stubbed to cancel, keeping what it was asked to show.
      await app.evaluate(({ dialog }) => {
        globalThis.__collageFolderDialog = null;
        dialog.showOpenDialog = async (...args) => {
          globalThis.__collageFolderDialog = args.at(-1);
          return { canceled: true, filePaths: [] };
        };
      });
      await window.getByRole("button", { name: /导出 2 张到文件夹/ }).click();
      await expect.poll(() => app.evaluate(() => {
        const shown = globalThis.__collageFolderDialog;
        return shown && [shown.title, shown.buttonLabel];
      })).toEqual(["选择导出文件夹", "导出到这里"]);
    } finally {
      await window.evaluate(() => window.__afterframeTest.setLocale("en"));
    }
    await expect(window.getByText("14 images · 7 per collage · 2 collages")).toBeVisible({ timeout: 5_000 });
  });

  test("export to folder writes one JPEG per page and registers them", async () => {
    // Stub the native directory picker (register() holds a reference to the
    // same dialog module object, so mutating it here reaches the handler).
    await app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
    }, exportDir);

    // Both page canvases have painted (the export itself waits for the HD
    // previews it draws from, CollageCanvas.exportToBlob).
    await expect(window.locator("[data-testid='batch-page-card']")).toHaveCount(2);
    await expect.poll(() => window.locator("[data-testid='batch-page-card'] canvas").evaluateAll(
      (canvases) => canvases.length === 2 && canvases.every((canvas) => canvas.width > 0),
    )).toBe(true);

    await window.getByRole("button", { name: /Export 2 to folder/ }).click();

    const expected = ["collage_01.jpg", "collage_02.jpg"].map((n) => path.join(exportDir, n));
    // sharp writes each page straight to its final name, so a file that
    // exists with bytes in it may still be mid-write (a slow CI runner read a
    // "premature end of JPEG" here). Wait until every file decodes.
    const metadataOf = async (file) => {
      try {
        return fs.existsSync(file) ? await sharp(file).metadata() : null;
      } catch {
        return null;
      }
    };
    await expect.poll(
      async () => (await Promise.all(expected.map(metadataOf))).every(Boolean),
      { timeout: 30_000 },
    ).toBe(true);

    // Default export: 4096px wide, 1:1 ratio
    for (const file of expected) {
      const meta = await metadataOf(file);
      expect(meta.format).toBe("jpeg");
      expect(meta.width).toBe(4096);
      expect(meta.height).toBe(4096);
    }
  });

  test("single mode still works after toggling", async () => {
    await window.getByRole("button", { name: "Single", exact: true }).click();
    // Single mode: page cards give way to the one editing canvas + image list
    await expect(window.locator("[data-testid='batch-page-card']")).toHaveCount(0);
    await expect(window.getByText("Images", { exact: true })).toBeVisible();
    await expect(window.getByText("14 images · 7 per collage · 2 collages")).not.toBeVisible();
    await window.getByRole("button", { name: "Batch", exact: true }).click();
    await expect(window.locator("[data-testid='batch-page-card']")).toHaveCount(2);
  });

  // Single mode draws twelve photos at most. The 13th on were neither drawn
  // nor exported, without a word, yet recorded as the collage's sources.
  test("single mode past twelve photos says so, and the export's sources are the twelve drawn", async () => {
    test.setTimeout(90_000);
    await window.getByRole("button", { name: "Single", exact: true }).click();
    const notice = window.getByTestId("collage-single-limit");
    await expect(notice).toContainText("Single holds up to 12 photos");
    const rows = window.getByTestId("collage-image-list").locator("> *");
    await expect(rows).toHaveCount(14);
    await expect(window.locator("[data-testid='collage-image-list'] > [data-left-out]")).toHaveCount(2);
    await expect(rows.nth(11)).not.toHaveAttribute("data-left-out");
    await expect(rows.nth(12)).toHaveAttribute("data-left-out", "true");
    const names = await rows.locator("span").allTextContents();

    const out = path.join(exportDir, "single14_collage.jpg");
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, out);
    await window.getByRole("button", { name: "Export", exact: true }).click();
    await expect(window.getByTestId("toast-card").filter({ hasText: "Collage exported" }).filter({ hasText: "single14_collage" }))
      .toBeVisible({ timeout: 30_000 });
    let found;
    await expect.poll(async () => {
      found = await callTool(mcpPort, "search_assets", { query: "single14_collage", limit: 5 });
      return found.count;
    }, { timeout: 15_000 }).toBe(1);
    const detail = await callTool(mcpPort, "get_asset", { asset_id: found.assets[0].asset_id });
    // By stem: the seeded video's source row carries no image_path.
    const stem = (name) => name.replace(/\.[^.]+$/, "");
    const sources = detail.collage_sources.map((src) => src.stem);
    expect(sources).toHaveLength(12);
    expect(sources.sort()).toEqual(names.slice(0, 12).map(stem).sort());

    // The notice's button is the way to use them all.
    await notice.getByRole("button", { name: "Switch to Batch", exact: true }).click();
    await expect(window.locator("[data-testid='batch-page-card']")).toHaveCount(2);
    await expect(notice).toHaveCount(0);
  });
});
