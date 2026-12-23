import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createGroup, createShapeLayer } from "../../../../shared/editDocument.mjs";
import { addAttached, boardOf, photoOf, setNodeFields, setOcclusion } from "./commands";
import { createCrossings } from "./crossings";
import { moveSiblings } from "./layerCommands";
import { MAX_GROUP_DEPTH, childrenOf, gathered, withChildren } from "./nodeTree";
import { attachToImage, detachFromImage, reparent, whyNotAcross } from "./reparent";
import { FULL, boardTree, camera, cat, contextOf, differences, drawn, drawnOtherwise, nodeOf, opened, photoTree, sound, text } from "./testing/groupedEdit";
import { stubbedDocument } from "./testing/todaysFrame";

beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
afterAll(() => vi.unstubAllGlobals());

const FIVE = (at) => ["a", "b", "c", "d", "e"].map((id, i) => at(text(id), 0.3 + i / 10, 0.3 + i / 10));
const wash = createShapeLayer({ id: "wash", mode: "solid", color: "#000000", gradient: null, edge: "bottom", coverage: 1 });
const groupOf = (doc, ids, id, more) => sound(gathered(doc, ids, createGroup({ id, ...more })));

// Both sides: on the photo `a` and a group `g` of `b`; on the artboard `c`, a group `h` of
// `d` and `e`, and the cat, turned.
function bothSides() {
  const { doc: flat, blobs } = opened({ nodes: (at) => [...FIVE(at), at(cat({ rotation: 20 }), 0.6, 0.9)] });
  const doc = sound(attachToImage(flat, ["a", "b"], contextOf(flat, blobs)));
  return { doc: groupOf(groupOf(doc, ["b"], "g"), ["d", "e"], "h"), blobs };
}
const treesOf = (doc) => [photoTree(doc), boardTree(doc)];

