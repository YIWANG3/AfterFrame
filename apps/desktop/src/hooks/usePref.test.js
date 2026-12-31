// A remembered choice as a component holds it: from its key, back to its key,
// and another library's when the key is another library's.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { effectHost } from "../testing/effectHost";
import { strings } from "../utils/prefs";
import { usePref } from "./usePref";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../testing/effectHost")).hooks }));

const NONE = [];
const useOpenIn = ({ key }) => usePref(key, NONE, strings);
let store;
const kept = (key) => JSON.parse(store.get(`afterframe.pref.${key}`) ?? "null");
beforeEach(() => {
  store = new Map([["afterframe.pref.open:/a", '["f1"]'], ["afterframe.pref.open:/b", '["g1"]']]);
  vi.stubGlobal("localStorage", {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value),
    removeItem: (key) => store.delete(key),
  });
});

describe("a choice kept once per library", () => {
  it("is the library's that is open, and each keeps its own", () => {
    const host = effectHost(useOpenIn, { key: "open:/a" });
    expect(host.result[0]).toEqual(["f1"]);
    host.result[1]((ids) => [...ids, "f2"]);
    expect(host.result[0]).toEqual(["f1", "f2"]);

    host.render({ key: "open:/b" });
    expect(host.result[0]).toEqual(["g1"]);
    // The next change starts from this library's, not from the last one's.
    host.result[1]((ids) => [...ids, "g2"]);
    expect([kept("open:/a"), kept("open:/b")]).toEqual([["f1", "f2"], ["g1", "g2"]]);

    host.render({ key: "open:/c" });
    expect(host.result[0]).toBe(NONE);
    expect(kept("open:/c")).toBeNull();
    host.render({ key: "open:/a" });
    expect(host.result[0]).toEqual(["f1", "f2"]);
  });

  it("a set from before the change goes to the library it was made in", () => {
    const host = effectHost(useOpenIn, { key: "open:/a" });
    const [, setInA, resetInA] = host.result;
    host.render({ key: "open:/b" });
    setInA((ids) => [...ids, "f2"]);
    expect(host.result[0]).toEqual(["g1"]);
    expect([kept("open:/a"), kept("open:/b")]).toEqual([["f1", "f2"], ["g1"]]);
    host.result[1]((ids) => [...ids, "g2"]);
    expect(kept("open:/b")).toEqual(["g1", "g2"]);
    resetInA();
    expect(host.result[0]).toEqual(["g1", "g2"]);
    expect([kept("open:/a"), kept("open:/b")]).toEqual([null, ["g1", "g2"]]);
  });
});
