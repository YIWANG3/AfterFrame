// A block of the photo decoded from its file (R4's C5): what the file's head says of how it
// is turned, the box Chromium is asked for in each of the eight EXIF orientations, and the
// file fetched once a photo.

import { afterEach, describe, expect, it, vi } from "vitest";
import { affine } from "../../../../shared/editGeometry.mjs";
import { blockToS1, decodeBlock, decodeBoxOf, fileOf, orientationOf } from "./blockDecode";

// A JPEG's first bytes: SOI, a JFIF APP0, an APP1 "Exif" whose first IFD has `entries`
// ([tag, value] as SHORTs) in the byte order `order`, then the start of the scan.
function jpegHead({ order = "II", entries = [], exif = true } = {}) {
  const little = order === "II";
  const u16 = (v) => (little ? [v & 0xff, v >> 8] : [v >> 8, v & 0xff]);
  const u32 = (v) => (little ? [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, v >>> 24] : [v >>> 24, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff]);
  const tiff = [...order.split("").map((c) => c.charCodeAt(0)), ...u16(42), ...u32(8), ...u16(entries.length)];
  for (const [tag, value] of entries) tiff.push(...u16(tag), ...u16(3), ...u32(1), ...u16(value), 0, 0);
  tiff.push(...u32(0));
  const app1Body = [..."Exif".split("").map((c) => c.charCodeAt(0)), 0, 0, ...tiff];
  const app0 = [0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0];
  const app1 = exif ? [0xff, 0xe1, (app1Body.length + 2) >> 8, (app1Body.length + 2) & 0xff, ...app1Body] : [];
  return Uint8Array.from([0xff, 0xd8, ...app0, ...app1, 0xff, 0xda, 0, 2]);
}

// A PNG's first bytes: the signature, IHDR, then the chunks named.
function pngHead(...types) {
  const chunk = (type, length = 0) => [0, 0, 0, length, ...type.split("").map((c) => c.charCodeAt(0)), ...new Array(length).fill(0), 0, 0, 0, 0];
  return Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...chunk("IHDR", 13), ...types.flatMap((type) => chunk(type, 4))]);
}

describe("orientationOf", () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8])("reads EXIF orientation %i, in either byte order", (o) => {
    expect(orientationOf(jpegHead({ entries: [[0x010f, 7], [0x0112, o]] }))).toBe(o);
    expect(orientationOf(jpegHead({ order: "MM", entries: [[0x0112, o]] }))).toBe(o);
  });

  it("is 1 for a JPEG without EXIF or without the tag, and for a value out of range", () => {
    expect(orientationOf(jpegHead({ exif: false }))).toBe(1);
    expect(orientationOf(jpegHead({ entries: [[0x010f, 7]] }))).toBe(1);
    expect(orientationOf(jpegHead({ entries: [[0x0112, 9]] }))).toBe(1);
  });

  it("is 1 for a PNG without an EXIF chunk, none for one with it, another format or a head cut short", () => {
    expect(orientationOf(pngHead("IDAT"))).toBe(1);
    expect(orientationOf(pngHead("eXIf", "IDAT"))).toBeNull();
    expect(orientationOf(Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]))).toBeNull(); // GIF89a
    expect(orientationOf(jpegHead({ entries: [[0x0112, 6]] }).subarray(0, 24))).toBeNull();
  });
});

describe("decodeBoxOf", () => {
  // As Chromium 150 (Electron 43) crops a file shown upright 640 × 400, measured for each
  // orientation against the same block of the <img> (r4/c5 probe, at 640 × 400 and at
  // 6000 × 4000 with a resize): the box as it is, but for the two turned a quarter, whose
  // box it takes reflected through the middle.
  const S1 = { w: 640, h: 400 };
  const BOX = { x: 60, y: 40, w: 300, h: 200 };
  it.each([
    [1, BOX], [2, BOX], [3, BOX], [4, BOX], [5, BOX], [7, BOX],
    [6, { x: 280, y: 160, w: 300, h: 200 }], [8, { x: 280, y: 160, w: 300, h: 200 }],
  ])("orientation %i", (o, box) => {
    expect(decodeBoxOf(BOX, o, S1)).toEqual(box);
  });

  it("a box in the middle is itself in every orientation", () => {
    const middle = { x: 170, y: 100, w: 300, h: 200 };
    for (let o = 1; o <= 8; o++) expect(decodeBoxOf(middle, o, S1)).toEqual(middle);
  });
});

