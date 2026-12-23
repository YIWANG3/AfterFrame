import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/effectHost")).hooks }));

import { effectHost } from "../../../testing/effectHost";
import { usePointerHeld } from "./usePointerHeld";

const SLIDER = {};
let page; // the window
let host;
const isHeld = () => host.result();
const send = (type, props) => page.dispatchEvent(Object.assign(new Event(type), props));

beforeEach(() => {
  page = new EventTarget();
  vi.stubGlobal("window", page);
  host = effectHost(usePointerHeld, { current: { contains: (element) => element === SLIDER } });
});
afterEach(() => {
  vi.unstubAllGlobals();
});
const press = (on = SLIDER) => {
  const event = new Event("pointerdown");
  Object.defineProperty(event, "target", { value: on });
  page.dispatchEvent(event);
};

it("is held from a press in the editor until it is let go of, wherever that is", () => {
  expect(isHeld()).toBe(false);
  press();
  expect(isHeld()).toBe(true);
  send("pointermove", { buttons: 1 });
  expect(isHeld()).toBe(true);
  send("pointerup");
  expect(isHeld()).toBe(false);
});

it("is not by a press elsewhere, as on a toast", () => {
  press({});
  expect(isHeld()).toBe(false);
});

it.each([
  ["the system took it", "pointercancel", {}],
  ["the window was left", "blur", {}],
  ["it moves with no button down, its end told to a menu", "pointermove", { buttons: 0 }],
])("is not any more where %s", (_, type, props) => {
  press();
  send(type, props);
  expect(isHeld()).toBe(false);
});

it("is asked of the window no more once the editor is gone", () => {
  host.unmount();
  press();
  expect(isHeld()).toBe(false);
});
