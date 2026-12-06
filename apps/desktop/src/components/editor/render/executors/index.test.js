// Which executor draws a plan, and why none does: the reason a document opens read-only
// for (normalizeDoc), from the same function.

import { afterEach, describe, expect, it } from "vitest";
import { ADJUSTMENT_KINDS, normalizeDoc, PROCESS_VERSION } from "../../../../../shared/editDocument.mjs";
import { patchPhoto, photoOf } from "../../doc/commands";
import { createTransition } from "../../doc/transition";
import { planDocument } from "../renderPlan";
import { corpusEnv, layerGroups } from "../testing/saveCorpus";
import { adoptTestDepthEngine, canvas2d, selectExecutor } from "./index";

const need = (adjustments = [], { process = PROCESS_VERSION, masks = [] } = {}) => ({ process, adjustments, masks });

describe("the canvas executor", () => {
  it("draws the LUT (slot 5) and the depth mask, of process 1", () => {
    expect(canvas2d.supports(need())).toBeNull();
    expect(canvas2d.supports(need([{ kind: "lut", v: 1 }], { masks: ["depth"] }))).toBeNull();
    expect(ADJUSTMENT_KINDS.lut.slot).toBe(5);
    expect(canvas2d.supports(need([], { process: PROCESS_VERSION + 1 }))).toBe("newer-process");
    for (const [kind, { slot }] of Object.entries(ADJUSTMENT_KINDS)) {
      if (kind !== "lut") expect(canvas2d.supports(need([{ kind, v: 1 }])), `${kind} (slot ${slot})`).toBe("unimplemented-adjustment");
    }
    expect(canvas2d.supports(need([{ kind: "lut", v: 2 }]))).toBe("newer-adjustment");
    expect(canvas2d.supports(need([], { masks: ["subject"] }))).toBe("unimplemented-mask");
  });

  it("is the one a file and the preview are drawn by", () => {
    expect(selectExecutor(need([{ kind: "lut", v: 1 }]))).toEqual({ executor: canvas2d });
    expect(selectExecutor(need([{ kind: "lut", v: 1 }]), { capabilities: {} })).toEqual({ executor: canvas2d });
  });
});

describe("a plan no executor draws", () => {
  // A LUT on a build without LUTs: the plan of the corpus's LUT document, and that document
  // opened as normalizeDoc opens it.
  const [graded] = layerGroups().lut();
  const transition = createTransition({ s1: graded.s1, blobs: graded.blobs, env: () => corpusEnv(graded.exif) });
  const planOf = (doc) => planDocument(doc, transition.layoutOf(doc), { kind: "export" }, { sources: {} });

  it("says why, as normalizeDoc says it of the document", () => {
    const capabilities = { lut: false };
    const { reason } = selectExecutor(planOf(graded.doc).need, { capabilities });
    expect(reason).toBe("no-executor");
    expect(normalizeDoc(graded.doc, { capabilities }).readOnly).toMatchObject({ reason });
  });

  it("says so of an adjustment this app has not made, and of a newer one", () => {
    const [lut] = photoOf(graded.doc).adjustments;
    for (const adjustment of [{ ...lut, id: "warm", kind: "white-balance" }, { ...lut, v: 2 }]) {
      const doc = patchPhoto(graded.doc, { adjustments: [adjustment] });
      const { reason } = selectExecutor(planOf(doc).need);
      expect(reason).toMatch(/adjustment/);
      expect(normalizeDoc(doc).readOnly).toMatchObject({ reason });
    }
  });

  it("is drawn where what it cannot draw is turned off, which is not drawn", () => {
    const [lut] = photoOf(graded.doc).adjustments;
    const doc = patchPhoto(graded.doc, { adjustments: [lut, { ...lut, id: "warm", kind: "white-balance", enabled: false }] });
    expect(selectExecutor(planOf(doc).need)).toEqual({ executor: canvas2d });
  });
});

describe("the test's depth engine (e2e's loadTestDepth)", () => {
  afterEach(() => adoptTestDepthEngine(false));

  it("lets a build without depth draw the depth it was given, and changes nothing else", () => {
    const depth = need([], { masks: ["depth"] });
    const lut = need([{ kind: "lut", v: 1 }]);
    const without = { depth: false, lut: false };
    expect(selectExecutor(depth, { capabilities: without })).toEqual({ reason: "mask-unavailable" });
    adoptTestDepthEngine();
    expect(selectExecutor(depth, { capabilities: without })).toEqual({ executor: canvas2d });
    expect(selectExecutor(lut, { capabilities: without })).toEqual({ reason: "no-executor" });
    expect(selectExecutor(need([], { masks: ["subject"] }), { capabilities: without })).toEqual({ reason: "unimplemented-mask" });
    expect(without).toEqual({ depth: false, lut: false });
  });
});
