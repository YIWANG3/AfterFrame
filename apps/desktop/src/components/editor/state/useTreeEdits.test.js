// What the layers panel's menu, its drags and the keys do to where things are in the document
// (useTreeEdits): one step each, what is selected then, what is told of the way there
// (doc/crossings.js), and what waits for what it is laid out with.

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { hookHost } from "../../../testing/hookHost";
import { BASE_STATE } from "./editorStateModel";
import { logoImage, logoNeed } from "../doc/bindings";
import { boardOf, photoOf } from "../doc/commands";
import { componentFromBuiltin } from "../doc/components";
import { createEditHistory } from "../doc/editHistory";
import { frameOf } from "../doc/frameCommands";
import { childrenOf, placeIn } from "../doc/nodeTree";
import { FULL, S1 } from "../doc/testing/groupedEdit";
import { EXIF, measure, stubbedDocument } from "../doc/testing/todaysFrame";
import { createDefaultLayer, createStickerLayer } from "../textState";
import { useTreeEdits } from "./useTreeEdits";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/hookHost")).hooks }));
beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
afterAll(() => vi.unstubAllGlobals());

// What there is while the photo is alone on the artboard: no EXIF and no logo.
const BARE = Object.freeze({ measure, version: "page-0" });
const text = (id, more) => createDefaultLayer({ id, text: id, fontSize: 40, ...more });
// The logo of the camera the photo is from, attached as the logo menu does.
const WORDMARK = { variant: "wordmark", kind: null, strict: false, color: "#141414", scope: "brand" };
const { src, naturalWidth, naturalHeight } = logoImage(logoNeed(WORDMARK, FULL, "s1"), FULL);
const cameraLogo = createStickerLayer(
  { stickerPath: src, naturalWidth, naturalHeight, sourceLabel: "Canon" }, { id: "cam", scale: 0.2, logoRef: WORDMARK },
);

// A photo with `layers` on it, as the editor has one. What is asked of the editor is in
// `asked`: a command that waits is run by arrive(), which has everything.
function edits(layers, { template = null, detachAll = () => null } = {}) {
  let view = { zoom: 1 };
  let env = FULL;
  const h = createEditHistory({ get: () => view, set: (next) => { view = next; } }, { env: () => env });
  h.setPhoto({ s1: S1, source: { assetId: 1, path: "/a.jpg" } });
  h.setBaseline(BASE_STATE);
  h.record(BASE_STATE);
  if (template) h.applyTemplate(componentFromBuiltin({ id: template }), { exif: EXIF["Canon R5"] });
  h.commitLayers([...h.layers, ...layers]);
  const asked = { selected: [], waiting: [], noted: [] };
  const note = h.crossings.note;
  const api = hookHost(useTreeEdits, {
    editRef: { get current() { return h.live; } }, contextOf: h.contextOf,
    crossings: { ...h.crossings, note: (before, after, how) => { asked.noted.push([before, after, how]); note(before, after, how); } },
    layersCommand: (make) => {
      if (make(h.live.doc) === h.live.doc) return false;
      h.command(make);
      return true;
    },
    frameCommand: (made, command) => { asked.waiting.push({ made, command }); return Promise.resolve(); },
    detachAll,
    setSelectedIds: (ids) => asked.selected.push([...ids]),
  }).tree;
  return {
    h, api, asked,
    doc: () => h.live.doc,
    sideOf: (id) => placeIn(h.live.doc, id).side,
    lacking: () => { env = BARE; },
    arrive: () => asked.waiting.shift().command(EXIF["Canon R5"], FULL),
  };
}
const idsOf = (nodes) => nodes.map(({ id }) => id);
const COMMAND = { dragged: false };

