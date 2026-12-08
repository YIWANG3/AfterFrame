import { describe, expect, it } from "vitest";

import {
  ABSENT_TTL_MS, PRESENT_TTL_MS, applySourceState, createSourceCheckQueue, createSourcePresence, detailSourceToAsk, detailWithSeenSource,
  sourceFields,
} from "./sourcePresence";

const row = (assetId, fields = {}) => ({
  asset_id: assetId,
  image_path: `/Volumes/NAS/${assetId}.jpg`,
  modified_time: "2026-01-01T00:00:00+00:00",
  exists_on_disk: true,
  source_changed: false,
  ...fields,
});
const answer = (assetId, state, fields = {}) => ({
  image_path: `/Volumes/NAS/${assetId}.jpg`,
  state,
  source_changed: false,
  catalog_modified_time: "2026-01-01T00:00:00+00:00",
  ...fields,
});

describe("how an answer reads on a card", () => {
  it("present, missing and offline; unknown says nothing", () => {
    expect(sourceFields(answer("a", "present"), row("a"))).toEqual({ exists_on_disk: true, source_offline: false, source_changed: false });
    expect(sourceFields(answer("a", "missing"), row("a"))).toEqual({ exists_on_disk: false, source_offline: false, source_changed: false });
    expect(sourceFields(answer("a", "offline"), row("a"))).toEqual({ exists_on_disk: false, source_offline: true, source_changed: false });
    expect(sourceFields(answer("a", "unknown"), row("a"))).toBeNull();
  });

  it("a changed source stops being changed once the catalog has taken it in again", () => {
    const changed = answer("a", "present", { source_changed: true });
    expect(sourceFields(changed, row("a")).source_changed).toBe(true);
    expect(sourceFields(changed, row("a", { modified_time: "2026-02-01T00:00:00+00:00" })).source_changed).toBe(false);
  });

  it("keeps the same item when the answer changes nothing, or is about another file", () => {
    const item = row("a");
    expect(applySourceState(item, answer("a", "present"))).toBe(item);
    expect(applySourceState(item, answer("a", "unknown"))).toBe(item);
    // The photo was relinked since: the answer was about its old path.
    expect(applySourceState(item, { ...answer("a", "missing"), image_path: "/old/a.jpg" })).toBe(item);
    expect(applySourceState(item, answer("a", "missing"))).toEqual({ ...item, exists_on_disk: false, source_offline: false });
  });

  it("brings back a file the catalog thought was gone", () => {
    const item = row("a", { exists_on_disk: false });
    expect(applySourceState(item, answer("a", "present"))).toEqual({ ...item, exists_on_disk: true, source_offline: false });
  });
});

describe("the answers kept for the grid", () => {
  it("asks only about cards with no fresh answer, and about each once", () => {
    const presence = createSourcePresence();
    expect(presence.stale(["a", "b", "a", "", null], 0)).toEqual(["a", "b"]);
    presence.remember({ a: answer("a", "present"), b: answer("b", "missing") }, 0);
    expect(presence.stale(["a", "b", "c"], 1000)).toEqual(["c"]);
    // A file that wasn't there is asked about again sooner than one that was.
    expect(presence.stale(["a", "b"], ABSENT_TTL_MS)).toEqual(["b"]);
    expect(presence.stale(["a", "b"], PRESENT_TTL_MS)).toEqual(["a", "b"]);
  });

  it("doesn't keep an answer that didn't come in time", () => {
    const presence = createSourcePresence();
    presence.remember({ a: answer("a", "unknown") }, 0);
    expect(presence.stale(["a"], 1)).toEqual(["a"]);
  });

  it("lays fresh answers over a refreshed page, and returns the same array when nothing changes", () => {
    const presence = createSourcePresence();
    const rows = [row("a"), row("b")];
    expect(presence.overlay(rows, 0)).toBe(rows);
    presence.remember({ a: answer("a", "present"), b: answer("b", "offline") }, 0);
    const shown = presence.overlay(rows, 1000);
    expect(shown).not.toBe(rows);
    expect(shown[0]).toBe(rows[0]);
    expect(shown[1]).toMatchObject({ exists_on_disk: false, source_offline: true });
    expect(presence.overlay(shown, 1000)).toBe(shown);
    // Past its time an answer is no longer laid over the catalog's word.
    expect(presence.overlay(rows, ABSENT_TTL_MS + 1)).toBe(rows);
  });

  it("forgets everything on a refresh asked for by the user", () => {
    const presence = createSourcePresence();
    presence.remember({ a: answer("a", "missing") }, 0);
    presence.forget();
    expect(presence.stale(["a"], 1)).toEqual(["a"]);
    const rows = [row("a")];
    expect(presence.overlay(rows, 1)).toBe(rows);
  });
});

