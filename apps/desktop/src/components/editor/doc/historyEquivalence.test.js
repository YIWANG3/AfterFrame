// The history over documents is held step by step to the plain model of today's
// (legacyHistory.reference.js): the same writes to both, by everything the tools do
// and by what they can do at a bad moment.

import { env } from "node:process";
import { describe, expect, it } from "vitest";
import { featherOf } from "./commands";
import { legacyHistory } from "./legacyHistory.reference";
import { difference, newReport, runEdit, STEPS } from "./testing/editOperations";

function expectSame({ model, history, view }, fail) {
  const same = (what, actual, expected) => {
    const found = difference(actual, expected);
    if (found) fail(`${what}${found}`);
  };
  same("position", [history.index, history.steps.length], [model.index, model.entries.length]);
  same("layers", history.layers, model.layers);
  same("state", history.state, model.state);
  same("softness", history.feather, model.feather);
  same("zoom", view.zoom, model.zoom);
}

function expectSameSteps({ model, history }, fail) {
  const same = (what, actual, expected) => {
    const found = difference(actual, expected);
    if (found) fail(`${what}${found}`);
  };
  history.steps.forEach((step, i) => {
    const { state, layers, feather, zoom } = model.entries[i];
    same(
      `step ${i}`,
      { state: history.stateOf(step), layers: history.layersOf(step), feather: featherOf(step.doc), zoom: step.cropView.zoom },
      { state, layers, feather, zoom },
    );
  });
  same("baseline", history.stateOf(history.baseline), model.base);
}

// 4,000 steps; EDIT_FUZZ_RUNS=40 makes it 160,000, EDIT_FUZZ_SEED others.
const EDITS = 20 * (Number(env.EDIT_FUZZ_RUNS) || 1);
const SEED = Number(env.EDIT_FUZZ_SEED) || 1;

describe("the history over documents, step by step as today's", () => {
  const report = newReport();
  let ops = [];

  it.each(Array.from({ length: EDITS }, (_, i) => [i + 1]))("edit %i", (n) => {
    const before = report.steps;
    ({ ops } = runEdit(((SEED - 1) * EDITS + n) * 7919, report, {
      model: legacyHistory(),
      check(sides, fail, i) {
        expectSame(sides, fail);
        if (i % 40 === 39) expectSameSteps(sides, fail);
      },
    }));
    expect(report.steps - before).toBe(STEPS);
  });

  it("did everything there is, and came to the most steps that are kept", ({ skip }) => {
    skip(report.steps < EDITS * STEPS, "not all the edits ran");
    expect([...report.done].sort()).toEqual(ops.sort());
    expect(report.atCap).toBeGreaterThan(0);
    expect(report.blobs).toBeGreaterThan(1);
    expect(report.furthest).toBeLessThan(1e-9);
  });
});