describe("attachToImage and detachFromImage", () => {
  it("take them to the other side, where they are seen and looking as they do", () => {
    const { doc, blobs } = bothSides();
    const ctx = contextOf(doc, blobs);
    const on = sound(attachToImage(doc, ["cat", "h"], ctx));
    // Over all that is on the photo, in the order they are drawn.
    expect(treesOf(on)).toEqual([["a", ["g", ["b"]], ["h", ["d", "e"]], "cat"], ["c"]]);
    for (const id of ["d", "e", "cat"]) expect(nodeOf(on, id)).toMatchObject({ anchor: expect.any(Object), occlusion: null });
    expect(drawnOtherwise(drawn(doc, blobs), drawn(on, blobs))).toEqual([]);

    const off = sound(detachFromImage(doc, ["g", "a"], ctx));
    // Under the lowest of the user's own on the artboard.
    expect(treesOf(off)).toEqual([[], ["a", ["g", ["b"]], "c", ["h", ["d", "e"]], "cat"]]);
    expect(drawnOtherwise(drawn(doc, blobs), drawn(off, blobs))).toEqual([]);
    // And back, to the last digits.
    const back = sound(attachToImage(off, ["a", "g"], contextOf(off, blobs)));
    for (const id of ["a", "b"]) expect(differences(nodeOf(doc, id).anchor, nodeOf(back, id).anchor)).toEqual([]);
    expect(treesOf(back)).toEqual(treesOf(doc));
  });

  it("out of a group, and one that leaves empty goes; an empty one that was there stays", () => {
    const { doc: full, blobs } = bothSides();
    const doc = sound(withChildren(full, "artboard", [...boardOf(full).children, createGroup({ id: "empty" })]));
    expect(treesOf(sound(attachToImage(doc, ["d"], contextOf(doc, blobs))))).toEqual([["a", ["g", ["b"]], "d"], ["c", ["h", ["e"]], "cat", ["empty", []]]]);
    expect(treesOf(sound(detachFromImage(doc, ["b"], contextOf(doc, blobs))))).toEqual([["a"], ["b", "c", ["h", ["d", "e"]], "cat", ["empty", []]]]);
  });

  it("take what is on the other side and leave what is there already", () => {
    const { doc, blobs } = bothSides();
    const out = sound(attachToImage(doc, ["cat", "a", "b"], contextOf(doc, blobs)));
    expect(treesOf(out)).toEqual([["a", ["g", ["b"]], "cat"], ["c", ["h", ["d", "e"]]]]);
    for (const id of ["a", "g"]) expect(nodeOf(out, id)).toBe(nodeOf(doc, id));
  });

  it("attached again it is as far behind the subject as when it left", () => {
    const { doc: front, blobs } = bothSides();
    const doc = sound(setOcclusion(setOcclusion(front, "a", 0.3), "b", 0.6));
    const crossings = createCrossings();
    const off = sound(detachFromImage(doc, ["a", "g"], contextOf(doc, blobs, { crossings })));
    expect(photoOf(off).masks).toEqual([]);
    crossings.note(doc, off, { dragged: false });
    const on = sound(attachToImage(off, ["a", "g", "c"], contextOf(off, blobs, { crossings })));
    expect(["a", "b", "c"].map((id) => nodeOf(on, id).occlusion?.z ?? null)).toEqual([0.3, 0.6, null]);
    expect(photoOf(on).masks).toEqual(photoOf(doc).masks);
  });

  it("say why not, and are the document itself then", () => {
    const { doc: flat, blobs } = opened({ template: "bar-full", nodes: FIVE });
    const onIt = attachToImage(flat, ["a"], contextOf(flat, blobs));
    const doc = sound(addAttached(onIt, { layerId: "photo", node: wash }));
    const ctx = contextOf(doc, blobs);
    // [ids, why not onto the photo, why not off it]
    const cases = [
      [[], "none", "none"], [["nothing"], "none", "none"], [["photo"], "none", "none"], [["artboard"], "none", "none"], [["b", "photo"], "none", "none"],
      [["a"], "there", null], [["b"], null, "there"], [["a", "b"], null, null], [["wash"], "wash", "wash"], [["wash", "a", "b"], "wash", "wash"],
      [["frame"], "instance", "instance"], [["b", "frame"], "instance", "instance"], [["frame/model", "b"], "element", "element"],
    ];
    for (const [ids, on, off] of cases) {
      expect([whyNotAcross(doc, ids, "photo", ctx), whyNotAcross(doc, ids, "board", ctx)], ids.join()).toEqual([on, off]);
      expect([attachToImage(doc, ids, ctx) === doc, detachFromImage(doc, ids, ctx) === doc]).toEqual([on !== null, off !== null]);
    }
    const inCamera = opened({ template: "camera-screen", nodes: FIVE });
    expect(whyNotAcross(inCamera.doc, ["frame"], "photo", contextOf(inCamera.doc, inCamera.blobs))).toBe("camera");
  });

  it("not a logo that has no picture", () => {
    const { doc, blobs } = opened({ nodes: (at) => [at(camera(), 0.5, 0.5), at(text("a"), 0.3, 0.3)] });
    const ctx = contextOf(doc, blobs, { env: { ...FULL, logoImage: () => null } });
    expect(whyNotAcross(doc, ["a", "cam"], "photo", ctx)).toBe("noPicture");
    expect(attachToImage(doc, ["a", "cam"], ctx)).toBe(doc);
  });
});