describe("the Inspector's photo, its original off the system disk", () => {
  const detail = (fields = {}) => row("a", { source_pending: true, ...fields });

  it("shows what the grid last saw of the original, and asks only when that is stale", () => {
    const presence = createSourcePresence();
    const shown = detail();
    // Nothing seen yet: the catalog's word stands, and the original is asked about.
    expect(detailWithSeenSource(presence, shown, 0)).toBe(shown);
    expect(detailSourceToAsk(presence, shown, 0)).toBe(true);
    presence.remember({ a: answer("a", "missing") }, 0);
    expect(detailWithSeenSource(presence, shown, 1000)).toMatchObject({ exists_on_disk: false, source_offline: false });
    expect(detailSourceToAsk(presence, shown, 1000)).toBe(false);
    expect(detailSourceToAsk(presence, shown, ABSENT_TTL_MS + 1)).toBe(true);
  });

  it("leaves a detail that was checked live (on the system disk) alone", () => {
    const presence = createSourcePresence();
    presence.remember({ a: answer("a", "offline") }, 0);
    const live = row("a", { source_pending: false });
    expect(detailWithSeenSource(presence, live, 1)).toBe(live);
    expect(detailSourceToAsk(presence, live, 1)).toBe(false);
    expect(detailWithSeenSource(presence, null, 1)).toBeNull();
  });
});

