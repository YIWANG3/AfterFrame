import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createGroup, createShapeLayer } from "../../../../shared/editDocument.mjs";
import { boardOf, photoOf, setNodeFields, setOcclusion, addAttached } from "./commands";
import { freed, groupNodes, ungroupNodes, whyNotGrouped } from "./groupCommands";
import { resolveArtboard } from "./layout";
import { MAX_GROUP_DEPTH, gathered, groupDepthOf } from "./nodeTree";
import { attachToImage } from "./reparent";
import { FULL, boardTree, camera, cat, contextOf, differences, drawn, drawnOtherwise, nodeOf, opened, photoTree, sound, text } from "./testing/groupedEdit";
import { stubbedDocument } from "./testing/todaysFrame";

beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
afterAll(() => vi.unstubAllGlobals());

const FIVE = (at) => ["a", "b", "c", "d", "e"].map((id, i) => at(text(id), 0.3 + i / 10, 0.3 + i / 10));
const wash = createShapeLayer({ id: "wash", mode: "solid", color: "#000000", gradient: null, edge: "bottom", coverage: 1 });
const cornersOf = (doc, id) => resolveArtboard(doc, FULL).boxes[id].quad;

// `doc` with these attached to the photo.
function onPhoto({ doc, blobs }, ...ids) {
  return { doc: sound(attachToImage(doc, ids, contextOf(doc, blobs))), blobs };
}
const grouped = ({ doc, blobs }, ids, id = "g", more = {}) => sound(groupNodes(doc, ids, contextOf(doc, blobs), { id, ...more }));