describe("reparent", () => {
  it.each([
    ["into a group on its side, at the bottom", ["c"], { parentId: "h", above: null }, [["a", ["g", ["b"]]], [["h", ["c", "d", "e"]], "cat"]]],
    ["over one that is there", ["cat"], { parentId: "h", above: "d" }, [["a", ["g", ["b"]]], ["c", ["h", ["d", "cat", "e"]]]]],
    ["out of a group", ["d"], { parentId: "artboard", above: "h" }, [["a", ["g", ["b"]]], ["c", ["h", ["e"]], "d", "cat"]]],
    ["out of a group, right over the photo", ["e"], { parentId: "artboard", above: null }, [["a", ["g", ["b"]]], ["e", "c", ["h", ["d"]], "cat"]]],
    ["over the photo is that too", ["e"], { parentId: "artboard", above: "photo" }, [["a", ["g", ["b"]]], ["e", "c", ["h", ["d"]], "cat"]]],
    ["all that a group has", ["d", "e"], { parentId: "artboard", above: "h" }, [["a", ["g", ["b"]]], ["c", "d", "e", "cat"]]],
    ["a group into a group", ["h", "cat"], { parentId: "g", above: "b" }, [["a", ["g", ["b", ["h", ["d", "e"]], "cat"]]], ["c"]]],
    ["onto the photo, under what is on it", ["cat", "d"], { parentId: "photo", above: null }, [["d", "cat", "a", ["g", ["b"]]], ["c", ["h", ["e"]]]]],
    ["onto the photo, between", ["c"], { parentId: "photo", above: "a" }, [["a", "c", ["g", ["b"]]], [["h", ["d", "e"]], "cat"]]],
    ["off the photo, into a group", ["a"], { parentId: "h", above: "e" }, [[["g", ["b"]]], ["c", ["h", ["d", "e", "a"]], "cat"]]],
    ["off the photo, what leaves its group empty", ["b"], { parentId: "artboard", above: "c" }, [["a"], ["c", "b", ["h", ["d", "e"]], "cat"]]],
    ["from both sides and several parents", ["cat", "b", "d", "a"], { parentId: "h", above: "e" }, [[], ["c", ["h", ["e", "a", "b", "d", "cat"]]]]],
    // `d` moves itself: over the next under it that does not.
    ["over one that moves too", ["c", "d", "cat"], { parentId: "h", above: "d" }, [["a", ["g", ["b"]]], [["h", ["c", "d", "cat", "e"]]]]],
    ["a group and one in it is the group", ["d", "h"], { parentId: "photo", above: "g" }, [["a", ["g", ["b"]], ["h", ["d", "e"]]], ["c", "cat"]]],
  ])("%s", (_name, ids, to, trees) => {
    const { doc, blobs } = bothSides();
    const out = sound(reparent(doc, ids, to, contextOf(doc, blobs)));
    expect(treesOf(out)).toEqual(trees);
    // Where it is and how it looks is what it was; no opacity is in the way here.
    expect(drawnOtherwise(drawn(doc, blobs), drawn(out, blobs))).toEqual([]);
    // What stays on its side is the node it was.
    const parentOnPhoto = ["photo", "g"].includes(to.parentId);
    for (const id of ids) if (["a", "b", "g"].includes(id) === parentOnPhoto) expect(nodeOf(out, id)).toBe(nodeOf(doc, id));
  });

  it("among its own is moveSiblings, and there already nothing", () => {
    const { doc, blobs } = bothSides();
    const ctx = contextOf(doc, blobs);
    const moved = reparent(doc, ["c"], { parentId: "artboard", above: "cat" }, ctx);
    expect(moved).toEqual(moveSiblings(doc, ["c"], { parentId: "artboard", above: "cat" }));
    expect(boardTree(moved)).toEqual([["h", ["d", "e"]], "cat", "c"]);
    for (const [ids, to] of [[["d"], { parentId: "h", above: null }], [["cat"], { parentId: "artboard", above: "h" }], [["e"], { parentId: "h", above: "e" }], [["c"], { parentId: "artboard", above: "photo" }]]) {
      expect(reparent(doc, ids, to, ctx)).toBe(doc);
    }
  });

  it("behind the subject where it was: what stays on the photo, and what comes back to it", () => {
    const { doc: front, blobs } = bothSides();
    const doc = sound(setOcclusion(front, "b", 0.6));
    // The only one behind it, on its way from a group to the photo, keeps the mask as it is.
    const out = sound(reparent(doc, ["b"], { parentId: "photo", above: null }, contextOf(doc, blobs)));
    expect([photoTree(out), nodeOf(out, "b").occlusion.z]).toEqual([["b", "a"], 0.6]);
    expect(photoOf(out).masks).toBe(photoOf(doc).masks);
    const crossings = { depthOf: (id) => (id === "d" ? 0.4 : undefined) };
    const back = sound(reparent(doc, ["h"], { parentId: "g", above: null }, contextOf(doc, blobs, { crossings })));
    expect(["d", "e"].map((id) => nodeOf(back, id).occlusion?.z ?? null)).toEqual([0.4, null]);
  });

  it("a group's opacity is the group's, and what goes into it or out has its own", () => {
    const { doc: opaque, blobs } = bothSides();
    const doc = sound(setNodeFields(opaque, "h", { opacity: 50 }));
    const ctx = contextOf(doc, blobs);
    expect(nodeOf(reparent(doc, ["d"], { parentId: "artboard", above: null }, ctx), "d").opacity).toBe(100);
    expect(nodeOf(reparent(doc, ["c"], { parentId: "h", above: null }, ctx), "c").opacity).toBe(100);
  });

  it("not into what holds nothing, itself, or what cannot hold it", () => {
    const { doc: flat, blobs } = opened({ template: "bar-full", nodes: FIVE });
    const onIt = addAttached(attachToImage(flat, ["a"], contextOf(flat, blobs)), { layerId: "photo", node: wash });
    const doc = groupOf(groupOf(groupOf(onIt, ["b"], "inner"), ["inner", "c"], "outer"), ["a"], "g");
    const ctx = contextOf(doc, blobs);
    const cases = [
      [["d"], { parentId: "nothing" }], [["d"], { parentId: "e" }], [["d"], { parentId: "frame" }], [["d"], { parentId: "frame/model" }],
      [["d"], { parentId: "outer", above: "nothing" }], [["d"], { parentId: "outer", above: "b" }], [["d"], { parentId: "outer", above: "photo" }], [["d"], { parentId: "photo", above: "e" }],
      [["outer"], { parentId: "outer" }], [["outer"], { parentId: "inner" }],
      [["photo"], { parentId: "outer" }], [["artboard"], { parentId: "outer" }], [["nothing"], { parentId: "outer" }], [[], { parentId: "outer" }],
      [["frame"], { parentId: "outer" }], [["frame"], { parentId: "photo" }], [["frame/model"], { parentId: "outer" }],
      [["wash"], { parentId: "g" }], [["wash"], { parentId: "artboard" }],
      // One of them is enough.
      [["d", "wash"], { parentId: "g" }], [["d", "frame"], { parentId: "outer" }], [["d", "photo"], { parentId: "outer" }],
      [["photo"], { parentId: "artboard", above: "e" }], [["photo", "b"], { parentId: "artboard", above: "e" }],
    ];
    for (const [ids, to] of cases) expect(reparent(doc, ids, to, ctx), JSON.stringify([ids, to])).toBe(doc);
  });

  it("a wash that an agent put in a group can leave it", () => {
    const { doc: flat, blobs } = opened({ nodes: FIVE });
    const onIt = addAttached(attachToImage(flat, ["a"], contextOf(flat, blobs)), { layerId: "photo", node: wash });
    const doc = groupOf(onIt, ["wash", "a"], "g");
    expect(photoTree(sound(reparent(doc, ["wash"], { parentId: "photo", above: null }, contextOf(doc, blobs))))).toEqual(["wash", ["g", ["a"]]]);
  });

  it("a template's instance goes with others that come to the artboard, the artboard being its size too", () => {
    const { doc: flat, blobs } = opened({ template: "camera-screen", nodes: FIVE });
    expect(boardOf(flat).size.target).toBe("frame");
    const doc = groupOf(flat, ["b", "c"], "g");
    const out = sound(reparent(doc, ["frame", "b"], { parentId: "artboard", above: "d" }, contextOf(doc, blobs)));
    expect(boardTree(out)).toEqual(["a", ["g", ["c"]], "d", "frame", "b", "e"]);
    expect(nodeOf(out, "frame")).toBe(nodeOf(doc, "frame"));
  });

  it(`no group so that there would be more than ${MAX_GROUP_DEPTH} one in another`, () => {
    const { doc: flat, blobs } = opened({ nodes: FIVE });
    let doc = groupOf(flat, ["a"], "g1");
    for (let n = 2; n < MAX_GROUP_DEPTH; n += 1) doc = groupOf(doc, [`g${n - 1}`], `g${n}`);
    doc = groupOf(groupOf(groupOf(doc, ["b"], "one"), ["c"], "inner"), ["inner"], "two");
    const ctx = contextOf(doc, blobs);
    const to = { parentId: "g1", above: null };
    expect(childrenOf(reparent(doc, ["one"], to, ctx), "g1").map(({ id }) => id)).toEqual(["one", "a"]);
    expect(reparent(doc, ["two"], to, ctx)).toBe(doc);
    // A layer is no group, and one already there does not go deeper.
    const full = sound(reparent(doc, ["one"], to, ctx));
    expect(childrenOf(reparent(full, ["d"], { parentId: "one", above: null }, contextOf(full, blobs)), "one").map(({ id }) => id)).toEqual(["d", "b"]);
    expect(childrenOf(reparent(full, ["one"], { parentId: "g1", above: "a" }, contextOf(full, blobs)), "g1").map(({ id }) => id)).toEqual(["a", "one"]);
  });

  it("where it cannot be said where a thing is, it stays", () => {
    const { doc, blobs } = bothSides();
    const ctx = contextOf(doc, blobs);
    const unknown = { ...ctx, layout: { ...ctx.layout, photo: null, boxes: {} } };
    expect(reparent(doc, ["cat"], { parentId: "g", above: null }, unknown)).toBe(doc);
    expect(whyNotAcross(doc, ["cat"], "photo", unknown)).toBe("notLaidOut");
  });
});
