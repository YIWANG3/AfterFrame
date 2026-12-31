import { afterEach, describe, expect, it, vi } from "vitest";
import { createFrameResources } from "./frameResources";

const LOGO = { key: "canon" };
const WHITE = { key: "canon,white" };
const FONT = { family: "Inter", weight: 400 }; // what has no key of its own

afterEach(() => vi.useRealTimers());

// Everything that is asked for is on its way until the test settles it.
function open() {
  const begun = [];
  const loaderOf = (kind) => vi.fn((item) => new Promise((resolve, reject) => { begun.push({ kind, item, resolve, reject }); }));
  const load = { logos: loaderOf("logos"), fonts: loaderOf("fonts"), stickers: loaderOf("stickers") };
  const onSettled = vi.fn();
  const resources = createFrameResources({ load, onSettled });
  async function settle(item, value = { src: item.key }) {
    await promises();
    const { resolve, reject } = begun.find((one) => one.item === item);
    if (value instanceof Error) reject(value);
    else resolve(value);
    await promises();
  }
  return { resources, load, onSettled, settle };
}

// Long enough for what is settled to be known: a loader is asked once who wants something
// of it has gone on.
async function promises() {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

describe("createFrameResources", () => {
  it("gives a thing once it is there, and loads it once", async () => {
    const { resources, load, onSettled, settle } = open();
    expect(resources.get("logos", LOGO)).toBe(null);
    expect(resources.get("logos", { ...LOGO })).toBe(null);
    await settle(LOGO);
    expect(resources.get("logos", { ...LOGO })).toEqual({ src: "canon" });
    expect(load.logos).toHaveBeenCalledTimes(1);
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it("tells things apart by their kind, and by what they are", async () => {
    const { resources, load, settle } = open();
    for (const item of [FONT, { ...FONT }, { ...FONT, weight: 700 }]) resources.get("fonts", item);
    for (const kind of ["logos", "stickers"]) resources.get(kind, "/a.png");
    await settle(FONT);
    expect([load.fonts, load.logos, load.stickers].map((loader) => loader.mock.calls.length)).toEqual([2, 1, 1]);
    expect(resources.get("fonts", { ...FONT, weight: 700 })).toBe(null);
  });

  it("has a kind again once it was let go of, and nothing of another", async () => {
    const { resources, load, settle } = open();
    const CAT = { key: "cat" };
    resources.get("logos", LOGO);
    resources.get("stickers", CAT);
    await settle(LOGO);
    await settle(CAT);
    resources.forget("stickers");
    expect(resources.get("stickers", CAT)).toBe(null);
    expect(resources.get("logos", LOGO)).toEqual({ src: "canon" });
    await promises();
    expect([load.stickers, load.logos].map((loader) => loader.mock.calls.length)).toEqual([2, 1]);
  });

  it.each([["fails", new Error("no")], ["is nothing", null]])("one that %s is settled, and is not asked for again", async (_what, value) => {
    const { resources, load, onSettled, settle } = open();
    expect(resources.pending({ logos: [LOGO] })).toHaveLength(1);
    await settle(LOGO, value);
    expect(resources.pending({ logos: [LOGO] })).toEqual([]);
    expect(resources.get("logos", LOGO)).toBe(null);
    expect(load.logos).toHaveBeenCalledTimes(1);
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it("one that cannot even be asked for has failed", async () => {
    const resources = createFrameResources({ load: { logos: () => { throw new Error("no"); } } });
    resources.get("logos", LOGO);
    await promises();
    expect(resources.pending({ logos: [LOGO] })).toEqual([]);
    expect(resources.failed("logos", LOGO)).toEqual(new Error("no"));
  });

  it("one that failed is told from one there is none of, one that is on its way and one nobody asked for", async () => {
    const { resources, load, settle } = open();
    expect(resources.failed("logos", LOGO)).toBe(null);
    expect(load.logos).not.toHaveBeenCalled();
    resources.pending({ logos: [LOGO, WHITE] });
    expect(resources.failed("logos", LOGO)).toBe(null);
    await settle(LOGO, new Error("no"));
    await settle(WHITE, null);
    expect([LOGO, WHITE].map((logo) => resources.failed("logos", logo))).toEqual([new Error("no"), null]);
    // Of what is needed and of what a layout asked for and did without.
    const { missing } = resources.during(() => [LOGO, WHITE].map((logo) => resources.get("logos", logo)));
    expect(resources.errorsOf({}, missing)).toEqual([new Error("no")]);
    expect(resources.errorsOf({ logos: [LOGO, WHITE] }, missing)).toEqual([new Error("no")]);
    expect(resources.errorsOf({ logos: [WHITE] })).toEqual([]);
    expect(resources.pending({ logos: [LOGO] }, missing)).toEqual([]);
    resources.forget("logos");
    expect(resources.failed("logos", LOGO)).toBe(null);
  });

  describe("during", () => {
    it("has what was asked for while something was made, and was not there", async () => {
      const { resources, settle } = open();
      const { made, missing } = resources.during(() => resources.get("logos", WHITE) ?? "without");
      expect(made).toBe("without");
      expect(resources.pending({ logos: [] }, missing)).toHaveLength(1);
      await settle(WHITE);
      expect(resources.pending({ logos: [] }, missing)).toEqual([]);
      expect(resources.during(() => resources.get("logos", WHITE)).missing.size).toBe(0);
    });

    it("has nothing that is asked for before or after it", () => {
      const { resources } = open();
      resources.get("logos", LOGO);
      const { missing } = resources.during(() => 1);
      resources.get("logos", WHITE);
      expect(missing.size).toBe(0);
    });

    it("has its own in another, and after one that threw", () => {
      const { resources } = open();
      const outer = resources.during(() => {
        const { missing } = resources.during(() => resources.get("logos", LOGO));
        expect(missing.size).toBe(1);
        expect(() => resources.during(() => { throw new Error("no"); })).toThrow("no");
        resources.get("logos", WHITE);
      });
      expect(outer.missing.size).toBe(1);
    });
  });

  it("what is pending is there once, whoever asked for it", () => {
    const { resources } = open();
    const { missing } = resources.during(() => resources.get("logos", LOGO));
    expect(resources.pending({ logos: [LOGO, { ...LOGO }], fonts: [FONT] }, missing)).toHaveLength(2);
  });

  describe("ready", () => {
    it("is at once when nothing is pending", async () => {
      const { resources } = open();
      expect(await resources.ready(() => [])).toBe(true);
    });

    it("is once what is needed by then is settled, that of a later look too", async () => {
      const { resources, settle } = open();
      let needs = { logos: [LOGO], fonts: [] };
      const done = vi.fn();
      const waiting = resources.ready(() => resources.pending(needs)).then(done);
      needs = { logos: [LOGO, WHITE], fonts: [] };
      await settle(LOGO);
      expect(resources.pending(needs)).toHaveLength(1);
      expect(done).not.toHaveBeenCalled();
      await settle(WHITE, new Error("no"));
      await waiting;
      expect(done).toHaveBeenCalledWith(true);
    });

    it("is not when it takes too long", async () => {
      vi.useFakeTimers();
      const { resources } = open();
      const done = vi.fn();
      resources.ready(() => resources.pending({ logos: [LOGO] })).then(done);
      await vi.advanceTimersByTimeAsync(9_999);
      expect(done).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(done).toHaveBeenCalledWith(false);
      expect(await Promise.all([resources.ready(() => resources.pending({ logos: [LOGO] }), { limit: 5 }), vi.advanceTimersByTimeAsync(5)])).toContain(false);
    });

    it("leaves no timer behind", async () => {
      vi.useFakeTimers();
      const { resources } = open();
      await resources.ready(() => []);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("is not when it is not wanted any more", async () => {
      const { resources, settle } = open();
      let isWanted = true;
      const waiting = resources.ready(() => resources.pending({ logos: [LOGO] }), { isWanted: () => isWanted });
      isWanted = false;
      await settle(LOGO);
      expect(await waiting).toBe(false);
    });

    // Below, LOGO never comes.
    it("is at once when what is left is settled, though what is needed no more is not", async () => {
      vi.useFakeTimers();
      const { resources, settle } = open();
      let needs = { logos: [LOGO, WHITE] };
      const done = vi.fn();
      resources.ready(() => resources.pending(needs)).then(done);
      needs = { logos: [WHITE] };
      await settle(WHITE);
      await promises();
      expect(done).toHaveBeenCalledWith(true);
    });

    it("is not, at once, when it is wanted no more once one thing has come", async () => {
      vi.useFakeTimers();
      const { resources, settle } = open();
      let isWanted = true;
      const done = vi.fn();
      resources.ready(() => resources.pending({ logos: [LOGO, WHITE] }), { isWanted: () => isWanted }).then(done);
      isWanted = false;
      await settle(WHITE);
      await promises();
      expect(done).toHaveBeenCalledWith(false);
    });
  });
});
