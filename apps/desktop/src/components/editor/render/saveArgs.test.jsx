// What a save is given of the edit, on the editor's own hook and React.

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_FEATHER, createGroup } from "../../../../shared/editDocument.mjs";
import { d4FromLegacy } from "../../../../shared/editGeometry.mjs";
import { lutOf } from "../doc/canvasCommands";
import { boardOf, featherOf, photoOf, setNodeFields } from "../doc/commands";
import { componentFromBuiltin } from "../doc/components";
import { resetSliceRegion, setSliceCount, setSliceRegion } from "../doc/slices";
import { frameOf } from "../doc/frameCommands";
import { anchoredAt, attachNode, newPicture, newText, newWash } from "../doc/newNodes";
import { deleteNodes } from "../doc/layerCommands";
import { gathered } from "../doc/nodeTree";
import { UPRIGHT } from "../doc/photoDoc";
import { atPlace, drag, having, put } from "../doc/testing/edit";
import { UNEDITED, outputOf, sameOutput } from "../state/savedOutput";
import { useEditDocument } from "../state/useEditDocument";
import { useEditorView } from "../state/useEditorView";
import { PICTURE_LOOK, TEXT_LOOK, WASH_LOOK } from "../textState";
import { layerDrawer } from "./drawLayers";
import { drawnNode } from "./drawables";
import { savedEdit, savedGroups } from "./saveArgs";
import { corpusEnv } from "./testing/saveCorpus";

// As it is, and counted: what a leaf is worked out by.
vi.mock("./drawables", async (original) => {
  const { drawnNode: own, ...others } = await original();
  return { ...others, drawnNode: vi.fn(own) };
});

// Just enough of a document for a component that draws nothing.
function stubDocument() {
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  const document = { ...on, nodeType: 9 };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return { ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document };
}

// As EditorOverlay has it: buildSave, the document and what it is drawn with, and
// savedEditNow, what of the same edit goes into the file.
function Host() {
  const view = useEditorView();
  const { depthFeather, depthFeatherRef, layout, layoutRef, offBoard, offBoardRef, ...edits } = useEditDocument(view, hostRefs);
  const savedOf = (doc, parts) => savedEdit({
    ...edits.contextOf(doc), ...parts, doc, groups: savedGroups(doc, { offBoard: parts.offBoard, isAgain: false }),
    lutRevision: lutOf(photoOf(doc).adjustments) && "v2",
  });
  editor = {
    ...edits,
    setCropView: view.setCropView, setArtboardView: view.setArtboardView,
    layout, layoutRef, offBoard, offBoardRef,
    shown: savedOf(edits.edit.doc, { layout, offBoard, depthFeather }),
    buildSave: () => {
      const { doc } = edits.editRef.current;
      const { sid } = photoOf(doc).source;
      return {
        doc,
        env: { layout: layoutRef.current, depth: { [sid]: FIELD }, pictures: layerDrawer(stickerImageCache), grade: grader },
        photo: { sid, picture: PICTURE, pixelPath: "/held/1/a.jpg" },
      };
    },
    savedEditNow: () => ({
      ...savedOf(edits.editRef.current.doc, { layout: layoutRef.current, offBoard: offBoardRef.current, depthFeather: depthFeatherRef.current }),
      depthField: FIELD,
    }),
  };
  return null;
}

// What the artboard is laid out with, a text's width among it (useLayoutEnv's).
const ENV_REF = { current: { ...corpusEnv(), version: 1 } };
// What the host reads the edit with: the env, or (nothing laid out) a text's width alone.
let hostRefs = { envRef: ENV_REF };
const FIELD = { fw: 4, fh: 4 };
const PICTURE = { width: 6048, height: 4024 };
const LUT = { id: "L", name: "Look", strength: 0.5 };
const EDIT = {
  geometry: { orient: { q: 1, flop: true }, angle: 7, crop: { cx: 0.4, cy: 0.55, w: 0.5, h: 0.4 } },
  pad: { top: 0.1, right: 0, bottom: 0.2, left: 0 },
  fill: { kind: "derived", mode: "blur", blur: 40 },
  aspect: "4:5",
  style: { radius: 12, shadow: 30 },
  lut: LUT,
};
const CAMERA = componentFromBuiltin({ id: "camera-screen-plain" });
const MOCKUP = { id: "sony-a7-iv", fit: "contain", rotation: 0, reflection: false, exposure: 0, radius: 0 };
// The artboard as a photo is opened with it.
const NO_MARGINS = { top: 0, right: 0, bottom: 0, left: 0 };
const BARE = { pad: NO_MARGINS, aspect: null, fill: null, style: null };
// Where they are, as fractions of the photo as it is turned.
const PLACES = { t: { x: 0.3, y: 0.4 }, s: { x: 0.5, y: 0.5 } };
const TEXT = newText({ text: "t" }, { id: "t" });
const STICKER = newPicture({ src: "data:s", natural: { w: 9, h: 6 } }, { scale: 0.1 }, { id: "s" });
const WASH = newWash({ mode: "solid", color: "#000000" }, { id: "o" });
const add = (...nodes) => put(editor, nodes.map((node) => (PLACES[node.id] ? atPlace(editor, node, PLACES[node.id]) : node)));
const remove = (...ids) => editor.command((doc) => deleteNodes(doc, ids));

