import { describe, expect, it } from "vitest";
import { peakPath } from "./audioWaveform";
import { awaitingThumbnail, cardImagePath, coverImagePath } from "./galleryRepair";
import { buildLightboxSources } from "./lightboxView";

describe("audio previews", () => {
  it("includes peaks from both channels including the last sample", () => {
    const left = new Float32Array(321);
    const right = new Float32Array(321);
    left[0] = -0.5;
    right[320] = 1;
    const path = peakPath({ numberOfChannels: 2, getChannelData: (channel) => [left, right][channel] });
    expect(path.split("M").slice(1)).toHaveLength(160);
    expect(path.startsWith("M1.5 8v16M4.5 15v2")).toBe(true);
    expect(path.endsWith("M478.5 1v30")).toBe(true);
  });

  it("normalizes quiet material and leaves silence as a hairline", () => {
    const samples = new Float32Array(160);
    const buffer = { numberOfChannels: 1, getChannelData: () => samples };
    expect(peakPath(buffer).startsWith("M1.5 15v2")).toBe(true);
    samples[0] = 0.00001;
    expect(peakPath(buffer).startsWith("M1.5 1v30")).toBe(true);
  });

  it("never retries a photo preview or loads a track as an image", () => {
    const track = { asset_type: "audio", asset_id: "a", image_path: "/test.wav" };
    expect(awaitingThumbnail(track)).toBe(false);
    expect(cardImagePath(track)).toBeNull();
    expect(coverImagePath(track)).toBeNull();
    expect(buildLightboxSources(track)).toEqual({ baseSources: [], detailPath: null });
    const album = { ...track, preview_path: "/previews/cover.jpg" };
    expect(cardImagePath(album)).toBe(album.preview_path);
    expect(coverImagePath(album)).toBe(album.preview_path);
    expect(awaitingThumbnail(album)).toBe(false);
    expect(buildLightboxSources(album)).toEqual({ baseSources: [], detailPath: null });
  });
});
