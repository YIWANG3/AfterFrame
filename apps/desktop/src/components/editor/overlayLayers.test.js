import { describe, expect, it } from "vitest";
import { createOverlayLayer } from "./textState";
import { isOverlayLayer, moveLayerBy } from "./layerStack";

describe("overlay layers", () => {
  it("creates independent, reorderable layer-stack items", () => {
    const first = createOverlayLayer();
    const second = createOverlayLayer({ mode: "solid", color: "#123456" });

    expect(first.id).not.toBe(second.id);
    expect(isOverlayLayer(first)).toBe(true);
    expect(moveLayerBy([first, second], first.id, 1).map((layer) => layer.id))
      .toEqual([second.id, first.id]);
  });
});
