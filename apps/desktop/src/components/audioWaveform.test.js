import { describe, expect, it } from "vitest";
import { measureAudio, waveformPath } from "./audioWaveform";
import { canMeasureAudio } from "./useAudioWaveform";
import { awaitingThumbnail, cardImagePath, coverImagePath } from "./galleryRepair";
import { buildLightboxSources } from "./lightboxView";

describe("audio previews", () => {
  it("includes peaks from both channels including the last sample", () => {
    const left = new Float32Array(321);
    const right = new Float32Array(321);
    left[0] = -0.5;
    right[320] = 1;
    const data = measureAudio({ numberOfChannels: 2, getChannelData: (channel) => [left, right][channel] });
    const { d: path } = waveformPath(data, 800, 1, false);
    // 266 one-pixel lines on a 3 px pitch, from 320 measured positions.
    expect(path.split("M").slice(1)).toHaveLength(266);
    expect(path.startsWith("M2.5 8v16M5.5 15v2")).toBe(true);
    expect(path.endsWith("M797.5 1v30")).toBe(true);
  });

  it("normalizes quiet material and leaves silence as a hairline", () => {
    const samples = new Float32Array(320);
    const buffer = { numberOfChannels: 1, getChannelData: () => samples };
    expect(waveformPath(measureAudio(buffer), 800, 1, false).d.startsWith("M2.5 15v2")).toBe(true);
    samples[0] = 0.00001;
    expect(waveformPath(measureAudio(buffer), 800, 1, false).d.startsWith("M2.5 1v30")).toBe(true);
  });

  it("keeps a short attack, a sustained sound and silence distinct even on the smallest cover", () => {
    const samples = new Float32Array(8000);
    samples[0] = 1;
    samples.fill(-1, 7200);
    const data = measureAudio({ numberOfChannels: 1, getChannelData: () => samples });
    for (const [width, count] of [[27, 9], [30, 10], [200, 66], [252, 84], [400, 133]]) {
      const { d } = waveformPath(data, width, 1, true);
      const bars = d.split("M").slice(1).map((bar) => Number(bar.split("v")[1]));
      expect(bars).toHaveLength(count);
      expect(bars[0]).toBeGreaterThan(0);
      expect(bars[0]).toBeLessThan(bars.at(-1));
      expect(bars[1]).toBe(0);
      expect(bars.at(-1)).toBe(60);
    }
  });

  it("aligns both stroke edges to device pixels and leaves space across display scales", () => {
    const samples = new Float32Array(321);
    samples[320] = 1;
    const data = measureAudio({ numberOfChannels: 1, getChannelData: () => samples });
    for (const [width, scale] of [[27, 1], [152.625, 1], [252.078125, 1], [315, 1.25], [378, 1.5], [505, 2], [1901, 2]]) {
      for (const artwork of [true, false]) {
        const { d, strokeWidth } = waveformPath(data, width, scale, artwork);
        const stroke = strokeWidth * scale;
        expect(stroke).toBe(Math.round(scale));
        const xs = [...d.matchAll(/M([\d.]+)/g)].map((match) => Number(match[1]));
        expect(xs.every((x) => Number.isInteger(x - stroke / 2) && x > 0 && x < width)).toBe(true);
        const gaps = xs.slice(1).map((x, i) => x - xs[i] - stroke);
        expect(Math.min(...gaps)).toBeGreaterThanOrEqual(Math.round(2 * scale));
        expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(1);
        expect(d.endsWith(artwork ? "v60" : "v30")).toBe(true);
      }
    }
  });

  it("does not fetch whole recordings from other drives, unknown sources or beyond the budget", () => {
    const item = { source_local: true, image_metadata: { file_size: 64 * 1024 ** 2 } };
    expect(canMeasureAudio(item, 600)).toBe(true);
    for (const change of [{ source_local: false }, { source_local: undefined }, { source_changed: true },
      { exists_on_disk: false }, { image_metadata: { file_size: 64 * 1024 ** 2 + 1 } }]) {
      expect(canMeasureAudio({ ...item, ...change }, 10)).toBe(false);
    }
    for (const seconds of [0, undefined, NaN, 601]) expect(canMeasureAudio(item, seconds)).toBe(false);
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
