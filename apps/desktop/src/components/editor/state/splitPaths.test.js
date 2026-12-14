import { describe, expect, it, vi } from "vitest";

vi.mock("../../../api", () => ({ default: {} }));
const { resolveSplitOutputDir, splitPanelSet } = await import("./useSplitExport");

describe("split output paths", () => {
  it("keep a Windows folder's backslashes", () => {
    expect(resolveSplitOutputDir("C:\\Photos\\pano.jpg", null, true)).toBe("C:\\Photos\\pano_split");
    expect(resolveSplitOutputDir("C:\\Photos\\pano.jpg", "D:\\Out", false)).toBe("D:\\Out");
    expect(splitPanelSet("C:\\Photos\\pano.jpg", null, true, 2)).toEqual({
      dir: "C:\\Photos", folder: "pano_split", names: ["pano_split_01.jpg", "pano_split_02.jpg"],
    });
  });

  it("keep POSIX folders as they were", () => {
    expect(resolveSplitOutputDir("/Users/me/pano.png", null, true)).toBe("/Users/me/pano_split");
    expect(splitPanelSet("/Users/me/pano.png", "/tmp/out", false, 1)).toEqual({ dir: "/tmp/out", folder: "", names: ["pano_split_01.png"] });
  });

  it("name a preset's panels as its other exports", () => {
    const { names } = splitPanelSet("/Users/me/pano.heic", null, false, 2, { format: "png" });
    expect(names.every((name) => name.endsWith(".png"))).toBe(true);
  });
});
