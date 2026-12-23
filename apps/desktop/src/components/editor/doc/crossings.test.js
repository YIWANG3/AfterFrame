import { describe, expect, it } from "vitest";
import { createGroup, createTextLayer, deepFreeze } from "../../../../shared/editDocument.mjs";
import { createCrossings } from "./crossings";
import { photoDoc } from "./photoDoc";

const attached = (id, z = null) => createTextLayer({ id, text: id, fontSize: 40, anchor: { u: 0.5, v: 0.5 }, occlusion: z === null ? null : { mask: "subject", z } });
const placed = (id) => createTextLayer({ id, text: id, fontSize: 0.1, place: { h: { edge: "left", d: 0 }, v: { edge: "top", d: 0 }, of: "parent" } });
const docOf = (onPhoto, onBoard = []) => deepFreeze(photoDoc({ s1: { w: 3, h: 2 }, photo: { children: onPhoto }, artboard: { children: onBoard } }));

const memoryOf = (crossings, id) => [crossings.depthOf(id), crossings.wasDragged(id), crossings.keptOnPhoto(id)];
const NOTHING = [undefined, false, false];

describe("what went from the photo to the artboard and back", () => {
  it.each([
    ["a drag", true, [0.4, true, false], [null, true, false]],
    ["a command", false, [0.4, false, false], [null, false, false]],
  ])("is known by its depth, and by whether it was dragged: %s", (_name, dragged, behind, inFront) => {
    const crossings = createCrossings();
    crossings.note(docOf([attached("a", 0.4), attached("b"), attached("c")]), docOf([attached("c")], [placed("a"), placed("b")]), { dragged });
    expect(["a", "b", "c"].map((id) => memoryOf(crossings, id))).toEqual([behind, inFront, NOTHING]);
    // As a write of the layers has it (createBoardLayers).
    expect([...crossings.fromPhoto]).toEqual(dragged ? [["a", 0.4], ["b", 1]] : []);
  });

  it("is of the last time", () => {
    const crossings = createCrossings();
    const [on, off] = [docOf([attached("a", 0.4)]), docOf([], [placed("a")])];
    crossings.note(on, off, { dragged: true });
    crossings.note(off, docOf([attached("a", 0.7)]), { dragged: false });
    expect(memoryOf(crossings, "a")).toEqual([0.4, true, true]);
    crossings.note(docOf([attached("a", 0.7)]), off, { dragged: false });
    expect(memoryOf(crossings, "a")).toEqual([0.7, false, true]);
    // Dragged back on, it is not kept there by a command any more.
    crossings.note(off, on, { dragged: true });
    expect(memoryOf(crossings, "a")).toEqual([0.7, false, false]);
  });

  it("is of what is in a group, and not of the group", () => {
    const crossings = createCrossings();
    const groupOf = (...children) => createGroup({ id: "g", children: [createGroup({ id: "h", children })] });
    crossings.note(docOf([groupOf(attached("a", 0.4), attached("b"))]), docOf([], [groupOf(placed("a"), placed("b"))]), { dragged: false });
    expect(["a", "b", "g", "h"].map((id) => crossings.depthOf(id))).toEqual([0.4, null, undefined, undefined]);
    // Out of its group, on the side it is on: nothing new.
    crossings.note(docOf([], [groupOf(placed("a"), placed("b"))]), docOf([], [placed("a"), placed("b")]), { dragged: true });
    expect(memoryOf(crossings, "a")).toEqual([0.4, false, false]);
  });

  it("is not of a new one with the id of one that is gone", () => {
    const crossings = createCrossings();
    const [on, off, none] = [docOf([attached("a", 0.4)]), docOf([], [placed("a")]), docOf([])];
    crossings.note(on, off, { dragged: false });
    crossings.note(off, on, { dragged: false });
    crossings.note(on, none, { dragged: false });
    expect(memoryOf(crossings, "a")).toEqual([0.4, false, true]);
    crossings.note(none, off, { dragged: false });
    expect(memoryOf(crossings, "a")).toEqual(NOTHING);
  });

  it("is nothing on another photo", () => {
    const crossings = createCrossings();
    crossings.note(docOf([attached("a", 0.4), attached("b", 0.4)], [placed("c")]), docOf([attached("c")], [placed("a"), placed("b")]), { dragged: false });
    crossings.note(docOf([attached("b", 0.4)]), docOf([], [placed("b")]), { dragged: true });
    crossings.clear();
    expect(["a", "b", "c"].map((id) => memoryOf(crossings, id))).toEqual([NOTHING, NOTHING, NOTHING]);
    expect(crossings.fromPhoto.size).toBe(0);
  });
});
