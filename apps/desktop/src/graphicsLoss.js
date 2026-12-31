// What was drawn on the page's canvases going away under it. The graphics process ends (a
// display driver that is reset, a GPU that hangs, the app ending one that has stopped:
// electron/stuckGraphics.js) and Chromium starts another, but every canvas is blank from
// then on: those on screen, those kept to draw from, those in memory (willReadFrequently)
// too. Pictures (<img>) are not. Each canvas is told ("contextlost"), can't be drawn on for
// half a second, and is told again ("contextrestored").
//
// One canvas here listens for all of them. Whoever keeps canvases lets go of them
// (onGraphicsBack), whoever shows one draws it again (useGraphicsBack), and a file is not
// written of what was drawn before (graphicsMark, throwIfLost).

import { useSyncExternalStore } from "react";
import { nextTask } from "./utils/nextTask";

// Chromium tries to give the canvases back for about 2 s, and gives up unsaid.
const BACK_WITHIN_MS = 3000;
// The canvases are given back one after the other.
const ALL_BACK_MS = 50;

/** What was to be made of canvases was not: they were blank by then. Nothing was written. */
export class GraphicsLost extends Error {
  constructor() {
    super("The graphics were restarted while this was drawn");
    this.name = "GraphicsLost";
  }
}

let losses = 0;
let back = 0; // those that are over
let waiting = null; // { promise, resolve } while the canvases can't be drawn on
let sentinel = null;
const listeners = new Set();

/** From the app's start (main.jsx): puts up the canvas that listens. Without it, as in a unit
 *  test, nothing is ever lost. */
export function watchGraphics() {
  if (sentinel) return;
  const canvas = document.createElement("canvas");
  canvas.width = 16;
  canvas.height = 16;
  const ctx = canvas.getContext?.("2d");
  if (typeof ctx?.fillRect !== "function") return;
  ctx.fillRect(0, 0, 16, 16); // one that was never drawn on has nothing to lose
  sentinel = canvas;
  canvas.addEventListener("contextlost", () => isLost(canvas), { once: true });
}

// `canvas`, the one that listens, is lost, and all others with it: as its event says, or
// before that, by noticeLoss.
function isLost(canvas) {
  if (waiting || canvas !== sentinel) return; // the event of a loss that was noticed, or is over
  losses += 1;
  waiting = {};
  waiting.promise = new Promise((resolve) => { waiting.resolve = resolve; });
  const over = () => { if (sentinel === canvas) isBack(); }; // once, by whichever comes first
  const timer = setTimeout(over, BACK_WITHIN_MS);
  canvas.addEventListener("contextrestored", () => {
    clearTimeout(timer);
    setTimeout(over, ALL_BACK_MS);
  }, { once: true });
}

// A canvas can be known to be lost some 10 ms before its event comes. A save that was refused
// in between took the canvases to be back at once, was tried again while they were still
// away, and failed.
function noticeLoss() {
  if (!waiting && sentinel?.getContext("2d")?.isContextLost?.()) isLost(sentinel);
}

function isBack() {
  sentinel = null;
  watchGraphics(); // on a canvas of its own: the last one may never have been given back
  back += 1;
  const { resolve } = waiting;
  waiting = null;
  for (const listener of [...listeners]) listener();
  resolve();
}

/** Calls `listener` each time canvases can be drawn on again after all were lost: what is
 *  kept on one is blank. Returns how to stop. */
export function onGraphicsBack(listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** How many times that has been. */
export const graphicsBacks = () => back;

/** The same as a component's key or an effect's dependency: another
 *  number, and what it shows on a canvas has to be drawn again. */
export const useGraphicsBack = () => useSyncExternalStore(onGraphicsBack, graphicsBacks, () => 0);

/** Resolves once canvases can be drawn on: at once where they can. */
export function graphicsBack() {
  noticeLoss();
  return waiting?.promise ?? Promise.resolve();
}

/** Taken before the first thing is drawn, for throwIfLost. */
export function graphicsMark() {
  noticeLoss();
  return waiting ? -1 : losses;
}

/** Throws GraphicsLost where canvases were lost since `mark`: asked once their pixels have
 *  been read, before anything is made of those. */
export async function throwIfLost(mark) {
  await nextTask(); // the event of a loss comes in a task of its own
  noticeLoss();
  if (mark !== losses || waiting) throw new GraphicsLost();
}
