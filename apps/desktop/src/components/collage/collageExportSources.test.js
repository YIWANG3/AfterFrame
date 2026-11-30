import { describe, expect, it, vi } from "vitest";

import { canDrawOriginal, exportCellImages, visibleSourceRect } from "./collageExportSources";
import { drawCellImage, drawCollageCells, getImageRect } from "./collageRender";

const photo = { asset_id: "a1", asset_type: "image", image_path: "/photos/a1.jpg" };
// A 3:2 HD preview on screen, as the sidecar makes it (2000 on the long edge).
const hd = { naturalWidth: 2000, naturalHeight: 1333 };
// Left / Right at 4096: each cell is 2048 × 4096, so a 3:2 photo is drawn
// 6144 × 4096, three times the preview.
const leftCell = { x: 0, y: 0, w: 2048, h: 4096 };
const leftTemplateCell = { x: 0, y: 0, w: 0.5, h: 1 };
const still = { pan: { x: 0, y: 0 }, zoom: 1 };

function fakeBitmap(width, height) {
  return { width, height, close: vi.fn() };
}

function exportOne(overrides = {}) {
  const full = overrides.full || fakeBitmap(6000, 4000);
  const loadOriginal = overrides.loadOriginal || vi.fn(async () => full);
  const crop = vi.fn(async (_full, v) => ({ ...fakeBitmap(v.destW, v.destH), v }));
  const run = exportCellImages({
    items: [overrides.item || photo],
    images: [overrides.image || hd],
    sourcePaths: [overrides.sourcePath || "/previews-hd/a1.jpg"],
    cells: [leftTemplateCell],
    cellRects: [leftCell],
    states: [overrides.state || still],
    gap: overrides.gap || 0,
    edgeBlend: overrides.edgeBlend || 0,
    loadOriginal,
    crop,
  });
  return { run, full, loadOriginal, crop };
}

describe("visibleSourceRect", () => {
  it("is the part of the photo inside the cell, in source pixels, with a margin", () => {
    // 6144 × 4096 drawn centred in a 2048-wide cell: the middle third shows.
    const draw = { x: -2048, y: 0, w: 6144, h: 4096 };
    const v = visibleSourceRect(draw, leftCell, 6000, 4000);
    expect(v).toMatchObject({ sx: 2000 - 2, sy: 0, sw: 2000 + 4, sh: 4000 });
    // Source 1998 lands at export -2.05 and 4002 at 2050.05: drawn to whole
    // export pixels, -2 to 2050, at the export's scale (6144 / 6000).
    expect([v.destW, v.destH]).toEqual([2052, 4096]);
    expect(v.region).toEqual({ x: 2046 / 6144, y: 0, w: 2052 / 6144, h: 1 });
  });

  it("lands on whole export pixels, under a pixel from where the source pixels fall", () => {
    const draw = { x: -2048.77, y: 13.4, w: 6145.5, h: 4096.3 };
    const v = visibleSourceRect(draw, { x: 0, y: 13.4, w: 2048, h: 3000 }, 6000, 4000);
    const x0 = draw.x + v.region.x * draw.w;
    const y0 = draw.y + v.region.y * draw.h;
    expect(x0).toBeCloseTo(Math.round(x0), 6);
    expect(y0).toBeCloseTo(Math.round(y0), 6);
    expect(v.region.w * draw.w).toBeCloseTo(v.destW, 6);
    expect(v.region.h * draw.h).toBeCloseTo(v.destH, 6);
    expect(Math.abs(x0 - (draw.x + (v.sx / 6000) * draw.w))).toBeLessThanOrEqual(0.5);
    expect(Math.abs(v.destW - (v.sw / 6000) * draw.w)).toBeLessThanOrEqual(1);
  });

  it("is null when the photo is panned out of the cell", () => {
    expect(visibleSourceRect({ x: 3000, y: 0, w: 6144, h: 4096 }, leftCell, 6000, 4000)).toBeNull();
  });
});

describe("canDrawOriginal", () => {
  it("is a photo an <img> can show whose file is on disk", () => {
    expect(canDrawOriginal(photo)).toBe(true);
    expect(canDrawOriginal({ ...photo, image_path: "/photos/a1.HEIC" })).toBe(true);
    expect(canDrawOriginal({ ...photo, asset_type: "raw", image_path: "/photos/a1.CR3" })).toBe(false);
    expect(canDrawOriginal({ ...photo, asset_type: "video", image_path: "/photos/a1.mov" })).toBe(false);
    expect(canDrawOriginal({ ...photo, exists_on_disk: false })).toBe(false);
    expect(canDrawOriginal(null)).toBe(false);
  });
});

