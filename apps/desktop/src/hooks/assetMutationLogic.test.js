import { describe, expect, it } from "vitest";
import {
  FLAG_VALUES,
  deletedFromDisk,
  diskDeleteSummary,
  diskDeletedFiles,
  descriptionFields,
  descriptionPatch,
  filesOfPhotos,
  flagFields,
  flagPatch,
  normalizeDescription,
  patchList,
  patchRecord,
  permanentDeletePlan,
  ratingFields,
  ratingPatch,
  rollbackPatch,
  snapshotFields,
  uniqueIds,
} from "./assetMutationLogic";

const item = (asset_id, extra = {}) => ({ asset_id, stem: asset_id, ...extra });

describe("uniqueIds", () => {
  it("drops blanks and repeats, keeping the order given", () => {
    expect(uniqueIds(["b", null, "a", "b", "", undefined, "c"])).toEqual(["b", "a", "c"]);
    expect(uniqueIds(null)).toEqual([]);
  });
});

describe("snapshotFields", () => {
  it("records the targeted rows only, the first occurrence of an id winning", () => {
    const grid = [item("a", { app_rating: 3 }), item("b", { app_rating: 1 }), item("c")];
    const detail = item("a", { app_rating: 5 }); // a stale Inspector copy must not override the grid's
    const previous = snapshotFields([...grid, detail], new Set(["a", "c", "x"]), ratingFields);
    expect([...previous.entries()]).toEqual([["a", { app_rating: 3 }], ["c", { app_rating: null }]]);
  });

  it("includes an Inspector record that is not in the grid, and skips null records", () => {
    const previous = snapshotFields([null, item("z", { app_flag: 1 })], new Set(["z"]), flagFields);
    expect(previous.get("z")).toEqual({ app_flag: 1 });
  });
});

describe("patchRecord / patchList", () => {
  it("rewrites targeted records and returns untouched ones by identity", () => {
    const list = [item("a", { app_rating: 0 }), item("b", { app_rating: 0 })];
    const next = patchList(list, new Set(["a"]), ratingPatch(4));
    expect(next[0]).toEqual({ ...list[0], app_rating: 4 });
    expect(next[1]).toBe(list[1]);
    expect(patchRecord(null, new Set(["a"]), ratingPatch(4))).toBeNull();
  });

  it("rolls back from the snapshot, leaving records loaded since alone", () => {
    const previous = new Map([["a", { app_flag: FLAG_VALUES.pick }]]);
    const list = [item("a", { app_flag: FLAG_VALUES.reject }), item("b", { app_flag: FLAG_VALUES.reject })];
    const next = patchList(list, new Set(["a", "b"]), rollbackPatch(previous));
    expect(next[0].app_flag).toBe(FLAG_VALUES.pick);
    expect(next[1].app_flag).toBe(FLAG_VALUES.reject);
  });

  it("flags are the catalog's numbers", () => {
    expect(flagPatch(FLAG_VALUES.none)()).toEqual({ app_flag: 0 });
    expect(FLAG_VALUES).toEqual({ pick: 1, reject: -1, none: 0 });
  });
});

describe("description", () => {
  it("the user's text shows as theirs; an empty one leaves the field empty", () => {
    expect(descriptionPatch("A walk")(item("a"))).toEqual({ description: "A walk", description_source: "user" });
    expect(descriptionPatch("")(item("a", { ai_caption: "Sea" }))).toEqual({ description: null, description_source: "user" });
  });

  it("null hands the field back to the AI's caption, from either place it is kept", () => {
    expect(descriptionPatch(null)(item("a", { ai_caption: " Sea " }))).toEqual({ description: "Sea", description_source: "ai" });
    expect(descriptionPatch(null)(item("a", { annotation: { caption: "Hills" } }))).toEqual({ description: "Hills", description_source: "ai" });
    expect(descriptionPatch(null)(item("a"))).toEqual({ description: null, description_source: null });
  });

  it("snapshots both the text and whose it is", () => {
    expect(descriptionFields(item("a", { description: "x", description_source: "user" }))).toEqual({ description: "x", description_source: "user" });
    expect(descriptionFields(item("a"))).toEqual({ description: null, description_source: null });
  });

  it("normalizes what the catalog is sent", () => {
    expect(normalizeDescription(null)).toBeNull();
    expect(normalizeDescription("  hi  ")).toBe("hi");
    expect(normalizeDescription(undefined)).toBe("");
  });
});

