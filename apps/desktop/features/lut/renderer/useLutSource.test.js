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
