import { afterEach, expect, it, vi } from "vitest";
import { matchesRules, matchesSearch, sortAssets } from "./query";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it("counts the last days back from the day it is here", () => {
  const first = (now, zone, days) => {
    vi.stubEnv("TZ", zone);
    vi.useFakeTimers({ now: new Date(now), toFake: ["Date"] });
    const shot = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2026, 2, 1 + i)).toISOString().slice(0, 10));
    return shot.find((day) => matchesRules({ image_metadata: { capture_time: `${day}T12:00:00` } }, { filters: { date_within_days: days } }));
  };
  // Eight in the evening of the 9th in California, one in the morning of the 10th in Shanghai.
  expect(first("2026-03-10T03:00:00Z", "America/Los_Angeles", 7)).toBe("2026-03-02");
  expect(first("2026-03-09T17:00:00Z", "Asia/Shanghai", 7)).toBe("2026-03-03");
  expect(first("2026-03-09T17:00:00Z", "UTC", 7)).toBe("2026-03-02");
  // Whole days, as the sidecar has it.
  expect(first("2026-03-09T17:00:00Z", "UTC", 7.5)).toBe("2026-03-02");
  expect(matchesRules({ image_metadata: { capture_time: "2020-01-01T12:00:00" } }, { filters: { any_of: [{ date_within_days: 0.5 }, { rating_min: 5 }] } })).toBe(false);
  // Half past midnight, a week after California's clocks went an hour ahead: that day is not a day longer.
  expect(first("2026-03-12T07:30:00Z", "America/Los_Angeles", 7)).toBe("2026-03-05");
});

it("reverses only capture times, keeping ties in stem and asset id order like SQLite", () => {
  const shot = { capture_time: "2026-06-01T12:00:00" };
  const photos = [
    { stem: "b", asset_id: "5", image_metadata: shot },
    { stem: "y", asset_id: "2", image_metadata: { capture_time: null } },
    { stem: "Z", asset_id: "4", image_metadata: shot },
    { stem: "x", asset_id: "1", image_metadata: {} },
    { stem: "Z", asset_id: "3", image_metadata: shot },
    { stem: "a", asset_id: "6", image_metadata: { capture_time: "2026-06-02T12:00:00" } },
  ];
  const ids = (sort) => sortAssets(photos, sort).map((photo) => photo.asset_id);
  expect(ids("captured-asc")).toEqual(["1", "2", "3", "4", "5", "6"]);
  expect(ids("captured-desc")).toEqual(["6", "3", "4", "5", "1", "2"]);
});

it("matches words across web fields, a smart collection's too", () => {
  const photo = { stem: "DSC_01", userDescription: "Blue moon", tags: ["京都", "夜景"] };
  expect(matchesSearch(photo, '夜景 "Blue moon"')).toBe(true);
  expect(matchesSearch(photo, "京都 夜景")).toBe(true);
  expect(matchesSearch(photo, "京都 夕阳")).toBe(false);
  expect(matchesSearch(photo, "“京都 夜景”")).toBe(false);
  expect(matchesSearch(photo, "DSC%01")).toBe(false);
  expect(matchesRules(photo, { search: "京都 夜景" })).toBe(true);
  expect(matchesRules(photo, { search: "京都 夕阳" })).toBe(false);
});

it("applies displayed size, near aspect ratios and byte bounds to web smart collections", () => {
  const image = { image_metadata: { width: 4024, height: 6048, file_size: 2097152 } };
  const filters = { width_max: 4024, height_min: 6048, file_size_min: 2097152, aspect_ratio: ["2:3", "1:1"] };
  expect(matchesRules(image, { filters })).toBe(true);
  expect(matchesRules(image, { filters: { ...filters, file_size_max: 2097151 } })).toBe(false);
  expect(matchesRules(image, { filters: { ...filters, aspect_ratio: "3:2" } })).toBe(false);
  expect(matchesRules(image, { filters: { ...filters, exclude: "dimensions" } })).toBe(false);
  expect(matchesRules(image, { filters: { any_of: [{ width_max: 4023 }, { height_max: 6047 }] } })).toBe(false);
  expect(matchesRules({}, { filters: { file_size_max: 1024 } })).toBe(false);
  expect(matchesRules({}, { filters: { height_min: 10, exclude: "dimensions" } })).toBe(true);
});

it("ignores empty web bounds, rejects invalid ratios and preserves missing sizes under exclusion", () => {
  const image = { image_metadata: { width: 600, height: 400, file_size: 1234 } };
  const matches = (filters) => matchesRules(image, { filters });
  expect(matches({ width_max: null, height_min: 400 })).toBe(true);
  expect(matches({ width_min: 600, height_max: "", file_size_max: "" })).toBe(true);
  expect(matches({ aspect_ratio: "0:0" })).toBe(false);
  expect(matches({ aspect_ratio: 1 })).toBe(false);
  expect(matches({ aspect_ratio: "3:2", exclude: "aspect_ratio" })).toBe(false);
  expect(matches({ file_size_max: 1233, exclude: "file_size" })).toBe(true);
  expect(matchesRules({}, { filters: { file_size_max: 1024, exclude: "file_size" } })).toBe(true);
  for (const [height, expected] of [[396, false], [397, true], [404, true], [405, false]]) {
    expect(matchesRules({ image_metadata: { width: 600, height } }, { filters: { aspect_ratio: "3:2" } })).toBe(expected);
  }
});
