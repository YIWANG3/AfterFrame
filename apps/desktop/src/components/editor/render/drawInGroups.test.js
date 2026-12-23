import { describe, expect, it } from "vitest";
import { drawInGroups } from "./drawInGroups";

const A = { id: "a", opacity: 80 };
const B = { id: "b", opacity: 50 };
const C = { id: "c", opacity: 30 };

// What is asked for, in order: each group's context is its id and how many were opened.
function drawn(items, { failsAt = null, failsOn = null } = {}) {
  const log = [];
  const fail = (what) => { if (what === failsOn) throw new Error(what); };
  const groups = {
    open(group, target) {
      log.push(`open ${group.id} for ${target}`);
      fail(`open ${group.id}`);
      return `${group.id}'s`;
    },
    close(group, ctx, target) {
      log.push(`${ctx} at ${group.opacity} on ${target}`);
      fail(`close ${group.id}`);
    },
    discard: (group, ctx) => { log.push(`${ctx} discarded, ${group.id}`); },
  };
  let error = null;
  try {
    drawInGroups("target", items, groups, ({ name }, ctx) => {
      if (name === failsAt) throw new Error(name);
      log.push(`${name} on ${ctx}`);
    });
  } catch (thrown) {
    error = thrown.message;
  }
  return { log, error };
}

describe("drawInGroups", () => {
  it("draws what is in none on the target, and asks for no group", () => {
    expect(drawn([{ name: 1 }, { name: 2 }])).toEqual({ log: ["1 on target", "2 on target"], error: null });
    expect(drawn([])).toEqual({ log: [], error: null });
  });

  it("draws what is in one on its own, then that once, where the last of it was", () => {
    expect(drawn([{ name: 1 }, { name: 2, within: [A] }, { name: 3, within: [A] }, { name: 4 }]).log).toEqual([
      "1 on target", "open a for target", "2 on a's", "3 on a's", "a's at 80 on target", "4 on target",
    ]);
  });

  it("keeps open what the next is in too, the inner one drawn on the outer", () => {
    expect(drawn([{ name: 1, within: [A, B] }, { name: 2, within: [A] }, { name: 3, within: [A, C] }]).log).toEqual([
      "open a for target", "open b for a's", "1 on b's", "b's at 50 on a's", "2 on a's",
      "open c for a's", "3 on c's", "c's at 30 on a's", "a's at 80 on target",
    ]);
  });

  it("closes one before it opens another beside it", () => {
    expect(drawn([{ name: 1, within: [A, B] }, { name: 2, within: [C] }]).log).toEqual([
      "open a for target", "open b for a's", "1 on b's", "b's at 50 on a's", "a's at 80 on target",
      "open c for target", "2 on c's", "c's at 30 on target",
    ]);
  });

  it("discards every one that is open where something is thrown, and throws it", () => {
    const items = [{ name: 1, within: [A, B] }, { name: 2, within: [A, B] }];
    const open = ["open a for target", "open b for a's", "1 on b's"];
    const discarded = ["a's discarded, a", "b's discarded, b"];
    expect(drawn(items, { failsAt: 2 })).toEqual({ log: [...open, ...discarded], error: "2" });
    // One that is drawn is not let go of by itself until it is.
    expect(drawn(items, { failsOn: "close b" })).toEqual({ log: [...open, "2 on b's", "b's at 50 on a's", ...discarded], error: "close b" });
    expect(drawn(items, { failsOn: "close a" }).log.slice(-2)).toEqual(["a's at 80 on target", "a's discarded, a"]);
    // One that could not be opened is not there to be discarded.
    expect(drawn(items, { failsOn: "open b" })).toEqual({ log: [...open.slice(0, 2), "a's discarded, a"], error: "open b" });
  });
});
