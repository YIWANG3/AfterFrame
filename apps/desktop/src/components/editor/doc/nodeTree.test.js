import { describe, expect, it } from "vitest";
import fixture from "../../../../shared/fixtures/edit-document.json";
import { createGroup, createImageLayer, createInstance, createShapeLayer, createTextLayer, deepFreeze, validateDoc } from "../../../../shared/editDocument.mjs";
import { componentFromBuiltin, componentId } from "./components";
import {
  MAX_GROUP_DEPTH, childrenOf, gathered, groupDepthOf, groupsAround, idsOn, isLockedIn, isShownIn, leafIdsOf, leavesOf, leavesOn, placeIn,
  shownLeaves, siblingsOf, toggled, topmost, withChildren, withoutEmptyGroups,
} from "./nodeTree";
import { PHOTO_ID, photoDoc } from "./photoDoc";

const place = { h: { edge: "left", d: 0.1 }, v: { edge: "bottom", d: 0.1 }, of: "parent" };
const on = (id, patch) => createTextLayer({ id, text: id, anchor: { u: 0.5, v: 0.5 }, ...patch });
const beside = (id, patch) => createTextLayer({ id, text: id, place, ...patch });
const group = (id, children, patch) => createGroup({ id, children, ...patch });
const wash = (id) => createShapeLayer({ id, mode: "solid", color: "#000000", gradient: null, edge: "bottom", coverage: 1 });

const BAR = componentFromBuiltin({ id: "bar-full" });
const BAR_ID = componentId(BAR.def);

// On the photo: a wash, `a`, and `g1` with `b` and `g2` (`c` and `d`) in it. On the artboard:
// `under`, a template's instance, `g3` with `own` and `g4` (`mine`) in it, and a wash.
function docOf({ photo, artboard, instance } = {}) {
  const doc = photoDoc({
    s1: { w: 3000, h: 2000 },
    photo: { children: photo ?? [wash("w1"), on("a"), group("g1", [on("b"), group("g2", [on("c"), on("d")])])] },
    artboard: {
      children: artboard ?? [
        beside("under"),
        createInstance({ id: "frame", component: BAR_ID, slots: { photo: PHOTO_ID }, ...instance }),
        group("g3", [beside("own"), group("g4", [beside("mine")])]),
        wash("w2"),
      ],
    },
    size: { pad: { top: 0, right: 0, bottom: 0.3, left: 0 } },
    components: { [BAR_ID]: BAR },
  });
  expect(validateDoc(doc)).toEqual([]);
  return deepFreeze(doc);
}
const DOC = docOf();
const BOARD_ID = DOC.artboards[0].id;
const nodeOf = (doc, id) => placeIn(doc, id).node;
const idsOf = (nodes) => nodes.map(({ id }) => id);
// What is in it, a group as [its id, what is in that].
const treeOf = (nodes) => nodes.map((node) => (node.type === "group" ? [node.id, treeOf(node.children)] : node.id));
const photoTree = (doc) => treeOf(childrenOf(doc, PHOTO_ID));
const boardTree = (doc) => treeOf(childrenOf(doc, BOARD_ID)).slice(1);
const sound = (doc) => expect(validateDoc(doc)).toEqual([]);

