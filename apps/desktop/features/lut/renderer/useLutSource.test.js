import { beforeEach, describe, expect, it, vi } from "vitest";

const { useNeutralRawRender } = vi.hoisted(() => ({ useNeutralRawRender: vi.fn() }));
vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../src/testing/effectHost")).hooks }));
vi.mock("../../../src/hooks/useRawEditSource", () => ({ useNeutralRawRender }));

import { effectHost } from "../../../src/testing/effectHost";
import { useLutSource } from "./useLutSource";

const RAW = { asset_id: "raw", image_path: "/raws/a.cr3" };
const NEUTRAL = { path: "/renders/neutral.jpg", renderer: "apple", version: "v" };
beforeEach(() => {
  useNeutralRawRender.mockReset().mockImplementation(({ enabled }) => (enabled ? NEUTRAL : null));
});
const mount = (props) => effectHost(useLutSource, { open: true, opening: "one", active: false, item: RAW, isRaw: true, available: true, ...props });
const pathOf = (host) => host.result.sourceOverride;
const isAsked = () => useNeutralRawRender.mock.lastCall[0].enabled;

describe("the neutral render of a RAW", () => {
  it("comes with the LUT tool, and stays for as long as the photo is open", () => {
    const host = mount();
    expect(pathOf(host)).toBe(null);
    host.render({ active: true });
    expect(pathOf(host)).toBe(NEUTRAL.path);
    host.render({ active: false });
    expect(pathOf(host)).toBe(NEUTRAL.path);
    host.render({ open: false });
    host.render({ open: true, opening: "two" });
    expect(pathOf(host)).toBe(null);
  });

  // The RAW itself and a file made of it are two openings of the same RAW.
  it("is not carried to another opening of the same RAW", () => {
    const host = mount({ active: true });
    host.render({ opening: "two", active: false });
    expect(pathOf(host)).toBe(null);
  });

  it("is asked for by the opening it is for", () => {
    const host = mount({ neutral: true });
    host.render({ opening: "two" });
    expect(new Set(useNeutralRawRender.mock.calls.map(([{ opening }]) => opening))).toEqual(new Set(["one", "two"]));
  });

  it("is there from the start for an edit that was saved on it", () => {
    const host = mount({ neutral: true });
    expect(pathOf(host)).toBe(NEUTRAL.path);
    expect(useNeutralRawRender.mock.calls[0][0].enabled).toBe(true);
    expect(pathOf(mount({ neutral: true, isRaw: false }))).toBe(null);
    expect(useNeutralRawRender.mock.calls.at(-1)[0].enabled).toBe(false);
  });
});

describe("the RAW and other versions of the photo", () => {
  // How the render of the opening is going: undefined while it is made.
  let render;
  beforeEach(() => {
    render = undefined;
    useNeutralRawRender.mockImplementation(({ enabled }) => (enabled ? render : null));
  });
  // Whether a promise is over, and with what.
  const answerOf = async (promise) => {
    let answer = "none yet";
    void promise.then((value) => { answer = value; });
    await Promise.resolve();
    await Promise.resolve();
    return answer;
  };

  it("the render comes with a LUT too, the tool open or not, and a RAW without one is left as it is", () => {
    const host = mount({ hasLut: false });
    expect(isAsked()).toBe(false);
    host.render({ hasLut: true });
    expect(isAsked()).toBe(true);
    expect(host.result).toMatchObject({ rendering: true, base: "rendering", sourceOverride: null });
    render = NEUTRAL;
    host.render({ hasLut: false }); // the LUT undone: the picture stays
    expect(host.result).toMatchObject({ rendering: false, base: "apple", sourceOverride: NEUTRAL.path, version: "v" });
  });

  it("another version of the photo is graded as it is: nothing is asked for, nor put in its place", () => {
    for (const asks of [{ active: true }, { hasLut: true }, { neutral: true }]) {
      const host = mount({ onOriginal: false, ...asks });
      expect(isAsked()).toBe(false);
      expect(host.result).toMatchObject({ sourceOverride: null, version: null, rendering: false, base: null });
    }
  });

  it("goes with the RAW to another version, and is there at once when it comes back", () => {
    render = NEUTRAL;
    const host = mount({ active: true });
    host.render({ onOriginal: false });
    expect(host.result).toMatchObject({ sourceOverride: null, version: null, base: null });
    const back = [];
    useNeutralRawRender.mockImplementation(({ enabled }) => { back.push(enabled); return enabled ? NEUTRAL : null; });
    host.render({ onOriginal: true, active: false });
    expect(back[0]).toBe(true);
    expect(pathOf(host)).toBe(NEUTRAL.path);
  });

  it("a render under way goes on while another version is on screen", () => {
    const host = mount({ active: true });
    host.render({ onOriginal: false, active: false });
    expect(isAsked()).toBe(true);
    expect(host.result.rendering).toBe(false);
  });

  it("can be asked for before the RAW is gone back to", async () => {
    const host = mount({ onOriginal: false, hasLut: true });
    const prepared = host.result.prepare();
    expect(isAsked()).toBe(true);
    expect(await answerOf(prepared)).toBe("none yet");
    expect(host.result).toMatchObject({ sourceOverride: null, rendering: false });
    render = NEUTRAL;
    host.render();
    expect(await answerOf(prepared)).toBe(NEUTRAL);
    expect(await answerOf(host.result.prepare())).toBe(NEUTRAL); // there from then on
    host.render({ onOriginal: true });
    expect(pathOf(host)).toBe(NEUTRAL.path);
  });

  it("says there is none where it fails, and for what is not a RAW or can't be graded", async () => {
    const host = mount({ onOriginal: false });
    const prepared = host.result.prepare();
    render = null;
    host.render();
    expect(await answerOf(prepared)).toBe(null);
    render = NEUTRAL;
    for (const not of [{ isRaw: false }, { available: false }, { open: false }]) {
      expect(await answerOf(mount({ onOriginal: false, ...not }).result.prepare())).toBe(null);
    }
  });

  it.each([
    ["closed", (host) => host.render({ open: false })],
    ["left for another", (host) => host.render({ opening: "two" })],
    ["gone", (host) => host.unmount()],
  ])("nobody waits on once the photo is %s", async (_, leave) => {
    const host = mount({ onOriginal: false });
    const prepared = host.result.prepare();
    expect(await answerOf(prepared)).toBe("none yet");
    leave(host);
    expect(await answerOf(prepared)).toBe(null);
  });
});
