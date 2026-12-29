import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TEST_ENCODE, createTestHooks } from "../../../testing/createTestHooks";

// encodeCanvas keeps whether the worker can start in module state: a fresh
// copy of the module for each test.
async function load() {
  vi.resetModules();
  const { installTestHooks } = await import("../../../testHooks");
  const hooks = createTestHooks(); // what counts the encodes
  installTestHooks(hooks);
  return { ...(await import("./encodeCanvas")), lastEncode: hooks.lastEncode };
}

// A canvas whose main-thread encode is visible: toBlob hands back "main".
function fakeCanvas() {
  return {
    width: 4,
    height: 3,
    toBlob: vi.fn((callback, type, quality) => callback({ type, quality, arrayBuffer: async () => "main-bytes" })),
  };
}

// What `reply` gives for a worker that fails (an error event) or whose answer
// cannot be read (a messageerror) instead of answering.
const FAIL = Symbol("fail");
const GARBLE = Symbol("garble");

// A Worker that answers each message with `reply(message)` (its id with it), or
// fails to start with `startError`; a `silent` one answers when the test says
// (`answer`).
function stubWorker({ reply = () => ({ ok: true, buffer: "worker-bytes" }), startError = null, silent = false } = {}) {
  const made = [];
  class FakeWorker {
    constructor(url, options) {
      this.url = String(url);
      this.options = options;
      this.posted = [];
      this.terminate = vi.fn();
      made.push(this);
    }

    postMessage(message, transfer) {
      this.posted.push({ message, transfer });
      if (silent) return;
      setTimeout(() => {
        const data = startError ? null : reply(message);
        if (startError) this.onerror?.({ message: startError, preventDefault() {} });
        else if (data === FAIL) this.onerror?.({ message: "lost", preventDefault() {} });
        else if (data === GARBLE) this.onmessageerror?.({});
        else this.answer(data);
      }, 0);
    }

    answer(data, n = this.posted.length - 1) {
      this.onmessage?.({ data: { id: this.posted[n].message.id, ...data } });
    }
  }
  vi.stubGlobal("Worker", FakeWorker);
  return made;
}

