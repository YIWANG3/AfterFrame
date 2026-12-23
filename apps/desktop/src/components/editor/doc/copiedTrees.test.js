import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createGroup, createImageLayer, validateDoc } from "../../../../shared/editDocument.mjs";
import { mirrorGeometry, turnGeometry } from "../../../../shared/editGeometry.mjs";
import { BASE_STATE } from "../state/editorStateModel";
import { carriedNodes, carryCrop } from "../state/cropGestures";
import { createDefaultLayer, newGroupId } from "../textState";
import { photoOf, setNodeFields } from "./commands";
import { componentFromBuiltin } from "./components";
import { regroupOf, regrouped, treesOf } from "./copiedTrees";
import { createEditHistory } from "./editHistory";
import { addPlaced } from "./frameCommands";
import { gathered, leavesOn, placeIn } from "./nodeTree";
import { UNKNOWN_CAMERA } from "./testing/boardEdit";
import { EXIF, envOf, stubbedDocument } from "./testing/todaysFrame";

beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
afterAll(() => vi.unstubAllGlobals());

const S1 = { w: 6048, h: 4024 };
const idsOf = (items) => items.map(({ id }) => id);
const text = (id, patch) => createDefaultLayer({ id, text: id, x: 0.3, y: 0.4, ...patch });

// A photo with bar-id on, `a`, `b`, `c` and `d` on it, and `m`, `n` on the artboard.
let h;
let env;
function open({ s1 = S1, path = "/a.jpg", exif = EXIF["Canon R5"] } = {}) {
  h.setPhoto({ s1, source: { assetId: 1, path } });
  h.setBaseline(BASE_STATE);
  h.record(BASE_STATE);
  h.applyTemplate(componentFromBuiltin({ id: "bar-id" }), { exif });
}
beforeEach(() => {
  env = { ...envOf(EXIF["Canon R5"]), version: 1 };
  h = createEditHistory({ get: () => ({ zoom: 1 }), set() {} }, { env: () => env });
  open();
  const onPhoto = [text("a", { rotation: 20 }), text("b", { x: 0.6, zPosition: 0.4 }), text("c", { x: 0.5, y: 0.7 }), text("d")];
  h.commitLayers([...h.layers, ...onPhoto, text("m", { y: 1.05 }), text("n", { x: 0.7, y: 1.05 })], { onBoard: ["m", "n"] });
});

const inGroup = (ids, group) => (doc) => gathered(doc, ids, createGroup(group));
const set = (id, fields) => (doc) => setNodeFields(doc, id, fields);
const run = (...commands) => commands.forEach((command) => h.command(command));
// Copies these and pastes them where they were: { ids, top }, the ids what was copied has now.
function pasteOf(...ids) {
  h.copyNodes(ids);
  const pasted = h.copiedLayers.map((layer) => ({ ...layer, id: `${layer.id}+`.replace("/", "-") }));
  const onBoard = pasted.filter((_, i) => h.copiedOnBoard.has(h.copiedLayers[i].id)).map(({ id }) => id);
  const { regroup, top } = regroupOf(h.copiedTrees, idsOf(pasted), newGroupId);
  h.commitLayers([...h.layers, ...pasted], { onBoard, regroup });
  return { ids: idsOf(pasted), top };
}
const nodeOf = (id) => placeIn(h.live.doc, id).node;
// What a node is and what is in it, without the ids of the groups.
const treeOf = (node) => {
  const { id, type, name, opacity, visible, locked, children } = node;
  return type === "group" ? [{ name, opacity, visible, locked }, children.map(treeOf)] : [id, visible, locked];
};
const pastedTrees = ({ top }) => top.map((id) => treeOf(nodeOf(id)));
const SHOWN = { visible: true, locked: false };
const group = (more) => ({ name: null, opacity: 100, ...SHOWN, ...more });

