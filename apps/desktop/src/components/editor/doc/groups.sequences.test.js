// The history over long edits with groups in them, on the photo and on the artboard: what the
// tools make of what is in one, by the same operations and checks as editHistory.sequences.test.js
// has (testing/editOperations.js), and what holds of the groups: each stays where it is with what
// is in it, and says of itself what it said.

import { env } from "node:process";
import { beforeAll, describe, expect, it } from "vitest";
import { idleIn, newReport, runEdit, STEPS } from "./testing/editOperations";

// EDIT_FUZZ_RUNS and EDIT_FUZZ_SEED as there.
const EDITS = 20 * (Number(env.EDIT_FUZZ_RUNS) || 1);
const SEED = Number(env.EDIT_FUZZ_SEED) || 1;

describe("the history over long edits with groups", () => {
  const report = newReport();
  let ops = [];
  // An edit of its own first, which no test waits for: the first one run is the slowest.
  beforeAll(() => {
    runEdit(7, newReport(), { groups: true });
  });

  it.each(Array.from({ length: EDITS }, (_, i) => [i + 1]))("edit %i", (n) => {
    const before = report.steps;
    ({ ops } = runEdit(((SEED - 1) * EDITS + n) * 15485863, report, { groups: true, pictures: n % 2 === 0 }));
    expect(report.steps - before).toBe(STEPS);
  });

  it("did everything there is, with groups on both sides and one in another", ({ skip }) => {
    skip(report.steps < EDITS * STEPS, "not all the edits ran");
    expect([...report.done].sort()).toEqual(ops.sort());
    expect(idleIn(report)).toEqual([]);
    const counts = ["off", "on", "hidden", "stale", "groupedOnPhoto", "groupedOnBoard", "nested", "pasted", "home"].map((name) => [name, report[name]]);
    expect(counts.filter(([, count]) => !(count > 0))).toEqual([]);
  });
});
