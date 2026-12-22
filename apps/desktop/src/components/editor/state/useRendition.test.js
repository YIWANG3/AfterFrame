import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ has: vi.fn(), renditionInfo: vi.fn() }));
vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/effectHost")).hooks }));
vi.mock("../../../api", () => ({ default: api }));

import { effectHost } from "../../../testing/effectHost";
import { renditionOf, useRendition } from "./useRendition";

const A = "/photos/a.jpg";
const B = "/photos/b.heic";
const info = (renditionKey, orientation = 1) => ({ renditionKey, orientation, W0: 1200, H0: 800, decodedPath: "/somewhere" });
const settled = () => new Promise((resolve) => { setTimeout(resolve); });

// Every question waits for the test to answer it: asked[i] = { path, answer, fail }.
let asked;
beforeEach(() => {
  asked = [];
  api.has.mockReset().mockReturnValue(true);
  api.renditionInfo.mockReset().mockImplementation(({ path }) => new Promise((resolve, reject) => {
    asked.push({ path, answer: resolve, fail: reject });
  }));
});

describe("renditionOf", () => {
  it("gives the upright size: the stored one, turned as the tag says", () => {
    for (const orientation of [1, 2, 3, 4]) {
      expect(renditionOf(info("k", orientation), A)).toEqual({ renditionKey: "k", s1: { w: 1200, h: 800 } });
    }
    for (const orientation of [5, 6, 7, 8]) {
      expect(renditionOf(info("k", orientation), A)).toEqual({ renditionKey: "k", s1: { w: 800, h: 1200 } });
    }
  });

  it("stands on the path when there is no answer, and does not make up a size", () => {
    expect(renditionOf(null, A)).toEqual({ renditionKey: `path:${A}`, s1: null });
    expect(renditionOf({ orientation: 6 }, A)).toEqual({ renditionKey: `path:${A}`, s1: null });
    expect(renditionOf({ renditionKey: "k", orientation: 1 }, A)).toEqual({ renditionKey: "k", s1: null });
  });
});

describe.each([["", false], [" in StrictMode", true]])("useRendition%s", (_, strict) => {
  const mount = (props) => effectHost(useRendition, { open: true, sourcePath: A, ...props }, { strict });

  it("is null until the answer is there, then one object", async () => {
    const host = mount();
    expect(host.result).toBe(null);
    expect(asked.map((q) => q.path)).toEqual(strict ? [A, A] : [A]);
    asked.forEach((q) => q.answer(info("key of a", 6)));
    await settled();
    expect(host.result).toEqual({ renditionKey: "key of a", s1: { w: 800, h: 1200 } });
    const { result } = host;
    expect(host.render()).toBe(result);
  });

  it("never gives one picture's answer for another, whichever comes first", async () => {
    const host = mount();
    const ofA = [...asked];
    expect(host.render({ sourcePath: B })).toBe(null);
    const ofB = asked.slice(ofA.length);
    expect(ofB.map((q) => q.path)).toEqual([B]);
    ofB.forEach((q) => q.answer(info("key of b")));
    await settled();
    expect(host.result.renditionKey).toBe("key of b");
    ofA.forEach((q) => q.answer(info("key of a")));
    await settled();
    expect(host.result.renditionKey).toBe("key of b");
  });

  it("has nothing in the very render the picture changes in", async () => {
    const seen = []; // every render's
    const host = effectHost((props) => {
      const rendition = useRendition(props);
      seen.push([props.sourcePath, rendition?.renditionKey ?? null]);
      return rendition;
    }, { open: true, sourcePath: A }, { strict });
    asked.at(-1).answer(info("key of a"));
    await settled();
    host.render({ sourcePath: B });
    asked.at(-1).answer(info("key of b"));
    await settled();
    expect(host.result.renditionKey).toBe("key of b");
    expect(seen).toContainEqual([A, "key of a"]);
    expect(seen).toContainEqual([B, null]);
    expect(seen.filter(([path, key]) => key && key !== (path === A ? "key of a" : "key of b"))).toEqual([]);
  });

  it("asks nothing while closed, and again when it opens: the file may have changed", async () => {
    const host = mount({ open: false });
    expect(asked).toEqual([]);
    expect(host.result).toBe(null);
    host.render({ open: true });
    asked.forEach((q) => q.answer(info("before")));
    await settled();
    expect(host.result.renditionKey).toBe("before");

    expect(host.render({ open: false })).toBe(null);
    const count = asked.length;
    expect(host.render({ open: true })).toBe(null);
    expect(asked.length).toBe(count + 1);
    asked.at(-1).answer(info("after"));
    await settled();
    expect(host.result.renditionKey).toBe("after");
  });

  it("asks again for another opening of the same picture, and does not give it the answer there was", async () => {
    const host = mount({ opening: "one|s" });
    asked.forEach((q) => q.answer(info("before")));
    await settled();
    expect(host.result.renditionKey).toBe("before");
    const count = asked.length;
    expect(host.render({ opening: "two|s" })).toBe(null);
    expect(asked.length).toBe(count + 1);
    asked.at(-1).answer(info("after"));
    await settled();
    expect(host.result.renditionKey).toBe("after");
  });

  it("does not answer an editor that closed meanwhile", async () => {
    const host = mount();
    host.render({ open: false });
    asked.forEach((q) => q.answer(info("late")));
    await settled();
    host.render({ open: true });
    expect(host.result).toBe(null);
  });

  it("waits for a path", () => {
    const host = mount({ sourcePath: null });
    expect(asked).toEqual([]);
    expect(host.result).toBe(null);
  });

  it("stands on the path when the answer is null, fails, or there is nobody to ask", async () => {
    const host = mount();
    asked.forEach((q) => q.answer(null));
    await settled();
    expect(host.result).toEqual({ renditionKey: `path:${A}`, s1: null });

    host.render({ sourcePath: B });
    asked.at(-1).fail(new Error("gone"));
    await settled();
    expect(host.result).toEqual({ renditionKey: `path:${B}`, s1: null });

    api.has.mockReturnValue(false);
    const count = asked.length;
    host.render({ sourcePath: A });
    await settled();
    expect(host.result).toEqual({ renditionKey: `path:${A}`, s1: null });
    expect(asked.length).toBe(count);
  });

  it("changes nothing after it is gone", async () => {
    const host = mount();
    host.unmount();
    const { renders } = host;
    asked.forEach((q) => q.answer(info("late")));
    await settled();
    expect(host.renders).toBe(renders);
  });
});
