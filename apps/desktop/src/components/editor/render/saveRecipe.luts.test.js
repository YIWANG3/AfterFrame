// What the main process is told of the LUTs of an edit as it is saved (prepareRecipe): of the
// photo's, and of those of the pictures added to it, what each is graded by. What it makes of
// that is electron/ipc/editAssets.test.js's.

import { expect, it, vi } from "vitest";
import EXAMPLES from "../../../../shared/fixtures/edit-document.json";
import { createGroup, createImageLayer, findNode } from "../../../../shared/editDocument.mjs";
import { prepareRecipe } from "./saveRecipe";

const graded = (id, lut, strength = 1, enabled = true) => createImageLayer({
  id, source: { kind: "asset", sha1: "0".repeat(40), ext: "png" },
  adjustments: [{ id: "lut", kind: "lut", v: 1, enabled, mask: null, strength, lut: { id: lut, name: lut, hash: null, input: "display" } }],
});
function documentOf(...pictures) {
  const doc = structuredClone(EXAMPLES.framed);
  findNode(doc, "photo").node.children.push(...pictures);
  return doc;
}
// The request, of an edit graded by `grade`.
async function asked(doc, options) {
  const bridge = { prepareEditRecipe: vi.fn(async () => ({ doc, reason: null })) };
  await prepareRecipe(bridge, doc, { blobs: null, sources: {}, ...options });
  return bridge.prepareEditRecipe.mock.lastCall[0];
}
const grade = ({ id, strength }) => (strength > 0 ? { hash: async () => `hash of ${id}` } : null);

it("the LUT of a picture is told by its own id, once for all that have it, in a group too", async () => {
  const doc = documentOf(graded("one", "warm"), graded("two", "warm", 0.5), createGroup({ id: "g", children: [graded("three", "cold")] }));
  const step = vi.fn(grade);
  const request = await asked(doc, { lutHash: async () => "hash of the photo's", grade: step });
  expect(request.lutHash).toBe("hash of the photo's");
  expect(request.lutHashes).toEqual({ warm: "hash of warm", cold: "hash of cold" });
  // The photo's own is `lutHash`'s to say.
  expect(step.mock.calls.map(([{ id }]) => id)).not.toContain(findNode(doc, "photo").node.adjustments[0].lut.id);
});

it("nothing is told of one that is not drawn, that nobody knows the hash of, or that can't be read any more", async () => {
  const doc = documentOf(graded("faint", "warm", 0), graded("off", "cold", 1, false));
  expect(await asked(doc, { grade })).not.toHaveProperty("lutHashes");
  const one = documentOf(graded("one", "warm"));
  expect(await asked(one, { grade: () => async (canvas) => canvas })).not.toHaveProperty("lutHashes");
  expect(await asked(one, {})).not.toHaveProperty("lutHashes");
  const gone = { hash: async () => { throw new Error("missing"); } };
  expect(await asked(one, { grade: () => gone })).toEqual({ doc: one, blobs: {}, sources: {} });
});
