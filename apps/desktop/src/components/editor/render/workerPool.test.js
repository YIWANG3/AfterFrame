import { afterEach, describe, expect, it, vi } from "vitest";
import { workerPool } from "./workerPool";

// Workers made by hand: each keeps what it was sent, and a test answers it
// (`answer`), fails it (`fail`), or lets it wait.
function workers() {
  const made = [];
  class FakeWorker {
    constructor() {
      this.posted = [];
      this.terminate = vi.fn();
      made.push(this);
    }

    postMessage(message, transfer) {
      this.posted.push({ message, transfer });
    }

    // Answers its request `n` (the last where not given).
    answer(data = { ok: true }, n = this.posted.length - 1) {
      this.onmessage?.({ data: { id: this.posted[n].message.id, ...data } });
    }

    fail(message = "it broke") {
      this.onerror?.({ message, preventDefault() {} });
    }

    // An answer that cannot be read on the main thread: a messageerror instead of a message.
    garble() {
      this.onmessageerror?.({});
    }
  }
  return { made, make: () => new FakeWorker() };
}

const bitmap = () => ({ close: vi.fn() });
const settled = (promise) => promise.then((value) => ({ value }), (error) => ({ error: error.message }));
const kindOf = (promise) => promise.then(() => "resolved", (error) => error.kind);

afterEach(() => {
  vi.restoreAllMocks();
});