describe("a group", () => {
  it("is made of what is selected as one step, and selected; the next one has an id of its own", () => {
    const { h, api, asked, doc } = edits([text("a"), text("b"), text("c")]);
    const [at, before] = [h.index, doc()];
    expect(api.group(["a", "c"])).toBe(true);
    expect(h.index).toBe(at + 1);
    const [b, first] = photoOf(doc()).children;
    // Where the lowest of them was.
    expect([b.type, idsOf(photoOf(doc()).children)[1]]).toEqual(["group", "b"]);
    expect(idsOf(b.children)).toEqual(["a", "c"]);
    expect(first.id).toBe("b");
    expect(asked.selected).toEqual([[b.id]]);
    expect(asked.noted).toEqual([[before, doc(), COMMAND]]);
    expect(api.group([b.id, "b"])).toBe(true);
    const [outer] = photoOf(doc()).children;
    expect(outer.id).not.toBe(b.id);
    expect(asked.selected[1]).toEqual([outer.id]);
    h.undo();
    h.undo();
    expect(doc()).toBe(before);
  });

  it("is undone as one step, and what was in it selected", () => {
    const { h, api, asked, doc } = edits([text("a"), text("b")]);
    api.group(["a", "b"]);
    const [id] = asked.selected[0];
    const at = h.index;
    expect(api.ungroup([id])).toBe(true);
    expect([h.index, idsOf(photoOf(doc()).children), asked.selected[1]]).toEqual([at + 1, ["a", "b"], ["a", "b"]]);
  });

  it("of what can't be in one is no step, nothing selected by it, nothing told", () => {
    const { h, api, asked } = edits([text("a")], { template: "bar-id" });
    const at = h.index;
    for (const ids of [["photo"], ["a", "frame"], ["frame/model"], []]) expect(api.group(ids), ids.join()).toBe(false);
    expect(api.ungroup(["a"])).toBe(false);
    expect([h.index, asked.selected, asked.noted]).toEqual([at, [], []]);
  });

  it("of one on the photo and one on the artboard is on the photo, which a command put it on", () => {
    const { h, api, sideOf, asked } = edits([text("a"), text("b")]);
    api.detach(["b"]);
    expect(sideOf("b")).toBe("board");
    expect(api.group(["a", "b"])).toBe(true);
    expect([sideOf("a"), sideOf("b"), h.crossings.keptOnPhoto("b"), h.crossings.keptOnPhoto("a")]).toEqual(["photo", "photo", true, false]);
    // Nothing on the photo waits for anything.
    expect(asked.waiting).toEqual([]);
  });
});

describe("onto the photo and off it", () => {
  it("is one step each, told of as a command's, and what is selected stays", () => {
    const { h, api, asked, sideOf } = edits([text("a", { zPosition: 0.4 })]);
    const at = h.index;
    expect(api.detach(["a"])).toBe(true);
    expect([h.index, sideOf("a"), h.crossings.depthOf("a"), h.crossings.wasDragged("a")]).toEqual([at + 1, "board", 0.4, false]);
    expect(api.attach(["a"])).toBe(true);
    expect([h.index, sideOf("a"), placeIn(h.live.doc, "a").node.occlusion.z]).toEqual([at + 2, "photo", 0.4]);
    expect(asked.noted.map(([, , how]) => how)).toEqual([COMMAND, COMMAND]);
    expect(asked.selected).toEqual([]);
    expect(api.attach(["a"])).toBe(false);
    expect(h.index).toBe(at + 2);
  });

  it("waits off it for what a camera's logo is the camera's by, and is none before", () => {
    for (const way of [
      ({ api }) => api.detach(["cam"]),
      ({ api, doc }) => api.move(["cam"], { parentId: boardOf(doc()).id, above: null }),
    ]) {
      const edit = edits([cameraLogo]);
      edit.lacking();
      const at = edit.h.index;
      expect(way(edit)).toBe(true);
      expect([edit.h.index, edit.sideOf("cam"), edit.asked.waiting.length, edit.asked.noted]).toEqual([at, "photo", 1, []]);
      // It is asked what the document there is needs, which no command changes.
      expect(edit.asked.waiting[0].made(edit.doc())).toBe(edit.doc());
      edit.arrive();
      expect([edit.h.index, edit.sideOf("cam"), placeIn(edit.doc(), "cam").node.source.kind]).toEqual([at + 1, "board", "brand-logo"]);
      expect(edit.asked.noted).toHaveLength(1);
      // Asked once, and not again by the command itself.
      expect(edit.asked.waiting).toEqual([]);
    }
  });

  it("asks for nothing where it can't be, and does nothing once it is gone", () => {
    const { h, api, asked, lacking, arrive } = edits([cameraLogo, text("a")]);
    lacking();
    expect(api.detach(["cam", "photo"])).toBe(false);
    expect(asked.waiting).toEqual([]);
    expect(api.detach(["cam"])).toBe(true);
    h.commitLayers([text("a")]);
    const at = h.index;
    arrive();
    expect([h.index, asked.noted]).toEqual([at, []]);
  });
});