describe("exportCellImages", () => {
  it("draws a cell the preview leaves short from the visible part of the original, in the preview's place", async () => {
    const { run, full, crop } = exportOne();
    const out = await run;
    expect(out.fromOriginal).toEqual([0]);
    const img = out.images[0];
    // The geometry is still the preview's: the same draw rect as on screen.
    expect([img.naturalWidth, img.naturalHeight]).toEqual([2000, 1333]);
    expect(getImageRect(img, leftCell, still.pan, still.zoom)).toEqual(getImageRect(hd, leftCell, still.pan, still.zoom));
    const v = crop.mock.calls[0][1];
    expect(v).toMatchObject({ sy: 0, sh: 4000 });
    expect(img.region).toEqual(v.region);
    // Only the crop is kept; the full decode is freed at once, the crop on release.
    expect(full.close).toHaveBeenCalledTimes(1);
    expect(img.source.close).not.toHaveBeenCalled();
    out.release();
    expect(img.source.close).toHaveBeenCalledTimes(1);
  });

  it("draws the region where the whole photo would have been", () => {
    const calls = [];
    const ctx = {
      save() {}, restore() {}, beginPath() {}, rect() {}, clip() {},
      drawImage: (...args) => calls.push(args),
    };
    const source = { width: 2052, height: 4096 };
    const region = { x: 0.333, y: 0, w: 0.334, h: 1 };
    drawCellImage(ctx, { naturalWidth: 2000, naturalHeight: 1333, source, region }, leftCell, still.pan, 1, 0);
    const draw = getImageRect(hd, leftCell, still.pan, 1);
    expect(calls).toEqual([[source, draw.x + region.x * draw.w, draw.y, region.w * draw.w, draw.h]]);
  });

  it("reaches as far as the edge blend does", async () => {
    const { run, crop } = exportOne({ edgeBlend: 200 });
    await run;
    // The cell's image reaches 100 px past its shared (right) edge.
    const v = crop.mock.calls[0][1];
    const draw = getImageRect(hd, { x: 0, y: 0, w: 2148, h: 4096 }, still.pan, 1);
    expect(v.sx + v.sw).toBe(Math.ceil((2148 - draw.x) / draw.w * 6000) + 2);
  });

  it("keeps the preview where it is big enough", async () => {
    // A 3 × 3 cell at 4096 is 1365 square: a 3:2 preview is drawn 2048 wide.
    const smallCell = { x: 0, y: 0, w: 1365, h: 1365 };
    const loadOriginal = vi.fn();
    const out = await exportCellImages({
      items: [photo], images: [hd], sourcePaths: ["/hd.jpg"], cells: [leftTemplateCell], cellRects: [smallCell],
      states: [still], loadOriginal,
    });
    expect(loadOriginal).not.toHaveBeenCalled();
    expect(out.images[0]).toBe(hd);
    expect(out.fromOriginal).toEqual([]);
  });

  it("zooming into a cell can call for the original", async () => {
    const smallCell = { x: 0, y: 0, w: 1365, h: 1365 };
    const loadOriginal = vi.fn(async () => fakeBitmap(6000, 4000));
    const out = await exportCellImages({
      items: [photo], images: [hd], sourcePaths: ["/hd.jpg"], cells: [leftTemplateCell], cellRects: [smallCell],
      states: [{ pan: { x: 0, y: 0 }, zoom: 2 }], loadOriginal, crop: async (_f, v) => fakeBitmap(v.destW, v.destH),
    });
    expect(out.fromOriginal).toEqual([0]);
  });

  it("keeps the preview for a RAW, a missing original, or one already on screen", async () => {
    for (const overrides of [
      { item: { ...photo, asset_type: "raw", image_path: "/photos/a1.CR3" } },
      { item: { ...photo, exists_on_disk: false } },
      { sourcePath: photo.image_path },
    ]) {
      const { run, loadOriginal } = exportOne(overrides);
      const out = await run;
      expect(loadOriginal).not.toHaveBeenCalled();
      expect(out.images[0]).toBe(hd);
    }
  });

  it("keeps the preview when the catalog says the original is no bigger", async () => {
    const { run, loadOriginal } = exportOne({ item: { ...photo, image_metadata: { width: 2100, height: 1400 } } });
    const out = await run;
    expect(loadOriginal).not.toHaveBeenCalled();
    expect(out.images[0]).toBe(hd);
  });

  it("falls back to the preview when the original fails, is no bigger, or is another shape", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const failed = exportOne({ loadOriginal: vi.fn(async () => { throw new Error("HTTP 404"); }) });
      expect((await failed.run).images[0]).toBe(hd);
      for (const full of [fakeBitmap(2000, 1333), fakeBitmap(4000, 6000)]) {
        const { run, crop } = exportOne({ full });
        const out = await run;
        expect(out.images[0]).toBe(hd);
        expect(crop).not.toHaveBeenCalled();
        expect(full.close).toHaveBeenCalledTimes(1);
      }
    } finally {
      warn.mockRestore();
    }
  });

  it("feeds drawCollageCells, which draws plain and region images side by side", async () => {
    const { run } = exportOne();
    const out = await run;
    const drawn = [];
    const ctx = { save() {}, restore() {}, beginPath() {}, rect() {}, clip() {}, drawImage: (img) => drawn.push(img) };
    const plain = { naturalWidth: 600, naturalHeight: 400 };
    drawCollageCells(ctx, {
      cells: [leftTemplateCell, { x: 0.5, y: 0, w: 0.5, h: 1 }],
      cellRects: [leftCell, { x: 2048, y: 0, w: 2048, h: 4096 }],
      images: [out.images[0], plain], states: [still, still],
      gap: 0, borderRadius: 0, edgeBlend: 0, pageW: 4096, pageH: 4096,
    });
    expect(drawn).toEqual([out.images[0].source, plain]);
  });
});