describe("groupNodes", () => {
  it("puts them where the lowest of them is, in the order they are drawn", () => {
    const edit = opened({ nodes: FIVE });
    const out = grouped(edit, ["d", "b"]);
    expect(boardTree(out)).toEqual(["a", ["g", ["b", "d"]], "c", "e"]);
    expect({ ...nodeOf(out, "g"), children: null }).toEqual({ ...createGroup({ id: "g" }), children: null });
    expect(nodeOf(out, "g")).toMatchObject({ name: null, visible: true, locked: false, opacity: 100 });
    // They are what they were, and so is all else.
    for (const id of ["a", "b", "c", "d", "e", "photo"]) expect(nodeOf(out, id)).toBe(nodeOf(edit.doc, id));
    expect(drawnOtherwise(drawn(edit.doc, edit.blobs), drawn(out, edit.blobs))).toEqual([]);
  });

  it("one alone, and a group with others, or alone", () => {
    const edit = opened({ nodes: FIVE });
    const one = grouped(edit, ["c"], "g1", { name: "Mine" });
    expect(boardTree(one)).toEqual(["a", "b", ["g1", ["c"]], "d", "e"]);
    expect(nodeOf(one, "g1").name).toBe("Mine");
    const two = grouped({ ...edit, doc: one }, ["g1", "d"], "g2");
    expect(boardTree(two)).toEqual(["a", "b", ["g2", [["g1", ["c"]], "d"]], "e"]);
    expect(boardTree(grouped({ ...edit, doc: two }, ["g2"], "g3"))).toEqual(["a", "b", ["g3", [["g2", [["g1", ["c"]], "d"]]]], "e"]);
    // Of what is in a group, in that group.
    expect(boardTree(grouped({ ...edit, doc: two }, ["g1"], "g3"))).toEqual(["a", "b", ["g2", [["g3", [["g1", ["c"]]]], "d"]], "e"]);
    // A group and what is in it are the group.
    expect(boardTree(grouped({ ...edit, doc: one }, ["c", "g1", "d", "c"], "g2"))).toEqual(["a", "b", ["g2", [["g1", ["c"]], "d"]], "e"]);
  });

  it("of what is in other groups, those go that it leaves empty", () => {
    const edit = opened({ nodes: FIVE });
    const inner = gathered(edit.doc, ["d"], createGroup({ id: "inner" }));
    const doc = sound(gathered(inner, ["inner"], createGroup({ id: "outer" })));
    expect(boardTree(grouped({ ...edit, doc }, ["b", "d"]))).toEqual(["a", ["g", ["b", "d"]], "c", "e"]);
    // And of those it leaves for the photo.
    const attached = onPhoto({ ...edit, doc }, "a");
    const out = grouped(attached, ["a", "d"]);
    expect([photoTree(out), boardTree(out)]).toEqual([[["g", ["a", "d"]]], ["b", "c", "e"]]);
  });

  it("on the photo, each as far behind the subject as it was", () => {
    const edit = onPhoto(opened({ nodes: FIVE }), "a", "b", "c");
    const doc = sound(setOcclusion(setOcclusion(edit.doc, "a", 0.3), "b", 0.6));
    const out = grouped({ ...edit, doc }, ["a", "b"]);
    expect([photoTree(out), boardTree(out)]).toEqual([[["g", ["a", "b"]], "c"], ["d", "e"]]);
    expect(["a", "b"].map((id) => nodeOf(out, id).occlusion.z)).toEqual([0.3, 0.6]);
    expect(photoOf(out).masks).toBe(photoOf(doc).masks);
    expect(drawn(out, edit.blobs)).toEqual(drawn(doc, edit.blobs));
  });

  it("of some on the photo and some on the artboard, on the photo, all where they were and in front of it", () => {
    const edit = onPhoto(opened({ nodes: (at) => [...FIVE(at), at(cat({ rotation: 20 }), 0.6, 0.9), at(camera(), 0.8, 0.9)] }), "b", "d");
    const doc = sound(gathered(edit.doc, ["e", "cat"], createGroup({ id: "own", opacity: 40 })));
    // It was behind the subject once: that is nothing of what is seen now.
    const ctx = { ...contextOf(doc, edit.blobs), crossings: { depthOf: () => 0.4 } };
    const out = sound(groupNodes(doc, ["own", "c", "d", "cam"], ctx, { id: "g" }));
    expect([photoTree(out), boardTree(out)]).toEqual([["b", ["g", ["d", "c", ["own", ["e", "cat"]], "cam"]]], ["a"]]);
    for (const id of ["c", "d", "e", "cat", "cam"]) {
      expect(differences(cornersOf(out, id), cornersOf(doc, id), id)).toEqual([]);
      expect(nodeOf(out, id)).toMatchObject({ anchor: expect.any(Object), occlusion: null });
    }
    expect(nodeOf(out, "own").opacity).toBe(40);
    expect(photoOf(out).masks).toEqual([]);
    expect(drawnOtherwise(drawn(doc, edit.blobs), drawn(out, edit.blobs))).toEqual([]);
  });

  it("nothing where one of them can be in no group, or is there no such thing", () => {
    const { doc: flat, blobs } = opened({ template: "bar-full", nodes: FIVE });
    const doc = sound(addAttached(flat, { layerId: "photo", node: wash }));
    const ctx = contextOf(doc, blobs);
    const cases = [
      [[], "none"], [["nothing"], "none"], [["photo"], "main"], [["artboard"], "main"], [["a", "photo"], "main"], [["a", "frame"], "instance"],
      [["frame/model"], "element"], [["a", "frame/model"], "element"], [["a", "wash"], "wash"], [["frame", "photo", "wash"], "main"],
    ];
    for (const [ids, reason] of cases) {
      expect(whyNotGrouped(doc, ids, ctx), ids.join()).toBe(reason);
      expect(groupNodes(doc, ids, ctx, { id: "g" })).toBe(doc);
    }
    const inCamera = opened({ template: "camera-screen", nodes: FIVE });
    expect(whyNotGrouped(inCamera.doc, ["frame", "a"], contextOf(inCamera.doc, inCamera.blobs))).toBe("camera");
  });

  // On the artboard it stays what it is; attached it would have none to be drawn of.
  it("nothing where a logo that would go onto the photo has no picture", () => {
    const { doc, blobs } = onPhoto(opened({ nodes: (at) => [...FIVE(at), at(camera(), 0.8, 0.9)] }), "a");
    const ctx = contextOf(doc, blobs, { env: { ...FULL, logoImage: () => null } });
    expect([["a", "cam"], ["b", "cam"]].map((ids) => whyNotGrouped(doc, ids, ctx))).toEqual(["noPicture", null]);
    expect(groupNodes(doc, ["a", "cam"], ctx, { id: "g" })).toBe(doc);
    expect(boardTree(sound(groupNodes(doc, ["b", "cam"], ctx, { id: "g" })))).toEqual([["g", ["b", "cam"]], "c", "d", "e"]);
  });

  it(`no more than ${MAX_GROUP_DEPTH} one in another`, () => {
    const edit = opened({ nodes: FIVE });
    let { doc } = edit;
    for (let n = 1; n <= MAX_GROUP_DEPTH; n += 1) doc = grouped({ ...edit, doc }, [n === 1 ? "a" : `g${n - 1}`], `g${n}`);
    expect(groupDepthOf(nodeOf(doc, `g${MAX_GROUP_DEPTH}`))).toBe(MAX_GROUP_DEPTH);
    const ctx = contextOf(doc, edit.blobs);
    // From without, from within, and the deepest of several.
    for (const ids of [[`g${MAX_GROUP_DEPTH}`], ["a"], ["g3"], ["b", `g${MAX_GROUP_DEPTH}`]]) {
      expect(whyNotGrouped(doc, ids, ctx)).toBe("deep");
      expect(groupNodes(doc, ids, ctx, { id: "more" })).toBe(doc);
    }
    expect(whyNotGrouped(doc, ["b", "c"], ctx)).toBe(null);
  });

  it("not by an id that is taken", () => {
    const { doc, blobs } = opened({ template: "bar-full", nodes: FIVE });
    for (const id of ["b", "photo", "frame", "frame/x", undefined]) expect(() => groupNodes(doc, ["a"], contextOf(doc, blobs), { id })).toThrow(RangeError);
  });
});

