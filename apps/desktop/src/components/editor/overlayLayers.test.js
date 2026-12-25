import { describe, expect, it } from "vitest";
import { createOverlayLayer } from "./textState";
import { isOverlayLayer } from "./layerStack";

describe("overlay layers", () => {
  it("creates independent layer-stack items", () => {
    const first = createOverlayLayer();
    const second = createOverlayLayer({ mode: "solid", color: "#123456" });

    expect(first.id).not.toBe(second.id);
    expect(isOverlayLayer(first)).toBe(true);
  });
});
