// The pool with its workers as they are (lutWorker.js, a copy of it each), on LUT files that
// are replaced: which table each row of a picture is graded by.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The LUT files: id → { text, revision, hash }, read as the main process reads them.
const disk = new Map();
const readLut = vi.fn(async (id) => disk.get(id) ?? { error: "missing" });
vi.mock("../../../../src/api", () => ({ default: { readLut: (id) => readLut(id) } }));

// A 2³ LUT that makes everything one colour, and what a row graded by it is called.
const flat = (...rgb) => `LUT_3D_SIZE 2\n${`${rgb.join(" ")}\n`.repeat(8)}`;
const TABLES = { blue: flat(0, 0, 1), green: flat(0, 1, 0), red: flat(1, 0, 0) };
const NAMES = { "0,0,255": "blue", "0,255,0": "green", "255,0,0": "red", "128,128,128": "ungraded" };
const put = (id, table, revision) => disk.set(id, { text: TABLES[table], revision, hash: `sha1 of ${table}` });

// A worker with a module of its own. `self` is one for all of them here, so whatever they do
// is done one after another, each with its own scope there.
let queue;
class RealWorker {
  constructor() {
    this.scope = { postMessage: (data) => queueMicrotask(() => this.onmessage({ data })) };
    this.next(() => {
      vi.resetModules();
      return import("./lutWorker");
    });
  }

  next(step) {
    queue = queue.then(() => {
      globalThis.self = this.scope;
      return step();
    });
  }

  postMessage(data) {
    this.next(() => this.scope.onmessage({ data }));
  }

  terminate() {}
}

// Canvases one pixel wide, drawn grey.
function canvasStub() {
  const canvas = { width: 0, height: 0, rows: null };
  canvas.getContext = () => ({
    drawImage: () => { canvas.rows = Array.from({ length: canvas.height }, () => [128, 128, 128, 255]); },
    getImageData: (x, y, width, height) => ({ data: new Uint8ClampedArray(canvas.rows.slice(y, y + height).flat()) }),
    putImageData: ({ data }, x, y) => {
      for (let i = 0; i < data.length / 4; i += 1) canvas.rows[y + i] = [...data.slice(i * 4, i * 4 + 4)];
    },
  });
  return canvas;
}
const rowsOf = (canvas) => canvas.rows.map((rgba) => NAMES[rgba.slice(0, 3)]).join(" ");

let pool;
const save = async (id, revision) => rowsOf(await pool.gradeCanvas({ width: 1, height: 4 }, id, 1, { parallel: 4, save: true, revision }));
const preview = async (id, revision) => rowsOf(await pool.gradeCanvas({ width: 1, height: 4 }, id, 1, { revision }));
const thumb = async (id, revision) => NAMES[[...await pool.gradePixels(id, new Uint8ClampedArray([128, 128, 128, 255]), 1, { revision })].slice(0, 3)];
// More LUTs than the pool keeps the text of and a worker the table of.
async function passBy(count = 9) {
  for (let n = 0; n < count; n += 1) {
    put(`other-${n}`, "red", "v1");
    expect(await save(`other-${n}`, "v1")).toBe("red red red red");
  }
}

beforeEach(async () => {
  disk.clear();
  readLut.mockClear();
  queue = Promise.resolve();
  vi.stubGlobal("self", {});
  vi.stubGlobal("Worker", RealWorker);
  vi.stubGlobal("navigator", { hardwareConcurrency: 8 });
  vi.stubGlobal("ImageData", class {
    constructor(data, width, height) { Object.assign(this, { data, width, height }); }
  });
  vi.stubGlobal("document", { createElement: canvasStub });
  vi.resetModules();
  pool = await import("./lutPool");
});
afterEach(() => vi.unstubAllGlobals());

