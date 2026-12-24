// The history over long edits with nothing beside it to go by: what holds of it by itself,
// whatever was done (testing/editOperations.js).

import { env } from "node:process";
import { beforeAll, describe, expect, it } from "vitest";
import { valueEquals } from "../../../../shared/editDocument.mjs";
import { newReport, runEdit, STEPS } from "./testing/editOperations";

// 4,000 steps; EDIT_FUZZ_RUNS=50 makes it 200,000, EDIT_FUZZ_SEED others.
const EDITS = 20 * (Number(env.EDIT_FUZZ_RUNS) || 1);
const SEED = Number(env.EDIT_FUZZ_SEED) || 1;

// Where it is in its steps, and what there is, by the objects themselves.
const placeOf = (history) => [history.index, history.live.doc, history.state];

// Over every step there is, on and back again.
function walk({ history }, fail) {
  history.commitCurrent();
  while (history.index > 0) history.undo();
  // What there is on the first step can differ from it in what is no edit (the region the
  // split tool begins with). Nothing comes back to that, only to the step's own.
  history.redo();
  history.undo();
  const places = [[placeOf(history), history.layers]];
  while (history.index < history.steps.length - 1) {
    history.redo();
    places.push([placeOf(history), history.layers]);
  }
  for (const [place, layers] of places.reverse()) {
    if (placeOf(history).some((own, i) => own !== place[i])) fail(`step ${place[0]} is another when it is come back to`);
    // Over a step the photo is another way up in they are read again.
    if (!valueEquals(history.layers, layers)) fail(`the layers of step ${place[0]} are elsewhere when it is come back to`);
    history.undo();
  }
}

// The edits that failed when runs of 200,000 steps were (docs/edit-document.md, T2), by what
// it was. Each cause has a test of its own too (artboardCommands.test.js, boardTransition.test.js):
// another operation in editOperations makes others of the same seeds.
const FAILED = {
  "a ratio that is the photo's own turned on the way only (artboardCommands.followTurn)": [8692507, 69121140, 84516303, 151123947, 177410926, 203488447],
  "the same layers after a layout that was kept for longer than its layers (boardTransition.read)": [10368171, 173431224, 300572230],
};
// And those on pictures made of the photo (photoSources.test.js has the tests).
const FAILED_ON_PICTURES = {
  "what is attached to a photo seen whole, once it is cropped on the other picture (photoSources.carriedOver)": [2339470526],
  "a crop that is a part of one picture and all of another (photoSources.carriedOver)": [3523955516, 4014296694, 4201761604],
};

describe("the history over the edits that failed once", () => {
  for (const [failed, options] of [[FAILED], [FAILED_ON_PICTURES, { pictures: true }]]) {
    for (const [why, seeds] of Object.entries(failed)) {
      it.each(seeds)(`${why}: seed %i`, (seed) => {
        const report = newReport();
        const edit = runEdit(seed, report, options);
        walk(edit, edit.fail);
        expect(report.steps).toBe(STEPS);
      });
    }
  }
});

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
    expect(report.atCap).toBeGreaterThan(0);
    expect(report.blobs).toBeGreaterThan(1);
    expect(report.furthest).toBeLessThan(1e-9);
    // Off the photo into a margin and back onto it, by a drag sure to; there and back on the
    // artboard on the way, a depth looked at once it is back, one half past a margin's far
    // edge that went, and one all past the artboard's edge that stayed whose it was. And
    // something hidden through what came after, once by a tool that read it before.
    // And a region dragged put back to the default by the 0.5% rule (slices.keepSlices), and
    // the photo drawn from another picture and again from the one it was.
    const counts = ["off", "on", "dragged", "away", "depths", "edges", "beyond", "hidden", "stale", "regionsBack", "home"].map((name) => [name, report[name]]);
    expect(counts.filter(([, count]) => !(count > 0))).toEqual([]);
  });
});
