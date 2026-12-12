import { describe, expect, it } from "vitest";
import { unavailableImportSource } from "./importFailure";

describe("an import whose folder isn't there", () => {
  it("finds the folder in the sidecar's job error", () => {
    expect(unavailableImportSource("import_source_unavailable: /Volumes/NAS/2024 Export")).toBe("/Volumes/NAS/2024 Export");
    expect(unavailableImportSource("import_source_unavailable: Z:\\Photos\\Trip")).toBe("Z:\\Photos\\Trip");
  });

  it("leaves every other failure alone", () => {
    expect(unavailableImportSource("[Errno 57] Socket is not connected: '/Volumes/NAS/a.jpg'")).toBeNull();
    expect(unavailableImportSource("import_source_unavailable: ")).toBeNull();
    expect(unavailableImportSource(null)).toBeNull();
  });
});
