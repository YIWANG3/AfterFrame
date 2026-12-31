import { describe, expect, it } from "vitest";

import { buildLightboxSources, compareSource, needsRawDetail, opensOnThumbnail, rawRegion, resolveLightboxLogicalSize, viewBetween } from "./lightboxView";

it("waits until the displayed RAW outgrows its HD, including on a Retina display", () => {
  const hd = { naturalWidth: 2918, naturalHeight: 3888 };
  expect(needsRawDetail(11664, 8750, hd, 1 / 3, 1)).toBe(false);
  expect(needsRawDetail(11664, 8750, hd, 0.25, 2)).toBe(true);
  expect(needsRawDetail(8750, 11664, hd, 1, 1)).toBe(true);
  expect(needsRawDetail(3900, 2918, hd, 2, 2)).toBe(false);
  expect(needsRawDetail(0, 0, hd, 2, 2)).toBe(false);
  expect(needsRawDetail(11664, 8750, null, 1, 1)).toBe(false);
});

describe("lightbox source selection", () => {
  it("uses the 512px preview for interaction and reserves the original for detail", () => {
    expect(buildLightboxSources({
      asset_type: "image",
      exists_on_disk: true,
      image_path: "/photos/original.jpg",
      preview_hd_path: "/catalog/preview-hd.jpg",
      preview_path: "/catalog/preview.jpg",
    })).toEqual({
      baseSources: [
        "/catalog/preview.jpg",
        "/catalog/preview-hd.jpg",
        "/photos/original.jpg",
      ],
      detailPath: "/photos/original.jpg",
    });
  });

  it("falls back to the HD preview when the 512px preview is missing", () => {
    expect(buildLightboxSources({
      asset_type: "image",
      exists_on_disk: true,
      image_path: "/photos/original.jpg",
      preview_hd_path: "/catalog/preview-hd.jpg",
    })).toEqual({
      baseSources: ["/catalog/preview-hd.jpg", "/photos/original.jpg"],
      detailPath: "/photos/original.jpg",
    });
  });

  it("falls back to the original as base when previews are missing", () => {
    expect(buildLightboxSources({
      asset_type: "image",
      exists_on_disk: true,
      image_path: "/photos/original.jpg",
    })).toEqual({
      baseSources: ["/photos/original.jpg"],
      detailPath: null,
    });
  });

  it("does not try to layer an undecodable RAW original", () => {
    expect(buildLightboxSources({
      asset_type: "raw",
      image_path: "/photos/source.cr3",
      preview_hd_path: "/catalog/source.jpg",
      preview_path: "/catalog/source-small.jpg",
    })).toEqual({
      baseSources: ["/catalog/source.jpg", "/catalog/source-small.jpg"],
      detailPath: null,
    });
  });

  it("keeps a paged RAW's HD as a detail layer and fallback even when offline", () => {
    const raw = { asset_type: "raw", preview_hd_path: "cached.jpg", exists_on_disk: false };
    expect(buildLightboxSources({ ...raw, preview_path: "small.jpg" }, { layerRawHd: true })).toEqual({
      baseSources: ["small.jpg", "cached.jpg"],
      detailPath: "cached.jpg",
    });
    expect(buildLightboxSources(raw, { layerRawHd: true })).toEqual({
      baseSources: ["cached.jpg"],
      detailPath: null,
    });
  });

  it("layers a RAW's on-demand HD preview over its thumbnail, like an original", () => {
    const raw = {
      asset_type: "raw",
      image_path: "/photos/source.cr3",
      preview_path: "/catalog/source-small.jpg",
    };
    expect(buildLightboxSources(raw)).toEqual({
      baseSources: ["/catalog/source-small.jpg"],
      detailPath: null,
    });
    expect(buildLightboxSources(raw, { onDemandHd: "/catalog/hd/source.jpg" })).toEqual({
      baseSources: ["/catalog/source-small.jpg", "/catalog/hd/source.jpg"],
      detailPath: "/catalog/hd/source.jpg",
    });
  });

  it("has the same layers once the gallery's row brings the HD preview itself", () => {
    const raw = { asset_type: "raw", image_path: "/photos/source.cr3", preview_path: "/catalog/source-small.jpg" };
    const hd = "/catalog/hd/source.jpg";
    expect(buildLightboxSources({ ...raw, preview_hd_path: hd }, { layerRawHd: true }))
      .toEqual(buildLightboxSources(raw, { onDemandHd: hd, layerRawHd: true }));
  });

  it("knows a RAW that comes up on its thumbnail", () => {
    const raw = { asset_type: "raw", image_path: "/photos/source.cr3", preview_path: "/catalog/source-small.jpg" };
    const cached = { ...raw, preview_hd_path: "/catalog/hd/source.jpg" };
    expect(opensOnThumbnail(raw)).toBe(true);
    expect(opensOnThumbnail(cached)).toBe(false);
    expect(opensOnThumbnail(cached, { previewOnly: true })).toBe(true);
    expect(opensOnThumbnail({ ...raw, preview_path: null }, { previewOnly: true })).toBe(false);
    expect(opensOnThumbnail({ ...raw, asset_type: "image" })).toBe(false);
    expect(opensOnThumbnail(null)).toBe(false);
  });
});

