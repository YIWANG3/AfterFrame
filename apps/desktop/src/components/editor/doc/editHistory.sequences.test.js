// The history over long edits with nothing beside it to go by: what holds of it by itself,
// whatever was done (testing/editOperations.js).

import { env } from "node:process";
import { beforeAll, describe, expect, it } from "vitest";
import { valueEquals } from "../../../../shared/editDocument.mjs";
import { seenLeaves } from "./seenNodes";
import { idleIn, newReport, runEdit, STEPS } from "./testing/editOperations";

// 4,000 steps; EDIT_FUZZ_RUNS=50 makes it 200,000, EDIT_FUZZ_SEED others. An edit that fails is
// that of its seed for as long as the operations are these: what was wrong gets a test of its own.
const EDITS = 20 * (Number(env.EDIT_FUZZ_RUNS) || 1);
const SEED = Number(env.EDIT_FUZZ_SEED) || 1;

// Where it is in its steps, and what there is, by the object itself.
const placeOf = (history) => [history.index, history.live.doc];
const seenIn = (history) => seenLeaves(history.live.doc, history.layoutOf(history.live.doc));

// Over every step there is, on and back again.
function walk({ history }, fail) {
  history.commitCurrent();
  while (history.index > 0) history.undo();
  // What there is on the first step can differ from it in what is no edit (the region the
  // split tool begins with). Nothing comes back to that, only to the step's own.
  history.redo();
  history.undo();
  const places = [[placeOf(history), seenIn(history)]];
  while (history.index < history.steps.length - 1) {
    history.redo();
    places.push([placeOf(history), seenIn(history)]);
  }
  for (const [place, seen] of places.reverse()) {
    if (placeOf(history).some((own, i) => own !== place[i])) fail(`step ${place[0]} is another when it is come back to`);
    if (!valueEquals(seenIn(history), seen)) fail(`what is seen of step ${place[0]} is another when it is come back to`);
    history.undo();
  }
}

describe("the history over long edits", () => {
  const report = newReport();
  let ops = [];
  // An edit of its own first, which no test waits for: the first one run is the slowest.
  beforeAll(() => {
    runEdit(7, newReport());
  });

  it.each(Array.from({ length: EDITS }, (_, i) => [i + 1]))("edit %i", (n) => {
    const before = report.steps;
    // Every other one on pictures made of the photo too.
    const edit = runEdit(((SEED - 1) * EDITS + n) * 104729, report, { pictures: n % 2 === 0 });
    ({ ops } = edit);
    walk(edit, edit.fail);
    expect(report.steps - before).toBe(STEPS);
  });

  it("did everything there is, and came to the most steps that are kept", ({ skip }) => {
    skip(report.steps < EDITS * STEPS, "not all the edits ran");
    expect([...report.done].sort()).toEqual(ops.sort());
    expect(idleIn(report)).toEqual([]);
    expect(report.atCap).toBeGreaterThan(0);
    expect(report.blobs).toBeGreaterThan(1);
    expect(report.furthest).toBeLessThan(1e-9);
    // Off the photo into a margin and back onto it, by a drag sure to, and onto it for the first
    // time; there and back on the artboard on the way, a depth looked at once it is back, one half
    // past a margin's far edge that went, and one all past the artboard's edge that stayed whose
    // it was. And something hidden through what came after, once by a tool that read it before and
    // then wrote it; and copies.
    // And a region dragged put back to the default by the 0.5% rule (slices.keepSlices), and
    // the photo drawn from another picture and again from the one it was.
    const counts = [
      "off", "on", "dragged", "new", "away", "depths", "edges", "beyond", "hidden", "stale", "hiddenWritten", "copies", "regionsBack", "home",
    ].map((name) => [name, report[name]]);
    expect(counts.filter(([, count]) => !(count > 0))).toEqual([]);
  });
});
