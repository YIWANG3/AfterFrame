import { describe, expect, it, vi } from "vitest";
import { createDerivedStore } from "./derivedStore";

// A computation that ends when the test says.
function later() {
  const out = {};
  out.promise = new Promise((resolve, reject) => Object.assign(out, { resolve, reject }));
  out.compute = vi.fn(() => out.promise);
  return out;
}
const settled = () => new Promise((resolve) => { setTimeout(resolve); });

describe("ensure", () => {
  it("goes from missing to pending to ready", async () => {
    const store = createDerivedStore();
    expect(store.get("a")).toEqual({ status: "missing", value: undefined, error: null });
    const work = later();
    const promise = store.ensure("a", work.compute);
    expect(work.compute).toHaveBeenCalledTimes(1);
    expect(store.get("a")).toEqual({ status: "pending", value: undefined, error: null });
    work.resolve("field");
    await expect(promise).resolves.toBe("field");
    expect(store.get("a")).toEqual({ status: "ready", value: "field", error: null });
  });

  it("works a key out once, however often and whenever it is asked for", async () => {
    const store = createDerivedStore();
    const work = later();
    const both = [store.ensure("a", work.compute), store.ensure("a", work.compute)];
    work.resolve(1);
    expect(await Promise.all(both)).toEqual([1, 1]);
    expect(await store.ensure("a", work.compute)).toBe(1);
    expect(work.compute).toHaveBeenCalledTimes(1);
  });

  it("keeps a slow result under its own key, whatever was asked for since", async () => {
    const store = createDerivedStore();
    const slow = later();
    const quick = later();
    const a = store.ensure("photo A", slow.compute);
    const b = store.ensure("photo B", quick.compute);
    quick.resolve("B");
    await b;
    expect(store.get("photo B").value).toBe("B");
    slow.resolve("A");
    await a;
    expect(store.get("photo B")).toEqual({ status: "ready", value: "B", error: null });
    expect(store.get("photo A")).toEqual({ status: "ready", value: "A", error: null });
  });

  it("says why a key failed, under that key, and tries it again when asked", async () => {
    const store = createDerivedStore();
    const broken = later();
    const promise = store.ensure("a", broken.compute);
    const error = new Error("no model");
    broken.reject(error);
    await expect(promise).rejects.toBe(error);
    expect(store.get("a")).toEqual({ status: "error", value: undefined, error });
    expect(store.get("b").status).toBe("missing");
    await expect(store.ensure("a", async () => 2)).resolves.toBe(2);
    expect(store.get("a")).toEqual({ status: "ready", value: 2, error: null });
  });

  it("takes a computation that throws at once, or has the value at once", async () => {
    const store = createDerivedStore();
    const error = new Error("not a function of this key");
    await expect(store.ensure("a", () => { throw error; })).rejects.toBe(error);
    expect(store.get("a").status).toBe("error");
    await expect(store.ensure("b", () => 5)).resolves.toBe(5);
    expect(store.get("b").value).toBe(5);
  });

  it("can start another key's from inside one", async () => {
    const store = createDerivedStore();
    const value = await store.ensure("outer", async () => `${await store.ensure("inner", async () => "in")} and out`);
    expect(value).toBe("in and out");
    expect(store.get("inner").value).toBe("in");
  });

  it("works a ready key out again when forced, the old value there until the new one is", async () => {
    const store = createDerivedStore();
    await store.ensure("a", async () => "old");
    const again = later();
    const promise = store.ensure("a", again.compute, { force: true });
    expect(store.get("a")).toEqual({ status: "pending", value: "old", error: null });
    // Asked for meanwhile, forced or not: the one that is running.
    expect(store.ensure("a", () => "x", { force: true })).toBe(promise);
    expect(store.ensure("a", () => "x")).toBe(promise);
    again.resolve("new");
    await promise;
    expect(store.get("a")).toEqual({ status: "ready", value: "new", error: null });
  });

  it("keeps the old value when working it out again fails", async () => {
    const store = createDerivedStore();
    await store.ensure("a", async () => "old");
    const error = new Error("out of memory");
    await expect(store.ensure("a", () => Promise.reject(error), { force: true })).rejects.toBe(error);
    expect(store.get("a")).toEqual({ status: "error", value: "old", error });
  });
});

