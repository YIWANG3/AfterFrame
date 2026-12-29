import { describe, expect, it } from "vitest";
import { countRawRows } from "./useRawLinks";

const rows = new Map([
  ["matched", { raw_linked: true, raw_ruled_out: false }],
  ["to-confirm", { raw_linked: true, raw_ruled_out: true }],
  ["unlinked", { raw_linked: false, raw_ruled_out: true }],
  ["never", { raw_linked: false, raw_ruled_out: false }],
  ["compact", { indexed: true }],
]);

describe("countRawRows", () => {
  it("counts the photos with a RAW to unlink and those to match again", () => {
    expect(countRawRows(["matched", "to-confirm", "never"], rows)).toEqual({ linked: 2, rematchable: 1 });
    expect(countRawRows(["unlinked"], rows)).toEqual({ linked: 0, rematchable: 1 });
  });

  it("leaves it to the sidecar when a row doesn't say", () => {
    expect(countRawRows(["matched", "compact"], rows)).toBeNull();
    expect(countRawRows(["matched", "not loaded"], rows)).toBeNull();
  });
});
