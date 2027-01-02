// What a filter's slider shows while it is moved, and when it becomes the filter.
import { act, createElement, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COLOR_KEYS } from "./ColorPopover";
import useFilterDraft from "./useFilterDraft";

// Written here too: another wait is a decision, not a detail.
const PAUSE_MS = 180;
const UNANSWERED_PAUSE_MS = 1000;

const red = { color: "#e53935", color_tolerance: "strict" };

describe("a slider of the filter bar", () => {
  let root, draft, view, latest, visit, written, told, agents;
  const Panel = (props) => {
    draft = useFilterDraft({ ...props, keys: COLOR_KEYS });
    return null;
  };
  // The gallery as App has it: `latest` are its filters and `visit` its place, at once. The
  // panel is drawn with them some time after, and with whatever else there is to draw.
  const draw = () => root.render(createElement(StrictMode, null, createElement(Panel, { ...view, filters: latest, visit })));
  function show({ filters = latest, ...patch }) {
    view = { ...view, ...patch };
    latest = filters;
    act(draw);
  }
  const onChange = (change) => {
    const filters = typeof change === "function" ? change(latest, visit) : change;
    if (filters === latest) {
      told += 1;
      return;
    }
    written.push(filters);
    show({ filters });
  };
  const moveTo = (share) => act(() => {
    draft.hold(() => ({ color_share_min: share || undefined }));
    draw();
  });
  const settle = () => act(() => draft.settle());
  const wait = (ms) => act(() => vi.advanceTimersByTime(ms));

  beforeEach(() => {
    vi.useFakeTimers();
    const events = { addEventListener() {}, removeEventListener() {} };
    const document = { ...events, nodeType: 9 };
    agents = new Set();
    const mediaWorkspace = {
      onAgentRender(callback) {
        agents.add(callback);
        return () => agents.delete(callback);
      },
    };
    vi.stubGlobal("window", { ...events, document, HTMLIFrameElement: class {}, mediaWorkspace });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    root = createRoot({ ...events, nodeType: 1, nodeName: "DIV", tagName: "DIV", ownerDocument: document });
    written = [];
    visit = told = 0;
    view = { onChange };
    show({ filters: red });
  });
  afterEach(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("is followed at once, and is the filter once it is let go of", () => {
    for (const share of [0.1, 0.2, 0.3]) {
      moveTo(share);
      expect(draft.shown).toEqual({ ...red, color_share_min: share });
      wait(PAUSE_MS - 1);
    }
    expect(written).toEqual([]);
    settle();
    expect(written).toEqual([{ ...red, color_share_min: 0.3 }]);
    wait(10_000);
    expect(written).toHaveLength(1);
  });

  it("has not moved where it is at its end already", () => {
    moveTo(0); // none, as it is
    expect([told, written]).toEqual([0, []]);
    moveTo(0.1);
    expect(told).toBe(1);
    wait(PAUSE_MS - 1);
    moveTo(0.1);
    wait(1);
    expect(told).toBe(1);
    expect(written).toEqual([{ ...red, color_share_min: 0.1 }]);
  });

  it("becomes the filter where it stops, button down or not, and goes on from there", () => {
    moveTo(0.1);
    wait(PAUSE_MS);
    expect(written).toEqual([{ ...red, color_share_min: 0.1 }]);
    moveTo(0.2);
    expect(draft.shown.color_share_min).toBe(0.2);
    settle();
    expect(written.map((filters) => filters.color_share_min)).toEqual([0.1, 0.2]);
  });

  it("does not ask again while the gallery has not answered, but for letting go of it", () => {
    show({ isAnswered: false });
    moveTo(0.1);
    wait(PAUSE_MS * 2);
    moveTo(0.2);
    wait(PAUSE_MS * 2);
    expect(written).toEqual([]);
    settle();
    expect(written).toEqual([{ ...red, color_share_min: 0.2 }]);
  });

  it("asks as the gallery answers if it has stopped by then, and after a while also without an answer", () => {
    show({ isAnswered: false });
    moveTo(0.1);
    show({ isAnswered: true });
    wait(PAUSE_MS - 1);
    expect(written).toEqual([]);
    show({ isAnswered: false });
    wait(PAUSE_MS);
    expect(written).toEqual([]);
    show({ isAnswered: true });
    expect(written).toEqual([{ ...red, color_share_min: 0.1 }]);
    show({ isAnswered: false });
    moveTo(0.3);
    wait(PAUSE_MS - 1);
    show({ isAnswered: true }); // is not a move
    expect(written).toHaveLength(1);
    wait(1);
    expect(written).toHaveLength(2);
    show({ isAnswered: false });
    moveTo(0.2);
    wait(UNANSWERED_PAUSE_MS - 1);
    expect(written).toHaveLength(2);
    wait(1);
    expect(written).toHaveLength(3);
  });

  it("moved out and back changes nothing", () => {
    moveTo(0.4);
    moveTo(0);
    settle();
    moveTo(0);
    wait(10_000);
    expect(written).toEqual([]);
    expect(draft.shown).toEqual(red);
  });

  it("changed and let go of before it is drawn, as a number that is left: the last one counts", () => {
    act(() => {
      draft.hold(() => ({ color_share_min: 0.9 }));
      draft.settle();
    });
    expect(written).toEqual([{ ...red, color_share_min: 0.9 }]);
  });

  it("gives way to whoever changes the same condition meanwhile", () => {
    moveTo(0.5);
    show({ filters: { color: "#1e88e5" } }); // another colour
    expect(draft.shown).toEqual({ color: "#1e88e5" });
    settle();
    wait(10_000);
    expect(written).toEqual([]);

    moveTo(0.5);
    show({ filters: {} }); // taken off the bar
    show({ filters: { color: "#1e88e5" } }); // and asked for again: what was held is gone for good
    expect(draft.shown).toEqual({ color: "#1e88e5" });
    wait(10_000);
    expect(written).toEqual([]);
  });

  it("keeps what else is filtered by meanwhile", () => {
    moveTo(0.5);
    show({ filters: { ...red, rating_min: 3 } });
    expect(draft.shown).toEqual({ ...red, rating_min: 3, color_share_min: 0.5 });
    settle();
    expect(written).toEqual([{ ...red, rating_min: 3, color_share_min: 0.5 }]);
  });

  it("is written into the filters as they are by then, drawn or not", () => {
    moveTo(0.5);
    latest = { ...red, geo: "the map moved" };
    wait(PAUSE_MS);
    expect(written).toEqual([{ ...red, geo: "the map moved", color_share_min: 0.5 }]);
    moveTo(0.6);
    latest = { ...latest, rating_min: 3 };
    settle();
    expect(written[1]).toEqual({ ...red, geo: "the map moved", rating_min: 3, color_share_min: 0.6 });
    moveTo(0.7);
    latest = {}; // the same condition
    settle();
    expect(written).toHaveLength(2);
  });

  it("does not follow to another view, even to one with the same filters", () => {
    moveTo(0.5);
    visit += 1;
    show({});
    expect(draft.shown).toEqual(red);
    wait(10_000);
    expect(written).toEqual([]);
  });

  // To show a photo an agent asks for, to open another library or a smart collection just
  // saved: it may be told apart by nothing that is drawn.
  it("is not written at another place the gallery was taken to meanwhile", () => {
    show({ filters: {} });
    moveTo(0.5);
    visit += 1;
    wait(PAUSE_MS);
    expect(draft.shown).toEqual({});
    show({});
    moveTo(0.6);
    visit += 1;
    settle();
    expect(draft.shown).toEqual({});
    expect(written).toEqual([]);
  });

  it("is the later choice where it is moved on at another place, also before that is drawn", () => {
    show({ filters: { ...red, color_share_min: 0.4 } });
    moveTo(0.5);
    visit += 1;
    latest = { rating_min: 3 };
    // At once, and with its colour: once drawn, the panel may be gone.
    act(() => draft.hold(() => ({ color_share_min: 0.6 })));
    expect(written).toEqual([{ ...red, rating_min: 3, color_share_min: 0.6 }]);
    expect(draft.shown).toEqual(written[0]);
    moveTo(0.7);
    expect(written).toHaveLength(1);
    settle();
    expect(written[1]).toEqual({ ...red, rating_min: 3, color_share_min: 0.7 });
  });

  it.each([
    ["the gallery was taken to a place with the same filters", {}, {}, 1],
    ["the condition was changed where the gallery is", { ...red, color_share_min: 0.4 }, red, 0],
  ])("goes in at once where %s, which is not drawn yet", (_, before, after, visits) => {
    show({ filters: before });
    latest = after;
    visit += visits;
    act(() => draft.hold(() => ({ color_share_min: 0.6 })));
    expect(written).toEqual([{ ...after, color_share_min: 0.6 }]);
  });

  it.each([[true, PAUSE_MS], [false, UNANSWERED_PAUSE_MS]])("is not written by the pause of the move before it (answered: %s)", (isAnswered, pause) => {
    show({ isAnswered });
    moveTo(0.5);
    wait(pause - 1);
    act(() => {
      draft.hold(() => ({ color_share_min: 0.6 }));
      vi.advanceTimersByTime(1);
    });
    expect(written).toEqual([]);
    wait(pause - 1);
    expect(written).toEqual([]);
    wait(1);
    expect(written).toEqual([{ ...red, color_share_min: 0.6 }]);
  });

  it("is the group's or the page's own where the filters are not the gallery's", () => {
    visit = undefined;
    show({});
    told = 0;
    moveTo(0.5);
    expect([told, agents.size]).toEqual([0, 0]);
    settle();
    expect(written).toEqual([{ ...red, color_share_min: 0.5 }]);
  });

  it("is written as an agent opens another page, which takes the bar away", () => {
    moveTo(0.5);
    act(() => agents.forEach((callback) => callback({ kind: "render_collage" })));
    expect(written).toEqual([]);
    act(() => {
      agents.forEach((callback) => callback({ kind: "open_view" }));
      root.render(null);
    });
    expect(written).toEqual([{ ...red, color_share_min: 0.5 }]);
  });

  it("is written too where it is moved on before the bar is gone", () => {
    act(() => {
      draft.hold(() => ({ color_share_min: 0.5 }));
      agents.forEach((callback) => callback({ kind: "open_view" }));
      draft.hold(() => ({ color_share_min: 0.6 }));
      root.render(null);
    });
    expect(written.at(-1)).toEqual({ ...red, color_share_min: 0.6 });
  });

  it("is held again where the bar stayed", () => {
    act(() => {
      agents.forEach((callback) => callback({ kind: "open_view" }));
      draw();
    });
    moveTo(0.5);
    expect(written).toEqual([]);
  });

  it("is gone with its bar: the gallery has gone on, and may have the same filters there", () => {
    moveTo(0.5);
    act(() => root.render(null));
    expect(agents.size).toBe(0);
    wait(10_000);
    expect(written).toEqual([]);
  });

  it("tells the gallery of each move", () => {
    moveTo(0.1);
    moveTo(0.2);
    expect([told, written]).toEqual([2, []]);
  });

  it("another change in the panel takes it along, and is the only one", () => {
    moveTo(0.5);
    act(() => draft.write({ ...draft.shown, color_tolerance: "loose" }));
    wait(10_000);
    expect(written).toEqual([{ ...red, color_share_min: 0.5, color_tolerance: "loose" }]);

    moveTo(0.6);
    act(() => draft.write({}));
    wait(10_000);
    expect(written).toHaveLength(2);
    expect(draft.shown).toEqual({});
  });

  it("dragged by a number, which keeps what it was given as the button went down, goes by what is there now", () => {
    const given = draft;
    show({ filters: { ...red, rating_min: 3, color_share_min: 0.2 } });
    let seen;
    act(() => given.hold((current) => { seen = current; return { color_share_min: 0.3 }; }));
    expect(seen).toEqual({ ...red, rating_min: 3, color_share_min: 0.2 });
    act(() => given.settle());
    expect(written).toEqual([{ ...red, rating_min: 3, color_share_min: 0.3 }]);
  });
});