describe("where a node is", () => {
  it.each([
    ["a", "photo", PHOTO_ID, []], ["g1", "photo", PHOTO_ID, []], ["g2", "photo", "g1", ["g1"]], ["d", "photo", "g2", ["g1", "g2"]],
    ["own", "board", "g3", ["g3"]], ["mine", "board", "g4", ["g3", "g4"]], ["under", "board", BOARD_ID, []],
    [PHOTO_ID, "board", BOARD_ID, []], ["frame", "board", BOARD_ID, []], ["w1", "photo", PHOTO_ID, []], ["w2", "board", BOARD_ID, []],
  ])("%s is on the %s, in %s", (id, side, parentId, groups) => {
    const found = placeIn(DOC, id);
    expect({ ...found, node: found.node.id, parent: found.parent.id }).toEqual({ node: id, parent: parentId, side, groups });
  });

  it("the artboard is in nothing; an element of a template and what is not there are nowhere", () => {
    expect(placeIn(DOC, BOARD_ID)).toEqual({ node: DOC.artboards[0], parent: null, side: "board", groups: [] });
    for (const id of ["frame/model", "nope", null, undefined, "constructor"]) expect(placeIn(DOC, id)).toBe(null);
  });

  it("has what is in the photo, the artboard and a group, and what each is among", () => {
    expect(idsOf(childrenOf(DOC, PHOTO_ID))).toEqual(["w1", "a", "g1"]);
    expect(idsOf(childrenOf(DOC, "g4"))).toEqual(["mine"]);
    expect(idsOf(childrenOf(DOC, BOARD_ID))).toEqual([PHOTO_ID, "under", "frame", "g3", "w2"]);
    for (const id of ["a", "frame", "frame/model", "nope", null]) expect(childrenOf(DOC, id)).toBe(null);
    expect(siblingsOf(DOC, "d")).toBe(childrenOf(DOC, "g2"));
    expect(idsOf(siblingsOf(DOC, "g3"))).toContain("under");
    for (const id of [BOARD_ID, "frame/model", "nope"]) expect(siblingsOf(DOC, id)).toEqual([]);
  });

  it("each side has the ids of all that is on it, a group's before those in it, but not the artboard's", () => {
    expect(idsOn(DOC, "photo")).toEqual(["w1", "a", "g1", "b", "g2", "c", "d"]);
    expect(idsOn(DOC, "board")).toEqual([PHOTO_ID, "under", "frame", "g3", "own", "g4", "mine", "w2"]);
  });

  it("a picture on the artboard, not in the photo's place, has no side of its own", () => {
    const second = createImageLayer({ id: "second", source: { kind: "source", sid: "s1" }, width: 0.5, place, children: [on("t")] });
    const doc = docOf({ artboard: [second] });
    expect(placeIn(doc, "t")).toBe(null);
    expect(childrenOf(doc, "second")).toBe(null);
    expect(idsOf(leavesOn(doc, "board"))).toEqual(["second"]);
  });
});

describe("the leaves", () => {
  it("are in the order they are drawn, the lowest first, hidden ones too", () => {
    expect(idsOf(leavesOn(DOC, "photo"))).toEqual(["w1", "a", "b", "c", "d"]);
    expect(idsOf(leavesOn(DOC, "board"))).toEqual(["under", "own", "mine", "w2"]);
    const doc = docOf({ photo: [group("g1", [on("b", { visible: false }), on("c")], { visible: false }), on("d")] });
    expect(idsOf(leavesOn(doc, "photo"))).toEqual(["b", "c", "d"]);
  });

  it("shown are not hidden, nor in a group that is, at any depth", () => {
    const shownOf = (photo) => idsOf(shownLeaves(childrenOf(docOf({ photo }), PHOTO_ID)));
    expect(shownOf([on("a"), on("b", { visible: false })])).toEqual(["a"]);
    expect(shownOf([group("g1", [on("b"), group("g2", [on("c")], { visible: false })]), on("d")])).toEqual(["b", "d"]);
    expect(shownOf([group("g1", [group("g2", [on("c")])], { visible: false })])).toEqual([]);
    expect(shownOf([group("g1", [])])).toEqual([]);
  });

  it("without groups are the very list, and asked again the same one", () => {
    const flat = docOf({ photo: [on("a"), on("b")] });
    const { children } = nodeOf(flat, PHOTO_ID);
    expect(leavesOf(children)).toBe(children);
    expect(shownLeaves(children)).toBe(children);
    for (const side of ["photo", "board"]) expect(leavesOn(DOC, side)).toBe(leavesOn(DOC, side));
    expect(shownLeaves(childrenOf(DOC, "g1"))).toBe(shownLeaves(childrenOf(DOC, "g1")));
  });

  it("are none on the photo of an artboard without one", () => {
    const doc = deepFreeze({ ...DOC, artboards: [{ ...DOC.artboards[0], driver: null, children: [beside("a")] }] });
    expect(leavesOn(doc, "photo")).toEqual([]);
    expect(idsOf(leavesOn(doc, "board"))).toEqual(["a"]);
  });
});

