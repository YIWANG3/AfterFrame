// Where the jobs and the toasts stand: in the window's corner, and while the editor is open
// left of its cards, or on one, over its footer, where the stage has a box with handles. There
// the card's list ends over them.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../testing/effectHost")).hooks }));

import { effectHost } from "../testing/effectHost";
import CornerCards, { CornerRoom, useCornerAbove, useEditorCorner } from "./CornerCards";
import { INSERT_BAR_EDGE, INSERT_BAR_HEIGHT, LAYERS_PANEL_EDGE, PANEL_WIDTH, RAIL_WIDTH, RIGHT_CARDS_WIDTH } from "./editor/imageMath";

let cards;
let resized; // what the stack's observer calls
beforeEach(() => {
  resized = null;
  vi.stubGlobal("ResizeObserver", class {
    constructor(report) { resized ??= report; }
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
// The editor's cards are 8 from the window's edges, the photo's rail the outer one: the same again
// to the stack beside them, which is over the bar at the foot of the stage; and around the stack
// on the card, over its footer.
const BESIDE = [RIGHT_CARDS_WIDTH + 2 * LAYERS_PANEL_EDGE, INSERT_BAR_HEIGHT + 2 * INSERT_BAR_EDGE, undefined];
const ON_CARD = [LAYERS_PANEL_EDGE + RAIL_WIDTH + LAYERS_PANEL_EDGE + 8, LAYERS_PANEL_EDGE + 49 + 8, PANEL_WIDTH - 16];

describe("a card at the gallery's foot", () => {
  const cardAt = (right) => ({ current: {
    getBoundingClientRect: () => ({ top: 600, right, width: 684 }), parentElement: {},
  } });

  it("has the stack above it where it reaches under it, and only while it is there", () => {
    vi.stubGlobal("window", { innerWidth: 1280, innerHeight: 800 });
    const host = effectHost(() => useCornerAbove(cardAt(950), true), {});
    expect(place()).toEqual([16, 208, undefined]);
    host.unmount();
    expect(place()).toEqual(IN_CORNER);
    effectHost(() => useCornerAbove(cardAt(900), true), {}).unmount();
  });

  it("keeps the stack in the window when there is no room above it", () => {
    vi.stubGlobal("window", { innerWidth: 1280, innerHeight: 800 });
    const host = effectHost(() => useCornerAbove(cardAt(950), true), {});
    highAs(700);
    expect(place()).toEqual([16, 56, undefined]);
    host.unmount();
  });

  it("leaves the stack alone beside it, and gives way to the editor's place", () => {
    vi.stubGlobal("window", { innerWidth: 1280, innerHeight: 800 });
    const beside = effectHost(() => useCornerAbove(cardAt(900), true), {});
    expect(place()).toEqual(IN_CORNER);
    beside.unmount();
    const under = effectHost(() => useCornerAbove(cardAt(950), true), {});
    const editor = effectHost(useEditorCorner, { isOpen: true, mode: "crop" });
    expect(place()).toEqual(ON_CARD);
    editor.render({ isOpen: false });
    expect(place()).toEqual([16, 208, undefined]);
    under.unmount();
  });
});

describe("the stack of jobs and toasts", () => {
  it("stands in the corner without the editor", () => {
    expect(place()).toEqual(IN_CORNER);
    effectHost(useEditorCorner, { isOpen: false, mode: "crop" });
    expect(place()).toEqual(IN_CORNER);
  });

  it("stands left of the editor's cards, on one in Crop and Split, and is back in the corner when it closes", () => {
    const host = effectHost(useEditorCorner, { isOpen: true, mode: "crop" }, { strict: true });
    expect(place()).toEqual(ON_CARD);
    host.render({ mode: "properties" });
    expect(place()).toEqual(BESIDE);
    host.render({ mode: "split" });
    expect(place()).toEqual(ON_CARD);
    host.render({ isOpen: false });
    expect(place()).toEqual(IN_CORNER);
  });

  it("on the card stays within it, clear of the rail and of the footer", () => {
    const host = effectHost(useEditorCorner, { isOpen: true, mode: "crop" });
    const [right, , width] = place();
    // The card's own right edge, and its left one.
    const cardRight = LAYERS_PANEL_EDGE + RAIL_WIDTH + LAYERS_PANEL_EDGE;
    expect([right > cardRight, right + width < cardRight + PANEL_WIDTH]).toEqual([true, true]);
    host.unmount();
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
