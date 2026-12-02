import { describe, expect, it, vi } from "vitest";

vi.mock("../../../api", () => ({ default: {} }));
const { canExportSplit } = await import("./useSplitExport");

describe("whether the split can be exported", () => {
  const ready = { blockedReason: null, region: { x: 0, y: 0, width: 1, height: 1 }, count: 2, exporting: false };

  it("needs a region cut into at least two panels", () => {
    expect(canExportSplit(ready)).toBe(true);
    expect(canExportSplit({ ...ready, region: null })).toBe(false);
    expect(canExportSplit({ ...ready, count: 1 })).toBe(false);
    expect(canExportSplit({ ...ready, count: undefined })).toBe(false);
  });

  it("is held back by a reason or by an export already running", () => {
    expect(canExportSplit({ ...ready, blockedReason: "Remove the layers first." })).toBe(false);
    expect(canExportSplit({ ...ready, exporting: true })).toBe(false);
  });
});