it("a block's px are where its box is on the photo", () => {
  const m = blockToS1({ box: { x: 64, y: 128, w: 1280, h: 640 }, size: { w: 640, h: 320 } });
  expect(affine.apply(m, [0, 0])).toEqual([64, 128]);
  expect(affine.apply(m, [640, 320])).toEqual([1344, 768]);
});

describe("decodeBlock", () => {
  const photo = (src = "afterframe://photo.jpg") => ({ src, currentSrc: src, naturalWidth: 640, naturalHeight: 400 });
  const BLOCK = { box: { x: 60, y: 40, w: 300, h: 200 }, size: { w: 150, h: 100 } };
  const file = (head) => new Blob([head]);
  const bitmap = (w, h) => ({ width: w, height: h, close: vi.fn() });

  it("asks for the box as Chromium takes it, at the block's size, and hands on its canvas", async () => {
    const fetch = vi.fn(async () => file(jpegHead({ entries: [[0x0112, 6]] })));
    const decode = vi.fn(async (_blob, _box, size) => bitmap(size.w, size.h));
    const toCanvas = vi.fn((b) => ({ canvasOf: b }));
    const made = await decodeBlock(photo(), BLOCK, { fetch, decode, toCanvas });
    expect(decode).toHaveBeenCalledWith(expect.any(Blob), { x: 280, y: 160, w: 300, h: 200 }, { w: 150, h: 100 }, { bake: true });
    expect(made.canvasOf).toMatchObject({ width: 150, height: 100 });
  });

  // Chromium's bitmaprenderer stretches a bitmap of a file turned a quarter: one turned at
  // all is drawn again in the worker first (blockDecodeWorker.js).
  it("has the bitmap of a turned file drawn again, of one upright not", async () => {
    const decode = vi.fn(async (_blob, _box, size) => bitmap(size.w, size.h));
    for (const o of [1, 2, 5, 8]) {
      await decodeBlock(photo(), BLOCK, { fetch: async () => file(jpegHead({ entries: [[0x0112, o]] })), decode, toCanvas: (b) => b });
    }
    expect(decode.mock.calls.map((call) => call[3].bake)).toEqual([false, true, true, true]);
    await decodeBlock(photo(), BLOCK, { fetch: async () => file(pngHead("IDAT")), decode, toCanvas: (b) => b });
    expect(decode.mock.calls[4][3]).toEqual({ bake: false });
  });

  it("fetches the file once a photo, however many blocks", async () => {
    const fetch = vi.fn(async () => file(jpegHead()));
    const decode = async (_blob, _box, size) => bitmap(size.w, size.h);
    const one = photo();
    await Promise.all([decodeBlock(one, BLOCK, { fetch, decode, toCanvas: (b) => b }), decodeBlock(one, BLOCK, { fetch, decode, toCanvas: (b) => b })]);
    await decodeBlock(one, BLOCK, { fetch, decode, toCanvas: (b) => b });
    expect(fetch).toHaveBeenCalledTimes(1);
    await decodeBlock(photo(), BLOCK, { fetch, decode, toCanvas: (b) => b });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("fetches again after a fetch that failed", async () => {
    const one = photo();
    await expect(fileOf(one, { fetch: async () => { throw new Error("gone"); } })).rejects.toThrow("gone");
    await Promise.resolve();
    const { orientation } = await fileOf(one, { fetch: async () => file(jpegHead({ entries: [[0x0112, 3]] })) });
    expect(orientation).toBe(3);
  });

  it("decodes nothing of a file it does not read the orientation of, and refuses a block of another size", async () => {
    const decode = vi.fn(async () => bitmap(150, 100));
    await expect(decodeBlock(photo(), BLOCK, { fetch: async () => file(pngHead("eXIf", "IDAT")), decode })).rejects.toThrow();
    expect(decode).not.toHaveBeenCalled();
    const wrong = bitmap(149, 100);
    await expect(decodeBlock(photo(), BLOCK, { fetch: async () => file(pngHead("IDAT")), decode: async () => wrong })).rejects.toThrow("149");
    expect(wrong.close).toHaveBeenCalled();
  });
});

// The worker every block is decoded in: one, kept, never ended once it has answered (a
// worker that drew on a canvas holds a GPU context, and ending it waits for the GPU).
describe("decodeInWorker", () => {
  // The worker is module state: a fresh copy of the module for each test.
  async function load() {
    vi.resetModules();
    return import("./blockDecode");
  }

  // A Worker that answers only when the test says so (answer / fail).
  function stubWorker() {
    const made = [];
    class FakeWorker {
      constructor(url, options) {
        this.url = String(url);
        this.options = options;
        this.posted = [];
        this.terminate = vi.fn();
        made.push(this);
      }

      postMessage(message) {
        this.posted.push(message);
      }

      answer(message, reply) {
        this.onmessage?.({ data: { id: message.id, ...reply } });
      }

      fail(message) {
        this.onerror?.({ message, preventDefault() {} });
      }

      unreadable() {
        this.onmessageerror?.({});
      }
    }
    vi.stubGlobal("Worker", FakeWorker);
    return made;
  }

  const blob = new Blob([new Uint8Array(4)]);
  const box = { x: 0, y: 0, w: 300, h: 200 };
  const size = { w: 150, h: 100 };
  const bitmap = () => ({ width: 150, height: 100, close: vi.fn() });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("decodes every block in one worker it never ends, each answer to its own block", async () => {
    const made = stubWorker();
    const { decodeInWorker } = await load();
    const first = decodeInWorker(blob, box, size, { bake: true });
    const second = decodeInWorker(blob, box, size);
    expect(made).toHaveLength(1);
    const [worker] = made;
    expect(worker.url).toMatch(/blockDecodeWorker/);
    expect(worker.posted.map(({ id, bake }) => ({ id, bake }))).toEqual([{ id: 1, bake: true }, { id: 2, bake: false }]);
    const a = bitmap();
    const b = bitmap();
    worker.answer(worker.posted[1], { ok: true, bitmap: b });
    worker.answer(worker.posted[0], { ok: true, bitmap: a });
    expect(await first).toBe(a);
    expect(await second).toBe(b);
    const third = decodeInWorker(blob, box, size);
    worker.answer(worker.posted[2], { ok: false, error: "not a JPEG" });
    await expect(third).rejects.toThrow("not a JPEG");
    expect(made).toHaveLength(1);
    expect(worker.terminate).not.toHaveBeenCalled();
  });

  it("gives up a block at its deadline, closes the bitmap that comes after it, and keeps the worker", async () => {
    vi.useFakeTimers();
    const made = stubWorker();
    const { decodeInWorker, DECODE_DEADLINE_MS } = await load();
    const late = decodeInWorker(blob, box, size, { bake: true });
    const refused = expect(late).rejects.toThrow(`${DECODE_DEADLINE_MS} ms`);
    await vi.advanceTimersByTimeAsync(DECODE_DEADLINE_MS);
    await refused;
    const [worker] = made;
    const after = bitmap();
    worker.answer(worker.posted[0], { ok: true, bitmap: after });
    expect(after.close).toHaveBeenCalled();
    expect(worker.terminate).not.toHaveBeenCalled();
    const next = decodeInWorker(blob, box, size);
    const fine = bitmap();
    worker.answer(worker.posted[1], { ok: true, bitmap: fine });
    expect(await next).toBe(fine);
    expect(made).toHaveLength(1);
  });

  it("refuses a block at once while the worker has let one pass its deadline, until it answers again", async () => {
    vi.useFakeTimers();
    const made = stubWorker();
    const { decodeInWorker, DECODE_DEADLINE_MS } = await load();
    const stuck = decodeInWorker(blob, box, size);
    const refused = expect(stuck).rejects.toThrow(`${DECODE_DEADLINE_MS} ms`);
    await vi.advanceTimersByTimeAsync(DECODE_DEADLINE_MS);
    await refused;
    // Not posted to it, and no deadline of its own: refused before any time passes.
    const [worker] = made;
    await expect(decodeInWorker(blob, box, size)).rejects.toThrow("not answering");
    expect(worker.posted).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
    // Any answer, the stuck block's late one too: the next is asked of it again.
    const late = bitmap();
    worker.answer(worker.posted[0], { ok: true, bitmap: late });
    expect(late.close).toHaveBeenCalled();
    const next = decodeInWorker(blob, box, size);
    const fine = bitmap();
    worker.answer(worker.posted[1], { ok: true, bitmap: fine });
    expect(await next).toBe(fine);
    expect(made).toHaveLength(1);
    expect(worker.terminate).not.toHaveBeenCalled();
  });

  it("refuses at once only for a deadline's length: then the next block is posted, and a worker stuck for good refuses again", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const made = stubWorker();
    const { decodeInWorker, DECODE_DEADLINE_MS } = await load();
    const stuck = decodeInWorker(blob, box, size);
    const refused = expect(stuck).rejects.toThrow(`${DECODE_DEADLINE_MS} ms`);
    await vi.advanceTimersByTimeAsync(DECODE_DEADLINE_MS);
    await refused;
    const [worker] = made;
    // A second past the deadline: refused, not posted.
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(decodeInWorker(blob, box, size)).rejects.toThrow("not answering");
    expect(worker.posted).toHaveLength(1);
    // A deadline's length past it: posted, and answered.
    await vi.advanceTimersByTimeAsync(DECODE_DEADLINE_MS);
    const probe = decodeInWorker(blob, box, size);
    expect(worker.posted).toHaveLength(2);
    const fine = bitmap();
    worker.answer(worker.posted[1], { ok: true, bitmap: fine });
    expect(await probe).toBe(fine);
    // Never answering again: the next block posted waits its deadline, and the one after it is
    // refused at once.
    const again = decodeInWorker(blob, box, size);
    const late = expect(again).rejects.toThrow(`${DECODE_DEADLINE_MS} ms`);
    await vi.advanceTimersByTimeAsync(DECODE_DEADLINE_MS);
    await late;
    await expect(decodeInWorker(blob, box, size)).rejects.toThrow("not answering");
    expect(worker.posted).toHaveLength(3);
    expect(made).toHaveLength(1);
    expect(worker.terminate).not.toHaveBeenCalled();
  });

  it("takes a message the worker could not read as an answer: the next block is posted at once", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const made = stubWorker();
    const { decodeInWorker, DECODE_DEADLINE_MS } = await load();
    const stuck = decodeInWorker(blob, box, size);
    const refused = expect(stuck).rejects.toThrow(`${DECODE_DEADLINE_MS} ms`);
    await vi.advanceTimersByTimeAsync(DECODE_DEADLINE_MS);
    await refused;
    const [worker] = made;
    worker.unreadable();
    const next = decodeInWorker(blob, box, size);
    expect(worker.posted).toHaveLength(2);
    const fine = bitmap();
    worker.answer(worker.posted[1], { ok: true, bitmap: fine });
    expect(await next).toBe(fine);
    expect(made).toHaveLength(1);
  });

  it("does not take a worker that sent a message it could not read after a block was posted to be stuck at the block's deadline", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const made = stubWorker();
    const { decodeInWorker, DECODE_DEADLINE_MS } = await load();
    // A second after the block was posted: the block still waits its deadline (which block's
    // answer it was is not known), and the next block, asked for past it, is posted.
    const lost = decodeInWorker(blob, box, size);
    const refused = expect(lost).rejects.toThrow(`${DECODE_DEADLINE_MS} ms`);
    await vi.advanceTimersByTimeAsync(1_000);
    const [worker] = made;
    worker.unreadable();
    await vi.advanceTimersByTimeAsync(DECODE_DEADLINE_MS);
    await refused;
    const next = decodeInWorker(blob, box, size);
    expect(worker.posted).toHaveLength(2);
    const fine = bitmap();
    worker.answer(worker.posted[1], { ok: true, bitmap: fine });
    expect(await next).toBe(fine);
  });

  it("does not take a worker that answered another block after a block was posted to be stuck at the block's deadline", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const made = stubWorker();
    const { decodeInWorker, DECODE_DEADLINE_MS } = await load();
    const unanswered = decodeInWorker(blob, box, size);
    const late = expect(unanswered).rejects.toThrow(`${DECODE_DEADLINE_MS} ms`);
    await vi.advanceTimersByTimeAsync(1_000);
    const answered = decodeInWorker(blob, box, size);
    await vi.advanceTimersByTimeAsync(1_000);
    const [worker] = made;
    const fine = bitmap();
    worker.answer(worker.posted[1], { ok: true, bitmap: fine });
    expect(await answered).toBe(fine);
    await vi.advanceTimersByTimeAsync(DECODE_DEADLINE_MS);
    await late;
    const next = decodeInWorker(blob, box, size);
    expect(worker.posted).toHaveLength(3);
    const again = bitmap();
    worker.answer(worker.posted[2], { ok: true, bitmap: again });
    expect(await next).toBe(again);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("past the refusal posts one block to tell, refuses the others while it waits, and refuses again if it too passes its deadline", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const made = stubWorker();
    const { decodeInWorker, DECODE_DEADLINE_MS } = await load();
    const stuck = decodeInWorker(blob, box, size);
    const refused = expect(stuck).rejects.toThrow(`${DECODE_DEADLINE_MS} ms`);
    await vi.advanceTimersByTimeAsync(DECODE_DEADLINE_MS);
    await refused;
    const [worker] = made;
    await vi.advanceTimersByTimeAsync(DECODE_DEADLINE_MS);
    // The one that tells is posted; the next, a second later, is refused, not posted.
    const probe = decodeInWorker(blob, box, size);
    const missed = expect(probe).rejects.toThrow(`${DECODE_DEADLINE_MS} ms`);
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(decodeInWorker(blob, box, size)).rejects.toThrow("not answering");
    expect(worker.posted).toHaveLength(2);
    // It passes its deadline: a deadline's length refused again, then one more posted.
    await vi.advanceTimersByTimeAsync(DECODE_DEADLINE_MS);
    await missed;
    await expect(decodeInWorker(blob, box, size)).rejects.toThrow("not answering");
    await vi.advanceTimersByTimeAsync(DECODE_DEADLINE_MS);
    const again = decodeInWorker(blob, box, size);
    await expect(decodeInWorker(blob, box, size)).rejects.toThrow("not answering");
    expect(worker.posted).toHaveLength(3);
    // Answered: the worker goes on, the next blocks are posted.
    const fine = bitmap();
    worker.answer(worker.posted[2], { ok: true, bitmap: fine });
    expect(await again).toBe(fine);
    decodeInWorker(blob, box, size).catch(() => {});
    decodeInWorker(blob, box, size).catch(() => {});
    expect(worker.posted).toHaveLength(5);
    await vi.advanceTimersByTimeAsync(DECODE_DEADLINE_MS);
    expect(made).toHaveLength(1);
    expect(worker.terminate).not.toHaveBeenCalled();
  });

  it("ends a worker that did not start, refuses the blocks it had, and makes another for the next", async () => {
    const made = stubWorker();
    const { decodeInWorker } = await load();
    const one = decodeInWorker(blob, box, size);
    const two = decodeInWorker(blob, box, size);
    made[0].fail("could not load the module");
    await expect(one).rejects.toThrow("could not load the module");
    await expect(two).rejects.toThrow("could not load the module");
    expect(made[0].terminate).toHaveBeenCalledTimes(1);
    const three = decodeInWorker(blob, box, size);
    expect(made).toHaveLength(2);
    const fine = bitmap();
    made[1].answer(made[1].posted[0], { ok: true, bitmap: fine });
    expect(await three).toBe(fine);
    // An error after it has answered: the worker goes on.
    made[1].fail("an error in a block");
    expect(made[1].terminate).not.toHaveBeenCalled();
    const four = decodeInWorker(blob, box, size);
    expect(made).toHaveLength(2);
    const again = bitmap();
    made[1].answer(made[1].posted[1], { ok: true, bitmap: again });
    expect(await four).toBe(again);
  });
});
