import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// encodeCanvas keeps whether the worker can start in module state: a fresh
// copy of the module for each test.
async function load() {
  vi.resetModules();
  return import("./encodeCanvas");
}

// A canvas whose main-thread encode is visible: toBlob hands back "main".
function fakeCanvas() {
  return {
    width: 4,
    height: 3,
    toBlob: vi.fn((callback, type, quality) => callback({ type, quality, arrayBuffer: async () => "main-bytes" })),
  };
}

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
        if (startError) this.onerror?.({ message: startError, preventDefault() {} });
        else this.answer(reply(message));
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

  it("encodes on the main thread when the snapshot does not come in time, and closes it when it comes late", async () => {
    vi.useFakeTimers();
    try {
      const { encodeCanvas, lastEncode, ENCODE_DEADLINE_MS } = await load();
      const workers = stubWorker();
      let deliver;
      const late = { close: vi.fn() };
      vi.stubGlobal("createImageBitmap", vi.fn(() => new Promise((resolve) => { deliver = () => resolve(late); })));
      const saved = encodeCanvas(fakeCanvas(), "image/jpeg");
      await vi.advanceTimersByTimeAsync(ENCODE_DEADLINE_MS);
      await expect(saved).resolves.toBe("main-bytes");
      expect(console.warn).toHaveBeenCalledWith(expect.any(String), expect.stringMatching(/createImageBitmap did not answer/));
      expect(workers).toHaveLength(0);
      expect(lastEncode().path).toBe("main");
      deliver();
      await vi.advanceTimersByTimeAsync(0);
      expect(late.close).toHaveBeenCalled();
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
});
