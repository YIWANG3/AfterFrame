import { describe, expect, it } from "vitest";

import {
  diskStatusCounts,
  diskVolumes,
  groupByVolume,
  levelTrail,
  locationLabel,
  middleEllipsis,
  selectedDiskPhotoCount,
  topmostPaths,
  visibleDiskCards,
} from "./diskFolderCards";

const row = (path, parent, extra = {}) => ({
  path, parent, name: path.split("/").filter(Boolean).pop(), volume: "", exists: true, direct: 0, total: 0, missing: 0, ...extra,
});
// 2024 (Tokyo, Kyoto), Export on this Mac; Shoots on the T7, unplugged.
const FOLDERS = [
  row("/p/2024", null, { total: 5, missing: 1, captured_to: "2024-05-05", last_imported_at: "2026-03-01" }),
  row("/p/2024/Tokyo", "/p/2024", { direct: 2, total: 2, missing: 1, captured_to: "2024-03-02", last_imported_at: "2026-02-01" }),
  row("/p/2024/Kyoto", "/p/2024", { direct: 3, total: 3, captured_to: "2024-05-05", last_imported_at: "2026-03-01" }),
  row("/p/Export", null, { direct: 9, total: 9, captured_to: "2023-01-01", last_imported_at: "2025-01-01" }),
  row("/Volumes/T7/Shoots", null, { volume: "T7", exists: false, direct: 4, total: 4, missing: 4 }),
];
const paths = (cards) => cards.map((card) => card.path);

describe("the folders tab's cards", () => {
  it("shows every folder, those without photos of their own too", () => {
    expect(paths(visibleDiskCards(FOLDERS))).toEqual(["/p/2024", "/p/Export", "/p/2024/Kyoto", "/Volumes/T7/Shoots", "/p/2024/Tokyo"]);
  });

  it("by level: the top, then what is right in a folder", () => {
    expect(paths(visibleDiskCards(FOLDERS, { browse: "levels" }))).toEqual(["/p/2024", "/p/Export", "/Volumes/T7/Shoots"]);
    expect(paths(visibleDiskCards(FOLDERS, { browse: "levels", level: "/p/2024" }))).toEqual(["/p/2024/Kyoto", "/p/2024/Tokyo"]);
    // A search looks everywhere, whatever the level.
    expect(paths(visibleDiskCards(FOLDERS, { browse: "levels", level: "/p/Export", query: "tok" }))).toEqual(["/p/2024/Tokyo"]);
  });

  it("sorts by count, missing, capture and last import, newest or most first", () => {
    expect(paths(visibleDiskCards(FOLDERS, { sort: "count" }))[0]).toBe("/p/Export");
    expect(paths(visibleDiskCards(FOLDERS, { sort: "missing" })).slice(0, 2)).toEqual(["/Volumes/T7/Shoots", "/p/2024"]);
    expect(paths(visibleDiskCards(FOLDERS, { sort: "lastImported" })).slice(0, 2)).toEqual(["/p/2024", "/p/2024/Kyoto"]);
    expect(paths(visibleDiskCards(FOLDERS, { sort: "captured", browse: "levels" }))).toEqual(["/p/2024", "/p/Export", "/Volumes/T7/Shoots"]);
  });

  it("filters by status and volume, and counts each status", () => {
    expect(paths(visibleDiskCards(FOLDERS, { filters: { status: "notFound" } }))).toEqual(["/Volumes/T7/Shoots"]);
    expect(paths(visibleDiskCards(FOLDERS, { filters: { status: "synced" }, watchedDirs: ["/p/2024"] }))).toEqual(["/p/2024", "/p/2024/Kyoto", "/p/2024/Tokyo"]);
    expect(paths(visibleDiskCards(FOLDERS, { filters: { volume: "T7" } }))).toEqual(["/Volumes/T7/Shoots"]);
    expect(diskStatusCounts(FOLDERS, { filters: { status: "synced" }, watchedDirs: ["/p/2024"] }))
      .toEqual({ missing: 3, notFound: 1, synced: 3, notSynced: 2 });
  });

  it("groups by volume, this Mac first, a drive with nothing there offline", () => {
    const volumes = diskVolumes(FOLDERS);
    expect(volumes).toEqual([{ volume: "", count: 4, offline: false }, { volume: "T7", count: 1, offline: true }]);
    const groups = groupByVolume(visibleDiskCards(FOLDERS, { browse: "levels" }), volumes);
    expect(groups.map((g) => [g.volume, g.offline, paths(g.cards)])).toEqual([
      ["", false, ["/p/2024", "/p/Export"]],
      ["T7", true, ["/Volumes/T7/Shoots"]],
    ]);
    // Only this Mac: no headings.
    expect(groupByVolume(visibleDiskCards(FOLDERS, { browse: "levels", level: "/p/2024" }), volumes)).toEqual([
      expect.objectContaining({ volume: null }),
    ]);
  });

  it("the trail down to a level, and where a folder sits", () => {
    expect(levelTrail(FOLDERS, "/p/2024/Tokyo").map((f) => f.name)).toEqual(["2024", "Tokyo"]);
    expect(levelTrail(FOLDERS, null)).toEqual([]);
    expect(levelTrail(FOLDERS, "/gone")).toEqual([]);
    expect(locationLabel(FOLDERS, "/p/2024/Tokyo")).toBe("2024");
    expect(locationLabel(FOLDERS, "/p/2024")).toBe("");
  });

  it("a batch acts on the topmost chosen folders and counts each photo once", () => {
    expect(topmostPaths(["/p/2024/Tokyo", "/p/2024", "/p/Export", "/p/2024"])).toEqual(["/p/2024", "/p/Export"]);
    // Not a prefix match: /p/2024x is not inside /p/2024.
    expect(topmostPaths(["/p/2024", "/p/2024x"])).toEqual(["/p/2024", "/p/2024x"]);
    expect(selectedDiskPhotoCount(FOLDERS, ["/p/2024", "/p/2024/Tokyo", "/p/Export"])).toBe(14);
  });

  it("cuts a long path in the middle", () => {
    expect(middleEllipsis("/p/2024")).toBe("/p/2024");
    const long = "/Volumes/Archive/Clients/2024/Weddings/Smith-Jones/Ceremony/Selects";
    const cut = middleEllipsis(long, 30);
    expect(cut).toHaveLength(30);
    expect(cut.startsWith("/Volumes/Ar")).toBe(true);
    expect(cut.endsWith("Ceremony/Selects")).toBe(true);
    expect(cut).toContain("…");
  });
});
