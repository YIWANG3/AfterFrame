import { describe, expect, it } from "vitest";
import { afterSlideFailure, slideshowOrder } from "./useSlideshow";

const row = (asset_id, asset_type = "image", fields = {}) => ({ asset_id, asset_type, ...fields });

describe("slideshow order", () => {
  const photos = [row("a"), row("b", "raw"), row("c")];
  it("uses the visible order and starts at the current photo for a single selection", () => {
    expect(slideshowOrder(photos, ["b"], "b")).toEqual({ ids: ["a", "b", "c"], first: "b", skipped: 0 });
  });

  it("orders a selection by the view, dropping out-of-view assets, audio and video", () => {
    const mixed = [row("clip", "video"), ...photos, row("track", "audio")];
    expect(slideshowOrder(mixed, ["clip", "c", "a", "other", "track"], "c"))
      .toEqual({ ids: ["a", "c"], first: "a", skipped: 0 });
    expect(slideshowOrder(mixed, ["clip", "track"], "track").ids).toEqual([]);
  });

  it("retains cached previews and rows not yet loaded without trying known missing originals", () => {
    const offline = { exists_on_disk: false, image_path: "/offline/original.jpg" };
    const rows = [
      row("lost", "image", offline),
      row("cached", "raw", { ...offline, raw_preview_path: "raw.jpg" }),
      row("hd", "image", { ...offline, preview_hd_path: "hd.jpg" }),
      row("pending", "image", { ...offline, indexed: true }),
    ];
    expect(slideshowOrder(rows, ["lost"], "lost")).toEqual({ ids: ["cached", "hd", "pending"], first: "cached", skipped: 1 });
  });
});

describe("retiring failed slides", () => {
  const photos = [row("a"), row("b"), row("c")];
  it("continues forwards when possible", () => {
    expect(afterSlideFailure(photos, 1)).toEqual({ id: "c", state: "playing" });
  });

  it("ends immediately on the preceding photo if the last slide fails", () => {
    expect(afterSlideFailure(photos, 2)).toEqual({ id: "b", state: "ended" });
    expect(afterSlideFailure(photos.slice(0, 1), 0)).toBeNull();
  });
});
