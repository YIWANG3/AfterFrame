// Which presses move a chip along the filter bar. Those in its open panel bubble
// to it through React, though the panel is not in it.
import { describe, expect, it, vi } from "vitest";
import { hookHost } from "../../testing/hookHost";
import useChipDrag from "./useChipDrag";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../testing/hookHost")).hooks }));

describe("a press on a filter's chip", () => {
  function bar() {
    const onMove = vi.fn();
    const capture = vi.fn();
    const host = hookHost((props) => useChipDrag(props), { ids: ["iso", "color"], rowRef: { current: null }, onMove });
    const own = {};
    const chip = { contains: (target) => target === own, setPointerCapture: capture };
    const send = (name, x, target = own, buttons = 1) => {
      const event = { button: 0, buttons, pointerId: 1, clientX: x, target, currentTarget: chip, preventDefault: vi.fn(), stopPropagation: vi.fn() };
      host.tree.bind("color")[name](event);
      host.render();
      return event;
    };
    return { send, onMove, capture, inPanel: {}, isDragging: () => host.tree.draggingId !== null };
  }

  it("moves it, and the click after that is none", () => {
    const { send, onMove, capture } = bar();
    send("onPointerDown", 60);
    send("onPointerMove", 80);
    expect(capture).toHaveBeenCalledOnce();
    send("onPointerUp", 80);
    expect(onMove).toHaveBeenCalledExactlyOnceWith("color", null);
    expect(send("onClickCapture", 80).preventDefault).toHaveBeenCalled();
  });

  it("is a click where it hardly moves", () => {
    const { send, onMove, capture } = bar();
    send("onPointerDown", 60);
    send("onPointerMove", 64);
    send("onPointerUp", 64);
    expect(capture).not.toHaveBeenCalled();
    expect(onMove).not.toHaveBeenCalled();
    expect(send("onClickCapture", 64).preventDefault).not.toHaveBeenCalled();
  });

  it("does not where it is in the chip's panel, also after one on the chip that was let go of elsewhere", () => {
    const { send, onMove, capture, inPanel, isDragging } = bar();
    const abandon = () => send("onPointerDown", 60);
    const hover = () => send("onPointerMove", 80, inPanel, 0);
    for (const before of [() => {}, abandon, () => { abandon(); hover(); }]) {
      before();
      expect(isDragging()).toBe(false);
      send("onPointerDown", 64, inPanel);
      send("onPointerMove", 90, inPanel);
      send("onPointerUp", 90, inPanel);
      expect(send("onClickCapture", 90, inPanel).preventDefault).not.toHaveBeenCalled();
    }
    expect(capture).not.toHaveBeenCalled();
    expect(onMove).not.toHaveBeenCalled();
  });

  it("in the panel, takes back that the next click is none", () => {
    const { send, inPanel } = bar();
    send("onPointerDown", 60);
    send("onPointerMove", 80);
    send("onPointerUp", 80); // and no click came
    send("onPointerDown", 64, inPanel);
    expect(send("onClickCapture", 64, inPanel).preventDefault).not.toHaveBeenCalled();
  });
});
