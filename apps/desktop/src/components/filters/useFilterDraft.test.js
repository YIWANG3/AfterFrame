// What a filter's slider shows while it is moved, and when it becomes the filter.
import { act, createElement, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import useFilterDraft, { PAUSE_MS, UNANSWERED_PAUSE_MS } from "./useFilterDraft";

const KEYS = ["color", "color_share_min"];
const red = { color: "#e53935" };

describe("a slider of the filter bar", () => {
  let root, draft, view, latest, written, begun, agents;
  const Panel = (props) => {
    draft = useFilterDraft({ ...props, keys: KEYS });
    return null;
  };
  // The gallery as App has it: whoever changes its filters, the panel is drawn with the new
  // ones, some time after they are the `latest`.
  function show(patch) {
    view = { ...view, ...patch };
    latest = view.filters;
    act(() => root.render(createElement(StrictMode, null, createElement(Panel, view))));
  }
  const onChange = (change) => {
    const filters = typeof change === "function" ? change(latest) : change;
    if (filters === latest) {
      begun += 1;
      return;
    }
    written.push(filters);
    show({ filters });
  };
  const moveTo = (share) => act(() => draft.hold(() => ({ color_share_min: share || undefined })));
  const settle = () => act(() => draft.settle());
  const wait = (ms) => act(() => vi.advanceTimersByTime(ms));

  beforeEach(() => {
    vi.useFakeTimers();
    const events = { addEventListener() {}, removeEventListener() {} };
    const document = { ...events, nodeType: 9 };
    agents = { reveal: new Set(), render: new Set() };
    const on = (callbacks) => (callback) => {
      callbacks.add(callback);
      return () => callbacks.delete(callback);
    };
    const mediaWorkspace = { onAgentRevealAssets: on(agents.reveal), onAgentRender: on(agents.render) };
    vi.stubGlobal("window", { ...events, document, HTMLIFrameElement: class {}, mediaWorkspace });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    root = createRoot({ ...events, nodeType: 1, nodeName: "DIV", tagName: "DIV", ownerDocument: document });
    written = [];
    begun = 0;
    view = { onChange, place: "all" };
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

  it("asks once the gallery has answered, and after a while also without an answer", () => {
    show({ isAnswered: false });
    moveTo(0.1);
    wait(PAUSE_MS * 2);
    show({ isAnswered: true });
    wait(PAUSE_MS);
    expect(written).toEqual([{ ...red, color_share_min: 0.1 }]);
    show({ isAnswered: false });
    moveTo(0.2);
    wait(UNANSWERED_PAUSE_MS);
    expect(written).toHaveLength(2);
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
    show({ place: "a collection" });
    expect(draft.shown).toEqual(red);
    wait(10_000);
    expect(written).toEqual([]);
  });

  // The gallery is emptied of its filters for the photo, which none of them may show when
  // what is held had not been one of them yet.
  const reveal = () => agents.reveal.forEach((callback) => callback({}));
  it("gives way to a photo an agent shows, also where no filter changes for it", () => {
    show({ filters: {} });
    moveTo(0.5);
    act(reveal);
    expect(draft.shown).toEqual({});
    settle();
    wait(10_000);
    expect(written).toEqual([]);
    moveTo(0.6); // moved on
    settle();
    expect(written).toEqual([{ color_share_min: 0.6 }]);
  });

  it("gives way to it also when let go of before the gallery is drawn without its filters", () => {
    show({ filters: { ...red, rating_min: 3 } });
    moveTo(0.5);
    act(() => {
      reveal();
      draft.settle();
    });
    show({ filters: {}, place: "everything" });
    wait(10_000);
    expect(written).toEqual([]);
  });

  it("stays where the filters are not the gallery's, which is all an agent changes", () => {
    show({ place: undefined });
    moveTo(0.5);
    act(reveal);
    settle();
    expect(written).toEqual([{ ...red, color_share_min: 0.5 }]);
  });

  it("is written as an agent opens another page, which takes the bar away", () => {
    moveTo(0.5);
    act(() => agents.render.forEach((callback) => callback({ kind: "render_collage" })));
    expect(written).toEqual([]);
    act(() => {
      agents.render.forEach((callback) => callback({ kind: "open_view" }));
      root.render(null);
    });
    expect(written).toEqual([{ ...red, color_share_min: 0.5 }]);
  });

  it("is gone with its bar: the gallery has gone on, and may have the same filters there", () => {
    moveTo(0.5);
    act(() => root.render(null));
    expect([...agents.reveal, ...agents.render]).toEqual([]);
    wait(10_000);
    expect(written).toEqual([]);
  });

  it("says at once that it is being moved, once for each time", () => {
    moveTo(0.1);
    expect(begun).toBe(1);
    moveTo(0.2);
    expect(begun).toBe(1);
    settle();
    moveTo(0.3);
    expect(begun).toBe(2);
    expect(written).toEqual([{ ...red, color_share_min: 0.2 }]);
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
