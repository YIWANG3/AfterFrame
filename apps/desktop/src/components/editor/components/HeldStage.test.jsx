// The stage while a picture of the photo is read again: what was drawn stays, and it is said
// what is waited for only once that takes a moment.

import { afterEach, expect, it, vi } from "vitest";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/effectHost")).hooks }));

import { effectHost } from "../../../testing/effectHost";
import EditorLoading from "./EditorLoading";
import HeldStage from "./HeldStage";

const PHOTO = { x: 10, y: 20, width: 300, height: 200 };
const childrenOf = (host) => host.result.props.children;

afterEach(() => vi.useRealTimers());

it("is the stage that was drawn last, the very elements, until the picture is there", () => {
  const [was, meanwhile, is] = ["was", "meanwhile", "is"].map((id) => <div key={id} />);
  const host = effectHost(HeldStage, { held: false, over: PHOTO, label: "Loading…", children: was });
  expect(childrenOf(host)).toEqual([was, false]);
  host.render({ held: true, over: null, label: "Loading…", children: null });
  expect(childrenOf(host)[0]).toBe(was);
  host.render({ held: true, over: null, label: "Loading…", children: meanwhile });
  expect(childrenOf(host)[0]).toBe(was);
  host.render({ held: false, over: PHOTO, label: "Loading…", children: is });
  expect(childrenOf(host)).toEqual([is, false]);
});

it("says so over the photo, not for one that is there in a moment", () => {
  vi.useFakeTimers();
  const stage = effectHost(HeldStage, { held: false, over: PHOTO, label: "Loading…", children: null });
  stage.render({ held: true, over: null, label: "Loading…", children: null });
  const wait = childrenOf(stage)[1];
  const host = effectHost(wait.type, wait.props);
  vi.advanceTimersByTime(199);
  expect(host.result.props.children).toBe(false);
  vi.advanceTimersByTime(1);
  expect(host.result.props.children).toMatchObject({ type: EditorLoading, props: { over: PHOTO, label: "Loading…" } });
});