describe("how what is copied is grouped", () => {
  const copiesOf = (ids) => ids.map((id) => ({ layer: { id } }));

  it("is one tree for each that is in no other of them, with where each leaf is among the copies", () => {
    run(inGroup(["b"], { id: "h", opacity: 40, locked: true }), inGroup(["a", "h"], { id: "g", name: "Sky" }), set("b", { visible: false }));
    const g = { group: group({ name: "Sky" }), children: [{ leaf: 0, ...SHOWN }, { group: group({ opacity: 40, locked: true }), children: [{ leaf: 1, visible: false, locked: false }] }] };
    const { doc } = h.live;
    expect(treesOf(doc, ["g"], copiesOf(["a", "b"]))).toEqual([g]);
    expect(treesOf(doc, ["b", "g", "a", "d"], copiesOf(["a", "b", "d"]))).toEqual([g, { leaf: 2, ...SHOWN }]);
    expect(treesOf(doc, ["b"], copiesOf(["b"]))).toEqual([{ leaf: 0, visible: false, locked: false }]);
    expect(treesOf(doc, ["frame/model", "photo", "artboard", "frame", "m"], copiesOf(["frame/model", "m"]))).toEqual([{ leaf: 0, ...SHOWN }, { leaf: 1, ...SHOWN }]);
  });

  it("has nothing of what was not copied, nor of a group with nothing else in it", () => {
    run(inGroup(["b"], { id: "h" }), inGroup(["a", "h"], { id: "g" }), inGroup(["m"], { id: "k" }), inGroup(["n"], { id: "empty" }), (doc) => {
      const at = placeIn(doc, "empty").node;
      return { ...doc, artboards: [{ ...doc.artboards[0], children: doc.artboards[0].children.map((node) => (node === at ? { ...at, children: [] } : node)) }] };
    });
    expect(treesOf(h.live.doc, ["g", "k", "empty"], copiesOf(["a"]))).toEqual([{ group: group(), children: [{ leaf: 0, ...SHOWN }] }]);
  });
});

describe("the groups of what is pasted", () => {
  it("are made the inner ones first, the outermost shown and not locked, and what is in no group is what is selected", () => {
    const inner = { group: group({ opacity: 30, visible: false }), children: [{ leaf: 1, visible: false, locked: true }] };
    const trees = [{ group: group({ name: "Sky", visible: false, locked: true }), children: [{ leaf: 0, ...SHOWN }, inner] }, { leaf: 2, visible: false, locked: true }];
    const ids = ["new-1", "new-2"];
    const newId = () => ids.shift();
    expect(regroupOf(trees, ["x", "y", "z"], newId)).toEqual({
      regroup: [
        { id: "new-1", ids: ["y"], group: inner.group, leaves: { y: { visible: false, locked: true } } },
        { id: "new-2", ids: ["x", "new-1"], group: group({ name: "Sky" }), leaves: { x: SHOWN } },
      ],
      top: ["new-2", "z"],
    });
    expect(regroupOf([], [], newId)).toEqual({ regroup: [], top: [] });
  });

  it("are none of a document there is nothing to group in", () => {
    const { doc } = h.live;
    expect(regrouped(doc, [])).toBe(doc);
  });
});