beforeEach(() => {
  vi.stubGlobal("OffscreenCanvas", class {});
  vi.stubGlobal("createImageBitmap", vi.fn(async (canvas) => ({ snapshotOf: canvas, close: vi.fn() })));
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("encodeCanvas", () => {
  it("encodes a snapshot of the canvas in a worker, at the editor's quality, and keeps the worker for the next", async () => {
    const { encodeCanvas, lastEncode } = await load();
    const workers = stubWorker();
    const canvas = fakeCanvas();
    await expect(encodeCanvas(canvas, "image/jpeg")).resolves.toBe("worker-bytes");
    expect(workers).toHaveLength(1);
    const [{ message, transfer }] = workers[0].posted;
    expect(message.bitmap.snapshotOf).toBe(canvas);
    expect(message).toMatchObject({ type: "image/jpeg", quality: 0.92 });
    expect(transfer).toEqual([message.bitmap]);
    expect(workers[0].url).toMatch(/encodeWorker\.js$/);
    expect(workers[0].options).toEqual({ type: "module" });
    expect(canvas.toBlob).not.toHaveBeenCalled();
    expect(lastEncode()).toEqual({ count: 1, path: "worker", format: "jpeg" });
    // The next encode goes to the same worker; it is never ended once it has answered.
    await expect(encodeCanvas(fakeCanvas(), "image/jpeg")).resolves.toBe("worker-bytes");
    expect(workers).toHaveLength(1);
    expect(workers[0].posted).toHaveLength(2);
    expect(workers[0].terminate).not.toHaveBeenCalled();
    expect(lastEncode().count).toBe(2);
  });

  it("asks for no quality for a PNG, as toBlob is", async () => {
    const { encodeCanvas, lastEncode } = await load();
    const workers = stubWorker();
    await encodeCanvas(fakeCanvas(), "image/png");
    expect(workers[0].posted[0].message.quality).toBeUndefined();
    expect(lastEncode().format).toBe("png");
  });

  it("tells the worker the canvas's color space, so that the snapshot is not converted", async () => {
    const { encodeCanvas } = await load();
    const workers = stubWorker();
    const canvas = fakeCanvas();
    canvas.getContext = (kind) => (kind === "2d" ? { getContextAttributes: () => ({ colorSpace: "display-p3" }) } : null);
    await encodeCanvas(canvas, "image/jpeg");
    expect(workers[0].posted[0].message.colorSpace).toBe("display-p3");
    // One that says none leaves the worker's canvas at its default, sRGB.
    await encodeCanvas(fakeCanvas(), "image/jpeg");
    expect(workers[0].posted[1].message.colorSpace).toBeUndefined();
  });

  it("encodes on the main thread when the worker fails one encode, and gives the next to the same worker", async () => {
    const { encodeCanvas, lastEncode } = await load();
    let fail = true;
    const workers = stubWorker({ reply: () => (fail ? { ok: false, error: "too big" } : { ok: true, buffer: "worker-bytes" }) });
    const canvas = fakeCanvas();
    await expect(encodeCanvas(canvas, "image/jpeg")).resolves.toBe("main-bytes");
    expect(canvas.toBlob).toHaveBeenCalledWith(expect.any(Function), "image/jpeg", 0.92);
    expect(lastEncode().path).toBe("main");
    fail = false;
    await expect(encodeCanvas(fakeCanvas(), "image/jpeg")).resolves.toBe("worker-bytes");
    expect(workers).toHaveLength(1);
    expect(workers[0].terminate).not.toHaveBeenCalled();
    expect(lastEncode()).toEqual({ count: 2, path: "worker", format: "jpeg" });
  });

  // A worker that had encoded and then fails is put aside and replaced (workerPool.js): the
  // encode is not the main thread's, but the new worker's, from a fresh snapshot.
  it("gives the encode to a new worker, from a fresh snapshot, when one that had worked fails", async () => {
    const { encodeCanvas, lastEncode } = await load();
    let n = 0;
    const workers = stubWorker({ reply: () => { n += 1; return n === 2 ? FAIL : { ok: true, buffer: `bytes-${n}` }; } });
    await expect(encodeCanvas(fakeCanvas(), "image/jpeg")).resolves.toBe("bytes-1");
    const canvas = fakeCanvas();
    await expect(encodeCanvas(canvas, "image/jpeg")).resolves.toBe("bytes-3");
    expect(workers).toHaveLength(2);
    expect(workers.map((w) => w.posted.length)).toEqual([2, 1]);
    expect(createImageBitmap).toHaveBeenCalledTimes(3);
    expect(createImageBitmap.mock.calls[2]).toEqual([canvas]);
    expect(workers[1].posted[0].message.bitmap).not.toBe(workers[0].posted[1].message.bitmap);
    expect(canvas.toBlob).not.toHaveBeenCalled();
    expect(workers.every((w) => !w.terminate.mock.calls.length)).toBe(true);
    expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/the encode worker failed; trying a worker again/), "lost");
    expect(lastEncode()).toEqual({ count: 2, path: "worker", format: "jpeg" });
  });

  it("encodes on the main thread only after a second failure in a row, and keeps the worker", async () => {
    const { encodeCanvas, lastEncode } = await load();
    let n = 0;
    const workers = stubWorker({ reply: () => { n += 1; return n === 1 ? { ok: true, buffer: "worker-bytes" } : GARBLE; } });
    await encodeCanvas(fakeCanvas(), "image/png");
    const canvas = fakeCanvas();
    await expect(encodeCanvas(canvas, "image/png")).resolves.toBe("main-bytes");
    expect(workers).toHaveLength(1);
    expect(workers[0].posted).toHaveLength(3);
    expect(workers[0].terminate).not.toHaveBeenCalled();
    expect(canvas.toBlob).toHaveBeenCalledTimes(1);
    expect(console.warn.mock.calls.map(([what]) => what)).toEqual([
      "[encodeCanvas] the encode worker failed; trying a worker again:",
      "[encodeCanvas] encoding on the main thread instead:",
    ]);
    expect(lastEncode()).toEqual({ count: 2, path: "main", format: "png" });
  });

  it("encodes on the main thread when there is no snapshot to give a worker", async () => {
    const { encodeCanvas, lastEncode } = await load();
    const workers = stubWorker();
    vi.stubGlobal("createImageBitmap", vi.fn(async () => { throw new Error("no pixels"); }));
    await expect(encodeCanvas(fakeCanvas(), "image/jpeg")).resolves.toBe("main-bytes");
    expect(workers).toHaveLength(0);
    expect(createImageBitmap).toHaveBeenCalledTimes(1);
    expect(lastEncode().path).toBe("main");
  });

  it("encodes on the main thread from then on when the worker cannot start, and ends that worker", async () => {
    const { encodeCanvas, lastEncode } = await load();
    const workers = stubWorker({ startError: "refused" });
    await expect(encodeCanvas(fakeCanvas(), "image/jpeg")).resolves.toBe("main-bytes");
    expect(workers[0].terminate).toHaveBeenCalled();
    await expect(encodeCanvas(fakeCanvas(), "image/jpeg")).resolves.toBe("main-bytes");
    expect(workers).toHaveLength(1);
    expect(lastEncode().path).toBe("main");
  });

  it("encodes on the main thread when a worker cannot even be made, and does not try again", async () => {
    const { encodeCanvas, lastEncode } = await load();
    const made = vi.fn(function () { throw new Error("refused"); });
    vi.stubGlobal("Worker", made);
    await expect(encodeCanvas(fakeCanvas(), "image/jpeg")).resolves.toBe("main-bytes");
    const snapshot = await createImageBitmap.mock.results[0].value;
    expect(snapshot.close).toHaveBeenCalled();
    await expect(encodeCanvas(fakeCanvas(), "image/jpeg")).resolves.toBe("main-bytes");
    expect(made).toHaveBeenCalledTimes(1);
    expect(createImageBitmap).toHaveBeenCalledTimes(1);
    expect(lastEncode()).toEqual({ count: 2, path: "main", format: "jpeg" });
  });

  // A worker that is slow is waiting for the GPU, and an encode on the main thread
  // would read the pixels back from the same GPU there, the window frozen meanwhile
  // (PR #610's saves on CI, 2026-12-13). Ending it would hold the main thread too.
  it("warns when the worker has not answered in time and waits for it still, the late answer being the save's", async () => {
    vi.useFakeTimers();
    try {
      const { encodeCanvas, lastEncode, ENCODE_DEADLINE_MS } = await load();
      const workers = stubWorker({ silent: true });
      const canvas = fakeCanvas();
      let saved = null;
      encodeCanvas(canvas, "image/jpeg").then((bytes) => { saved = bytes; });
      await vi.advanceTimersByTimeAsync(ENCODE_DEADLINE_MS - 1);
      expect(console.warn).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/encode worker has not answered in 15000 ms; still waiting/));
      await vi.advanceTimersByTimeAsync(4 * ENCODE_DEADLINE_MS);
      expect(saved).toBeNull();
      expect(canvas.toBlob).not.toHaveBeenCalled();
      expect(workers[0].terminate).not.toHaveBeenCalled();
      workers[0].answer({ ok: true, buffer: "late-bytes" });
      await vi.advanceTimersByTimeAsync(0);
      expect(saved).toBe("late-bytes");
      expect(lastEncode()).toEqual({ count: 1, path: "worker", format: "jpeg" });
      expect(console.warn).toHaveBeenCalledTimes(1);
      // The worker that answered late takes the next encode.
      encodeCanvas(fakeCanvas(), "image/jpeg");
      await vi.advanceTimersByTimeAsync(0);
      expect(workers).toHaveLength(1);
      expect(workers[0].posted).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("holds no more than ENCODERS workers however many encodes are late, ends none, and serves the rest as they answer", async () => {
    vi.useFakeTimers();
    try {
      const { encodeCanvas, ENCODE_DEADLINE_MS, ENCODERS } = await load();
      const workers = stubWorker({ silent: true });
      const saves = Array.from({ length: 6 }, () => encodeCanvas(fakeCanvas(), "image/png"));
      await vi.advanceTimersByTimeAsync(3 * ENCODE_DEADLINE_MS);
      expect(workers).toHaveLength(ENCODERS);
      expect(console.warn.mock.calls.length).toBeGreaterThanOrEqual(ENCODERS);
      for (let i = 0; i < 6; i++) {
        workers[i % ENCODERS].answer({ ok: true, buffer: `bytes-${i}` });
        await vi.advanceTimersByTimeAsync(0);
      }
      await expect(Promise.all(saves)).resolves.toHaveLength(6);
      expect(workers).toHaveLength(ENCODERS);
      expect(workers.every((w) => !w.terminate.mock.calls.length)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  // createImageBitmap does not wait for the GPU: a snapshot this late means the main thread
  // was held, and an encode there would read back from the GPU besides.
  it("warns when the snapshot has not come in time and waits for it still, then encodes it in a worker", async () => {
    vi.useFakeTimers();
    try {
      const { encodeCanvas, lastEncode, ENCODE_DEADLINE_MS } = await load();
      const workers = stubWorker();
      let deliver;
      const late = { close: vi.fn() };
      vi.stubGlobal("createImageBitmap", vi.fn(() => new Promise((resolve) => { deliver = () => resolve(late); })));
      const canvas = fakeCanvas();
      let saved = null;
      encodeCanvas(canvas, "image/jpeg").then((bytes) => { saved = bytes; });
      await vi.advanceTimersByTimeAsync(ENCODE_DEADLINE_MS - 1);
      expect(console.warn).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/createImageBitmap has not answered in 15000 ms; still waiting/));
      await vi.advanceTimersByTimeAsync(4 * ENCODE_DEADLINE_MS);
      expect(saved).toBeNull();
      expect(canvas.toBlob).not.toHaveBeenCalled();
      expect(workers).toHaveLength(0);
      deliver();
      await vi.advanceTimersByTimeAsync(1);
      expect(saved).toBe("worker-bytes");
      expect(workers[0].posted[0].message.bitmap).toBe(late);
      expect(late.close).not.toHaveBeenCalled();
      expect(lastEncode()).toEqual({ count: 1, path: "worker", format: "jpeg" });
      expect(console.warn).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  // R3's slices: one drawn target, a file of each block of it.
  it("encodes a snapshot of a block of the canvas where it is given one", async () => {
    const { encodeCanvas, lastEncode } = await load();
    const workers = stubWorker();
    const canvas = fakeCanvas();
    const rect = { left: 1, top: 0, width: 2, height: 3 };
    await expect(encodeCanvas(canvas, "image/jpeg", 0.8, rect)).resolves.toBe("worker-bytes");
    expect(createImageBitmap).toHaveBeenCalledWith(canvas, 1, 0, 2, 3);
    expect(workers[0].posted[0].message).toMatchObject({ type: "image/jpeg", quality: 0.8 });
    await encodeCanvas(canvas, "image/png", undefined, rect);
    expect(workers[0].posted[1].message.quality).toBeUndefined();
    await encodeCanvas(canvas, "image/jpeg");
    expect(createImageBitmap.mock.calls[2]).toEqual([canvas]);
    expect(canvas.toBlob).not.toHaveBeenCalled();
    expect(lastEncode()).toEqual({ count: 3, path: "worker", format: "jpeg" });
  });

  // On the main thread the block is copied onto a canvas its size, kept where the drawn
  // one is (in memory or not), which is encoded and let go.
  for (const inMemory of [false, true]) {
    it(`encodes a block on the main thread on a canvas of its own${inMemory ? ", in memory where the canvas is" : ""}`, async () => {
      const { encodeCanvas, lastEncode } = await load();
      vi.stubGlobal("Worker", undefined);
      const drawn = [];
      const block = {
        contexts: [],
        getContext(kind, attrs) {
          this.contexts.push([kind, attrs]);
          return { drawImage: (...args) => drawn.push(args), set imageSmoothingEnabled(on) { drawn.push(["smoothing", on]); } };
        },
        toBlob: vi.fn((callback, type, quality) => callback({ type, quality, arrayBuffer: async () => "block-bytes" })),
      };
      vi.stubGlobal("document", { createElement: vi.fn(() => block) });
      const canvas = fakeCanvas();
      if (inMemory) canvas.getContext = () => ({ getContextAttributes: () => ({ willReadFrequently: true }) });
      await expect(encodeCanvas(canvas, "image/webp", 0.7, { left: 1, top: 1, width: 3, height: 2 })).resolves.toBe("block-bytes");
      expect(canvas.toBlob).not.toHaveBeenCalled();
      expect(block.toBlob).toHaveBeenCalledWith(expect.any(Function), "image/webp", 0.7);
      expect(drawn).toEqual([["smoothing", false], [canvas, 1, 1, 3, 2, 0, 0, 3, 2]]);
      expect(block.contexts[0]).toEqual(["2d", inMemory ? { willReadFrequently: true } : undefined]);
      expect({ width: block.width, height: block.height }).toEqual({ width: 0, height: 0 });
      expect(lastEncode()).toEqual({ count: 1, path: "main", format: "webp" });
    });
  }

  // The test api's renderPreviewAt: an encode that is no save, which the specs that count
  // saves (getLastEncode) must not see.
  it("does not count an encode of the test api's, in the worker or on the main thread", async () => {
    const { encodeCanvas, lastEncode } = await load();
    const workers = stubWorker();
    const canvas = fakeCanvas();
    await encodeCanvas(canvas, "image/jpeg");
    expect(lastEncode()).toEqual({ count: 1, path: "worker", format: "jpeg" });
    await expect(encodeCanvas(canvas, "image/png", undefined, null, { by: TEST_ENCODE })).resolves.toBe("worker-bytes");
    // The kept worker took both (#620: one that answered is used again).
    expect(workers).toHaveLength(1);
    expect(workers[0].posted).toHaveLength(2);
    vi.stubGlobal("Worker", undefined);
    await expect(encodeCanvas(canvas, "image/webp", undefined, null, { by: TEST_ENCODE })).resolves.toBe("main-bytes");
    expect(canvas.toBlob).toHaveBeenCalledTimes(1);
    expect(lastEncode()).toEqual({ count: 1, path: "worker", format: "jpeg" });
    await encodeCanvas(canvas, "image/webp", undefined, null, {});
    expect(lastEncode()).toEqual({ count: 2, path: "main", format: "webp" });
  });

  // #620's retry: a worker that had answered fails, the encode goes to a worker once more,
  // and a second failure in a row to the main thread. Neither way counts what is no save.
  it("does not count an encode it is told not to, through a worker's retry or the main thread after two failures", async () => {
    const { encodeCanvas, lastEncode } = await load();
    let n = 0;
    const replies = { 2: FAIL, 4: GARBLE, 5: GARBLE };
    const workers = stubWorker({ reply: () => { n += 1; return replies[n] ?? { ok: true, buffer: `bytes-${n}` }; } });
    const canvas = fakeCanvas();
    await expect(encodeCanvas(canvas, "image/jpeg")).resolves.toBe("bytes-1");
    // The worker that had answered fails; a new one takes the encode, uncounted.
    await expect(encodeCanvas(canvas, "image/png", undefined, null, { by: TEST_ENCODE })).resolves.toBe("bytes-3");
    expect(workers).toHaveLength(2);
    // Twice in a row its answer cannot be read: the main thread's, uncounted.
    await expect(encodeCanvas(canvas, "image/webp", undefined, null, { by: TEST_ENCODE })).resolves.toBe("main-bytes");
    expect(canvas.toBlob).toHaveBeenCalledTimes(1);
    expect(n).toBe(5);
    expect(lastEncode()).toEqual({ count: 1, path: "worker", format: "jpeg" });
  });

  it("takes the block as its fourth argument still, with the fifth given", async () => {
    const { encodeCanvas, lastEncode } = await load();
    const workers = stubWorker();
    const canvas = fakeCanvas();
    await encodeCanvas(canvas, "image/png", undefined, { left: 1, top: 0, width: 2, height: 3 }, { by: TEST_ENCODE });
    expect(createImageBitmap).toHaveBeenCalledWith(canvas, 1, 0, 2, 3);
    expect(workers[0].posted[0].message.quality).toBeUndefined();
    expect(lastEncode()).toEqual({ count: 0, path: null, format: null });
  });

  for (const missing of ["Worker", "OffscreenCanvas", "createImageBitmap"]) {
    it(`encodes on the main thread where there is no ${missing}`, async () => {
      const { encodeCanvas, lastEncode } = await load();
      const workers = stubWorker();
      const snapshot = createImageBitmap;
      vi.stubGlobal(missing, undefined);
      const canvas = fakeCanvas();
      await expect(encodeCanvas(canvas, "image/webp")).resolves.toBe("main-bytes");
      expect(canvas.toBlob).toHaveBeenCalledWith(expect.any(Function), "image/webp", 0.92);
      expect(workers).toHaveLength(0);
      if (missing !== "createImageBitmap") expect(snapshot).not.toHaveBeenCalled();
      expect(lastEncode().path).toBe("main");
    });
  }

  it("a canvas that is lost, before or while it is read, gives no file", async () => {
    const { encodeCanvas, lastEncode } = await load();
    const { GraphicsLost } = await import("../../../graphicsLoss");
    const workers = stubWorker({ silent: true });
    let isLost = true;
    const canvas = { ...fakeCanvas(), getContext: () => ({ isContextLost: () => isLost }) };
    await expect(encodeCanvas(canvas, "image/png")).rejects.toBeInstanceOf(GraphicsLost);
    expect(workers).toHaveLength(0);

    isLost = false;
    let sentinel;
    vi.stubGlobal("document", {
      createElement: () => {
        sentinel = Object.assign(new EventTarget(), { getContext: () => ({ fillRect() {} }) });
        return sentinel;
      },
    });
    (await import("../../../graphicsLoss")).watchGraphics();
    const encoding = encodeCanvas(canvas, "image/png");
    await vi.waitFor(() => expect(workers[0]?.posted).toHaveLength(1));
    sentinel.dispatchEvent(new Event("contextlost"));
    workers[0].answer({ ok: true, buffer: "blank" });
    await expect(encoding).rejects.toBeInstanceOf(GraphicsLost);
    expect(canvas.toBlob).not.toHaveBeenCalled(); // nor on the main thread
    expect(lastEncode()).toEqual({ count: 0, path: null, format: null });
  });
});
