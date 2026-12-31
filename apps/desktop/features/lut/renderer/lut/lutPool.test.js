import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const CUBE = `LUT_3D_SIZE 2\n${"0 0 0\n".repeat(8)}`;

const readLut = vi.fn();
vi.mock("../../../../src/api", () => ({ default: { readLut: (id) => readLut(id) } }));

// The kernel on the main thread: counted, not run.
const applyLut = vi.fn((pixels) => pixels);
vi.mock("../../../../shared/lutKernel.mjs", () => ({ applyLut: (...args) => applyLut(...args), prepareLut: () => ({}) }));

// The pool keeps its workers in module state: a fresh copy for each test.
async function load() {
  vi.resetModules();
  return import("./lutPool");
}

// Workers that do what a message asks only when told to (`answer`), and never
// again once terminated, as a real one.
let workers;
class FakeWorker {
  constructor() {
    this.inbox = [];
    this.terminated = false;
    workers.push(this);
  }

  postMessage(message) {
    if (!this.terminated) this.inbox.push(message);
  }

  terminate() {
    this.terminated = true;
    this.inbox = [];
  }

  answer() {
    for (const message of this.inbox.splice(0)) {
      this.onmessage({ data: { reqId: message.reqId, ok: true, ...(message.buffer ? { buffer: message.buffer } : {}) } });
    }
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
// What became of a promise, without waiting on one that never settles.
async function outcome(promise) {
  let state = "pending";
  promise.then(() => { state = "done"; }, (error) => { state = error; });
  await settle();
  return state;
}

const pixels = () => new Uint8ClampedArray(16);

beforeEach(() => {
  workers = [];
  readLut.mockReset().mockImplementation(async () => ({ text: CUBE }));
  applyLut.mockClear();
  vi.stubGlobal("Worker", FakeWorker);
  vi.stubGlobal("navigator", { hardwareConcurrency: 4 });
  vi.stubGlobal("ImageData", class {
    constructor(data, width, height) { Object.assign(this, { data, width, height }); }
  });
  vi.stubGlobal("document", {
    createElement: () => ({
      getContext: () => ({
        drawImage: () => {},
        getImageData: (x, y, width, height) => ({ data: new Uint8ClampedArray(width * height * 4), width, height }),
        putImageData: () => {},
      }),
    }),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("releasing the workers (the editor closed)", () => {
  it("ends a thumbnail under way there and then: nothing is graded on the main thread", async () => {
    const { gradePixels, isLutFault, releaseLutWorkers } = await load();
    const thumb = gradePixels("a", pixels());
    await settle();
    expect(workers.some((w) => w.inbox.length)).toBe(true); // the LUT, being parsed
    releaseLutWorkers();
    const error = await outcome(thumb);
    expect(error).toMatchObject({ code: "released" });
    expect(applyLut).not.toHaveBeenCalled();
    expect(readLut).toHaveBeenCalledTimes(1); // not read again to be parsed here
    // Nothing the LUT did: it isn't marked as a broken file.
    expect(isLutFault(error)).toBe(false);
    expect(workers.every((w) => w.terminated)).toBe(true);
  });

  it("ends the preview's grade the same way", async () => {
    const { gradeCanvas, releaseLutWorkers } = await load();
    const preview = gradeCanvas({ width: 4, height: 4 }, "a", 1);
    await settle();
    releaseLutWorkers();
    expect(await outcome(preview)).toMatchObject({ code: "released" });
    expect(applyLut).not.toHaveBeenCalled();
  });

  it("ends one still waiting for its LUT's text, which would be sent to a stopped worker", async () => {
    const { gradePixels, releaseLutWorkers } = await load();
    let arrive;
    readLut.mockImplementation(() => new Promise((resolve) => { arrive = resolve; }));
    const thumb = gradePixels("a", pixels());
    await settle();
    releaseLutWorkers();
    arrive({ text: CUBE });
    expect(await outcome(thumb)).toMatchObject({ code: "released" });
    expect(applyLut).not.toHaveBeenCalled();
  });

  it("lets a save finish in its workers, and stops them then", async () => {
    const { gradeCanvas, releaseLutWorkers } = await load();
    const save = gradeCanvas({ width: 4, height: 9 }, "a", 1, { parallel: 3, save: true });
    await settle();
    releaseLutWorkers();
    expect(workers).toHaveLength(3);
    expect(workers.some((w) => w.terminated)).toBe(false);
    for (let step = 0; step < 2; step++) { // the LUT, then each band
      for (const w of workers) w.answer();
      await settle();
    }
    expect(await outcome(save)).toBe("done");
    expect(applyLut).not.toHaveBeenCalled();
    expect(workers.every((w) => w.terminated)).toBe(true);
  });

  it("doesn't stop the workers a reopened editor started", async () => {
    const { gradeCanvas, gradePixels, releaseLutWorkers } = await load();
    const save = gradeCanvas({ width: 4, height: 9 }, "a", 1, { parallel: 3, save: true });
    await settle();
    releaseLutWorkers();
    const thumb = gradePixels("a", pixels());
    await settle();
    expect(workers).toHaveLength(6); // three for the save, three new
    for (let step = 0; step < 2; step++) {
      for (const w of workers) w.answer();
      await settle();
    }
    expect(await outcome(save)).toBe("done");
    expect(await outcome(thumb)).toBe("done");
    expect(workers.map((w) => w.terminated)).toEqual([true, true, true, false, false, false]);
  });
});

describe("a worker that can't start", () => {
  it("leaves the work to the main thread", async () => {
    const { gradePixels, isLutFault, lutPoolInfo, LutError } = await load();
    const thumb = gradePixels("a", pixels());
    await settle();
    for (const w of workers) w.onerror({ preventDefault() {} });
    expect(await outcome(thumb)).toBe("done");
    expect(applyLut).toHaveBeenCalledTimes(1);
    expect(lutPoolInfo().broken).toBe(true);
    expect(isLutFault(new LutError("worker_failed"))).toBe(false);
  });
});
