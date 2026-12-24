// What a save is given of the edit, on the editor's own hook and React.

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_FEATHER, createGroup } from "../../../../shared/editDocument.mjs";
import { featherOf, photoOf, setNodeFields } from "../doc/commands";
import { componentFromBuiltin } from "../doc/components";
import { resetSliceRegion, setSliceCount, setSliceRegion } from "../doc/slices";
import { frameOf } from "../doc/frameCommands";
import { gathered } from "../doc/nodeTree";
import { BASE_STATE } from "../state/editorStateModel";
import { UNEDITED, outputOf, sameOutput } from "../state/savedOutput";
import { useEditDocument } from "../state/useEditDocument";
import { useEditorView } from "../state/useEditorView";
import { createDefaultLayer, createOverlayLayer, createStickerLayer } from "../textState";
import { layerDrawer } from "./drawLayers";
import { savedEdit, savedGroups } from "./saveArgs";
import { corpusEnv } from "./testing/saveCorpus";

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
  const {
    editorState, editorStateRef, layers, layersRef, depthFeather, depthFeatherRef, layout, layoutRef, offBoard, offBoardRef, ...edits
  } = useEditDocument(useEditorView(), hostRefs);
  editor = {
    ...edits,
    layoutRef,
    shown: savedEdit({
      state: editorState, layers, groups: savedGroups(edits.edit.doc, { offBoard, isAgain: false }), depthFeather, layout, offBoard, lutRevision: editorState.lut && "v2",
    }),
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
      ...savedEdit({
        state: editorStateRef.current, layers: layersRef.current,
        groups: savedGroups(edits.editRef.current.doc, { offBoard: offBoardRef.current, isAgain: false }), depthFeather: depthFeatherRef.current, layout: layoutRef.current, offBoard: offBoardRef.current,
        lutRevision: editorStateRef.current.lut && "v2",
      }),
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
  ...BASE_STATE,
  quarterTurns: 1, flipX: true, freeAngle: 7, crop: { cx: 0.4, cy: 0.55, w: 0.5, h: 0.4 },
  canvas: {
    pad: { top: 0.1, right: 0, bottom: 0.2, left: 0 },
    bg: { mode: "blur", blur: 40 },
    scrim: { position: "bottom", opacity: 0.5 },
    aspect: "4:5",
    photo: { radius: 12, shadow: 30 },
    mockup: { id: "sony-a7-iv", fit: "contain", rotation: 0, reflection: false, exposure: 0, radius: 0 },
  },
  lut: LUT,
};
const CAMERA = componentFromBuiltin({ id: "camera-screen-plain" });
const LAYERS = [
  { ...createDefaultLayer({ text: "t", x: 0.3, y: 0.4 }), id: "t" },
  { ...createStickerLayer({ stickerPath: "data:s", naturalWidth: 9, naturalHeight: 6 }, { x: 0.5, y: 0.5, scale: 0.1 }), id: "s" },
  { ...createOverlayLayer({ mode: "solid", color: "#000000" }), id: "o" },
];