describe("a LUT's file replaced in place", () => {
  it("is what everything is graded by from then on, whichever workers had the old one", async () => {
    put("look", "blue", "v1");
    expect(await preview("look", "v1")).toBe("blue blue blue blue"); // by the first worker only
    put("look", "green", "v2");
    expect(await save("look", "v2")).toBe("green green green green");
    expect(await preview("look", "v2")).toBe("green green green green");
    expect(await thumb("look", "v2")).toBe("green");
    // And again, now that they all have one.
    put("look", "red", "v3");
    expect(await save("look", "v3")).toBe("red red red red");
    expect(await thumb("look", "v3")).toBe("red");
  });

  it("before the library knows: a save is by one of the two from its first row to its last, and the library is told", async () => {
    const told = vi.fn();
    pool.onLutReplaced(told);
    put("look", "blue", "v1");
    await preview("look", "v1");
    await passBy(6); // its text is let go of; the first worker still has its table
    put("look", "green", "v2");
    readLut.mockClear();
    expect(await save("look", "v1")).toBe("green green green green");
    expect(told).toHaveBeenCalledTimes(1);
    expect(told).toHaveBeenCalledWith("look");
    // The version it read is there for whoever asks for it next.
    expect(await save("look", "v2")).toBe("green green green green");
    expect(readLut).toHaveBeenCalledTimes(1);
  });

  it("before the library knows, says which of the two a save is by: for the file's recipe", async () => {
    const saved = async () => [await pool.hashOfGrade("look", "v1"), await save("look", "v1")];
    put("look", "blue", "v1");
    await preview("look", "v1");
    put("look", "green", "v2");
    expect(await saved()).toEqual(["sha1 of blue", "blue blue blue blue"]); // its text is still here
    await passBy(6);
    expect(await saved()).toEqual(["sha1 of green", "green green green green"]);
  });

  it("while a save is graded by the one before: it goes on by that one, in a worker that let its table go too", async () => {
    put("look", "blue", "v1");
    await save("look", "v1");
    await passBy(); // no worker has its table now, though each was sent it
    let goOn;
    queue = queue.then(() => new Promise((resolve) => { goOn = resolve; }));
    const saved = save("look", "v1");
    await vi.waitFor(() => expect(readLut).toHaveBeenLastCalledWith("look"));
    // Its rows wait for the workers. Meanwhile others are read, so its text is let go of too.
    const more = [0, 1, 2, 3, 4, 5, 6].map((n) => `more-${n}`);
    more.forEach((id) => put(id, "red", "v1"));
    const thumbs = more.map((id) => thumb(id, "v1"));
    await vi.waitFor(() => expect(readLut).toHaveBeenLastCalledWith("more-6"));
    put("look", "green", "v2");
    goOn();
    expect(await saved).toBe("blue blue blue blue");
    expect(await Promise.all(thumbs)).toEqual(Array(7).fill("red"));
  });

  it("where the workers don't start, on the main thread too", async () => {
    vi.stubGlobal("Worker", undefined);
    put("look", "blue", "v1");
    expect(await preview("look", "v1")).toBe("blue blue blue blue");
    put("look", "green", "v2");
    expect(await save("look", "v2")).toBe("green green green green");
    expect(await thumb("look", "v2")).toBe("green");
  });
});

describe("what is read of a LUT's file", () => {
  it("nothing where the worker has the table: another strength, picture or LUT and back", async () => {
    put("look", "blue", "v1");
    await preview("look", "v1");
    await passBy(6);
    readLut.mockClear();
    expect(await preview("look", "v1")).toBe("blue blue blue blue");
    expect(readLut).not.toHaveBeenCalled();
  });

  it("once for a save, however many workers", async () => {
    put("look", "blue", "v1");
    expect(await save("look", "v1")).toBe("blue blue blue blue");
    expect(readLut).toHaveBeenCalledTimes(1);
  });

  it("again after it was deleted: one of its name is not the old one, and none is none", async () => {
    put("look", "blue", "v1");
    await save("look", "v1");
    disk.delete("look");
    pool.forgetLut("look");
    await expect(save("look", "v1")).rejects.toMatchObject({ code: "missing" });
    await expect(preview("look", "v1")).rejects.toMatchObject({ code: "missing" });
    put("look", "green", "v2");
    expect(await save("look", "v2")).toBe("green green green green");
  });

  it("without a revision asked for, as it is then", async () => {
    const told = vi.fn();
    pool.onLutReplaced(told);
    put("look", "blue", "v1");
    expect(await save("look", null)).toBe("blue blue blue blue");
    put("look", "green", "v2");
    expect(await save("look", null)).toBe("green green green green");
    expect(told).not.toHaveBeenCalled();
  });
});
