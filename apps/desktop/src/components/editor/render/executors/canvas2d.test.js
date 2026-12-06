// The canvas executor (canvas2d.js) drawing a plan in memory: a template's thumbnail is
// read back (toDataURL) on the main thread, and every canvas it is drawn on is kept in
// memory for that (R2's C9). A save's canvases are as they were.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { photoOf } from "../../doc/commands";
import { createTransition } from "../../doc/transition";
import { layerDrawer } from "../drawLayers";
import { planDocument } from "../renderPlan";
import { corpusEnv, layerGroups } from "../testing/saveCorpus";
import { recorder } from "../testing/recordingContext";
import { run } from "./canvas2d";

let r;
beforeEach(() => {
  r = recorder();
  vi.stubGlobal("document", r.document);
});
afterEach(() => vi.unstubAllGlobals());

// A text on the photo in a margin.
const entry = Object.values(layerGroups()).flatMap((make) => make()).find(({ name }) => name === "layers/margin-text");

async function drawn(target, { inMemory } = {}) {
  const transition = createTransition({ s1: entry.s1, blobs: entry.blobs, env: () => corpusEnv(entry.exif) });
  const plan = planDocument(entry.doc, transition.layoutOf(entry.doc), target, { sources: { [photoOf(entry.doc).source.sid]: entry.s1 } });
  const picture = r.picture("photo", entry.s1.w, entry.s1.h);
  await run(plan, { picture, pictures: layerDrawer(new Map()), mockupImage: async () => null, blobs: entry.blobs, inMemory }, { kind: "raster" });
  // A canvas's context is the one it is first asked for: [canvas, its options].
  const first = new Map();
  for (const [canvas, method, , options] of r.log) if (method === "getContext" && !first.has(canvas)) first.set(canvas, options);
  return [...first];
}

describe("a plan drawn in memory", () => {
  it("is drawn on canvases kept in memory, every one", async () => {
    const contexts = await drawn({ kind: "thumbnail" }, { inMemory: true });
    expect(contexts.length).toBeGreaterThan(1);
    expect(contexts.filter(([, options]) => options !== JSON.stringify({ willReadFrequently: true }))).toEqual([]);
  });

  it("is not, where it is not asked to be: a save's are as they were", async () => {
    const contexts = await drawn({ kind: "export" });
    expect(contexts.length).toBeGreaterThan(1);
    expect(contexts.filter(([, options]) => options !== null)).toEqual([]);
  });
});