describe("a group copied and pasted", () => {
  it("is another like it on the same side, over the others, in one step, with what was hidden or locked in it so", () => {
    run(inGroup(["b"], { id: "h", opacity: 40, visible: false, locked: true }), inGroup(["a", "h"], { id: "g", name: "Sky", opacity: 0, locked: true }), set("a", { locked: true }));
    run(inGroup(["m", "n"], { id: "k", visible: false }), set("n", { visible: false }));
    const { index } = h;
    const before = h.live.doc;
    const pasted = pasteOf("g", "k", "d");
    expect(pastedTrees(pasted)).toEqual([
      [group({ name: "Sky", opacity: 0 }), [["a+", true, true], [group({ opacity: 40, visible: false, locked: true }), [["b+", true, false]]]]],
      ["d+", true, false],
      [group(), [["m+", true, false], ["n+", false, false]]],
    ]);
    expect(h.index).toBe(index + 1);
    expect(validateDoc(h.live.doc)).toEqual([]);
    const [g, d, k] = pasted.top;
    expect(idsOf(photoOf(h.live.doc).children)).toEqual(["g", "c", "d", g, d]);
    expect(idsOf(h.live.doc.artboards[0].children)).toEqual(["photo", "frame", "k", k]);
    h.undo();
    expect(h.live.doc).toBe(before);
  });

  it("one, a group in one, and what is in neither, copied together", () => {
    run(inGroup(["a", "b"], { id: "g" }), inGroup(["m"], { id: "k" }));
    expect(pastedTrees(pasteOf("b", "k", "g", "c", "frame/model"))).toEqual([
      [group(), [["a+", true, false], ["b+", true, false]]], ["c+", true, false], ["frame-model+", true, false], [group(), [["m+", true, false]]],
    ]);
    // One alone out of a group is in none.
    expect(pastedTrees(pasteOf("b"))).toEqual([["b+", true, false]]);
  });

  // A camera's logo where the photo's camera has none is no picture, and is not copied.
  it("is without what is not copied, and none where that leaves nothing", () => {
    const place = { h: { edge: "left", d: 0.1 }, v: { edge: "bottom", d: 0.1 }, of: "parent" };
    run((doc) => addPlaced(doc, createImageLayer({ id: "cam", source: { kind: "brand-logo" }, height: 0.05, place })));
    run(inGroup(["cam"], { id: "h" }), inGroup(["m", "h"], { id: "k" }));
    env = { ...envOf(UNKNOWN_CAMERA), version: 2 };
    expect(h.layoutOf(h.live.doc).logos.cam).toBe(null);
    h.copyNodes(["a"]);
    h.copyNodes(["h"]);
    expect([idsOf(h.copiedLayers), h.copiedTrees]).toEqual([["a"], [{ leaf: 0, ...SHOWN }]]);
    expect(pastedTrees(pasteOf("k"))).toEqual([[group(), [["m+", true, false]]]]);
  });

  // The copies go by the photo's points, and as numbers to another photo: grouped or not they
  // are the same layers.
  it.each([
    ["the photo turned, mirrored and cut meanwhile", () => {
      h.recordGeometry(mirrorGeometry(turnGeometry(photoOf(h.live.doc).geometry, 1), "h"));
      h.record({ ...h.state, freeAngle: -4, crop: { cx: 0.5, cy: 0.5, w: 0.5, h: 0.5 } });
    }],
    ["another rendition of it, of another shape", () => {
      const [was, is] = [{ width: 1512, height: 1006 }, { width: 1500, height: 844 }];
      const carry = (state) => carryCrop(state, was, is, true);
      const live = carry(h.state);
      h.mapHistory(carry, carriedNodes(was, is, true));
      h.apply(live, { stash: false, carried: true });
      h.setPhoto({ s1: { w: 6000, h: 3376 } });
    }],
    ["another photo, of another shape", () => {
      h.end();
      open({ s1: { w: 1620, h: 1080 }, path: "/b.jpg", exif: EXIF["Ricoh GR"] });
      h.record({ ...h.state, quarterTurns: 1, crop: { cx: 0.4, cy: 0.5, w: 0.5, h: 0.6 } });
    }],
  ])("has what is in it where it would be out of it, and as large: %s", (_what, meanwhile) => {
    run(inGroup(["b"], { id: "h" }), inGroup(["a", "h"], { id: "g", opacity: 50 }), inGroup(["m", "n"], { id: "k" }));
    const paste = (withGroups) => {
      const pasted = h.copiedLayers.map((layer) => ({ ...layer, id: `${layer.id}+` }));
      const { regroup } = regroupOf(h.copiedTrees, idsOf(pasted), newGroupId);
      h.commitLayers([...h.layers, ...pasted], { onBoard: ["m+", "n+"], ...(withGroups && { regroup }) });
      const { doc } = h.live;
      const leaves = [...leavesOn(doc, "photo"), ...leavesOn(doc, "board")].filter(({ id }) => id.endsWith("+"));
      const layers = h.layers.filter(({ id }) => id.endsWith("+"));
      expect(leaves.map(({ id }) => placeIn(doc, id).groups.length)).toEqual(withGroups ? [1, 2, 1, 1] : [0, 0, 0, 0]);
      h.undo();
      return { leaves, layers };
    };
    h.copyNodes(["g", "k"]);
    meanwhile();
    const grouped = paste(true);
    expect(idsOf(grouped.layers)).toEqual(["a+", "b+", "m+", "n+"]);
    expect(grouped).toEqual(paste(false));
  });
});