describe("ungroupNodes", () => {
  const groupOf = (edit, ids, more) => sound(gathered(edit.doc, ids, createGroup({ id: "g", ...more })));

  it("puts what is in it where it was, the very nodes", () => {
    const edit = opened({ nodes: FIVE });
    const doc = groupOf(edit, ["b", "d"]);
    const out = sound(ungroupNodes(doc, ["g", "a"]));
    expect(boardTree(out)).toEqual(["a", "b", "d", "c", "e"]);
    for (const id of ["b", "d"]) expect(nodeOf(out, id)).toBe(nodeOf(doc, id));
    expect(freed(doc, out, ["g", "a"])).toEqual(["b", "d"]);
    // On the photo likewise.
    const attached = onPhoto({ ...edit, doc }, "g", "a");
    const off = sound(ungroupNodes(attached.doc, ["g"]));
    expect([photoTree(off), boardTree(off)]).toEqual([["a", "b", "d"], ["c", "e"]]);
  });

  it("each as seen through as it was with it, a text's background too", () => {
    const edit = opened({
      nodes: (at) => [
        at(text("plain", { opacity: 70, bgOpacity: 90 }), 0.3, 0.3), at(text("solid", { bgMode: "solid", bgColor: "#c8102e", bgOpacity: 80 }), 0.5, 0.5),
        at(text("gradient", { bgMode: "gradient", opacity: 60 }), 0.7, 0.5), at(cat({ opacity: 10 }), 0.3, 0.9), at(text("inner"), 0.7, 0.9),
      ],
    });
    const inner = gathered(edit.doc, ["inner"], createGroup({ id: "h", opacity: 30 }));
    const doc = groupOf({ ...edit, doc: inner }, ["plain", "solid", "gradient", "cat", "h"], { opacity: 50 });
    const out = sound(ungroupNodes(doc, ["g"]));
    expect(drawnOtherwise(drawn(doc, edit.blobs), drawn(out, edit.blobs))).toEqual([]);
    expect(nodeOf(out, "plain")).toMatchObject({ opacity: 35, bgOpacity: 90 }); // a background it has not is as it was
    expect(nodeOf(out, "solid")).toMatchObject({ opacity: 50, bgOpacity: 40 });
    expect(nodeOf(out, "cat")).toMatchObject({ opacity: 5 });
    // A group in it by its own; what is in that is the very node.
    expect(nodeOf(out, "h").opacity).toBe(15);
    expect(nodeOf(out, "inner")).toBe(nodeOf(doc, "inner"));
  });

  it("not between nothing and 1 %, which an agent's document cannot say; nothing is nothing", () => {
    const edit = opened({ nodes: (at) => [at(text("a", { opacity: 50, bgMode: "solid", bgOpacity: 40 }), 0.3, 0.3), at(text("b", { opacity: 0 }), 0.5, 0.5)] });
    const out = ungroupNodes(groupOf(edit, ["a", "b"], { opacity: 1 }), ["g"]);
    expect([nodeOf(out, "a"), nodeOf(out, "b")]).toMatchObject([{ opacity: 1, bgOpacity: 1 }, { opacity: 0 }]);
    const none = ungroupNodes(groupOf(edit, ["a", "b"], { opacity: 0 }), ["g"]);
    expect([nodeOf(none, "a"), nodeOf(none, "b")]).toMatchObject([{ opacity: 0, bgOpacity: 0 }, { opacity: 0 }]);
  });

  it("hidden where it was, and locked only where each of them was", () => {
    const edit = opened({ nodes: FIVE });
    const locked = setNodeFields(edit.doc, "b", { locked: true });
    const doc = groupOf({ ...edit, doc: locked }, ["b", "c"], { visible: false, locked: true });
    const out = sound(ungroupNodes(doc, ["g"]));
    expect(["b", "c"].map((id) => [nodeOf(out, id).visible, nodeOf(out, id).locked])).toEqual([[false, true], [false, false]]);
    expect(drawn(out, edit.blobs)).toEqual(drawn(doc, edit.blobs));
  });

  it("several, one in another too, and those that leaves empty go", () => {
    const edit = opened({ nodes: FIVE });
    const inner = gathered(edit.doc, ["b"], createGroup({ id: "inner", opacity: 50 }));
    const doc = sound(gathered(gathered(inner, ["inner", "c"], createGroup({ id: "outer", opacity: 50 })), ["e"], createGroup({ id: "other" })));
    for (const ids of [["outer", "inner", "other"], ["inner", "other", "outer", "inner"]]) {
      const out = sound(ungroupNodes(doc, ids));
      expect(boardTree(out)).toEqual(["a", "b", "c", "d", "e"]);
      expect(["b", "c"].map((id) => nodeOf(out, id).opacity)).toEqual([25, 50]);
      expect(freed(doc, out, ids)).toEqual(["b", "c", "e"]);
    }
    const outer = ungroupNodes(doc, ["outer"]);
    expect([boardTree(outer), freed(doc, outer, ["outer"])]).toEqual([["a", ["inner", ["b"]], "c", "d", ["other", ["e"]]], ["inner", "c"]]);

    // One with nothing in it, an agent's: undone it is nothing, and so is what had only it.
    const empty = sound(gathered({ ...doc, artboards: [{ ...boardOf(doc), children: [...boardOf(doc).children, createGroup({ id: "none" })] }] }, ["none"], createGroup({ id: "around" })));
    expect(boardTree(ungroupNodes(empty, ["none"]))).toEqual(boardTree(doc));
  });

  it("nothing where none of them is a group", () => {
    const { doc } = opened({ template: "bar-full", nodes: FIVE });
    for (const ids of [[], ["a"], ["photo", "artboard", "frame", "frame/model", "nothing"]]) {
      expect(ungroupNodes(doc, ids)).toBe(doc);
      expect(freed(doc, doc, ids)).toEqual([]);
    }
  });

  it("there and back is the document it was", () => {
    const edit = opened({ nodes: FIVE });
    const out = ungroupNodes(grouped(edit, ["b", "c"]), ["g"]);
    expect(boardOf(out).children).toEqual(boardOf(edit.doc).children);
  });
});