describe("clear", () => {
  it("drops what is there, and what was still being worked out when it is done", async () => {
    const store = createDerivedStore({ bytesOf: () => 10 });
    store.put("ready", 1);
    const work = later();
    const broken = later();
    const promise = store.ensure("late", work.compute);
    const failing = store.ensure("late and broken", broken.compute);
    store.clear();
    expect(store.get("ready").status).toBe("missing");
    expect(store.bytes).toBe(0);
    work.resolve("value");
    broken.reject(new Error("too late"));
    await expect(promise).resolves.toBe("value"); // whoever asked still gets it
    await expect(failing).rejects.toThrow("too late");
    expect(store.get("late").status).toBe("missing");
    expect(store.get("late and broken").status).toBe("missing");
    expect(store.bytes).toBe(0);
  });

  it("does not let an old computation answer for the same key asked for again", async () => {
    const store = createDerivedStore();
    const before = later();
    const after = later();
    const first = store.ensure("a", before.compute);
    store.clear();
    const second = store.ensure("a", after.compute);
    expect(after.compute).toHaveBeenCalledTimes(1);
    before.resolve("of the editor as it was");
    await first;
    expect(store.get("a").status).toBe("pending");
    after.resolve("now");
    await second;
    expect(store.get("a").value).toBe("now");
  });

  it("makes a put that started before it do nothing", () => {
    const store = createDerivedStore();
    const since = store.generation;
    store.clear(); // nothing in it
    expect(store.put("a", 1, since)).toBe(false);
    expect(store.get("a").status).toBe("missing");
    expect(store.put("a", 2, store.generation)).toBe(true);
    expect(store.get("a").value).toBe(2);
  });
});

describe("put", () => {
  it("stores a value, in place of one being worked out, whose result then does not count", async () => {
    const store = createDerivedStore();
    const work = later();
    const promise = store.ensure("a", work.compute);
    store.put("a", "given");
    expect(store.get("a")).toEqual({ status: "ready", value: "given", error: null });
    work.resolve("worked out");
    await promise;
    expect(store.get("a").value).toBe("given");
    expect(await store.ensure("a", () => "again")).toBe("given");
  });

  it("stores a null, which is a value", async () => {
    const store = createDerivedStore();
    store.put("a", null);
    expect(store.get("a")).toEqual({ status: "ready", value: null, error: null });
    expect(await store.ensure("a", () => "again")).toBe(null);
  });
});

describe("get", () => {
  // useSyncExternalStore compares what it returns.
  it("gives the same object until the entry changes", async () => {
    const store = createDerivedStore();
    expect(store.get("a")).toBe(store.get("b"));
    const promise = store.ensure("a", async () => 1);
    const pending = store.get("a");
    expect(store.get("a")).toBe(pending);
    await promise;
    const ready = store.get("a");
    expect(ready).not.toBe(pending);
    store.put("b", 2);
    await store.ensure("a", async () => 1);
    expect(store.get("a")).toBe(ready);
    expect(() => { ready.value = 3; }).toThrow();
  });
});

describe("subscribe", () => {
  it("calls after every change, with the change already there, until stopped", async () => {
    const store = createDerivedStore();
    const seen = [];
    const stop = store.subscribe(() => seen.push(store.get("a").status));
    const promise = store.ensure("a", async () => 1);
    expect(seen).toEqual(["pending"]);
    await promise;
    expect(seen).toEqual(["pending", "ready"]);
    store.get("a");
    await store.ensure("a", async () => 1); // nothing new
    store.evict(() => false);
    expect(seen).toHaveLength(2);
    await store.ensure("a", () => Promise.reject(new Error("no")), { force: true }).catch(() => {});
    store.put("a", 2);
    store.evict((key) => key === "a");
    store.put("a", 3);
    store.clear();
    store.clear(); // already empty
    expect(seen).toEqual(["pending", "ready", "pending", "error", "ready", "missing", "ready", "missing"]);
    stop();
    store.put("a", 4);
    expect(seen).toHaveLength(8);
  });

  it("lets a listener stop, or another start, while it is called", () => {
    const store = createDerivedStore();
    const late = vi.fn();
    const second = vi.fn();
    const stop = store.subscribe(() => {
      stop();
      store.subscribe(late);
    });
    store.subscribe(second);
    store.put("a", 1);
    expect(second).toHaveBeenCalledTimes(1);
    expect(late).not.toHaveBeenCalled();
    store.put("a", 2);
    expect(late).toHaveBeenCalledTimes(1);
  });

  it("is not called for a result that came too late", async () => {
    const store = createDerivedStore();
    const work = later();
    const promise = store.ensure("a", work.compute);
    store.clear();
    const listener = vi.fn();
    store.subscribe(listener);
    work.resolve(1);
    await promise;
    await settled();
    expect(listener).not.toHaveBeenCalled();
  });
});

