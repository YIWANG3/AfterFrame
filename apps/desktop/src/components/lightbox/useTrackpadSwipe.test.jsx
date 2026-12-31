// What the main process says of the fingers goes to the page another way than the
// scrolling does, and where the page is busy the scrolling can come first.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import api from "../../api";
import useTrackpadSwipe from "./useTrackpadSwipe";

vi.mock("../../api", () => ({ default: { platform: "darwin", has: () => true, onTrackpad: vi.fn(), askTrackpad: vi.fn() } }));

let root;
let scrolled;
let said; // the main process's word, as the page hears it
let calls;
let turns; // whether it is at its size, where a wheel's sideways scroll turns the page
const swipe = ({ deltaX }) => { if (deltaX) calls.push(`aside ${deltaX}`); return Boolean(deltaX); };
let view; // where the photo is
let seen; // and was, as each wheel's scroll came
const Host = ({ open, photo = "a" }) => {
  scrolled = useTrackpadSwipe({
    open, photo, canMove: () => false, canTurn: () => turns, strip: { swipe }, pan: vi.fn(), letGo: () => calls.push("let go"), onUp: vi.fn(),
    pull: (y) => calls.push(y), onDown: () => calls.push("down"), onWheel: ({ deltaY }, at) => { calls.push(`wheel ${deltaY}`); seen.push(at); },
    onPinch: ({ deltaY }) => calls.push(`pinch ${deltaY}`), onHeld: () => view,
  });
  return null;
};
let clock = 0;
const scroll = (...deltas) => { for (const deltaY of deltas) scrolled({ deltaX: 0, deltaY, timeStamp: clock += 16 }); };
const pinch = (deltaY) => scrolled({ deltaX: 0, deltaY, ctrlKey: true, timeStamp: clock += 16 });
const say = (phase) => act(() => said(phase, true));

beforeEach(() => {
  const events = { addEventListener() {}, removeEventListener() {} };
  const document = { ...events, nodeType: 9 };
  vi.stubGlobal("window", { ...events, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  calls = [];
  seen = [];
  turns = false;
  api.platform = "darwin";
  api.askTrackpad.mockClear();
  api.onTrackpad.mockImplementation((callback) => { said = callback; return () => {}; });
  root = createRoot({ ...events, nodeType: 1, nodeName: "DIV", tagName: "DIV", ownerDocument: document });
  act(() => root.render(<Host open />));
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

it("a swipe scrolled before the page hears of its fingers is theirs from its first pixel", () => {
  scroll(-20, -20);
  expect(calls).toEqual([]);
  say("began");
  expect(calls).toEqual([20, 40]);
  say("told"); // asked at the first scroll and at the second, and nobody waits any more
  scroll(-80);
  say("told");
  say("ended");
  expect(calls).toEqual([20, 40, 120, "down"]);
});

it("so is a quick one that is over by then", () => {
  scroll(-60, -60);
  say("began");
  say("ended");
  expect(calls).toEqual([60, 120, "down"]);
});

it("a mouse wheel's scrolls wait until no fingers were told of, each for its own answer", () => {
  scroll(100, 50);
  expect(api.askTrackpad).toHaveBeenCalledTimes(2);
  expect(calls).toEqual([]);
  say("told");
  expect(calls).toEqual(["wheel 100"]);
  say("began"); // said between the two answers
  expect(calls).toEqual(["wheel 100", 0]);
  say("told");
  expect(calls).toEqual(["wheel 100", 0]);
});

it("a mouse wheel's scroll that waited comes with where the photo was as it did", () => {
  view = "half-way";
  scroll(100);
  view = "there";
  say("told");
  expect(seen).toEqual(["half-way"]);
});

it("a mouse wheel's scroll sideways turns the page only where it could as it came", () => {
  const aside = () => scrolled({ deltaX: 400, deltaY: 0, timeStamp: clock += 16 });
  aside(); // the photo is on its way back to its size, and there by the answer
  turns = true;
  say("told");
  expect(calls).toEqual(["wheel 0"]);

  aside();
  say("told");
  expect(calls).toEqual(["wheel 0", "aside 400"]);

  aside(); // and the other way round: zoomed by the scroll before it
  turns = false;
  say("told");
  expect(calls).toEqual(["wheel 0", "aside 400", "wheel 0"]);
});

it("a pinch keeps its place among the scrolls that wait, and else does not", () => {
  pinch(-5);
  expect(calls).toEqual(["pinch -5"]);
  scroll(100);
  pinch(-6);
  expect(calls).toEqual(["pinch -5"]);
  say("told");
  say("told");
  expect(calls).toEqual(["pinch -5", "wheel 100", "pinch -6"]);

  // A swipe's: it takes over from it.
  scroll(-20);
  pinch(-7);
  say("began");
  say("ended");
  expect(calls.slice(3)).toEqual([20, "let go", "pinch -7"]);
});

it.each([["the lightbox has closed", { open: false }], ["another photo is there", { open: true, photo: "b" }]])("what the photo was scrolled by does nothing once %s", (_what, now) => {
  scroll(100);
  act(() => root.render(<Host {...now} />));
  say("told");
  expect(calls).toEqual([]);
  scroll(50);
  say("told");
  expect(calls).toEqual(["wheel 50"]);
});

it("where nobody tells of fingers nothing waits", () => {
  api.platform = "win32";
  scroll(100);
  expect(calls).toEqual(["wheel 100"]);
  expect(api.askTrackpad).not.toHaveBeenCalled();
});
