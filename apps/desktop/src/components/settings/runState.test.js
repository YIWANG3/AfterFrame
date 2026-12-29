import { describe, expect, it } from "vitest";
import { analysisRun } from "./runState";

const said = (count) => { const { state, action } = analysisRun(count); return [state, action]; };
const running = { active: true, running: true, status: "running" };

describe("what a Photo Analysis row says", () => {
  it("offers what there is to do", () => {
    expect(said({ done: 0, total: 0 })).toEqual(["empty", null]);
    expect(said({ done: 0, total: 9 })).toEqual(["idle", "start"]);
    expect(said({ done: 4, total: 9, job: { status: "cancelled" } })).toEqual(["partial", "start"]);
    expect(said({ done: 9, total: 9, job: { status: "succeeded" } })).toEqual(["done", null]);
  });

  it("follows a job, and goes on with one that was paused", () => {
    expect(said({ done: 1, total: 9, job: { ...running, status: "queued" } })).toEqual(["queued", "pause"]);
    expect(said({ done: 1, total: 9, job: running })).toEqual(["running", "pause"]);
    expect(said({ done: 1, total: 9, job: { ...running, paused: true, status: "paused" } })).toEqual(["paused", "resume"]);
    expect(said({ done: 1, total: 9, job: { ...running, paused: true, pausedForImport: true } })).toEqual(["waiting", "resumeNow"]);
  });

  it("counts a second pass by the job, whose photos were all done before", () => {
    expect(analysisRun({ done: 9, total: 9, job: { ...running, redo: true, result: { processed: 2, total: 9 } } })).toMatchObject({ done: 2, total: 9, progress: 2 / 9 });
    expect(analysisRun({ done: 9, total: 9, job: { ...running, redo: true, status: "queued" } })).toMatchObject({ done: 0, total: 9, progress: 0 });
    expect(analysisRun({ done: 9, total: 9, job: { ...running, result: { processed: 1, total: 1 } } })).toMatchObject({ done: 9, total: 9 });
  });

  it("retries a failure the way it was started, and leaves one that no longer matters alone", () => {
    expect(analysisRun({ done: 9, total: 9, job: { status: "failed", redo: true } })).toMatchObject({ state: "failed", action: "retry", force: true });
    expect(analysisRun({ done: 3, total: 9, job: { status: "failed" } })).toMatchObject({ state: "failed", action: "retry", force: false });
    expect(said({ done: 9, total: 9, job: { status: "failed" } })).toEqual(["done", null]);
  });

  it("tells photos that couldn't be read from ones not done yet", () => {
    const job = { status: "succeeded", result: { failed: 1, unavailable: 1 } };
    expect(analysisRun({ done: 7, total: 9, job })).toMatchObject({ state: "unread", count: 2, action: "retry" });
    expect(said({ done: 6, total: 9, job })).toEqual(["partial", "start"]);
  });
});