describe("workerPool", () => {
  it("gives the next request to the worker that answered the last, and never ends it", async () => {
    const { made, make } = workers();
    const pool = workerPool(make, { cap: 4 });
    for (let i = 0; i < 3; i++) {
      const done = pool.run({ n: i });
      made[0].answer({ ok: true, n: i });
      await expect(done).resolves.toMatchObject({ ok: true, n: i });
    }
    expect(made).toHaveLength(1);
    expect(made[0].posted.map(({ message }) => message.n)).toEqual([0, 1, 2]);
    expect(made[0].terminate).not.toHaveBeenCalled();
    expect(pool.size()).toBe(1);
  });

  it("makes another only while all are busy, up to the cap; the rest wait for the first free, answers matched by id", async () => {
    const { made, make } = workers();
    const pool = workerPool(make, { cap: 2 });
    const results = [0, 1, 2, 3].map((n) => settled(pool.run({ n })));
    expect(made).toHaveLength(2);
    expect(made.map((w) => w.posted.map(({ message }) => message.n))).toEqual([[0], [1]]);
    // The second answers first; the waiting request goes to it.
    made[1].answer({ ok: true, from: 1 });
    expect(made[1].posted.map(({ message }) => message.n)).toEqual([1, 2]);
    made[0].answer({ ok: true, from: 0 });
    expect(made[0].posted.map(({ message }) => message.n)).toEqual([0, 3]);
    made[0].answer({ ok: true, from: 0 });
    made[1].answer({ ok: true, from: 1 });
    const values = (await Promise.all(results)).map(({ value }) => value.from);
    expect(values).toEqual([0, 1, 1, 0]);
    expect(made).toHaveLength(2);
    expect(made.every((w) => !w.terminate.mock.calls.length)).toBe(true);
    // Ids are the pool's, one for each request.
    const ids = made.flatMap((w) => w.posted.map(({ message }) => message.id));
    expect(new Set(ids).size).toBe(4);
  });

  it("gives a request to the worker free last, not the one free longest", async () => {
    const { made, make } = workers();
    const pool = workerPool(make, { cap: 2 });
    const first = pool.run({ n: 0 });
    const second = pool.run({ n: 1 });
    made[0].answer({ ok: true });
    made[1].answer({ ok: true });
    await Promise.all([first, second]);
    pool.run({ n: 2 });
    expect(made[1].posted.map(({ message }) => message.n)).toEqual([1, 2]);
    expect(made[0].posted).toHaveLength(1);
    expect(made).toHaveLength(2);
  });

  it("refuses only the request an ok:false answer is of, and keeps the worker", async () => {
    const { made, make } = workers();
    const pool = workerPool(make, { cap: 4 });
    const failed = pool.run({});
    made[0].answer({ ok: false, error: "too big" });
    await expect(failed).rejects.toThrow("too big");
    const next = pool.run({});
    made[0].answer({ ok: true });
    await expect(next).resolves.toMatchObject({ ok: true });
    expect(made).toHaveLength(1);
    expect(made[0].terminate).not.toHaveBeenCalled();
    expect(pool.available()).toBe(true);
  });

  it("holds no more than the cap however many requests wait unanswered, and serves them as answers come", async () => {
    const { made, make } = workers();
    const pool = workerPool(make, { cap: 2 });
    const snapshots = Array.from({ length: 10 }, bitmap);
    const results = snapshots.map((b) => pool.run({ bitmap: b }, [b]));
    expect(made).toHaveLength(2);
    expect(pool.size()).toBe(2);
    for (let i = 0; i < 10; i++) made[i % 2].answer({ ok: true, i });
    await expect(Promise.all(results)).resolves.toHaveLength(10);
    expect(made).toHaveLength(2);
    expect(made[0].posted).toHaveLength(5);
    expect(snapshots.every((b) => !b.close.mock.calls.length)).toBe(true);
    expect(made.every((w) => !w.terminate.mock.calls.length)).toBe(true);
  });

  it("ends a worker that fails before it ever answered, and is unavailable from then on: what waits is refused and closed", async () => {
    const { made, make } = workers();
    const pool = workerPool(make, { cap: 1 });
    const first = settled(pool.run({}));
    const queued = bitmap();
    const second = settled(pool.run({ bitmap: queued }, [queued]));
    made[0].fail("refused");
    expect(made[0].terminate).toHaveBeenCalledTimes(1);
    expect(await first).toEqual({ error: "refused" });
    expect(await second).toEqual({ error: "refused" });
    expect(queued.close).toHaveBeenCalled();
    expect(pool.available()).toBe(false);
    const later = bitmap();
    await expect(pool.run({ bitmap: later }, [later])).rejects.toThrow();
    expect(later.close).toHaveBeenCalled();
    expect(made).toHaveLength(1);
  });

  it("is unavailable where a worker cannot even be made, and closes what the request would have handed over", async () => {
    const make = vi.fn(() => { throw new Error("no workers here"); });
    const pool = workerPool(make, { cap: 4 });
    const snapshot = bitmap();
    await expect(pool.run({ bitmap: snapshot }, [snapshot])).rejects.toThrow("no workers here");
    expect(snapshot.close).toHaveBeenCalled();
    expect(pool.available()).toBe(false);
    await expect(pool.run({})).rejects.toThrow();
    expect(make).toHaveBeenCalledTimes(1);
  });

  it("puts a worker that fails after it has answered aside, kept, and makes another in its place", async () => {
    const { made, make } = workers();
    const pool = workerPool(make, { cap: 1 });
    const first = pool.run({});
    made[0].answer({ ok: true });
    await first;
    const second = settled(pool.run({}));
    made[0].fail("lost");
    expect(await second).toEqual({ error: "lost" });
    expect(made[0].terminate).not.toHaveBeenCalled();
    expect(pool.available()).toBe(true);
    const third = pool.run({});
    expect(made).toHaveLength(2);
    made[1].answer({ ok: true, from: 1 });
    await expect(third).resolves.toMatchObject({ from: 1 });
    // An answer the one put aside sends late is no one's: what it carries is closed.
    const late = bitmap();
    made[0].onmessage({ data: { id: made[0].posted[1].message.id, ok: true, bitmap: late } });
    expect(late.close).toHaveBeenCalled();
    expect(made[1].posted).toHaveLength(1);
    expect(pool.size()).toBe(2);
  });

  it("refuses the request whose answer cannot be read, and the worker takes the next", async () => {
    const { made, make } = workers();
    const pool = workerPool(make, { cap: 2 });
    const warm = pool.run({});
    made[0].answer({ ok: true });
    await warm;
    const garbled = settled(pool.run({}));
    made[0].garble();
    expect(await garbled).toEqual({ error: "the worker's answer could not be read" });
    const next = pool.run({});
    expect(made).toHaveLength(1);
    made[0].answer({ ok: true, again: true });
    await expect(next).resolves.toMatchObject({ again: true });
    expect(made[0].terminate).not.toHaveBeenCalled();
    expect(pool.size()).toBe(1);
    expect(pool.available()).toBe(true);
    // One that cannot be read from a worker with no request is no one's.
    made[0].garble();
    expect(pool.size()).toBe(1);
  });

  it("says why a request was not done: refused, failed, or no worker can start", async () => {
    const { made, make } = workers();
    const pool = workerPool(make, { cap: 1 });
    const refused = kindOf(pool.run({}));
    made[0].answer({ ok: false, error: "too big" });
    expect(await refused).toBe("refused");
    const failed = kindOf(pool.run({}));
    made[0].fail("lost");
    expect(await failed).toBe("failed");
    const garbled = kindOf(pool.run({}));
    made[1].answer({ ok: true });
    const again = kindOf(pool.run({}));
    made[1].garble();
    expect([await garbled, await again]).toEqual(["resolved", "failed"]);
    const post = made[1].postMessage;
    made[1].postMessage = () => { throw new Error("detached"); };
    expect(await kindOf(pool.run({}))).toBe("refused");
    made[1].postMessage = post;

    const fresh = workers();
    const other = workerPool(fresh.make, { cap: 1 });
    const unstarted = kindOf(other.run({}));
    const queued = kindOf(other.run({}));
    fresh.made[0].fail("refused");
    expect([await unstarted, await queued, await kindOf(other.run({}))]).toEqual(["unavailable", "unavailable", "unavailable"]);
    const none = workerPool(() => { throw new Error("no workers here"); }, { cap: 1 });
    expect(await kindOf(none.run({}))).toBe("unavailable");
  });

  it("puts a request whose message cannot be posted back, and the worker serves the next", async () => {
    const { made, make } = workers();
    const pool = workerPool(make, { cap: 1 });
    const warm = pool.run({});
    made[0].answer({ ok: true });
    await warm;
    const post = made[0].postMessage;
    made[0].postMessage = () => { throw new Error("detached"); };
    const snapshot = bitmap();
    await expect(pool.run({ bitmap: snapshot }, [snapshot])).rejects.toThrow("detached");
    expect(snapshot.close).toHaveBeenCalled();
    made[0].postMessage = post;
    const next = pool.run({});
    made[0].answer({ ok: true, again: true });
    await expect(next).resolves.toMatchObject({ again: true });
    expect(made).toHaveLength(1);
  });
});