let root, editor, stickerImageCache, grader;
beforeEach(() => {
  stickerImageCache = new Map();
  grader = vi.fn((lut) => lut && (async () => lut.id));
  root = createRoot(stubDocument());
  act(() => root.render(<Host />));
  act(() => {
    editor.end();
    editor.seed(BASE_STATE, { s1: { w: 6048, h: 4024 }, source: { assetId: 1, path: "/a.jpg" } });
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

// Finding F21: a save took what had been rendered.
describe("a save asked for in the tick of an edit", () => {
  // The camera is the template's, put on by its commands: the state's says nothing of it.
  // An old frame's scrim is that template's element, drawn as a layer (legacy.js).
  function editAndAsk(alsoAsk = () => {}) {
    let asked;
    act(() => {
      editor.applyTemplate(CAMERA);
      editor.setMockup(EDIT.canvas.mockup);
      editor.record(EDIT);
      editor.commitLayers(() => LAYERS);
      editor.setDepthFeather(0.2);
      asked = { save: editor.buildSave(), edit: editor.savedEditNow() };
      alsoAsk();
      expect(editor.shown).toMatchObject({ quarterTurns: 0, layers: [], lut: null, depthFeather: 0.08 }); // not rendered yet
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
    const { transition } = editor.editRef.current;
    expect(save.doc).toBe(doc);
    expect(save.env.layout).toBe(layout);
    expect(layout).toEqual(transition.layoutOf(doc));
    const { depthField, ...drawn } = edit;
    expect(savedEdit({ state: transition.state(doc), layers: transition.layers(doc), depthFeather: featherOf(doc), layout, lutRevision: "v2" })).toEqual(drawn);
    expect(depthField).toBe(FIELD);
    expect(featherOf(doc)).toBe(0.2);
  });

  it("is given all of it, and what it is told of the photo", () => {
    const { save, edit } = editAndAsk();
    const { normalizedCrop, layers, isLayerRenderable, ...rest } = edit;
    expect(rest).toEqual({
      depthField: FIELD, depthFeather: 0.2,
      quarterTurns: 1, flipX: true, flipY: false, freeAngle: 7,
      canvasPad: EDIT.canvas.pad, layoutPad: editor.layoutRef.current.pad, canvasBg: EDIT.canvas.bg,
      canvasAspect: "4:5", canvasPhoto: EDIT.canvas.photo, canvasMockup: frameOf(editor.edit.doc).params.mockup,
      lut: LUT, lutRevision: "v2", groups: [], offBoard: [], // nothing of the user's is wholly off the artboard
      exportScale: null, // the photo's own size
    });
    expect(rest.canvasMockup).toMatchObject(EDIT.canvas.mockup);
    // The margins the preview is laid out with: the user's, out from the camera's body and
    // widened to the ratio.
    for (const edge of ["top", "right", "bottom", "left"]) expect(rest.layoutPad[edge]).toBeGreaterThan(EDIT.canvas.pad[edge]);
    for (const [side, value] of Object.entries({ x: 0.15, y: 0.35, width: 0.5, height: 0.4 })) expect(normalizedCrop[side]).toBeCloseTo(value, 12);
    expect(layers).toEqual(LAYERS.map((layer) => expect.objectContaining(layer)));
    expect(layers.map(isLayerRenderable)).toEqual([true, true, true]);
    expect(isLayerRenderable({ type: "image" })).toBe(false);
    // The photo, its depth, the pictures and the LUT's grade the file is drawn with.
    const { sid } = photoOf(save.doc).source;
    expect(save.photo).toEqual({ sid, picture: PICTURE, pixelPath: "/held/1/a.jpg" });
    expect(save.env.depth).toEqual({ [sid]: FIELD });
    expect([save.env.pictures.loadLayerPictures, save.env.pictures.drawLayersToCtx].map((draw) => typeof draw)).toEqual(["function", "function"]);
    expect(save.env.grade).toBe(grader);
    expect(photoOf(save.doc).adjustments).toEqual([expect.objectContaining({ lut: expect.objectContaining({ id: LUT.id }) })]);
  });

  it("is with how its layers are grouped by now", () => {
    let edit;
    act(() => {
      editor.commitLayers(() => LAYERS);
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
    expect(editor.shown.layers).toBe(edit.layers);
  });

  it("is not changed by what is edited after it", () => {
    const { save, edit: { layers, normalizedCrop, canvasPad, lut, ...rest } } = editAndAsk();
    const before = structuredClone({ layers, normalizedCrop, canvasPad, lut, doc: save.doc });
    act(() => {
      editor.record({ ...BASE_STATE, lut: { ...LUT, strength: 1 } });
      editor.commitLayers(() => []);
      editor.undo();
      editor.end();
    });
    expect({ layers, normalizedCrop, canvasPad, lut, doc: save.doc }).toEqual(before);
    expect(rest).toMatchObject({ quarterTurns: 1, flipX: true, freeAngle: 7 });
  });

  // A template around a camera, hidden in the layers panel (U1): the artboard is the photo
  // and the margins, and so is the file, without the camera the template still has.
  it("of a hidden camera is the artboard without it, as the preview has it", () => {
    act(() => {
      editor.applyTemplate(CAMERA);
      editor.record({ ...BASE_STATE, canvas: { ...BASE_STATE.canvas, pad: { top: 0.1, right: 0.1, bottom: 0.1, left: 0.1 } } });
    });
    const shown = editor.savedEditNow();
    act(() => editor.command((doc) => setNodeFields(doc, "frame", { visible: false })));
    const hidden = editor.savedEditNow();
    expect(frameOf(editor.edit.doc).params.mockup).toBeTruthy();
    expect(shown.canvasMockup).toMatchObject({ layout: "screen" });
    expect(hidden.canvasMockup).toBe(null);
    expect(hidden.layoutPad).toBe(editor.layoutRef.current.pad);
    expect(editor.buildSave().env.layout).toBe(editor.layoutRef.current);
    for (const edge of ["top", "right", "bottom", "left"]) {
      expect(hidden.layoutPad[edge]).toBeCloseTo(0.1, 12);
      expect(shown.layoutPad[edge]).toBeGreaterThan(hidden.layoutPad[edge]);
    }
    expect(editor.shown).toMatchObject({ canvasMockup: null, layoutPad: hidden.layoutPad });
  });

  it("has the stickers' pictures there were, when the editor has let go of them", async () => {
    stickerImageCache.set("data:s", { complete: true });
    const { save, edit } = editAndAsk();
    stickerImageCache.clear();
    // With no Image here to load one by.
    await expect(save.env.pictures.loadLayerPictures(edit.layers)).resolves.toBeUndefined();
  });
});

describe("what goes into the file", () => {
  it("is nothing but the photo, unedited", () => {
    expect(sameOutput(outputOf(editor.shown), UNEDITED)).toBe(true);
    act(() => editor.commitLayers(() => LAYERS));
    expect(sameOutput(outputOf(editor.shown), UNEDITED)).toBe(false);
  });

  // R2's question 8: a text dragged wholly past the photo's edge where there is no margin is
  // still the photo's (e2e 141), and none of it is in the file: Overwrite has nothing of it
  // to write, as the save draws nothing of it (renderPlan, the same ids).
  it("is nothing of a text on the photo dragged wholly off the artboard", () => {
    const [words] = LAYERS;
    act(() => editor.commitLayers(() => [words]));
    act(() => editor.commitLayers((layers) => layers.map((layer) => ({ ...layer, x: 1.9 }))));
    const { doc } = editor.editRef.current;
    expect(photoOf(doc).children.map(({ id }) => id)).toEqual([words.id]);
    expect(editor.shown.offBoard).toEqual([words.id]);
    expect(sameOutput(outputOf(editor.shown), UNEDITED)).toBe(true);
    expect(sameOutput(outputOf(editor.savedEditNow()), UNEDITED)).toBe(true);
    // Back on it, a little: in the file.
    act(() => editor.commitLayers((layers) => layers.map((layer) => ({ ...layer, x: 0.98 }))));
    expect(editor.shown.offBoard).toEqual([]);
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
        editor.seed(BASE_STATE, { s1: { w: 6048, h: 4024 }, source: { assetId: 1, path: "/a.jpg" } });
      });
      const words = { ...createDefaultLayer({ text: "WORDS ACROSS THE EDGE", x: 1.04, y: 0.5 }), id: "w" };
      act(() => editor.commitLayers(() => [words]));
      expect(editor.shown.offBoard).toEqual([]);
      expect(editor.savedEditNow().offBoard).toEqual([]);
      act(() => editor.commitLayers((layers) => layers.map((layer) => ({ ...layer, x: 1.9 }))));
      expect(editor.shown.offBoard).toEqual(["w"]);
      expect(editor.savedEditNow().offBoard).toEqual(["w"]);
    } finally {
      hostRefs = { envRef: ENV_REF };
    }
  });

  // What Overwrite, by what goes into the file, and the header's mark, by the edit, say of
  // a photo nothing was written of yet.
  const turned = (...turns) => () => turns.forEach((turn) => editor.record({ ...BASE_STATE, ...turn }));
  const canvasWith = (patch) => () => editor.record({ ...BASE_STATE, canvas: { ...BASE_STATE.canvas, ...patch } });
  // The split tool's (useSplitTool): the slices are the document's, of none of the state.
  const sliced = (make) => () => editor.command((doc) => make(doc, editor.layoutRef.current));
  const BEHIND = [{ ...LAYERS[0], zPosition: 0.5 }];
  const both = [
    ["a text", () => editor.commitLayers(() => [LAYERS[0]])],
    ["a sticker", () => editor.commitLayers(() => [LAYERS[1]])],
    ["a wash", () => editor.commitLayers(() => [LAYERS[2]])],
    ["a layer that is being dragged in", () => editor.applyLayers(() => [LAYERS[0]])],
    ["the softness of a layer behind the subject", () => {
      editor.commitLayers(() => BEHIND);
      editor.setDepthFeather(0.3);
    }],
    ["a margin", canvasWith({ pad: { top: 0.1, right: 0, bottom: 0, left: 0 } })],
    ["the canvas's ratio", canvasWith({ aspect: "4:5" })],
    // Without the template's margins and background: the camera alone.
    ["a camera around it", () => {
      const stateNow = () => editor.editRef.current.transition.state(editor.editRef.current.doc);
      editor.applyTemplate(CAMERA);
      editor.record({ ...stateNow(), canvas: BASE_STATE.canvas });
      expect(stateNow().canvas).toEqual({ ...BASE_STATE.canvas, mockup: expect.objectContaining({ layout: "screen" }) });
    }],
    ["a LUT", () => editor.record({ ...BASE_STATE, lut: LUT })],
    ["a crop", () => editor.record({ ...BASE_STATE, crop: EDIT.crop })],
    ["an angle", () => editor.record({ ...BASE_STATE, freeAngle: 7, crop: EDIT.crop })],
    ["a quarter turn", turned({ quarterTurns: 1 })],
    ["a half turn", turned({ quarterTurns: 2 })],
    ["a mirror", turned({ flipX: true })],
  ];
  const neither = [
    ["nothing", () => {}],
    ["a layer put in and taken out", () => {
      editor.commitLayers(() => BEHIND);
      editor.commitLayers(() => []);
    }],
    ["a layer behind the subject and a softness, there and back", () => {
      editor.commitLayers(() => BEHIND);
      editor.setDepthFeather(0.3);
      editor.commitLayers(() => []);
      editor.setDepthFeather(DEFAULT_FEATHER);
    }],
    ["a layer undone", () => {
      editor.commitLayers(() => BEHIND);
      editor.undo();
    }],
    ["four quarter turns", turned({ quarterTurns: 1 }, { quarterTurns: 2 }, { quarterTurns: 3 }, { quarterTurns: 0 })],
    ["both mirrors and a half turn", turned({ flipX: true }, { flipX: true, flipY: true }, { flipX: true, flipY: true, quarterTurns: 2 })],
    ["the split tool's default region asked for again", sliced(resetSliceRegion)],
  ];
  const markOnly = [
    ["the softness, with nothing behind the subject", () => editor.setDepthFeather(0.3)],
    ["the softness that the layer behind the subject leaves, deleted", () => {
      editor.commitLayers(() => BEHIND);
      editor.setDepthFeather(0.3);
      editor.commitLayers(() => []);
    }],
    ["the crop's ratio, with the crop it was", () => editor.record({ ...BASE_STATE, aspectKey: "1:1" })],
    ["a LUT of no strength", () => editor.record({ ...BASE_STATE, lut: { ...LUT, strength: 0 } })],
    ["a background without a margin", canvasWith({ bg: { mode: "solid", color: "#ffffff" } })],
    ["the photo's corners without a margin", canvasWith({ photo: { radius: 12, shadow: 0 } })],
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
