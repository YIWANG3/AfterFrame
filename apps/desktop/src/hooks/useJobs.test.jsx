// A single poll can discover several finished jobs. Use real React batching
// here: a host that renders synchronously on every setState hides lost events.
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import api from "../api";
import useJobs from "./useJobs";

vi.mock("../api", () => ({
  default: {
    getActiveJobs: async () => [],
    getVerifyStatus: async () => ({ status: "succeeded", result: { checked: 14 } }),
    getEnrichmentStatus: async () => ({ status: "succeeded" }),
    getPreviewStatus: async () => ({ status: "succeeded" }),
    getPreviewSettings: async () => ({ generateHd: false }),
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
