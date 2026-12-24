import { describe, expect, it, vi } from "vitest";

vi.mock("../../../api", () => ({ default: {} }));
const { canExportSplit } = await import("./useSplitExport");

describe("whether the split can be exported", () => {
  const panel = (left) => ({ left, top: 0, width: 100, height: 300 });
  const ready = { windows: [panel(0), panel(100)], exporting: false };

  it("needs at least two panels a pixel wide", () => {
    expect(canExportSplit(ready)).toBe(true);
    // None under a pixel wide, or no pixels to cut (sliceWindows).
    expect(canExportSplit({ ...ready, windows: null })).toBe(false);
    expect(canExportSplit({ ...ready, windows: [panel(0)] })).toBe(false);
    expect(canExportSplit({ ...ready, windows: undefined })).toBe(false);
  });

  it("is held back by an export already running, and by a new version that is being made", () => {
    expect(canExportSplit({ ...ready, exporting: true })).toBe(false);
    expect(canExportSplit({ ...ready, isMakingVersion: true })).toBe(false);
  });
});