describe("what the groups around a node say of it", () => {
  const doc = docOf({
    photo: [group("g1", [on("b"), group("g2", [on("c"), on("d", { visible: false, locked: true })], { opacity: 100, locked: true })], { opacity: 80, visible: false }), on("a")],
    artboard: [group("g3", [group("g4", [group("g5", [beside("mine")], { opacity: 0 })], { opacity: 50 })], { opacity: 99.5 })],
  });

  it("the groups seen through, the outermost first, and the same nothing for none", () => {
    expect(groupsAround(doc, "c")).toEqual([{ id: "g1", opacity: 80 }]);
    expect(groupsAround(doc, "mine")).toEqual([{ id: "g3", opacity: 99.5 }, { id: "g4", opacity: 50 }, { id: "g5", opacity: 0 }]);
    // Its own is not one around it.
    expect(groupsAround(doc, "g4")).toEqual([{ id: "g3", opacity: 99.5 }]);
    for (const id of ["g1", PHOTO_ID, "nope", "frame/model"]) expect(groupsAround(doc, id)).toBe(groupsAround(doc, "a"));
  });

  it("whether it is shown", () => {
    expect(["a", "b", "c", "d", "g1", "g2", "mine", PHOTO_ID, "nope"].map((id) => isShownIn(doc, id))).toEqual([true, false, false, false, false, false, true, true, false]);
  });

  it("whether it is locked", () => {
    expect(["a", "b", "c", "d", "g1", "g2", "mine", "nope"].map((id) => isLockedIn(doc, id))).toEqual([false, false, true, true, false, true, false, false]);
  });

  it("an element is as its instance is, or as the user made it", () => {
    const having = (instance) => docOf({ instance });
    const of = (instance) => ["frame/model", "frame/lens"].map((id) => [isShownIn(having(instance), id), isLockedIn(having(instance), id)]);
    expect(of({})).toEqual([[true, false], [true, false]]);
    expect(of({ visible: false, locked: true })).toEqual([[false, true], [false, true]]);
    expect(of({ overrides: { model: { visible: false }, lens: { locked: true } } })).toEqual([[false, false], [true, true]]);
    // Deleted, or a layer of its own now, there is none.
    expect(of({ hidden: ["model"], detached: ["lens"] })).toEqual([[false, false], [false, false]]);
  });
});

describe("several of them", () => {
  it("a group is its leaves, each once, in the order they are drawn", () => {
    expect(leafIdsOf(DOC, ["g3", "g1"])).toEqual(["b", "c", "d", "own", "mine"]);
    expect(leafIdsOf(DOC, new Set(["d", "g1", "g2", "a"]))).toEqual(["a", "b", "c", "d"]);
    expect(leafIdsOf(DOC, ["own", "frame/model", "frame", PHOTO_ID, "nope"])).toEqual([PHOTO_ID, "frame", "frame/model", "own"]);
    expect(leafIdsOf(DOC, [])).toEqual([]);
  });

  it("the topmost are those in no group that is one of them", () => {
    expect(topmost(DOC, ["d", "g2", "a", "mine"])).toEqual(["a", "g2", "mine"]);
    expect(topmost(DOC, ["g4", "g3", "c", "g1", "frame/lens"])).toEqual(["g1", "frame/lens", "g3"]);
    // The photo and the artboard are no groups.
    expect(topmost(DOC, ["a", PHOTO_ID, BOARD_ID, "frame", "frame/model"])).toEqual([BOARD_ID, PHOTO_ID, "a", "frame", "frame/model"]);
  });

  it("choosing one more leaves out the groups it is in, and what is in it", () => {
    const after = (selected, id) => [...toggled(DOC, new Set(selected), id)];
    expect(after(["a"], "b")).toEqual(["a", "b"]);
    expect(after(["a", "b"], "b")).toEqual(["a"]);
    expect(after(["g1", "a"], "d")).toEqual(["a", "d"]);
    expect(after(["d", "b", "own"], "g1")).toEqual(["own", "g1"]);
    expect(after(["c"], "d")).toEqual(["c", "d"]);
    expect(after([PHOTO_ID, "frame"], "a")).toEqual([PHOTO_ID, "frame", "a"]);
    expect(after(["frame"], "frame/model")).toEqual(["frame", "frame/model"]);
    const given = new Set(["a"]);
    toggled(DOC, given, "a");
    expect([...given]).toEqual(["a"]);
  });

  it("how deep the groups in one are", () => {
    expect(["a", "g2", "g1"].map((id) => groupDepthOf(nodeOf(DOC, id)))).toEqual([0, 1, 2]);
    expect(groupDepthOf(group("g", []))).toBe(1);
    expect(MAX_GROUP_DEPTH).toBe(16);
  });
});

