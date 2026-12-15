import { expect, it } from "vitest";
import { matchesRules, matchesSearch, sortAssets } from "./query";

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

it("matches words across web fields and preserves old smart collection phrases", () => {
  const photo = { stem: "DSC_01", userDescription: "Blue moon", tags: ["京都", "夜景"] };
  expect(matchesSearch(photo, '夜景 "Blue moon"')).toBe(true);
  expect(matchesSearch(photo, "京都 夜景")).toBe(true);
  expect(matchesSearch(photo, "京都 夕阳")).toBe(false);
  expect(matchesSearch(photo, "“京都 夜景”")).toBe(false);
  expect(matchesSearch(photo, "DSC%01")).toBe(false);
  expect(matchesRules(photo, { search: "京都 夜景" })).toBe(false);
  expect(matchesRules(photo, { search: "京都 夜景", search_mode: "terms" })).toBe(true);
});
