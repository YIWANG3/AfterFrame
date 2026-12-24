// Where the jobs and the toasts stand: in the window's corner, and while the editor is open
// left of its card, or on it, over its footer, where the stage has a box with handles.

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

// The stack's distance from the window's right and bottom edge and the most it is wide, as the
// page works them out.
function place() {
  const [, style] = /style="([^"]*)"/.exec(renderToStaticMarkup(<CornerCards />));
  return ["right", "bottom", "max-width"].map((side) => {
    const [, name, otherwise] = new RegExp(`(?:^|;)${side}:var\\((--[\\w-]+), (\\w+)\\)`).exec(style);
    return root.get(name) ?? otherwise;
  });
}
const IN_CORNER = ["16px", "16px", "none"];
// The editor's card is 8 from the window's edges: the same again to the stack beside it, and
// around the stack on it.
const BESIDE = [`${PANEL_WIDTH + 2 * LAYERS_PANEL_EDGE}px`, "16px", "none"];
const ON_CARD = ["16px", "65px", `${PANEL_WIDTH - 16}px`];

describe("the stack of jobs and toasts", () => {
  it("stands in the corner without the editor", () => {
    expect(place()).toEqual(IN_CORNER);
    effectHost(useEditorCorner, { isOpen: false, mode: "crop" });
    expect(place()).toEqual(IN_CORNER);
  });

  it("stands left of the editor's card, on it in Crop and Split, and is back in the corner when it closes", () => {
    const host = effectHost(useEditorCorner, { isOpen: true, mode: "crop" }, { strict: true });
    expect(place()).toEqual(ON_CARD);
    host.render({ mode: "properties" });
    expect(place()).toEqual(BESIDE);
    host.render({ mode: "split" });
    expect(place()).toEqual(ON_CARD);
    host.render({ isOpen: false });
    expect([place(), root.size]).toEqual([IN_CORNER, 0]);
  });

  it("is back in the corner when the editor goes without closing", () => {
    effectHost(useEditorCorner, { isOpen: true, mode: "crop" }).unmount();
    expect([place(), root.size]).toEqual([IN_CORNER, 0]);
  });
});
