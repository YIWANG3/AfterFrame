// A single poll can discover several finished jobs. Use real React batching
// here: a host that renders synchronously on every setState hides lost events.
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import api from "../api";
import useJobs, { dockedJobs } from "./useJobs";

vi.mock("../api", () => ({
  default: {
    getActiveJobs: async () => [],
    getImportStatus: async (jobId) => ({ jobId, status: "succeeded" }),
    getVerifyStatus: async () => ({ status: "succeeded", result: { checked: 14 } }),
    getEnrichmentStatus: async () => ({ status: "succeeded" }),
    getPreviewStatus: async () => ({ status: "succeeded" }),
    getPreviewSettings: async () => ({ generateHd: false }),
    // Another repaint has started by then: the latest is not the one that ended.
    getAiRepaintStatus: async ({ jobId } = {}) => (jobId ? { jobId, status: "failed", error: "HTTP 503" } : { jobId: "next", status: "running" }),
  },
}));

let root;
let jobs;
const bridge = { current: { refreshAll: async () => {} } };
function Host({ onFinish }) {
  jobs = useJobs(bridge);
  const { lastFinishedJob } = jobs;
  useEffect(() => {
    if (lastFinishedJob) onFinish(lastFinishedJob);
  }, [lastFinishedJob, onFinish]);
  return null;
}

beforeEach(() => {
  vi.useFakeTimers();
  const events = { addEventListener() {}, removeEventListener() {} };
  const document = { ...events, nodeType: 9 };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...events, document, dispatchEvent: vi.fn(), HTMLIFrameElement: class {}, setTimeout });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot({ ...events, nodeType: 1, nodeName: "DIV", tagName: "DIV", ownerDocument: document });
});

afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("delivers Verify Files and both other completions once when React batches all three", async () => {
  const finished = [];
  act(() => root.render(<Host onFinish={(job) => finished.push(job)} />));
  jobs.pokeJobs({ jobId: "v", jobType: "verify" });
  jobs.pokeJobs({ jobId: "e", jobType: "enrichment" });
  jobs.pokeJobs({ jobId: "p", jobType: "preview" });
  await act(() => vi.runOnlyPendingTimersAsync());
  expect(finished.map((job) => job.jobId)).toEqual(["v", "e", "p"]);
  expect(finished[0]).toMatchObject({ status: "succeeded", result: { checked: 14 } });
  expect(jobs.lastFinishedJob.jobId).toBe("p");
  expect(window.dispatchEvent).toHaveBeenCalledTimes(1);
  expect(window.dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({ type: "semantic:changed" }));
});

it("reports how the repaint that ended did, not the one that started since, and shows its photo in the grid", async () => {
  const onFinish = vi.fn();
  const refreshAll = vi.spyOn(bridge.current, "refreshAll");
  act(() => root.render(<Host onFinish={onFinish} />));
  jobs.pokeJobs({ jobId: "r", jobType: "ai_repaint" });
  await act(() => vi.runOnlyPendingTimersAsync());
  expect(onFinish).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ jobId: "r", jobType: "ai_repaint", status: "failed", error: "HTTP 503" }));
  expect(refreshAll).toHaveBeenCalledExactlyOnceWith({ preserveView: true });
});

it("has no card in the dock for the repaint of the photo being edited, which the editor tells of", () => {
  const repaint = (jobId, origin) => ({ jobId, jobType: "ai_repaint", origin });
  const running = [
    { jobId: "i", jobType: "import", origin: null }, repaint("this", { assetId: "a1" }), repaint("other", { assetId: "a2" }), repaint("unnamed", null),
  ];
  const ids = (editedAssetId) => dockedJobs(running, editedAssetId).map((job) => job.jobId);
  expect(ids("a1")).toEqual(["i", "other", "unnamed"]);
  expect(ids(undefined)).toEqual(["i", "this", "other", "unnamed"]);
});

it("discards completions on a catalog switch, including any still in flight", async () => {
  const onFinish = vi.fn();
  act(() => root.render(<Host onFinish={onFinish} />));
  let finish;
  vi.spyOn(api, "getVerifyStatus").mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  jobs.pokeJobs({ jobId: "v", jobType: "verify" });
  jobs.pokeJobs({ jobId: "e", jobType: "enrichment" });
  jobs.pokeJobs({ jobId: "p", jobType: "preview" });
  await act(async () => {
    await vi.runOnlyPendingTimersAsync();
    jobs.resetJobs();
    finish({ status: "succeeded" });
  });
  expect(onFinish).not.toHaveBeenCalled();
  expect(jobs.lastFinishedJob).toBeNull();
});

// The sample library's import is started by main and can end before the first
// poll (0.5.31: an empty grid on a slow Mac).
it("reports the end of an import a catalog switch brought, once, and only after the switch's own refresh", async () => {
  const onFinish = vi.fn();
  const refreshAll = vi.spyOn(bridge.current, "refreshAll");
  const getActiveJobs = vi.spyOn(api, "getActiveJobs");
  act(() => root.render(<Host onFinish={onFinish} />));
  await act(() => vi.runOnlyPendingTimersAsync()); // the poll at start: nothing runs
  getActiveJobs.mockClear();

  act(() => jobs.resetJobs({ jobId: "i", jobType: "import" }));
  await act(() => vi.advanceTimersByTimeAsync(10_000)); // the switch's refresh
  expect(getActiveJobs).not.toHaveBeenCalled();
  expect(refreshAll).not.toHaveBeenCalled();

  jobs.pokeJobs();
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  expect(refreshAll).toHaveBeenCalledTimes(1);
  expect(refreshAll).toHaveBeenCalledWith({ preserveView: true });
  expect(onFinish).toHaveBeenCalledTimes(1);
  expect(onFinish).toHaveBeenCalledWith(expect.objectContaining({ jobId: "i", jobType: "import", status: "succeeded" }));
});

it("reports it once too when something else wakes the poll during that refresh", async () => {
  const onFinish = vi.fn();
  const refreshAll = vi.spyOn(bridge.current, "refreshAll");
  act(() => root.render(<Host onFinish={onFinish} />));
  await act(() => vi.runOnlyPendingTimersAsync());

  act(() => jobs.resetJobs({ jobId: "i", jobType: "import" }));
  jobs.pokeJobs(); // a catch-up job of the new catalog, say
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  jobs.pokeJobs(); // the switch's own, once its refresh is done
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  expect(refreshAll).toHaveBeenCalledTimes(1);
  expect(onFinish).toHaveBeenCalledTimes(1);
});
