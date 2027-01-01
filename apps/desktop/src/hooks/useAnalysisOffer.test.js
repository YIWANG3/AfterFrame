// When the card that offers to analyze the photos comes, and what its Start does.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SINCE = Date.parse("2027-01-01T10:00:00Z");
const api = vi.hoisted(() => ({ can: () => true, platform: "darwin" }));
const stored = vi.hoisted(() => ({ stage: null }));
vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../testing/effectHost")).hooks }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));
vi.mock("../api", () => ({ default: api }));
vi.mock("./usePref", async () => {
  const { hooks } = await import("../testing/effectHost");
  return { usePref: () => {
    const [stage, set] = hooks.useState(stored.stage);
    return [stage, hooks.useCallback((next) => {
      stored.stage = typeof next === "function" ? next(stored.stage) : next;
      set(stored.stage);
    }, [])];
  } };
});

import { effectHost } from "../testing/effectHost";
import useAnalysisOffer, { stageOf } from "./useAnalysisOffer";

const importJob = (fields) => ({
  status: "succeeded", createdAt: "2027-01-01 10:05:00",
  phaseResults: [{ result: { failed: 0 } }, { result: { newly_added: 3, already_in_catalog: 0 } }], ...fields,
});
let host;
let steps;
beforeEach(() => {
  steps = [];
  const note = (name, answer) => vi.fn(async (...args) => { steps.push([name, ...args]); return answer; });
  Object.assign(api, {
    getImportStatus: vi.fn(async () => importJob()),
    getPeopleSettings: async () => ({ activeModel: { available: true } }),
    getAnalysisStatus: async () => ({ catalogPath: "A", people: { total: 3 }, text: { total: 3 } }),
    semanticStatus: async () => ({ catalogPath: "A", available: true, total: 3, installed: false, present: false, files: [["model", 5]] }),
    getPeopleIndexStatus: async () => ({ active: false }),
    startPeopleIndex: note("people", {}),
    startLocalOcr: note("text", {}),
    setPeopleAutoIndexOnImport: note("people-auto"),
    setTextAutoOnImport: note("text-auto"),
    semanticAction: note("scene"),
  });
  vi.stubGlobal("window", new EventTarget());
  stored.stage = { since: SINCE };
});
afterEach(() => {
  host?.unmount();
  vi.unstubAllGlobals();
});
const settle = () => new Promise((done) => setTimeout(done));
async function open(props) {
  const toasts = { pushToast: () => "toast", updateToast() {}, dismissToasts() {}, openSettings() {} };
  host = effectHost(useAnalysisOffer, { catalogPath: "A", isSample: false, hasPhotos: true, finished: null, ...toasts, ...props });
  await settle();
  return host;
}

describe("when the card comes", () => {
  it("is remembered as it was written", () => {
    for (const value of ["done", { since: 5 }, { catalog: "A" }]) expect(stageOf(value)).toBe(value);
    for (const value of [null, "waiting", {}, { since: "5" }]) expect(stageOf(value)).toBeUndefined();
  });

  it("as the first import ends, and only in its library", async () => {
    api.getImportStatus.mockResolvedValueOnce(importJob({ status: "running" }));
    await open();
    expect(host.result.due).toBe(false);
    host.render({ finished: { jobType: "import", jobId: "1" } });
    await settle();
    expect(host.result.due).toBe(true);
    host.render({ catalogPath: "B" });
    await settle();
    expect(host.result.due).toBe(false);
    host.render({ catalogPath: "A" });
    expect(host.result.due).toBe(true);
  });

  it("when a second import, which adds nothing, ends right after", async () => {
    await open({ catalogPath: null });
    api.getImportStatus.mockImplementation(async (id) => (id === "1" ? importJob()
      : importJob({ phaseResults: [{ result: { newly_added: 0, already_in_catalog: 3 } }] })));
    host.render({ catalogPath: "A", finished: { jobType: "import", jobId: "1" } });
    host.render({ finished: { jobType: "import", jobId: "2" } });
    await settle();
    expect(host.result.due).toBe(true);
  });

  it("for an import begun in the same second as the first launch", async () => {
    vi.useFakeTimers({ now: SINCE + 900, toFake: ["Date"] });
    stored.stage = null;
    api.getImportStatus.mockResolvedValue(importJob({ createdAt: "2027-01-01 10:00:00" }));
    await open();
    host.result.arm();
    await settle();
    vi.useRealTimers();
    expect(host.result.due).toBe(true);
  });

  it("when the library is opened again, if its import ended meanwhile", async () => {
    await open();
    expect(host.result.due).toBe(true);
  });

  it.each([
    ["nobody waits for it", { stage: null }],
    ["it was answered", { stage: "done" }],
    ["the import is from before the first launch", { job: { createdAt: "2026-12-31 23:00:00" } }],
    ["the import was cancelled", { job: { status: "cancelled" } }],
    ["every photo was there already", { job: { phaseResults: [{ result: { newly_added: 0, already_in_catalog: 3 } }] } }],
    ["the library is the sample", { props: { isSample: true } }],
    ["nothing can be read from the files", { nothing: true }],
  ])("not when %s", async (_why, { stage = stored.stage, job, props, nothing }) => {
    stored.stage = stage;
    api.getImportStatus.mockResolvedValue(importJob(job));
    if (nothing) {
      api.getAnalysisStatus = async () => ({ catalogPath: "A", people: { total: 0 }, text: { total: 0 } });
      api.semanticStatus = async () => ({ catalogPath: "A", available: true, total: 0 });
    }
    await open(props);
    expect(host.result.due).toBe(false);
  });
});

describe("Start", () => {
  const all = { people: true, text: true, scene: true };

  it("starts each in this library, then turns it on for later imports", async () => {
    await open();
    await host.result.start(all);
    expect(steps).toEqual([
      ["people", { force: false, catalogPath: "A" }], ["people-auto", true],
      ["text", { library: true, force: false, catalogPath: "A" }], ["text-auto", true],
      ["scene", { catalogPath: "A", action: "auto-later" }], ["scene", { catalogPath: "A", action: "download" }],
    ]);
    expect(stored.stage).toBe("done");
  });

  it("downloads nothing when the model has come meanwhile", async () => {
    await open();
    api.semanticStatus = async () => ({ installed: true });
    await host.result.start({ scene: true });
    expect(steps).toEqual([["scene", { catalogPath: "A", action: "auto-on" }]]);
  });

  it("waits for a people scan that has its own list of photos", async () => {
    await open();
    api.getPeopleIndexStatus = async () => ({ active: true, paused: true });
    await expect(host.result.start(all)).rejects.toMatchObject({ busy: true });
    expect(steps).toEqual([]);
  });

  it("keeps one on the card that started, but couldn't be turned on for later imports", async () => {
    await open();
    api.setPeopleAutoIndexOnImport = async () => { throw new Error("disk full"); };
    await expect(host.result.start(all)).rejects.toThrow("disk full");
    expect(stored.stage).toEqual({ catalog: "A" });
    expect(host.result.due).toBe(true);
  });

  it("keeps the card for what couldn't start, and turns nothing else on", async () => {
    await open();
    api.startLocalOcr = async () => ({ busy: true });
    await expect(host.result.start(all)).rejects.toMatchObject({ busy: true });
    expect(stored.stage).toEqual({ catalog: "A", started: ["people"] });
    expect(steps.map(([name]) => name)).toEqual(["people", "people-auto"]);
    expect(host.result.due).toBe(true);
  });
});
