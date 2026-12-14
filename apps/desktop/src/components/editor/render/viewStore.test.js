// What a view keeps (viewStore.js, R4's 丙 12): by key, the least recently used let go of
// past its size, each canvas of it released as it goes.

import { describe, expect, it } from "vitest";
import { VIEW_STORE_BYTES, canvasesOf, createViewStore } from "./viewStore";

const canvas = (name, width, height) => ({ name, width, height, getContext: () => ({}) });

function store(maxBytes = 100 * 4) {
  const released = [];
  return { released, views: createViewStore({ maxBytes, release: (c) => released.push(c.name) }) };
}

describe("createViewStore", () => {
  it("keeps 64 MB by default, as the plain preview's cuts", () => {
    expect(VIEW_STORE_BYTES).toBe(64 * 1024 * 1024);
  });

  it("counts a value's canvases, its own fields' and its arrays', and nothing else of it", () => {
    const a = canvas("a", 2, 3);
    const b = canvas("b", 1, 1);
    const c = canvas("c", 4, 1);
    expect(canvasesOf(a)).toEqual([a]);
    expect(canvasesOf({ content: a, more: [b, "x"], nested: { c }, size: { w: 1 } })).toEqual([a, b]);
    expect(canvasesOf(null)).toEqual([]);
    const { views } = store();
    views.put("k", { draft: a, cuts: [b, c] });
    expect(views.bytes).toBe((6 + 1 + 4) * 4);
  });

  it("lets the least recently used go past its size, releasing each of its canvases", () => {
    const { views, released } = store(100 * 4);
    views.put("one", { base: canvas("1a", 5, 5), graded: canvas("1b", 5, 5) });
    views.put("two", canvas("2", 5, 5));
    views.get("one");
    views.put("three", canvas("3", 7, 7));
    expect(released).toEqual(["2"]);
    expect(views.get("two")).toBeNull();
    views.put("four", canvas("4", 8, 8));
    expect(released).toEqual(["2", "1a", "1b", "3"]);
    expect(views.bytes).toBe(64 * 4);
  });

  it("keeps what is pinned, and what was put last, however large, until the next pin", () => {
    const { views, released } = store(10 * 4);
    views.put("a", canvas("a", 3, 3));
    views.pin("a");
    views.put("b", canvas("b", 5, 5));
    expect(released).toEqual([]);
    views.pin("b");
    expect(released).toEqual(["a"]);
    views.pin();
    expect(released).toEqual(["a", "b"]);
  });

  it("gives what it has for a key, and lets go of the canvases of the one given that are not its", () => {
    const { views, released } = store();
    const shared = canvas("shared", 1, 1);
    const kept = { base: shared, graded: canvas("graded", 1, 1) };
    expect(views.put("k", kept)).toBe(kept);
    expect(views.put("k", { base: shared, graded: canvas("again", 1, 1) })).toBe(kept);
    expect(released).toEqual(["again"]);
  });

  it("keeps nothing asked for before it was cleared, and clears all it has", () => {
    const { views, released } = store();
    const since = views.generation;
    views.put("a", canvas("a", 1, 1));
    views.clear();
    expect(released).toEqual(["a"]);
    expect([views.bytes, views.generation]).toEqual([0, since + 1]);
    expect(views.put("late", canvas("late", 1, 1), since)).toBeNull();
    expect(released).toEqual(["a", "late"]);
    expect(views.get("late")).toBeNull();
  });
});
