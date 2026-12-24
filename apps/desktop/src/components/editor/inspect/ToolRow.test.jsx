// A row that opens something: one that can't be opened yet is found by its test id all the same,
// greyed; one this build lacks says what it takes, and has none.

import { describe, expect, it, vi } from "vitest";
import ToolRow from "./ToolRow";

const button = (props) => ToolRow({ label: "Crop", testId: "image-crop", ...props }).props;

describe("a row that opens a tool", () => {
  it("gives the button it was pressed with", () => {
    const onOpen = vi.fn();
    const row = button({ onOpen });
    expect([row["data-testid"], row["aria-disabled"], row.title]).toEqual(["image-crop", undefined, undefined]);
    row.onClick({ currentTarget: "the button" });
    expect(onOpen.mock.calls).toEqual([["the button"]]);
  });

  it("opens nothing where it is locked, and has a test id unless this build lacks it", () => {
    const onOpen = vi.fn();
    const notYet = button({ onOpen, locked: true });
    const lacking = button({ onOpen, locked: true, hint: "macOS 14" });
    for (const row of [notYet, lacking]) {
      row.onClick({ currentTarget: "the button" });
      // Not disabled, which would take the focus off it.
      expect([row["aria-disabled"], row.disabled]).toEqual([true, undefined]);
      expect(row.className).toContain("cursor-default");
    }
    expect(onOpen).not.toHaveBeenCalled();
    expect([notYet["data-testid"], notYet.title]).toEqual(["image-crop", undefined]);
    expect([lacking["data-testid"], lacking.title]).toEqual([undefined, "macOS 14"]);
    // What it takes is no word of a row that opens.
    expect(button({ hint: "macOS 14" }).title).toBeUndefined();
  });
});