describe("lightbox logical image size", () => {
  it("keeps full-resolution dimensions when metadata and intrinsic orientation match", () => {
    expect(resolveLightboxLogicalSize(512, 341.333333, 6000, 4000)).toEqual({ width: 6000, height: 4000 });
  });

  it("uses Chromium's EXIF-corrected portrait orientation", () => {
    expect(resolveLightboxLogicalSize(400, 600, 6000, 4000)).toEqual({
      width: 4000,
      height: 6000,
    });
  });

  it("uses intrinsic dimensions when catalog dimensions are unavailable", () => {
    expect(resolveLightboxLogicalSize(512, 341, 0, 0)).toEqual({ width: 512, height: 341 });
  });
});

describe("compareSource", () => {
  const raw = { asset_id: "r1", asset_type: "raw", image_path: "/p/a.ARW", exists_on_disk: true, image_preview_path: "/c/previews/r1.jpg" };

  it("never hands Compare a RAW or a video to decode", () => {
    expect(compareSource(raw)).toBe("/c/previews/r1.jpg");
    expect(compareSource({ ...raw, preview_hd_path: "/c/previews-hd/r1.jpg" })).toBe("/c/previews-hd/r1.jpg");
    expect(compareSource({ asset_type: "video", image_path: "/p/c.mp4", image_preview_path: "/c/previews/c.jpg" })).toBe("/c/previews/c.jpg");
  });

  it("shows a RAW's on-demand HD preview once it arrives", () => {
    expect(compareSource(raw, { onDemandHd: "/c/previews-hd/r1.jpg" })).toBe("/c/previews-hd/r1.jpg");
  });

  it("shows a photo's original when the browser can read it and it is there", () => {
    expect(compareSource({ asset_type: "image", image_path: "/p/d.JPG", image_preview_path: "/c/previews/d.jpg" })).toBe("/p/d.JPG");
    // A TIFF or a HEIC too: media:// answers with a JPEG render of it.
    expect(compareSource({ asset_type: "image", image_path: "/p/b.tif", image_preview_path: "/c/previews/b.jpg" })).toBe("/p/b.tif");
    expect(compareSource({ asset_type: "image", image_path: "/p/d.jpg", exists_on_disk: false, image_preview_path: "/c/previews/d.jpg" })).toBe("/c/previews/d.jpg");
    expect(compareSource(null)).toBeNull();
  });
});

it("clips the temporary RAW patch to upright pixels and caps the memory budget", () => {
  const photo = { width: 8750, height: 11664 };
  const box = { clientWidth: 1200, clientHeight: 900 };
  expect(rawRegion({ scale: 1, tx: 80, ty: -11000 }, photo, box, 160))
    .toEqual({ x: 0, y: 10840, w: 1280, h: 824 });
  expect(rawRegion({ scale: 2, tx: -1001, ty: -101 }, photo, box))
    .toEqual({ x: 500, y: 50, w: 601, h: 451 });
  expect(rawRegion({ scale: 0.2, tx: 0, ty: 0 }, photo, box)).toBeNull();
  expect(rawRegion({ scale: 1, tx: 1500, ty: 0 }, photo, box)).toBeNull();
});

it("goes from view to view by even steps, about the spot that stays, and straight where the size does", () => {
  const spot = ({ scale, tx }, x) => tx + x * scale;
  const from = { scale: 0.125, tx: 100, ty: 20 };
  // Eight times as large about the photo's 800, 480.
  const to = { scale: 1, tx: 100 - 700, ty: 20 - 420 };
  const views = [0, 1 / 3, 2 / 3, 1].map((share) => viewBetween(from, to, share));
  expect(views[0]).toEqual(from);
  views.forEach((view, i) => {
    expect(view.scale).toBeCloseTo(0.125 * 2 ** i, 9);
    expect(spot(view, 800)).toBeCloseTo(200, 9);
  });
  expect(views[3].ty).toBeCloseTo(to.ty, 9);
  expect(viewBetween({ scale: 1, tx: 0, ty: 8 }, { scale: 1, tx: 40, ty: 0 }, 0.25)).toEqual({ scale: 1, tx: 10, ty: 6 });
});
