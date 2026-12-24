import { expect, it, vi } from "vitest";
import { createThumbStore } from "./thumbStore";

it("keeps the set of one key, and tells only who shows the LUT that changes", () => {
  const store = createThumbStore();
  const [a, again, b] = [vi.fn(), vi.fn(), vi.fn()];
  const told = () => [a, again, b].map((listener) => listener.mock.calls.splice(0).length);
  store.subscribe("a", a);
  const leave = store.subscribe("a", again); // in Favorites and in its pack
  store.subscribe("b", b);
  store.begin("photo 1");
  store.set("a", "one");
  expect([told(), store.get("a"), store.has("a"), store.get("b"), store.has("b"), store.size]).toEqual([[1, 1, 0], "one", true, undefined, false, 1]);
  leave();
  store.set("b", "two");
  store.drop("a");
  store.drop("a");
  expect([told(), store.get("a"), store.size]).toEqual([[1, 0, 1], undefined, 1]);
});

it("begun again with its key has all it had but what could not be made; with another it is empty", () => {
  const store = createThumbStore();
  store.begin("photo 1");
  store.set("a", "one");
  store.set("bad", null);
  expect([store.get("bad"), store.has("bad")]).toEqual([null, true]);
  store.begin("photo 1");
  expect([store.key, store.get("a"), store.has("bad")]).toEqual(["photo 1", "one", false]);
  const told = vi.fn();
  store.subscribe("a", told);
  store.begin("photo 2");
  expect([store.key, store.size, told.mock.calls.length]).toEqual(["photo 2", 0, 1]);
});