describe("deletedFromDisk", () => {
  it("names the photos the sidecar deleted; those left alone stay in the views", () => {
    const result = { deleted: [{ asset_id: "a" }, { asset_id: "raw_of_a" }], offline: ["b"], failed: [] };
    expect(deletedFromDisk(result, ["a", "b", "c"])).toEqual(["a"]);
  });

  it("takes every photo asked for from an answer without rows", () => {
    expect(deletedFromDisk({ trashed: 2 }, ["a", "b"])).toEqual(["a", "b"]);
    expect(deletedFromDisk(null, ["a"])).toEqual(["a"]);
  });
});

describe("permanentDeletePlan", () => {
  it("counts the photos, their files and the paired RAWs among them, and sends exactly those files", () => {
    const plan = permanentDeletePlan([
      { assetId: "pair", files: [{ path: "/Volumes/nas/a.jpg", raw: false }, { path: "/Volumes/nas/a.dng", raw: true }] },
      { assetId: "solo", files: [{ path: "/Volumes/nas/b.jpg", raw: false }] },
      { assetId: "empty", files: [] },
      null,
    ]);
    expect(plan.assetIds).toEqual(["pair", "solo"]);
    expect(plan.photos).toBe(2);
    expect(plan.files).toBe(3);
    expect(plan.raw).toBe(1);
    expect(plan.filesByAsset).toEqual({ pair: ["/Volumes/nas/a.jpg", "/Volumes/nas/a.dng"], solo: ["/Volumes/nas/b.jpg"] });
    expect([...plan.paths]).toEqual(["/Volumes/nas/a.jpg", "/Volumes/nas/a.dng", "/Volumes/nas/b.jpg"]);
  });

  it("is empty for an answer without any (an older main process, or nothing refused)", () => {
    expect(permanentDeletePlan(undefined).photos).toBe(0);
    expect(permanentDeletePlan(["a", "b"]).photos).toBe(0);
  });
});

describe("what is asked and said of a pair counts both its files", () => {
  it("in the question", () => {
    expect(filesOfPhotos([{ image_path: "/a.jpg", pair_raw_path: "/a.dng" }, { image_path: "/b.jpg", pair_raw_path: null }])).toEqual({ files: 3, raw: 1 });
    expect(filesOfPhotos([])).toEqual({ files: 0, raw: 0 });
  });
  it("and once it is done", () => {
    expect(diskDeletedFiles({ trashed: 3, permanentlyDeleted: 0 })).toEqual({ kind: "trash", count: 3 });
    expect(diskDeletedFiles({ trashed: 0, permanentlyDeleted: 2 })).toEqual({ kind: "permanent", count: 2 });
    expect(diskDeletedFiles({ trashed: 1, permanentlyDeleted: 2 })).toEqual({ kind: "mixed", count: 1, permanent: 2 });
  });
});

describe("diskDeleteSummary", () => {
  it("says the Trash, deleted for good, or both with their counts", () => {
    expect(diskDeleteSummary({ permanentPhotos: 0 }, 3)).toEqual({ kind: "trash", count: 3 });
    expect(diskDeleteSummary({ permanentPhotos: 2 }, 2)).toEqual({ kind: "permanent", count: 2 });
    expect(diskDeleteSummary({ permanentPhotos: 2 }, 3)).toEqual({ kind: "mixed", count: 1, permanent: 2 });
    // An answer without the counts (no second confirmation): the Trash, as before.
    expect(diskDeleteSummary({ trashed: 4 }, 4)).toEqual({ kind: "trash", count: 4 });
  });
});
