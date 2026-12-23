import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import useSlowPress from "./useSlowPress";

let root;
let slow;
let press;
function Host() {
  [slow, press] = useSlowPress();
  return null;
}
const pass = (ms) => act(() => vi.advanceTimersByTimeAsync(ms));
// Work that is done when it is told to be.
const work = () => {
  let end;
  const done = new Promise((resolve, reject) => { end = { resolve, reject }; });
  return { run: () => done, ...end };
};

beforeEach(() => {
  vi.useFakeTimers();
  const events = { addEventListener() {}, removeEventListener() {} };
  const document = { ...events, nodeType: 9 };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...events, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot({ ...events, nodeType: 1, nodeName: "DIV", tagName: "DIV", ownerDocument: document });
  act(() => root.render(<Host />));
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("is busy only where the work takes longer than the eye needs, and until it is done", async () => {
  const quick = work();
  const pressed = press("a", quick.run);
  await pass(149);
  await act(async () => { quick.resolve("done"); });
  expect(await pressed).toBe("done");
  await pass(1000);
  expect(slow).toBeNull();

  const long = work();
  const failed = press("b", long.run).catch((error) => error.message);
  await pass(149);
  expect(slow).toBeNull();
  await pass(1);
  expect(slow).toBe("b");
  await act(async () => { long.reject(new Error("no")); });
  expect(await failed).toBe("no");
  expect(slow).toBeNull();
});

it("goes by the button that was pressed last", async () => {
  const [first, second] = [work(), work()];
  void press("a", first.run);
  await pass(150);
  expect(slow).toBe("a");
  await act(async () => { void press("b", second.run); });
  expect(slow).toBeNull();
  await pass(150);
  await act(async () => { first.resolve(); });
  expect(slow).toBe("b");
  await act(async () => { second.resolve(); });
  expect(slow).toBeNull();
});
