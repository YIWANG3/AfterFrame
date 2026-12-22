import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestHooks } from "../../../testing/createTestHooks";

// inMemoryCopy keeps whether the worker can start in module state: a fresh
// copy of the module for each test.
async function load() {
  vi.resetModules();
  const { installTestHooks } = await import("../../../testHooks");
  const hooks = createTestHooks(); // what counts the reads
  installTestHooks(hooks);
  return { ...(await import("./inMemoryCopy")), readsInWorker: hooks.workerReads };
}

let copies;

// A Worker that answers each message with `reply(message)` (its id with it), or
// fails to start with `startError`; a `silent` one answers when the test says
// (`answer`).
function stubWorker({ reply = () => ({ ok: true, buffer: new ArrayBuffer(4 * 3 * 4) }), startError = null, silent = false } = {}) {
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

    answer(data) {
      this.onmessage?.({ data: { id: this.posted.at(-1).message.id, ...data } });
    }
  }
  vi.stubGlobal("Worker", FakeWorker);
  return made;
}

beforeEach(() => {
  copies = [];
  vi.stubGlobal("document", {
    createElement: () => {
      const ctx = { drawImage: vi.fn(), putImageData: vi.fn() };
      const canvas = { getContext: vi.fn(() => ctx), ctx };
      copies.push(canvas);
      return canvas;
    },
  });
  vi.stubGlobal("OffscreenCanvas", class {});
  vi.stubGlobal("ImageData", class {
    constructor(data, width, height) { Object.assign(this, { data, width, height }); }
  });
  vi.stubGlobal("createImageBitmap", vi.fn(async (canvas) => ({ snapshotOf: canvas, close: vi.fn() })));
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const source = { width: 4, height: 3 };

describe("inMemoryCopy", () => {
  it("reads a snapshot in a worker and puts its pixels on a canvas in memory, and keeps the worker for the next", async () => {
    const { inMemoryCopy, readsInWorker } = await load();
    const buffer = new ArrayBuffer(4 * 3 * 4);
    const workers = stubWorker({ reply: () => ({ ok: true, buffer }) });
    const copy = await inMemoryCopy(source);
    expect(copy).toBe(copies[0]);
    expect(copy).toMatchObject({ width: 4, height: 3 });
    expect(copy.getContext).toHaveBeenCalledWith("2d", { willReadFrequently: true });
    const [{ message, transfer }] = workers[0].posted;
    expect(message.bitmap.snapshotOf).toBe(source);
    expect(transfer).toEqual([message.bitmap]);
    expect(workers[0].url).toMatch(/readPixelsWorker\.js$/);
    expect(workers[0].options).toEqual({ type: "module" });
    const [image, x, y] = copy.ctx.putImageData.mock.calls[0];
    expect(image).toMatchObject({ width: 4, height: 3 });
    expect(image.data.buffer).toBe(buffer);
    expect([x, y]).toEqual([0, 0]);
    expect(copy.ctx.drawImage).not.toHaveBeenCalled();
    expect(readsInWorker()).toBe(1);
    // The next read goes to the same worker; it is never ended once it has answered.
    await inMemoryCopy(source);
    expect(workers).toHaveLength(1);
    expect(workers[0].posted).toHaveLength(2);
    expect(workers[0].terminate).not.toHaveBeenCalled();
    expect(readsInWorker()).toBe(2);
  });

  it("draws the copy here when the worker fails one read, and gives the next read to the same worker", async () => {
    const { inMemoryCopy, readsInWorker } = await load();
    let fail = true;
    const workers = stubWorker({ reply: () => (fail ? { ok: false, error: "lost" } : { ok: true, buffer: new ArrayBuffer(48) }) });
    const first = await inMemoryCopy(source);
    expect(first.ctx.drawImage).toHaveBeenCalledWith(source, 0, 0);
    expect(readsInWorker()).toBe(0);
    fail = false;
    const second = await inMemoryCopy(source);
    expect(second.ctx.drawImage).not.toHaveBeenCalled();
    expect(workers).toHaveLength(1);
    expect(workers[0].terminate).not.toHaveBeenCalled();
    expect(readsInWorker()).toBe(1);
  });

  it("reads up to READERS copies at once, each in a worker of its own, and the next waits for the first free", async () => {
    const { inMemoryCopy, READERS } = await load();
    const workers = stubWorker({ silent: true });
    const copies = Array.from({ length: READERS + 1 }, () => inMemoryCopy(source));
    await vi.waitFor(() => expect(workers.reduce((n, w) => n + w.posted.length, 0)).toBe(READERS));
    expect(workers).toHaveLength(READERS);
    workers[2].answer({ ok: true, buffer: new ArrayBuffer(48) });
    await vi.waitFor(() => expect(workers[2].posted).toHaveLength(2));
    workers.forEach((w) => w.answer({ ok: true, buffer: new ArrayBuffer(48) }));
    const done = await Promise.all(copies);
    expect(done.every((copy) => !copy.ctx.drawImage.mock.calls.length)).toBe(true);
    expect(workers).toHaveLength(READERS);
    expect(workers.every((w) => !w.terminate.mock.calls.length)).toBe(true);
  });

  it("draws the copies here from then on when the worker cannot start, and ends that worker", async () => {
    const { inMemoryCopy } = await load();
    const workers = stubWorker({ startError: "refused" });
    expect((await inMemoryCopy(source)).ctx.drawImage).toHaveBeenCalled();
    expect((await inMemoryCopy(source)).ctx.drawImage).toHaveBeenCalled();
    expect(workers).toHaveLength(1);
    expect(workers[0].terminate).toHaveBeenCalledTimes(1);
  });

  it("draws the copy here where there is no OffscreenCanvas", async () => {
    const { inMemoryCopy } = await load();
    const workers = stubWorker();
    vi.stubGlobal("OffscreenCanvas", undefined);
    expect((await inMemoryCopy(source)).ctx.drawImage).toHaveBeenCalledWith(source, 0, 0);
    expect(workers).toHaveLength(0);
  });
});
