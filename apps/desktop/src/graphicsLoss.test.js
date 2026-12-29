// All the canvases lost at once: who keeps one is told when they can be drawn on again, and
// what was read of them meanwhile is refused.

import { afterEach, beforeEach, expect, test, vi } from "vitest";

let made; // the canvases, the one that listens for all of them last
let graphics;
beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  made = [];
  vi.stubGlobal("document", {
    createElement() {
      const canvas = Object.assign(new EventTarget(), { isLost: false });
      canvas.getContext = () => ({ fillRect() {}, isContextLost: () => canvas.isLost });
      made.push(canvas);
      return canvas;
    },
  });
  graphics = await import("./graphicsLoss");
  graphics.watchGraphics();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const listening = () => made.at(-1);
const lose = () => listening().dispatchEvent(new Event("contextlost"));
const restore = () => listening().dispatchEvent(new Event("contextrestored"));

test("who keeps canvases is told once they can be drawn on again, each time", () => {
  const told = vi.fn();
  const stop = graphics.onGraphicsBack(told);
  lose();
  vi.advanceTimersByTime(500);
  expect(told).not.toHaveBeenCalled();
  restore();
  vi.advanceTimersByTime(100);
  expect(told).toHaveBeenCalledTimes(1);
  lose(); // of another canvas: the first one is done with
  restore();
  vi.advanceTimersByTime(100);
  expect(told).toHaveBeenCalledTimes(2);
  stop();
  lose();
  vi.advanceTimersByTime(5000);
  expect(told).toHaveBeenCalledTimes(2);
});

test("canvases Chromium never gives back are given up on: told all the same, and once", () => {
  const told = vi.fn();
  graphics.onGraphicsBack(told);
  const first = listening();
  lose();
  vi.advanceTimersByTime(5000);
  expect(told).toHaveBeenCalledTimes(1);
  expect(listening()).not.toBe(first);
  first.dispatchEvent(new Event("contextrestored"));
  vi.advanceTimersByTime(5000);
  expect(told).toHaveBeenCalledTimes(1);
});

test("what was read of canvases lost since the mark is refused, also while they are away", async () => {
  vi.useRealTimers();
  const before = graphics.graphicsMark();
  await expect(graphics.throwIfLost(before)).resolves.toBeUndefined();
  lose();
  await expect(graphics.throwIfLost(before)).rejects.toBeInstanceOf(graphics.GraphicsLost);
  await expect(graphics.throwIfLost(graphics.graphicsMark())).rejects.toBeInstanceOf(graphics.GraphicsLost);
  restore();
  await graphics.graphicsBack();
  await expect(graphics.throwIfLost(before)).rejects.toBeInstanceOf(graphics.GraphicsLost);
  await expect(graphics.throwIfLost(graphics.graphicsMark())).resolves.toBeUndefined();
});

test("a loss the page knows of but has not been told of yet is one", async () => {
  vi.useRealTimers();
  const mark = graphics.graphicsMark();
  listening().isLost = true;
  await expect(graphics.throwIfLost(mark)).rejects.toBeInstanceOf(graphics.GraphicsLost);
});