describe("other children", () => {
  it("only what is around them is another object", () => {
    const { children } = nodeOf(DOC, "g2");
    const next = withChildren(DOC, "g2", [children[1], children[0]]);
    expect(photoTree(next)).toEqual(["w1", "a", ["g1", ["b", ["g2", ["d", "c"]]]]]);
    expect(nodeOf(next, "b")).toBe(nodeOf(DOC, "b"));
    expect(nodeOf(next, "g3")).toBe(nodeOf(DOC, "g3"));
    expect(next.sources).toBe(DOC.sources);
    sound(next);
    for (const id of [PHOTO_ID, BOARD_ID, "g4"]) {
      expect(withChildren(DOC, id, [...childrenOf(DOC, id)])).toBe(DOC);
      expect(idsOf(childrenOf(withChildren(DOC, id, childrenOf(DOC, id).slice(0, 1)), id))).toEqual([childrenOf(DOC, id)[0].id]);
    }
    for (const id of ["a", "frame", "nope"]) expect(() => withChildren(DOC, id, [])).toThrow(RangeError);
  });

  it("a group with nothing left in it goes, and the one that leaves with nothing", () => {
    expect(withoutEmptyGroups(DOC, DOC)).toBe(DOC);
    const doc = docOf({ photo: [group("g1", [group("g2", [])]), on("a")], artboard: [group("g3", [group("g4", []), beside("own")])] });
    const next = withoutEmptyGroups(doc, DOC); // where there was something in each
    expect([photoTree(next), boardTree(next)]).toEqual([["a"], [["g3", ["own"]]]]);
    // Those that had nothing in them before stay as they were.
    const without = withChildren(doc, "g3", [nodeOf(doc, "g4")]);
    expect(withoutEmptyGroups(without, doc)).toBe(without);
  });
});

describe("several in a group of their own", () => {
  const into = (doc, ids) => {
    const next = gathered(doc, ids, createGroup({ id: "new", name: "New" }));
    sound(next);
    return next;
  };

  it("is where the lowest was, with them in the order they are drawn", () => {
    const next = into(DOC, ["g1", "w1"]);
    expect(photoTree(next)).toEqual([["new", ["w1", ["g1", ["b", ["g2", ["c", "d"]]]]]], "a"]);
    expect(nodeOf(next, "new").name).toBe("New");
    expect(nodeOf(next, "g1")).toBe(nodeOf(DOC, "g1"));
    expect(boardTree(into(DOC, ["g3", "under"]))).toEqual([["new", ["under", ["g3", ["own", ["g4", ["mine"]]]]]], "frame", "w2"]);
  });

  it("is in the group the lowest was in; one it leaves empty goes", () => {
    expect(photoTree(into(DOC, ["d", "b"]))).toEqual(["w1", "a", ["g1", [["new", ["b", "d"]], ["g2", ["c"]]]]]);
    expect(boardTree(into(DOC, ["mine", "under"]))).toEqual([["new", ["under", "mine"]], "frame", ["g3", ["own"]], "w2"]);
    expect(boardTree(into(DOC, ["mine", "own", "under"]))).toEqual([["new", ["under", "own", "mine"]], "frame", "w2"]);
    // A group chosen with something in it is chosen once.
    expect(photoTree(into(DOC, ["c", "g2"]))).toEqual(["w1", "a", ["g1", ["b", ["new", [["g2", ["c", "d"]]]]]]]);
  });

  it("leaves a group that was empty before where it is", () => {
    const doc = deepFreeze(docOf({ photo: [group("empty", []), on("a"), group("g1", [on("b")])] }));
    const next = gathered(doc, ["a", "b"], createGroup({ id: "new" }));
    sound(next);
    expect(photoTree(next)).toEqual([["empty", []], ["new", ["a", "b"]]]);
  });

  it("of nothing is nothing", () => expect(gathered(DOC, ["nope"], createGroup({ id: "new" }))).toBe(DOC));
});

it("reads the stored document with groups", () => {
  const doc = fixture.groups;
  expect(idsOf(leavesOn(doc, "photo"))).toEqual(["t1", "k1", "t2"]);
  expect(idsOf(leavesOn(doc, "board"))).toEqual(["sig", "k2"]);
  expect(groupsAround(doc, "t2")).toEqual([{ id: "group-1", opacity: 80 }]);
});
