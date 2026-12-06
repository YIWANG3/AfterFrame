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

// A Worker that answers each message with `reply(message)`, or fails to
// start with `startError`.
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
        else this.onmessage?.({ data: reply(message) });
      }, 0);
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
  it("encodes a snapshot of the canvas in a worker, at the editor's quality, and ends the worker", async () => {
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
    expect(workers[0].terminate).toHaveBeenCalled();
    expect(canvas.toBlob).not.toHaveBeenCalled();
    expect(lastEncode()).toEqual({ count: 1, path: "worker", format: "jpeg" });
  });

  it("asks for no quality for a PNG, as toBlob is", async () => {
    const { encodeCanvas, lastEncode } = await load();
    const workers = stubWorker();
    await encodeCanvas(fakeCanvas(), "image/png");
    expect(workers[0].posted[0].message.quality).toBeUndefined();
    expect(lastEncode().format).toBe("png");
  });

  it("encodes on the main thread when the worker fails one encode, and tries the worker again next time", async () => {
    const { encodeCanvas, lastEncode } = await load();
    let fail = true;
    const workers = stubWorker({ reply: () => (fail ? { ok: false, error: "too big" } : { ok: true, buffer: "worker-bytes" }) });
    const canvas = fakeCanvas();
    await expect(encodeCanvas(canvas, "image/jpeg")).resolves.toBe("main-bytes");
    expect(canvas.toBlob).toHaveBeenCalledWith(expect.any(Function), "image/jpeg", 0.92);
    expect(lastEncode().path).toBe("main");
    fail = false;
    await expect(encodeCanvas(fakeCanvas(), "image/jpeg")).resolves.toBe("worker-bytes");
    expect(workers).toHaveLength(2);
    expect(lastEncode()).toEqual({ count: 2, path: "worker", format: "jpeg" });
  });

  it("encodes on the main thread from then on when the worker cannot start", async () => {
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

  // On CI a save twice waited until the test gave up, stuck before it wrote
  // anything (2026-11-30, 12-01). A save must end.
  it("encodes on the main thread when the worker does not answer in time, and tries the worker again next time", async () => {
    vi.useFakeTimers();
    try {
      const { encodeCanvas, lastEncode, ENCODE_DEADLINE_MS } = await load();
      const workers = stubWorker({ silent: true });
      const canvas = fakeCanvas();
      const saved = encodeCanvas(canvas, "image/jpeg");
      await vi.advanceTimersByTimeAsync(ENCODE_DEADLINE_MS - 1);
      expect(canvas.toBlob).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await expect(saved).resolves.toBe("main-bytes");
      expect(workers[0].terminate).toHaveBeenCalled();
      expect(console.warn).toHaveBeenCalledWith(expect.any(String), expect.stringMatching(/encode worker did not answer/));
      expect(lastEncode().path).toBe("main");
      encodeCanvas(fakeCanvas(), "image/jpeg");
      await vi.advanceTimersByTimeAsync(0);
      expect(workers).toHaveLength(2);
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
