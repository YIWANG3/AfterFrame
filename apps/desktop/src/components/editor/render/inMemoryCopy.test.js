import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// inMemoryCopy keeps whether the worker can start in module state: a fresh
// copy of the module for each test.
async function load() {
  vi.resetModules();
  return import("./inMemoryCopy");
}

let copies;

// A Worker that answers each message with `reply(message)`, or fails to start
// with `startError`.
function stubWorker({ reply = () => ({ ok: true, buffer: new ArrayBuffer(4 * 3 * 4) }), startError = null } = {}) {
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
  it("reads a snapshot in a worker and puts its pixels on a canvas in memory", async () => {
    const { inMemoryCopy } = await load();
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
    expect(workers[0].terminate).toHaveBeenCalled();
    const [image, x, y] = copy.ctx.putImageData.mock.calls[0];
    expect(image).toMatchObject({ width: 4, height: 3 });
    expect(image.data.buffer).toBe(buffer);
    expect([x, y]).toEqual([0, 0]);
    expect(copy.ctx.drawImage).not.toHaveBeenCalled();
  });

  it("draws the copy here when the worker fails one read, and tries the worker again next time", async () => {
    const { inMemoryCopy } = await load();
    let fail = true;
    const workers = stubWorker({ reply: () => (fail ? { ok: false, error: "lost" } : { ok: true, buffer: new ArrayBuffer(48) }) });
    const first = await inMemoryCopy(source);
    expect(first.ctx.drawImage).toHaveBeenCalledWith(source, 0, 0);
    fail = false;
    const second = await inMemoryCopy(source);
    expect(second.ctx.drawImage).not.toHaveBeenCalled();
    expect(workers).toHaveLength(2);
  });

  it("draws the copies here from then on when the worker cannot start", async () => {
    const { inMemoryCopy } = await load();
    const workers = stubWorker({ startError: "refused" });
    expect((await inMemoryCopy(source)).ctx.drawImage).toHaveBeenCalled();
    expect((await inMemoryCopy(source)).ctx.drawImage).toHaveBeenCalled();
    expect(workers).toHaveLength(1);
  });

  it("draws the copy here where there is no OffscreenCanvas", async () => {
    const { inMemoryCopy } = await load();
    const workers = stubWorker();
    vi.stubGlobal("OffscreenCanvas", undefined);
    expect((await inMemoryCopy(source)).ctx.drawImage).toHaveBeenCalledWith(source, 0, 0);
    expect(workers).toHaveLength(0);
  });
});