describe("rows dragged under another parent", () => {
  it("are there as one step, told of as a command's; allows says where they can be", () => {
    const { h, api, asked, doc, sideOf } = edits([text("a"), text("b"), text("c")]);
    api.group(["a", "b"]);
    const [group] = asked.selected[0];
    const [at, steps] = [h.index, asked.noted.length];
    expect(api.allows(["c"], { parentId: group, above: "a" })).toBe(true);
    expect(h.index).toBe(at);
    expect(api.move(["c"], { parentId: group, above: "a" })).toBe(true);
    expect([h.index, idsOf(childrenOf(doc(), group)), asked.noted.length]).toEqual([at + 1, ["a", "c", "b"], steps + 1]);
    expect(api.allows([group], { parentId: group, above: null })).toBe(false);
    expect(api.move([group], { parentId: group, above: null })).toBe(false);
    // Off the photo with a group's parent on the artboard, and back onto it.
    const board = boardOf(doc()).id;
    expect(api.move([group], { parentId: board, above: null })).toBe(true);
    expect(["a", "b", "c"].map(sideOf)).toEqual(["board", "board", "board"]);
    expect(api.move(["a"], { parentId: "photo", above: null })).toBe(true);
    expect(["a", "b", "c"].map(sideOf)).toEqual(["photo", "board", "board"]);
    expect(h.crossings.keptOnPhoto("a")).toBe(true);
    expect(h.index).toBe(at + 3);
  });

  it("wait where they come off the photo only: not onto it, nor from one place on it to another", () => {
    const { api, asked, lacking, doc } = edits([cameraLogo, text("a"), text("b")]);
    lacking();
    expect(api.move(["cam"], { parentId: "photo", above: "a" })).toBe(true);
    expect(idsOf(photoOf(doc()).children)).toEqual(["a", "cam", "b"]);
    api.group(["a", "b"]);
    expect(api.move(["cam"], { parentId: asked.selected[0][0], above: null })).toBe(true);
    expect(asked.waiting).toEqual([]);
  });
});

describe("all of a template as layers", () => {
  it("waits for what they are drawn with, then is one step that is told of", () => {
    const all = { made: vi.fn(), command: vi.fn() };
    const edit = edits([], { template: "bar-id", detachAll: () => all });
    all.command.mockImplementation(() => edit.h.command((doc) => ({ ...doc })));
    expect(edit.api.detachFrame()).toBe(true);
    expect([edit.asked.waiting[0].made, all.command.mock.calls.length]).toEqual([all.made, 0]);
    const before = edit.doc();
    edit.arrive();
    expect(all.command).toHaveBeenCalledWith(EXIF["Canon R5"], FULL);
    expect(edit.asked.noted).toEqual([[before, edit.doc(), COMMAND]]);
  });

  it("is nothing where it can't be", () => {
    const { api, asked, h } = edits([]);
    const at = h.index;
    expect(api.detachFrame()).toBe(false);
    expect([asked.waiting, h.index]).toEqual([[], at]);
  });
});

it("says why each can't be done, of the document as it is", () => {
  const { api, doc } = edits([text("a")], { template: "bar-id" });
  expect(api.actionsOf(["a"])).toEqual({ group: null, ungroup: "noGroup", attach: "there", detach: null, detachFrame: "none" });
  expect(api.actionsOf([frameOf(doc()).id])).toMatchObject({ group: "instance", detachFrame: null });
  api.detach(["a"]);
  expect(api.actionsOf(["a"])).toMatchObject({ attach: null, detach: "there" });
});
