// What TextCanvas tells the layer canvas (R5's C4) and when: the text typed in, in the
// commit it is typed in (a layout effect, so the canvas leaves its words out in the frame
// the editor shows them), and the layer its handle resizes (R5's risk 18). The component's
// own code is run over hookHost's hooks; its effects are kept here, layout and passive apart.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const effects = vi.hoisted(() => ({ layout: [], passive: [] }));
vi.mock("react", async (original) => ({
  ...(await original()),
  ...(await import("../../testing/hookHost")).hooks,
  useLayoutEffect: (fn) => { effects.layout.push(fn); },
  useEffect: (fn) => { effects.passive.push(fn); },
}));

import { elementsOf, hookHost } from "../../testing/hookHost";
import TextCanvas from "./TextCanvas";

const imageRect = { x: 0, y: 0, width: 1920, height: 1080 };
const MOVED = { ids: ["t"], leaves: ["t"], isOne: true };
const text = { id: "t", type: "text", text: "Tokyo", x: 0.3, y: 0.3, rotation: 0, fontSize: 72 };

let listeners;
beforeEach(() => {
  effects.layout.length = 0;
  effects.passive.length = 0;
  listeners = {};
  vi.stubGlobal("window", {
    addEventListener: (name, fn) => { listeners[name] = fn; },
    removeEventListener: (name) => { delete listeners[name]; },
  });
});
afterEach(() => vi.unstubAllGlobals());

// Renders it again and runs the effects that render gave, layout or passive.
function rendered(canvas, kind) {
  effects.layout.length = 0;
  effects.passive.length = 0;
  canvas.render();
  for (const fn of effects[kind]) fn();
}

function host(props) {
  const canvas = hookHost(TextCanvas, {
    tool: "text", layers: [text], selection: { moved: MOVED, hasHandles: true, outlined: [] }, imageRect,
    onPick: () => ({ drags: true, released: null, moved: MOVED }), onSelect() {}, onOpen: () => true, onPatch() {}, onLayersCommit() {}, ...props,
  });
  canvas.tree.props.ref.current = { getBoundingClientRect: () => ({ left: 0, top: 0 }) };
  return canvas;
}
const layerProps = (canvas) => elementsOf(canvas.tree).find((e) => e.props.layer?.id === "t").props;

describe("TextCanvas tells the layer canvas", () => {
  it("the text typed in, in a layout effect of the commit it is, and null once none is", () => {
    const onEditingChange = vi.fn();
    const canvas = host({ onEditingChange });
    layerProps(canvas).onDoubleClick(200);
    rendered(canvas, "passive");
    expect(onEditingChange).not.toHaveBeenCalledWith("t");
    rendered(canvas, "layout");
    expect(onEditingChange).toHaveBeenLastCalledWith("t");
    layerProps(canvas).onEditBlur(undefined);
    rendered(canvas, "layout");
    expect(onEditingChange).toHaveBeenLastCalledWith(null);
  });

  it("the layers a handle resizes, as that begins, and null as it ends; not a move or a turn", () => {
    const onResizingChange = vi.fn();
    const canvas = host({ onResizingChange });
    const pointer = ([clientX, clientY]) => ({ clientX, clientY, stopPropagation() {}, preventDefault() {} });
    for (const press of [(e) => layerProps(canvas).onPress(e), (e) => layerProps(canvas).onHandle(e, "rotate")]) {
      press(pointer([600, 300]));
      listeners.pointermove(pointer([640, 320]));
      listeners.pointerup(pointer([640, 320]));
    }
    expect(onResizingChange).not.toHaveBeenCalled();
    layerProps(canvas).onHandle(pointer([700, 324]), "resize");
    expect(onResizingChange.mock.calls).toEqual([[new Set(["t"])]]);
    listeners.pointermove(pointer([760, 324]));
    listeners.pointerup(pointer([760, 324]));
    expect(onResizingChange.mock.calls).toEqual([[new Set(["t"])], [null]]);
  });

  it("nothing more of a drag held as it is taken down: another document can have that id", () => {
    const [onGesture, onGestureEnd] = [vi.fn(), vi.fn()];
    const canvas = host({ onGesture, onGestureEnd });
    const at = ([clientX, clientY]) => ({ clientX, clientY, stopPropagation() {}, preventDefault() {} });
    const stops = effects.passive.map((run) => run()).filter(Boolean);
    layerProps(canvas).onPress(at([600, 300]));
    listeners.pointermove(at([640, 320]));
    expect(onGesture).toHaveBeenCalledTimes(1);
    for (const stop of stops) stop();
    listeners.pointermove(at([700, 340]));
    expect(onGesture).toHaveBeenCalledTimes(1);
    listeners.pointerup(at([700, 340]));
    expect([onGestureEnd.mock.calls.length, Object.keys(listeners)]).toEqual([1, []]);
  });
});
