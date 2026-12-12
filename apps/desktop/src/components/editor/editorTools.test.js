// The tools on the rail, and the one the layers are locked in.

import { describe, expect, it, vi } from "vitest";

vi.mock("../../api", () => ({ default: { has: () => true, can: () => true } }));
const { EDITOR_TOOLS, editsLayers, locksLayers } = await import("./editorTools");

describe("the editor's tools", () => {
  const keys = EDITOR_TOOLS.map(({ key }) => key);

  it("lock the layers in Split, and in no other", () => {
    expect(keys.filter(locksLayers)).toEqual(["split"]);
  });

  it("edit them on the canvas in Properties, Text and Frame", () => {
    expect(keys.filter(editsLayers)).toEqual(["inspect", "text", "frame"]);
  });

  // A tool that did both would show the layers to drag where they are locked.
  it("none both edits the layers and locks them", () => {
    expect(keys.filter((key) => editsLayers(key) && locksLayers(key))).toEqual([]);
  });
});
