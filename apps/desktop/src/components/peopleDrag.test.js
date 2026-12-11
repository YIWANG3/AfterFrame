import { describe, expect, it } from "vitest";
import { canMergeGroups, planGroupMerge } from "./peopleDrag";

const group = (id, { name = null, subject = "person", model = "arcface", version = "v1", count = 2 } = {}) => ({
  group_id: id,
  name,
  subject,
  model_id: model,
  model_version: version,
  face_count: count,
});

const GROUPS = [
  group("ann", { name: "Ann", count: 5 }),
  group("chen", { name: "Chen Mo", count: 4 }),
  group("u1", { count: 3 }),
  group("u2", { count: 2 }),
  group("cat1", { name: "Mochi", subject: "cat", model: "dino", count: 6 }),
  group("cat2", { subject: "cat", model: "dino", count: 2 }),
  group("dog1", { name: "Biscuit", subject: "dog", model: "dino", count: 4 }),
  group("oldModel", { model: "arcface", version: "v0", count: 2 }),
];

describe("people drag-to-merge", () => {
  it("allows merging only distinct groups of the same subject and model", () => {
    expect(canMergeGroups(GROUPS[0], GROUPS[2])).toBe(true);
    expect(canMergeGroups(GROUPS[4], GROUPS[5])).toBe(true);
    expect(canMergeGroups(GROUPS[0], GROUPS[0])).toBe(false);
    expect(canMergeGroups(GROUPS[4], GROUPS[6])).toBe(false); // cat -> dog
    expect(canMergeGroups(GROUPS[4], GROUPS[0])).toBe(false); // cat -> person
    expect(canMergeGroups(GROUPS[0], GROUPS[7])).toBe(false); // different model version
  });

  it("keeps the drop target when both are named or unnamed, or unnamed drops on named", () => {
    expect(planGroupMerge(GROUPS, ["u1"], "ann")).toMatchObject({
      survivor: { group_id: "ann" },
      absorbed: [{ group_id: "u1" }],
      totalCount: 8,
    });
    expect(planGroupMerge(GROUPS, ["chen"], "ann")).toMatchObject({
      survivor: { group_id: "ann" },
      absorbed: [{ group_id: "chen" }],
      totalCount: 9,
    });
    expect(planGroupMerge(GROUPS, ["u1"], "u2")).toMatchObject({
      survivor: { group_id: "u2" },
      absorbed: [{ group_id: "u1" }],
      totalCount: 5,
    });
  });

  it("preserves the name when a named group is dragged onto an unnamed group", () => {
    expect(planGroupMerge(GROUPS, ["ann"], "u1")).toMatchObject({
      survivor: { group_id: "ann" },
      absorbed: [{ group_id: "u1" }],
      totalCount: 8,
    });
    expect(planGroupMerge(GROUPS, ["cat1"], "cat2")).toMatchObject({
      survivor: { group_id: "cat1" },
      absorbed: [{ group_id: "cat2" }],
      totalCount: 8,
    });
  });

  it("merges multi-selected compatible groups in one drop and rejects mixed-species selections", () => {
    expect(planGroupMerge(GROUPS, ["u1", "u2"], "ann", { dragOriginId: "u1" })).toMatchObject({
      survivor: { group_id: "ann" },
      absorbed: [{ group_id: "u1" }, { group_id: "u2" }],
      totalCount: 10,
    });
    // Dragging a 2-group selection onto the other selected tile merges into it.
    expect(planGroupMerge(GROUPS, ["u1", "ann"], "ann", { dragOriginId: "u1" })).toMatchObject({
      survivor: { group_id: "ann" },
      absorbed: [{ group_id: "u1" }],
      totalCount: 8,
    });
    // Dropping back onto the tile where the drag started cancels.
    expect(planGroupMerge(GROUPS, ["u1", "ann"], "u1", { dragOriginId: "u1" })).toBeNull();
    // Mixed species in the selection blocks the drop rather than silently skipping one.
    expect(planGroupMerge(GROUPS, ["u1", "cat2"], "ann", { dragOriginId: "u1" })).toBeNull();
  });
});
