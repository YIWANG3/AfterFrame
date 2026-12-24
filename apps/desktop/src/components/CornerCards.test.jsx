// Where the jobs and the toasts stand: in the window's corner, and while the editor is open
// left of its card, or on it, over its footer, where the stage has a box with handles. There
// the card's list ends over them.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../testing/effectHost")).hooks }));

import { effectHost } from "../testing/effectHost";
import CornerCards, { CornerRoom, useEditorCorner } from "./CornerCards";
import { LAYERS_PANEL_EDGE, PANEL_WIDTH } from "./editor/imageMath";

let cards;
let resized; // what the stack's observer calls
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class {
    constructor(report) { resized = report; }
    observe() {}
    disconnect() {}
  });
  cards = effectHost(CornerCards, {});
});
afterEach(() => {
  highAs(0);
  cards.unmount();
  vi.unstubAllGlobals();
});
function highAs(offsetHeight) {
  cards.result.props.ref.current = { offsetHeight };
  resized();
}

// The stack's distance from the window's right and bottom edge, and the most it is wide.
function place() {
  const { right, bottom, maxWidth } = cards.result.props.style;
  return [right, bottom, maxWidth];
}
const IN_CORNER = [16, 16, undefined];
// The editor's card is 8 from the window's edges: the same again to the stack beside it, and
// around the stack on it.
const BESIDE = [PANEL_WIDTH + 2 * LAYERS_PANEL_EDGE, 16, undefined];
const ON_CARD = [16, 65, PANEL_WIDTH - 16];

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
    expect(place()).toEqual(IN_CORNER);
  });

  it("is back in the corner when the editor goes without closing", () => {
    effectHost(useEditorCorner, { isOpen: true, mode: "crop" }).unmount();
    expect(place()).toEqual(IN_CORNER);
  });

  it("takes its room from the list of the card it stands on, as high as it is at the time", () => {
    const room = effectHost(CornerRoom);
    expect(room.result).toBe(false);
    highAs(109);
    expect(room.result.props.style).toEqual({ height: 109 + 16 });
    highAs(0);
    expect(room.result).toBe(false);
    room.unmount();
  });
});
