import { describe, expect, it } from "vitest";

import { addRepair, awaitingThumbnail, cardImagePath, dropHealthyRepairs, staleSourceRepairs, thumbnailNeeds } from "./galleryRepair";

const raw = (assetId, path, sourceChanged) => ({
  asset_id: assetId,
  asset_type: "raw",
  image_path: path,
  source_changed: sourceChanged,
});

it("does not open an original while a compact row is waiting for its card metadata", () => {
  const row = { asset_id: "nas", asset_type: "image", indexed: true, image_path: "/Volumes/nas/a.jpg" };
  expect(awaitingThumbnail(row)).toBe(true);
  expect(cardImagePath(row)).toBeNull();
  expect(cardImagePath({ ...row, preview_path: "/cache/a.jpg" })).toBe("/cache/a.jpg");
});

describe("stale-source repairs", () => {
  it("repairs a changed source and returns the budget of a healthy one", () => {
    const changed = raw("raw_a", "/p/a.3fr", true);
    expect(staleSourceRepairs([changed, raw("raw_b", "/p/b.3fr", false)])).toEqual({
      stale: [changed],
      healthyIds: ["raw_b"],
    });
  });

  it("doesn't call an asset healthy while another of its cards is stale", () => {
    // Byte-identical RAW copies sharing an asset: the healthy card used to
    // reset the stale card's budget every pass, and the repair never stopped.
    const copy = raw("raw_shared", "/p/B0000333 (1).3FR", true);
    const original = raw("raw_shared", "/p/B0000333.3FR", false);
    for (const items of [[copy, original], [original, copy]]) {
      expect(staleSourceRepairs(items)).toEqual({ stale: [copy], healthyIds: [] });
    }
  });

  it("repairs a shared asset once, not once per card", () => {
    const first = raw("raw_shared", "/p/x.3fr", true);
    const second = raw("raw_shared", "/p/x (1).3fr", true);
    expect(staleSourceRepairs([first, second]).stale).toEqual([first]);
  });

  it("repairs an image that never got its dimensions", () => {
    const image = { asset_id: "image_a", asset_type: "image", image_metadata: { width: 0, height: 0 } };
    expect(staleSourceRepairs([image]).stale).toEqual([image]);
  });
});

describe("repairs waiting for their batch", () => {
  it("are dropped for a photo the catalog has caught up with, but not for a picture that failed", () => {
    const pending = new Map();
    addRepair(pending, "overwritten", "stale-source");
    addRepair(pending, "still stale", "stale-source");
    addRepair(pending, "broken", "preview-error");
    addRepair(pending, "both", "stale-source");
    addRepair(pending, "both", "preview-error");
    addRepair(pending, "both, the other way round", "preview-error");
    addRepair(pending, "both, the other way round", "stale-source");
    dropHealthyRepairs(pending, ["overwritten", "broken", "both", "both, the other way round", "never queued"]);
    expect([...pending.keys()]).toEqual(["still stale", "broken", "both", "both, the other way round"]);
  });
});

describe("cards awaiting their thumbnail", () => {
  const card = (fields) => ({ asset_id: "a1", asset_type: "image", exists_on_disk: true, ...fields });

  it("awaits a thumbnail when Chromium doesn't decode the original itself", () => {
    expect(awaitingThumbnail(card({ asset_type: "raw", image_path: "/p/B0000333.3FR" }))).toBe(true);
    expect(awaitingThumbnail(card({ asset_type: "video", image_path: "/p/clip.mov" }))).toBe(true);
    // media:// could render these, but at full size, one per card: wait for the thumbnail.
    expect(awaitingThumbnail(card({ image_path: "/p/scan.tif" }))).toBe(true);
    expect(awaitingThumbnail(card({ image_path: "/p/IMG_0002.HEIC" }))).toBe(true);
  });

  it("shows the original itself when Chromium decodes it: a JPEG, a PNG", () => {
    expect(awaitingThumbnail(card({ image_path: "/p/IMG_0001.JPG" }))).toBe(false);
    expect(awaitingThumbnail(card({ image_path: "/p/shot.png" }))).toBe(false);
  });

  it("awaits the thumbnail of a JPEG on a NAS or an external drive instead of reading the original", () => {
    expect(awaitingThumbnail(card({ image_path: "/Volumes/NAS/IMG_0001.JPG", source_local: false }))).toBe(true);
    expect(awaitingThumbnail(card({ image_path: "/Volumes/NAS/IMG_0001.JPG", source_local: false, preview_path: "/c/p.jpg" }))).toBe(false);
  });

  it("awaits nothing once the thumbnail is there, or when the file is gone", () => {
    expect(awaitingThumbnail(card({ asset_type: "raw", image_path: "/p/a.dng", preview_path: "/c/previews/a.jpg" }))).toBe(false);
    expect(awaitingThumbnail(card({ asset_type: "raw", image_path: "/p/a.dng", exists_on_disk: false }))).toBe(false);
    expect(awaitingThumbnail(null)).toBe(false);
  });
});

describe("thumbnail needs", () => {
  const raw = (assetId, path, fields = {}) => ({ asset_id: assetId, asset_type: "raw", image_path: path, exists_on_disk: true, ...fields });

  it("names the assets still awaiting a thumbnail, and gives the others their budget back", () => {
    expect(thumbnailNeeds([raw("a", "/p/a.dng"), raw("b", "/p/b.dng", { preview_path: "/c/b.jpg" })]))
      .toEqual({ awaitingIds: ["a"], settledIds: ["b"] });
  });

  it("keeps a shared asset awaiting while one of its cards still waits", () => {
    // Byte-identical RAW copies share an asset; one copy's file is gone.
    const waiting = raw("shared", "/p/B0000333.3FR");
    const gone = raw("shared", "/p/B0000333 (1).3FR", { exists_on_disk: false });
    for (const items of [[waiting, gone], [gone, waiting]]) {
      expect(thumbnailNeeds(items)).toEqual({ awaitingIds: ["shared"], settledIds: [] });
    }
  });
});

describe("the file a card shows", () => {
  const card = (fields = {}) => ({ asset_id: "a", asset_type: "image", image_path: "/p/IMG_0001.JPG", ...fields });

  it("the thumbnail when there is one", () => {
    expect(cardImagePath(card({ preview_path: "/c/previews/a.jpg", source_local: false }))).toBe("/c/previews/a.jpg");
  });

  it("the original of a file on the system disk while its thumbnail is on the way", () => {
    expect(cardImagePath(card())).toBe("/p/IMG_0001.JPG");
    expect(cardImagePath(card({ source_local: true }))).toBe("/p/IMG_0001.JPG");
  });

  it("never an original on a NAS or external drive, or one that is gone", () => {
    expect(cardImagePath(card({ image_path: "/Volumes/NAS/IMG_0001.JPG", source_local: false }))).toBeNull();
    expect(cardImagePath(card({ exists_on_disk: false }))).toBeNull();
    expect(cardImagePath(card({ image_path: null }))).toBeNull();
    expect(cardImagePath(null)).toBeNull();
  });
});