describe("evict", () => {
  it("removes what matches, by key and entry, and drops a result still to come", async () => {
    const store = createDerivedStore();
    store.put("depth|1", "one");
    store.put("depth|2", "two");
    const work = later();
    const promise = store.ensure("lookup|1", work.compute);
    store.evict((key, entry) => key.startsWith("depth|") && entry.value === "one");
    expect(store.get("depth|1").status).toBe("missing");
    expect(store.get("depth|2").value).toBe("two");
    store.evict((key) => key.startsWith("lookup|"));
    work.resolve(null);
    await promise;
    expect(store.get("lookup|1").status).toBe("missing");
  });
});

describe("limits", () => {
  it("drops the entries not asked for the longest past maxEntries", async () => {
    const store = createDerivedStore({ maxEntries: 3 });
    for (const key of ["a", "b", "c"]) store.put(key, key);
    store.get("a");
    await store.ensure("b", () => "x");
    store.put("d", "d");
    expect(["a", "b", "c", "d"].map((key) => store.get(key).status)).toEqual(["ready", "ready", "missing", "ready"]);
  });

  it("drops them past maxBytes, but not the one just stored, even when it alone is over", () => {
    const store = createDerivedStore({ maxBytes: 100, bytesOf: (value) => value.size });
    store.put("a", { size: 40 });
    store.put("b", { size: 40 });
    expect(store.bytes).toBe(80);
    store.put("c", { size: 30 });
    expect([store.get("a").status, store.get("b").status, store.get("c").status]).toEqual(["missing", "ready", "ready"]);
    expect(store.bytes).toBe(70);
    store.put("big", { size: 500 });
    expect([store.get("b").status, store.get("c").status, store.get("big").status]).toEqual(["missing", "missing", "ready"]);
    store.put("big", { size: 60 }); // counted once
    expect(store.bytes).toBe(60);
  });

  it("never drops one being worked out: its result would be lost", async () => {
    const store = createDerivedStore({ maxEntries: 1 });
    const work = later();
    const promise = store.ensure("slow", work.compute);
    store.put("a", 1);
    store.put("b", 2);
    expect([store.get("slow").status, store.get("a").status, store.get("b").status]).toEqual(["pending", "missing", "ready"]);
    work.resolve("there");
    await promise;
    expect([store.get("slow").value, store.get("b").status]).toEqual(["there", "missing"]);
  });

  it("counts nothing for no value, and for one that has no size", async () => {
    const store = createDerivedStore({ maxBytes: 100, bytesOf: (value) => value.size });
    store.put("field", { size: 60 });
    // A lookup that finds nothing, and one that finds something else than a field.
    expect(await store.ensure("lookup", async () => null)).toBe(null);
    expect(store.get("lookup")).toEqual({ status: "ready", value: null, error: null });
    expect(await store.ensure("nothing", async () => undefined)).toBe(undefined);
    expect(store.get("nothing").status).toBe("ready");
    await store.ensure("answer", async () => ({ outputPath: null }));
    store.put("too big to say", { size: Infinity });
    expect(store.bytes).toBe(60);
    expect(store.get("field").status).toBe("ready");
    store.put("field", null);
    expect(store.get("field")).toEqual({ status: "ready", value: null, error: null });
    expect(store.bytes).toBe(0);
  });

  it("loses nothing to a value whose size cannot be worked out", async () => {
    const store = createDerivedStore({ bytesOf: (value) => value.canvas.width });
    const field = { canvas: { width: 7 } };
    store.put("a", field);
    expect(() => store.put("a", { outputPath: null })).toThrow(TypeError);
    expect(store.get("a")).toEqual({ status: "ready", value: field, error: null });
    // A failure like any other: said, not left pending, and tried again when asked.
    const statuses = [];
    store.subscribe(() => statuses.push(store.get("a").status));
    await expect(store.ensure("a", async () => ({}), { force: true })).rejects.toThrow(TypeError);
    expect(store.get("a")).toMatchObject({ status: "error", value: field });
    expect(statuses).toEqual(["pending", "error"]);
    expect(store.bytes).toBe(7);
    await expect(store.ensure("a", async () => ({ canvas: { width: 9 } }))).resolves.toEqual({ canvas: { width: 9 } });
    expect(store.bytes).toBe(9);
  });

  it("counts a value kept while it is worked out again, once", async () => {
    const store = createDerivedStore({ bytesOf: (value) => value.size });
    store.put("a", { size: 7 });
    const work = later();
    const promise = store.ensure("a", work.compute, { force: true });
    expect(store.bytes).toBe(7);
    work.resolve({ size: 9 });
    await promise;
    expect(store.bytes).toBe(9);
  });
});
