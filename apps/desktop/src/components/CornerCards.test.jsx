// Where the jobs and the toasts stand: in the window's corner, and left of the editor's card
// while that is open, over Crop's ruler too.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../testing/effectHost")).hooks }));

import { effectHost } from "../testing/effectHost";
import CornerCards, { useEditorCorner } from "./CornerCards";
import { LAYERS_PANEL_EDGE, PANEL_WIDTH } from "./editor/imageMath";

let root;
beforeEach(() => {
  root = new Map();
  vi.stubGlobal("document", { documentElement: { style: {
    setProperty: (name, value) => root.set(name, value),
    removeProperty: (name) => root.delete(name),
  } } });
});
afterEach(() => vi.unstubAllGlobals());

// The stack's distance from the window's right and bottom edge, as the page works it out.
function place() {
  const [, style] = /style="([^"]*)"/.exec(renderToStaticMarkup(<CornerCards />));
  return ["right", "bottom"].map((side) => {
    const [, name, otherwise] = new RegExp(`(?:^|;)${side}:var\\((--[\\w-]+), (\\w+)\\)`).exec(style);
    return root.get(name) ?? otherwise;
  });
}
// The editor's card, 8 from the window's edge, and the same again to the stack.
const BESIDE = `${PANEL_WIDTH + 2 * LAYERS_PANEL_EDGE}px`;

describe("the stack of jobs and toasts", () => {
  it("stands in the corner without the editor", () => {
    expect(place()).toEqual(["16px", "16px"]);
    effectHost(useEditorCorner, { isOpen: false, mode: "crop" });
    expect(place()).toEqual(["16px", "16px"]);
  });

  it("stands left of the editor's card, in Crop over the ruler, and is back in the corner when it closes", () => {
    const host = effectHost(useEditorCorner, { isOpen: true, mode: "crop" }, { strict: true });
    expect(place()).toEqual([BESIDE, "104px"]);
    for (const mode of ["properties", "split"]) {
      host.render({ mode });
      expect(place()).toEqual([BESIDE, "16px"]);
    }
    host.render({ mode: "crop" });
    expect(place()).toEqual([BESIDE, "104px"]);
    host.render({ isOpen: false });
    expect([place(), root.size]).toEqual([["16px", "16px"], 0]);
  });

  it("is back in the corner when the editor goes without closing", () => {
    effectHost(useEditorCorner, { isOpen: true, mode: "crop" }).unmount();
    expect([place(), root.size]).toEqual([["16px", "16px"], 0]);
  });
});
