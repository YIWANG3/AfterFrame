import { describe, expect, it } from "vitest";
import { describeSkippedExtensions, describeUnreadableFiles, skippedUnsupportedToast } from "./skippedFiles";

describe("describeSkippedExtensions", () => {
  it("lists extensions upper-case, most frequent first, ties by name", () => {
    expect(describeSkippedExtensions({ ".zip": 1, ".docx": 3, ".Pdf": 1 })).toBe("DOCX ×3 · PDF ×1 · ZIP ×1");
  });
  it("names files without an extension", () => {
    expect(describeSkippedExtensions({ "": 2, ".txt": 1 }, "no extension")).toBe("no extension ×2 · TXT ×1");
  });
  it("is empty for nothing", () => {
    expect(describeSkippedExtensions(undefined)).toBe("");
  });
});

describe("describeUnreadableFiles", () => {
  it("names the first files, then how many more", () => {
    const unreadable = { count: 5, paths: ["/Volumes/NAS/2009 Export/Sebastião-Salgado-6.jpg", "C:\\Photos\\IMG_2.jpg", "/a/IMG_3.jpg", "/a/IMG_4.jpg"] };
    expect(describeUnreadableFiles(unreadable, (count) => `+${count} more`)).toBe("Sebastião-Salgado-6.jpg · IMG_2.jpg · IMG_3.jpg · +2 more");
  });
  it("names them all when they fit", () => {
    expect(describeUnreadableFiles({ count: 1, paths: ["/a/IMG_1.jpg"] })).toBe("IMG_1.jpg");
  });
  it("counts the ones the sidecar didn't list", () => {
    expect(describeUnreadableFiles({ count: 30, paths: [] })).toBe("+30");
  });
  it("is empty for nothing", () => {
    expect(describeUnreadableFiles(undefined)).toBe("");
  });
});

describe("skippedUnsupportedToast", () => {
  const t = (key, values) => `${key} ${JSON.stringify(values || {})}`;
  it("counts them and names their types", () => {
    const toast = skippedUnsupportedToast(t, { count: 2, by_extension: { ".svg": 1, "": 1 } });
    expect(toast.title).toBe('importSkippedUnsupported {"count":2}');
    expect(toast.message).toContain("SVG ×1");
    expect(toast.message).toContain("importSkippedNoExtension {} ×1");
    expect(toast).not.toHaveProperty("actions");
  });
  it("carries the actions it is given", () => {
    const actions = [{ label: "Supported formats" }];
    expect(skippedUnsupportedToast(t, { count: 1, by_extension: { ".docx": 1 } }, actions).actions).toBe(actions);
  });
});