let root, editor, stickerImageCache, grader;
beforeEach(() => {
  stickerImageCache = new Map();
  grader = vi.fn((lut) => lut && (async () => lut.id));
  root = createRoot(stubDocument());
  act(() => root.render(<Host />));
  act(() => {
    editor.end();
    editor.seed({ s1: { w: 6048, h: 4024 }, source: { assetId: 1, path: "/a.jpg" } });
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

// Finding F21: a save took what had been rendered.
describe("a save asked for in the tick of an edit", () => {
  // The camera is the template's, put on by its commands.
  function editAndAsk(alsoAsk = () => {}) {
    let asked;
    act(() => {
      editor.applyTemplate(CAMERA);
      editor.setMockup(MOCKUP);
      editor.record(having(EDIT));
      add(TEXT, STICKER, WASH);
      editor.setDepthFeather(0.2);
      asked = { save: editor.buildSave(), edit: editor.savedEditNow() };
      alsoAsk();
      expect(editor.shown).toMatchObject({ orient: { q: 0, flop: false }, leaves: [], lut: null, depthFeather: 0.08 }); // not rendered yet
    });
    return asked;
  }

  // EditorOverlay's buildSave: the document, and the layout the preview has of it. The file
  // is drawn of them (saveDocument), and Overwrite tells a change by what of the same edit
  // goes into it.
  it("is the document as it is, laid out as the preview has it", () => {
    let doc, layout;
    const { save, edit } = editAndAsk(() => {
      ({ doc } = editor.editRef.current);
      layout = editor.layoutRef.current;
    });
    expect(save.doc).toBe(doc);
    expect(save.env.layout).toBe(layout);
    expect(layout).toEqual(editor.layoutOf(doc));
    const { depthField, ...drawn } = edit;
    expect(savedEdit({ ...editor.contextOf(doc), doc, offBoard: [], depthFeather: featherOf(doc), lutRevision: "v2" })).toEqual(drawn);
    expect(depthField).toBe(FIELD);
    expect(featherOf(doc)).toBe(0.2);
  });

  it("is given all of it, and what it is told of the photo", () => {
    const { save, edit } = editAndAsk();
    const { crop, leaves, ...rest } = edit;
    expect(rest).toEqual({
      depthField: FIELD, depthFeather: 0.2,
      orient: d4FromLegacy({ quarterTurns: 1, flipX: true }), angle: 7,
      pad: EDIT.pad, fill: { ...EDIT.fill, from: photoOf(save.doc).id },
      aspect: "4:5", style: EDIT.style, camera: frameOf(editor.edit.doc).params.mockup,
      lut: LUT, lutRevision: "v2", groups: [],
      exportScale: null, // the photo's own size
    });
    expect(editor.offBoardRef.current).toEqual([]); // nothing of the user's is wholly off the artboard
    expect(rest.camera).toMatchObject(MOCKUP);
    // The margins the preview is laid out with: the user's, out from the camera's body and
    // widened to the ratio.
    for (const edge of ["top", "right", "bottom", "left"]) expect(save.env.layout.pad[edge]).toBeGreaterThan(EDIT.pad[edge]);
    for (const [side, value] of Object.entries({ x: 0.15, y: 0.35, width: 0.5, height: 0.4 })) expect(crop[side]).toBeCloseTo(value, 12);
    // On a turned photo their places and sizes are worked out on the way to it and back.
    const about = (numbers) => Object.fromEntries(Object.entries(numbers).map(([key, value]) => [key, expect.closeTo(value, 12)]));
    expect(leaves).toEqual([
      { ...TEXT_LOOK, id: "t", type: "text", text: "t", z: 1, ...about({ ...PLACES.t, fontSize: TEXT_LOOK.fontSize }) },
      { ...PICTURE_LOOK, id: "s", type: "image", src: "data:s", logo: null, natural: { w: 9, h: 6 }, z: 1, ...about({ ...PLACES.s, scale: 0.1 }) },
      { ...WASH_LOOK, id: "o", type: "shape", mode: "solid", color: "#000000" },
    ].map((leaf) => expect.objectContaining(leaf)));
    // The photo, its depth, the pictures and the LUT's grade the file is drawn with.
    const { sid } = photoOf(save.doc).source;
    expect(save.photo).toEqual({ sid, picture: PICTURE, pixelPath: "/held/1/a.jpg" });
    expect(save.env.depth).toEqual({ [sid]: FIELD });
    expect([save.env.pictures.loadLayerPictures, save.env.pictures.drawLayersToCtx].map((draw) => typeof draw)).toEqual(["function", "function"]);
    expect(save.env.grade).toBe(grader);
    expect(photoOf(save.doc).adjustments).toEqual([expect.objectContaining({ lut: expect.objectContaining({ id: LUT.id }) })]);
  });

  it("is with how its leaves are grouped by now", () => {
    let edit;
    act(() => {
      add(TEXT, STICKER, WASH);
      editor.command((doc) => gathered(doc, ["t", "s"], createGroup({ id: "g", opacity: 50 })));
      expect(editor.shown.groups).toEqual([]);
      edit = editor.savedEditNow();
    });
    expect(edit.groups).toEqual([{ opacity: 50, leaves: ["t", "s"] }]);
    expect(editor.shown.groups).toEqual(edit.groups);
  });

  it("is of what is rendered next", () => {
    const { edit: { depthField, ...edit } } = editAndAsk();
    expect(editor.shown).toEqual(edit);
    expect(editor.shown.leaves.map((leaf, i) => leaf === edit.leaves[i])).toEqual([true, true, true]);
  });

  it("is not changed by what is edited after it", () => {
    const { save, edit: { leaves, crop, pad, lut, ...rest } } = editAndAsk();
    const before = structuredClone({ leaves, crop, pad, lut, doc: save.doc });
    act(() => {
      editor.record(having({ ...BARE, geometry: UPRIGHT, lut: { ...LUT, strength: 1 } }));
      remove("t", "s", "o");
      editor.undo();
      editor.end();
    });
    expect({ leaves, crop, pad, lut, doc: save.doc }).toEqual(before);
    expect(rest).toMatchObject({ orient: d4FromLegacy({ quarterTurns: 1, flipX: true }), angle: 7 });
  });

  // A template around a camera, hidden in the layers panel (U1): the artboard is the photo
  // and the margins, and so is the file, without the camera the template still has.
  it("of a hidden camera is the artboard without it, as the preview has it", () => {
    act(() => {
      editor.applyTemplate(CAMERA);
      editor.record(having({ ...BARE, pad: { top: 0.1, right: 0.1, bottom: 0.1, left: 0.1 } }));
    });
    const asked = () => ({ edit: editor.savedEditNow(), layout: editor.buildSave().env.layout });
    const shown = asked();
    act(() => editor.command((doc) => setNodeFields(doc, "frame", { visible: false })));
    const hidden = asked();
    expect(frameOf(editor.edit.doc).params.mockup).toBeTruthy();
    expect(shown.edit.camera).toMatchObject({ layout: "screen" });
    expect(hidden.edit.camera).toBe(null);
    expect(hidden.layout).toBe(editor.layoutRef.current);
    for (const edge of ["top", "right", "bottom", "left"]) {
      expect(hidden.layout.pad[edge]).toBeCloseTo(0.1, 12);
      expect(shown.layout.pad[edge]).toBeGreaterThan(hidden.layout.pad[edge]);
    }
    expect(editor.shown.camera).toBe(null);
    expect(editor.layout).toBe(hidden.layout);
  });

  it("has the stickers' pictures there were, when the editor has let go of them", async () => {
    stickerImageCache.set("data:s", { complete: true });
    const { save, edit } = editAndAsk();
    stickerImageCache.clear();
    // With no Image here to load one by.
    await expect(save.env.pictures.loadLayerPictures(edit.leaves)).resolves.toBeUndefined();
  });
});

describe("what goes into the file", () => {
  const idsOf = ({ leaves }) => leaves.map(({ id }) => id);

  // It is asked for in every render.
  it("is worked out once for a node, the photo's geometry and the layout, and by no pan or zoom", () => {
    const madeBy = (edit) => {
      drawnNode.mockClear();
      const { leaves } = editor.shown;
      act(edit);
      const made = drawnNode.mock.calls.map(([{ id }]) => id);
      const kept = editor.shown.leaves.filter((leaf) => leaves.includes(leaf)).map(({ id }) => id);
      return { made, kept };
    };
    const own = { ...newText({ text: "own" }, { id: "own" }), at: [0.5, 0.95] };
    act(() => {
      editor.record(having({ pad: { top: 0, right: 0, bottom: 0.3, left: 0 } }));
      add(TEXT, STICKER, WASH);
      put(editor, [own]);
    });
    const all = ["t", "s", "o", "own"];
    expect(idsOf(editor.shown)).toEqual(all);
    const looks = [2, 3, 1].flatMap((zoom) => [() => editor.setCropView({ zoom }), () => editor.setArtboardView({ scale: zoom, x: 30 * zoom, y: 4 })]);
    for (const look of looks) expect(madeBy(look)).toEqual({ made: [], kept: all });
    expect(madeBy(() => root.render(<Host />))).toEqual({ made: [], kept: all });
    expect(madeBy(() => editor.setDepthFeather(0.3))).toEqual({ made: [], kept: all });
    // A drag of one, a move of it: that one.
    expect(madeBy(() => drag(editor, ["t"], { dx: 0.01, dy: 0 }))).toEqual({ made: ["t"], kept: ["s", "o", "own"] });
    expect(madeBy(() => editor.undo())).toEqual({ made: [], kept: all.slice(1) });
    // The layout is what is on the artboard's, and the geometry everything's.
    expect(madeBy(() => editor.record(having({ pad: { top: 0, right: 0, bottom: 0.4, left: 0 } })))).toEqual({ made: ["own"], kept: ["t", "s", "o"] });
    expect(madeBy(() => editor.record(having({ geometry: { angle: 3 } })))).toEqual({ made: all, kept: [] });
  });

  it("is nothing but the photo, unedited", () => {
    expect(sameOutput(outputOf(editor.shown), UNEDITED)).toBe(true);
    act(() => add(TEXT, STICKER, WASH));
    expect(sameOutput(outputOf(editor.shown), UNEDITED)).toBe(false);
  });

  // R2's question 8: a text dragged wholly past the photo's edge where there is no margin is
  // still the photo's (e2e 141), and none of it is in the file: Overwrite has nothing of it
  // to write, as the save draws nothing of it (renderPlan, the same ids).
  it("is nothing of a text on the photo dragged wholly off the artboard", () => {
    act(() => add(TEXT));
    act(() => drag(editor, ["t"], { dx: 1.6, dy: 0 }));
    const { doc } = editor.editRef.current;
    expect(photoOf(doc).children.map(({ id, anchor }) => [id, anchor.u])).toEqual([["t", expect.closeTo(1.9, 12)]]);
    expect([editor.offBoard, idsOf(editor.shown)]).toEqual([["t"], []]);
    expect(sameOutput(outputOf(editor.shown), UNEDITED)).toBe(true);
    expect(sameOutput(outputOf(editor.savedEditNow()), UNEDITED)).toBe(true);
    // Back on it, a little: in the file.
    act(() => drag(editor, ["t"], { dx: 0.98 - 1.9, dy: 0 }));
    expect([editor.offBoard, idsOf(editor.shown)]).toEqual([[], ["t"]]);
    expect(sameOutput(outputOf(editor.shown), UNEDITED)).toBe(false);
  });

  // With nothing on the artboard but the photo nothing is laid out (useLayoutEnv's env is
  // null): what is off it is told by the page's widths all the same, as the save tells it
  // (EditorOverlay gives both useLayoutEnv's measure). A line whose anchor is past the edge
  // and whose words reach back over it is in the file.
  it("is told by the widths of its words while nothing is laid out", () => {
    act(() => root.unmount());
    hostRefs = { envRef: { current: null }, measureRef: { current: corpusEnv().measure } };
    try {
      root = createRoot(stubDocument());
      act(() => root.render(<Host />));
      act(() => {
        editor.end();
        editor.seed({ s1: { w: 6048, h: 4024 }, source: { assetId: 1, path: "/a.jpg" } });
      });
      act(() => put(editor, [newText({ text: "WORDS ACROSS THE EDGE", anchor: { u: 1.04, v: 0.5 } }, { id: "w" })]));
      expect([editor.offBoard, idsOf(editor.shown)]).toEqual([[], ["w"]]);
      expect([editor.offBoardRef.current, idsOf(editor.savedEditNow())]).toEqual([[], ["w"]]);
      act(() => drag(editor, ["w"], { dx: 1.9 - 1.04, dy: 0 }));
      expect([editor.offBoard, idsOf(editor.shown)]).toEqual([["w"], []]);
      expect([editor.offBoardRef.current, idsOf(editor.savedEditNow())]).toEqual([["w"], []]);
    } finally {
      hostRefs = { envRef: ENV_REF };
    }
  });

  // What Overwrite, by what goes into the file, and the header's mark, by the edit, say of
  // a photo nothing was written of yet.
  const turned = (...turns) => () => turns.forEach((turn) => editor.record(having({ geometry: { orient: d4FromLegacy(turn) } })));
  const canvasWith = (parts) => () => editor.record(having(parts));
  // The split tool's (useSplitTool): the slices.
  const sliced = (make) => () => editor.command((doc) => make(doc, editor.layoutRef.current));
  const BEHIND = { ...TEXT, occlusion: 0.5 };
  const both = [
    ["a text", () => add(TEXT)],
    ["a sticker", () => add(STICKER)],
    ["a wash", () => add(WASH)],
    ["a layer that is being dragged in", () => editor.applyDoc((doc) => attachNode(doc, anchoredAt(TEXT, { u: 0.3, v: 0.4 })))],
    ["the softness of a layer behind the subject", () => {
      add(BEHIND);
      editor.setDepthFeather(0.3);
    }],
    ["a margin", canvasWith({ pad: { top: 0.1, right: 0, bottom: 0, left: 0 } })],
    ["the canvas's ratio", canvasWith({ aspect: "4:5" })],
    ["the photo's corners without a margin", canvasWith({ style: { radius: 12, shadow: 0 } })],
    // Without the template's margins and background: the camera alone.
    ["a camera around it", () => {
      editor.applyTemplate(CAMERA);
      editor.record(having(BARE));
      const { doc } = editor.editRef.current;
      const { size: { pad, aspect }, fill } = boardOf(doc);
      expect({ pad, aspect, fill, style: photoOf(doc).style }).toEqual(BARE);
      expect(frameOf(doc).params.mockup).toMatchObject({ layout: "screen" });
    }],
    ["a LUT", () => editor.record(having({ lut: LUT }))],
    ["a crop", () => editor.record(having({ geometry: { crop: EDIT.geometry.crop } }))],
    ["an angle", () => editor.record(having({ geometry: { angle: 7, crop: EDIT.geometry.crop } }))],
    ["a quarter turn", turned({ quarterTurns: 1 })],
    ["a half turn", turned({ quarterTurns: 2 })],
    ["a mirror", turned({ flipX: true })],
  ];
  const neither = [
    ["nothing", () => {}],
    ["a layer put in and taken out", () => {
      add(BEHIND);
      remove("t");
    }],
    ["a layer behind the subject and a softness, there and back", () => {
      add(BEHIND);
      editor.setDepthFeather(0.3);
      remove("t");
      editor.setDepthFeather(DEFAULT_FEATHER);
    }],
    ["a layer undone", () => {
      add(BEHIND);
      editor.undo();
    }],
    ["four quarter turns", turned({ quarterTurns: 1 }, { quarterTurns: 2 }, { quarterTurns: 3 }, { quarterTurns: 0 })],
    ["both mirrors and a half turn", turned({ flipX: true }, { flipX: true, flipY: true }, { flipX: true, flipY: true, quarterTurns: 2 })],
    ["the split tool's default region asked for again", sliced(resetSliceRegion)],
  ];
  const markOnly = [
    ["the softness, with nothing behind the subject", () => editor.setDepthFeather(0.3)],
    ["the softness that the layer behind the subject leaves, deleted", () => {
      add(BEHIND);
      editor.setDepthFeather(0.3);
      remove("t");
    }],
    ["the crop's ratio, with the crop it was", () => editor.record(having({ geometry: { aspect: "1:1" } }))],
    ["a LUT of no strength", () => editor.record(having({ lut: { ...LUT, strength: 0 } }))],
    ["a background without a margin", canvasWith({ fill: { kind: "solid", color: "#ffffff" } })],
    ["the photo's shadow without a margin", canvasWith({ style: { radius: 0, shadow: 12 } })],
    ["the photo's inner border without a margin", canvasWith({ style: { innerBorderWidth: 12 } })],
    ["the split tool's panels", sliced((doc, layout) => setSliceCount(doc, 2, layout))],
    ["the split tool's region", sliced((doc) => setSliceRegion(doc, { x: 0, y: 0, w: 0.5, h: 1 }))],
  ];
  it.each([
    ...both.map((row) => ["both on", ...row, [true, true]]),
    ...neither.map((row) => ["both off", ...row, [false, false]]),
    ...markOnly.map((row) => ["the mark on alone", ...row, [true, false]]),
  ])("%s: %s", (_says, _what, edit, says) => {
    act(edit);
    expect([editor.edited, !sameOutput(outputOf({ ...editor.shown, depthField: FIELD }), UNEDITED)]).toEqual(says);
  });
});
