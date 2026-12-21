import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import useLightboxPaging from "./useLightboxPaging";

let root;
let paging;
function Host({ id, catalog }) {
  paging = useLightboxPaging(true, catalog, id);
  return null;
}

function press(id, repeat = false) {
  act(() => {
    paging.step({ key: "ArrowRight", repeat });
    root.render(<Host catalog="one" id={id} />);
  });
}

function send(type, key) {
  act(() => { window.dispatchEvent(Object.assign(new Event(type), { key })); });
}

beforeEach(() => {
  vi.useFakeTimers();
  const document = Object.assign(new EventTarget(), { nodeType: 9 });
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", Object.assign(new EventTarget(), { document, HTMLIFrameElement: class {}, setTimeout }));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(Object.assign(new EventTarget(), {
    nodeType: 1, nodeName: "DIV", tagName: "DIV", ownerDocument: document,
  }));
  act(() => root.render(<Host catalog="one" id="a" />));
});

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("keeps a single step immediate and settles quick taps after the last tap", () => {
  press("b");
  expect(paging.deferDetail).toBe(false);
  send("keyup", "ArrowRight");
  act(() => { vi.advanceTimersByTime(60); });
  press("c");
  send("keyup", "ArrowRight");
  expect(paging.deferDetail).toBe(true);
  act(() => { vi.advanceTimersByTime(130); });
  expect(paging.deferDetail).toBe(false);
});

it("waits through slow system repeats, then settles on the matching keyup or blur", () => {
  press("b", true);
  act(() => { vi.advanceTimersByTime(225); });
  expect(paging.deferDetail).toBe(true);
  press("c", true);
  send("keyup", "Shift");
  expect(paging.deferDetail).toBe(true);
  send("keyup", "ArrowRight");
  expect(paging.deferDetail).toBe(false);
  press("d", true);
  send("blur");
  expect(paging.deferDetail).toBe(false);
});

it("keeps detail at the boundary and cancels pending work on a catalog switch", () => {
  press("b", true);
  press("b", true);
  expect(paging.deferDetail).toBe(false);
  press("c", true);
  expect(paging.deferDetail).toBe(true);
  act(() => root.render(<Host catalog="two" id="c" />));
  expect(paging.deferDetail).toBe(false);
});
