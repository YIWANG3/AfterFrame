import { describe, expect, it } from "vitest";
import { roundRectPath } from "./roundRect";

function calls(draw, { roundRect = true } = {}) {
  const log = [];
  const note = (name) => (...args) => log.push([name, ...args]);
  draw({ beginPath: note("beginPath"), rect: note("rect"), ...(roundRect ? { roundRect: note("roundRect") } : {}) });
  return log;
}

describe("a rectangle with round corners", () => {
  it("is a path of its own, with corners of the radius", () => {
    expect(calls((ctx) => roundRectPath(ctx, 10, 20, 300, 200, 24))).toEqual([["beginPath"], ["roundRect", 10, 20, 300, 200, 24]]);
  });

  it("has corners of half its shorter side at most", () => {
    expect(calls((ctx) => roundRectPath(ctx, 0, 0, 300, 200, 999))).toEqual([["beginPath"], ["roundRect", 0, 0, 300, 200, 100]]);
    expect(calls((ctx) => roundRectPath(ctx, 0, 0, 40, 200, 999))).toEqual([["beginPath"], ["roundRect", 0, 0, 40, 200, 20]]);
  });

  it("is a plain one without a radius, or where the canvas has no round ones", () => {
    const plain = [["beginPath"], ["rect", 1, 2, 30, 40]];
    expect(calls((ctx) => roundRectPath(ctx, 1, 2, 30, 40, 0))).toEqual(plain);
    expect(calls((ctx) => roundRectPath(ctx, 1, 2, 30, 40, -5))).toEqual(plain);
    expect(calls((ctx) => roundRectPath(ctx, 1, 2, 30, 40, 8), { roundRect: false })).toEqual(plain);
  });
});
