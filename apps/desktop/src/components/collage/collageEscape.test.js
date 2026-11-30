import { describe, expect, it } from "vitest";
import { createEscapeStack } from "./collageEscape";

describe("collage Esc stack", () => {
  it("closes the layer opened last first, one per Esc", () => {
    const stack = createEscapeStack();
    const closed = [];
    stack.push(() => closed.push("picker"));
    stack.push(() => closed.push("dropdown"));
    expect(stack.closeTop()).toBe(true);
    expect(closed).toEqual(["dropdown"]);
  });

  it("forgets a layer once it is taken out, wherever it sits", () => {
    const stack = createEscapeStack();
    const closed = [];
    const removeMenu = stack.push(() => closed.push("menu"));
    stack.push(() => closed.push("color picker"));
    // The menu closed on its own (a click elsewhere): Esc never reaches it.
    removeMenu();
    removeMenu();
    stack.closeTop();
    expect(closed).toEqual(["color picker"]);
  });

  it("reports nothing open, so Esc can go on to the cell and the collage", () => {
    const stack = createEscapeStack();
    expect(stack.closeTop()).toBe(false);
    const remove = stack.push(() => {});
    remove();
    expect(stack.closeTop()).toBe(false);
  });
});
