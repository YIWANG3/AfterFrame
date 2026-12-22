// The worker as it is, its messages posted to it by hand: `self` stands in for its scope.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A 2³ LUT that makes everything one colour ([r, g, b] in 0..1).
const flat = (...rgb) => `LUT_3D_SIZE 2\n${`${rgb.join(" ")}\n`.repeat(8)}`;
const BLUE = flat(0, 0, 1);
const GREEN = flat(0, 1, 0);

let answers;
beforeEach(async () => {
  answers = [];
  vi.stubGlobal("self", { postMessage: (message) => answers.push(message) });
  vi.resetModules();
  await import("./lutWorker");
});
afterEach(() => vi.unstubAllGlobals());

const post = (message) => {
  self.onmessage({ data: { reqId: 1, ...message } });
  return answers.pop();
};
const grey = () => new Uint8ClampedArray([128, 128, 128, 255]).buffer;
const colourBy = (key) => {
  const { ok, error, buffer } = post({ type: "apply", key, buffer: grey(), strength: 1 });
  return ok ? [...new Uint8ClampedArray(buffer)].slice(0, 3) : error;
};

describe("the LUT worker's tables", () => {
  it("are each of one version of a LUT's file: another version is another table, and the first stays its own", () => {
    expect(post({ type: "load", key: "look@1", text: BLUE })).toMatchObject({ ok: true });
    expect(colourBy("look@1")).toEqual([0, 0, 255]);
    expect(colourBy("look@2")).toBe("not_loaded"); // not the old table
    post({ type: "load", key: "look@2", text: GREEN });
    expect(colourBy("look@2")).toEqual([0, 255, 0]);
    expect(colourBy("look@1")).toEqual([0, 0, 255]); // a save begun by it goes on by it
  });

  it("are parsed once: one sent again is there", () => {
    post({ type: "load", key: "look@1", text: BLUE });
    expect(post({ type: "load", key: "look@1", text: "not a LUT" })).toMatchObject({ ok: true });
    expect(colourBy("look@1")).toEqual([0, 0, 255]);
  });

  it("go, the one used longest ago first, and the pixels come back with the answer", () => {
    for (let n = 0; n < 8; n += 1) post({ type: "load", key: `look@${n}`, text: BLUE });
    colourBy("look@0");
    post({ type: "load", key: "look@8", text: BLUE });
    expect(colourBy("look@0")).toEqual([0, 0, 255]);
    expect(post({ type: "apply", key: "look@1", buffer: grey() })).toMatchObject({ ok: false, error: "not_loaded", buffer: expect.any(ArrayBuffer) });
  });

  it("a file that is no LUT is said by its reason, and leaves nothing behind", () => {
    expect(post({ type: "load", key: "look@1", text: "LUT_3D_SIZE 2\n0 0 0\n" })).toMatchObject({ ok: false, error: "row_count" });
    expect(colourBy("look@1")).toBe("not_loaded");
  });
});