describe("single-flight source check queue", () => {
  const deferred = () => {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  };

  it("asks once nothing fresh is known, remembers the answer and applies it", async () => {
    const presence = createSourcePresence();
    const asked = [];
    let applied = 0;
    const queue = createSourceCheckQueue({
      presence,
      checkSources: async ({ assetIds }) => { asked.push(assetIds); return { a: answer("a", "offline") }; },
      apply: () => { applied += 1; },
    });
    await queue.askDetail(row("a", { source_pending: true }));
    expect([asked, applied]).toEqual([[["a"]], 1]);
    expect(detailWithSeenSource(presence, row("a", { source_pending: true }))).toMatchObject({ source_offline: true });
    // Fresh now: not asked again.
    await queue.askDetail(row("a", { source_pending: true }));
    expect([asked.length, applied]).toEqual([1, 1]);
  });

  it("doesn't ask for a photo checked live, or when there is no one to ask, or when asking fails", async () => {
    const presence = createSourcePresence();
    let applied = 0;
    const apply = () => { applied += 1; };
    await createSourceCheckQueue({ presence, checkSources: async () => { throw new Error("asked"); }, apply })
      .askDetail(row("a", { source_pending: false }));
    await createSourceCheckQueue({ presence, checkSources: null, apply })
      .askDetail(row("a", { source_pending: true }));
    await createSourceCheckQueue({ presence, checkSources: async () => { throw new Error("sidecar"); }, apply })
      .askDetail(row("a", { source_pending: true }));
    expect(applied).toBe(0);
  });

  it("coalesces rapid clicks to latest-only with at most one check-sources in flight", async () => {
    const presence = createSourcePresence();
    const calls = [];
    let applied = 0;
    const queue = createSourceCheckQueue({
      presence,
      checkSources: ({ assetIds }) => {
        const d = deferred();
        calls.push({ assetIds, ...d });
        return d.promise;
      },
      apply: () => { applied += 1; },
    });

    const p1 = queue.askDetail(row("a", { source_pending: true }));
    // Rapid clicks while `a` is still in flight: b, c, d are superseded by e.
    queue.askDetail(row("b", { source_pending: true }));
    queue.askDetail(row("c", { source_pending: true }));
    queue.askDetail(row("d", { source_pending: true }));
    const p5 = queue.askDetail(row("e", { source_pending: true }));

    expect(calls.map((c) => c.assetIds)).toEqual([["a"]]);
    calls[0].resolve({ a: answer("a", "present") });
    await Promise.resolve();
    await Promise.resolve();
    expect(calls.map((c) => c.assetIds)).toEqual([["a"], ["e"]]);
    calls[1].resolve({ e: answer("e", "missing") });
    await Promise.all([p1, p5]);

    expect(calls.map((c) => c.assetIds)).toEqual([["a"], ["e"]]);
    expect(applied).toBe(2);
    expect(detailWithSeenSource(presence, row("e", { source_pending: true }))).toMatchObject({ exists_on_disk: false });
  });

  it("gives the latest Inspector photo priority over a queued grid batch, and skips re-asking when the grid already answered it", async () => {
    const presence = createSourcePresence();
    const calls = [];
    const queue = createSourceCheckQueue({
      presence,
      checkSources: ({ assetIds }) => {
        const d = deferred();
        calls.push({ assetIds, ...d });
        return d.promise;
      },
      apply: () => {},
    });

    // Grid check for [a, b] starts first; while running, user clicks `b` and grid scrolls to [c, d].
    const p = queue.askGrid(["a", "b"]);
    queue.askDetail(row("b", { source_pending: true }));
    queue.askGrid(["c", "d"]);
    expect(calls.map((c) => c.assetIds)).toEqual([["a", "b"]]);

    // First batch answers both a and b -> b is now fresh, so the queue moves straight to [c, d].
    calls[0].resolve({ a: answer("a", "present"), b: answer("b", "missing") });
    await Promise.resolve();
    await Promise.resolve();
    expect(calls.map((c) => c.assetIds)).toEqual([["a", "b"], ["c", "d"]]);

    // While [c, d] is running, user clicks `x` and grid updates to [e, f]: `x` runs before [e, f].
    queue.askGrid(["e", "f"]);
    queue.askDetail(row("x", { source_pending: true }));
    calls[1].resolve({ c: answer("c", "present"), d: answer("d", "present") });
    await Promise.resolve();
    await Promise.resolve();
    expect(calls.map((c) => c.assetIds)).toEqual([["a", "b"], ["c", "d"], ["x"]]);

    calls[2].resolve({ x: answer("x", "offline") });
    await Promise.resolve();
    await Promise.resolve();
    expect(calls.map((c) => c.assetIds)).toEqual([["a", "b"], ["c", "d"], ["x"], ["e", "f"]]);
    calls[3].resolve({ e: answer("e", "present"), f: answer("f", "present") });
    await p;
  });

  it("drops a queued detail check when switching to a live-checked photo or clearing on catalog switch", async () => {
    const presence = createSourcePresence();
    const calls = [];
    let applied = 0;
    const queue = createSourceCheckQueue({
      presence,
      checkSources: ({ assetIds }) => {
        const d = deferred();
        calls.push({ assetIds, ...d });
        return d.promise;
      },
      apply: () => { applied += 1; },
    });

    const p1 = queue.askDetail(row("a", { source_pending: true }));
    queue.askDetail(row("b", { source_pending: true }));
    // Switching to a live photo cancels the queued check for `b`.
    queue.askDetail(row("local", { source_pending: false }));
    calls[0].resolve({ a: answer("a", "present") });
    await p1;
    expect(calls.map((c) => c.assetIds)).toEqual([["a"]]);
    expect(applied).toBe(1);

    // clear() ignores an in-flight answer from the previous catalog and drops pending work.
    const p2 = queue.askDetail(row("c", { source_pending: true }));
    queue.askGrid(["d"]);
    queue.clear();
    calls[1].resolve({ c: answer("c", "offline") });
    await p2;
    expect(calls.map((c) => c.assetIds)).toEqual([["a"], ["c"]]);
    expect(applied).toBe(1);
    expect(presence.stale(["c"])).toEqual(["c"]);
  });

  it("does not re-queue the same detail photo while its own check is already in flight", async () => {
    const presence = createSourcePresence();
    const calls = [];
    const queue = createSourceCheckQueue({
      presence,
      checkSources: ({ assetIds }) => {
        const d = deferred();
        calls.push({ assetIds, ...d });
        return d.promise;
      },
      apply: () => {},
    });

    const p = queue.askDetail(row("a", { source_pending: true }));
    // Periodic refresh asks about the same photo before its check finishes (even if it returns unknown).
    queue.askDetail(row("a", { source_pending: true }));
    calls[0].resolve({ a: answer("a", "unknown") });
    await p;
    expect(calls.map((c) => c.assetIds)).toEqual([["a"]]);
  });

  it("stays usable after a synchronous no-op drain when all requested cards are already fresh", async () => {
    const presence = createSourcePresence();
    const asked = [];
    let applied = 0;
    const queue = createSourceCheckQueue({
      presence,
      checkSources: async ({ assetIds }) => {
        asked.push(assetIds);
        return Object.fromEntries(assetIds.map((id) => [id, answer(id, "present")]));
      },
      apply: () => { applied += 1; },
    });

    await queue.askGrid(["a"]);
    // Everything is fresh, so drain finishes synchronously without awaiting.
    await queue.askGrid(["a"]);
    // After a user Refresh (forget), subsequent checks must still run.
    presence.forget();
    await queue.askGrid(["a"]);
    expect(asked).toEqual([["a"], ["a"]]);
    expect(applied).toBe(2);
  });
});
