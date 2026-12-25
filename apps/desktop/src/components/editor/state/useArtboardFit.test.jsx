// When the artboard's view is fitted anew, with the hooks in the order the editor has
// them, and what of it there is to be seen on the way.

import { setImmediate } from "node:timers";
import { useLayoutEffect, useMemo } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { d4SwapsAxes } from "../../../../shared/editGeometry.mjs";
import { setCrop, setMargins, setRatio } from "../doc/canvasCommands";
import { boardOf, photoOf } from "../doc/commands";
import { newText } from "../doc/newNodes";
import { UPRIGHT } from "../doc/photoDoc";
import { attach } from "../doc/testing/overPhoto";
import { getBasePlacement, getStageBounds, transformOutputView } from "../imageMath";
import { laidOut } from "../render/testing/legacyCuts";
import { carryCrop, turnedSize } from "./cropGestures";
import { baseViewFor, fitTransformFor, placeEdit, viewOnPicture } from "./editorView";
import { useArtboardFit } from "./useArtboardFit";
import { useCarriedCrop } from "./useCarriedCrop";
import { useEditDocument } from "./useEditDocument";
import { useEditorView } from "./useEditorView";
import { useEditorViewport } from "./useEditorViewport";

const LARGE = { width: 1440, height: 860 };
const SMALL = { width: 1140, height: 700 };
// A RAW's embedded JPEG, and its own render of another shape.
const EMBEDDED = { width: 2200, height: 1238 };
const RENDER = { width: 2200, height: 1650 };
const CROPPED = { ...UPRIGHT, crop: { cx: 0.4, cy: 0.5, w: 0.2, h: 0.6 } };
const to = (geometry) => (doc, { head }) => setCrop(doc, geometry, { head });

const on = { addEventListener: () => {}, removeEventListener: () => {}, appendChild: () => {}, removeChild: () => {}, insertBefore: () => {} };
let root, editor, measure, turn, commits;
beforeEach(() => {
  const node = { ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", style: {}, getBoundingClientRect: () => ({ left: 0, top: 0 }) };
  const document = { ...on, nodeType: 9, createElement: () => ({ ...node, ownerDocument: document, setAttribute: () => {} }) };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("ResizeObserver", class {
    constructor(run) { measure = (size) => run([{ contentRect: size }]); }
    observe() {}
    disconnect() {}
  });
  commits = [];
  turn = 0;
  root = createRoot({ ...node, ownerDocument: document });
});
afterEach(async () => {
  root.unmount();
  await rest();
  vi.unstubAllGlobals();
});

// What has been asked of React is done, and everything that follows from it; `turn`
// counts the tasks of the event loop it takes. The browser paints between two of them,
// never in the middle of one.
async function rest() {
  for (let i = 0; i < 30; i += 1) {
    turn += 1;
    await new Promise((done) => setImmediate(done));
  }
}

function Editor({ source, kind, inset = 0, sid = "s1", stay = "first" }) {
  const view = useEditorView();
  const edits = useEditDocument(view);
  const { edit, geometryRef, layout, layoutRef, editRef, apply, mapHistory } = edits;
  const { geometry } = photoOf(edit.doc);
  const { q } = geometry.orient;
  const transformedPreview = useMemo(() => source && turnedSize({ orient: { q, flop: false } }, source), [source, q]);
  const viewport = useEditorViewport({ open: true, transformedPreview, geometry, kind, cropZoom: view.cropView.zoom, pad: layout.pad, inset });
  const { viewportSize, placement, outputView } = viewport;
  const rect = baseViewFor(kind, outputView)?.rect ?? null;
  const carried = useCarriedCrop({ previewSource: sid === "s1" ? source : null, editRef, apply, mapHistory });
  const fitTransform = () => fitTransformFor(
    kind, { ...geometryRef.current, pad: layoutRef.current.pad }, { transformedPreview, viewportSize, placement },
  );
  useArtboardFit({
    stay, kind, picture: { sid, preview: source }, rect, viewportSize, turned: d4SwapsAxes(geometry.orient),
    fit: () => view.setArtboardView(fitTransform()),
    onPicture: (before, after) => view.setArtboardView((now) => viewOnPicture(now, before, after, fitTransform())),
  });
  useLayoutEffect(() => {
    commits.push({ turn, rect: outputView && transformOutputView(outputView, view.artboardView).rect });
  });
  editor = { ...view, ...edits, ...viewport, carried, fitTransform };
  return <div ref={viewport.viewportRef} />;
}
const show = (source = EMBEDDED, kind = "artboard", inset = 0, sid = "s1", stay) => root.render(<Editor source={source} kind={kind} inset={inset} sid={sid} stay={stay} />);
const fitted = (geometry, source, viewportSize) => {
  const transformedPreview = turnedSize(geometry, source);
  const laid = laidOut({ ...geometry, canvas: {} }, transformedPreview);
  const placement = getBasePlacement(viewportSize, transformedPreview);
  return transformOutputView(
    placeEdit(laid, 1, transformedPreview, placement).outputView,
    fitTransformFor("artboard", laid, { transformedPreview, viewportSize, placement }),
  ).rect;
};

// Opened and cropped, in this tool.
async function open(kind) {
  show(EMBEDDED, kind);
  await rest();
  measure(LARGE);
  await rest();
  editor.setPhoto({ s1: { w: EMBEDDED.width, h: EMBEDDED.height }, source: null });
  editor.record(to(CROPPED), { zoom: 4 });
  editor.carried.begin(EMBEDDED);
  await rest();
  commits.length = 0;
}

describe("the artboard's view", () => {
  it("of a window made another size is fitted before anything of it is seen", async () => {
    await open("workspace");
    show(EMBEDDED, "artboard");
    await rest();
    expect(commits.at(-1).rect).toEqual(fitted(CROPPED, EMBEDDED, LARGE));
    for (const size of [SMALL, LARGE]) {
      commits.length = 0;
      measure(size);
      await rest();
      expect(commits.at(-1).rect).toEqual(fitted(CROPPED, EMBEDDED, size));
      // The photo in its new place and the view as it was are one commit, the fit the
      // next: in the same task.
      expect([...new Set(commits.map((commit) => commit.turn))]).toHaveLength(1);
    }
  });

  it("of the layers panel opened or closed is fitted as for a window made another size", async () => {
    await open("artboard");
    editor.setArtboardView({ scale: 3, x: 9, y: 9 });
    await rest();
    for (const inset of [264, 0]) {
      commits.length = 0;
      show(EMBEDDED, "artboard", inset);
      await rest();
      expect(editor.viewportSize).toEqual({ ...LARGE, left: inset });
      expect(commits.at(-1).rect).toEqual(fitted(CROPPED, EMBEDDED, { ...LARGE, left: inset }));
      expect([...new Set(commits.map((commit) => commit.turn))]).toHaveLength(1);
    }
    // Open, it is right of the panel: as wide as a window 264 px narrower, as far right.
    const narrower = fitted(CROPPED, EMBEDDED, { ...LARGE, width: LARGE.width - 264 });
    const opened = fitted(CROPPED, EMBEDDED, { ...LARGE, left: 264 });
    expect(opened.width).toBeCloseTo(narrower.width, 9);
    expect(opened.x - narrower.x).toBeCloseTo(264, 9);
  });

  it("of another tool is fitted in the commit that shows it", async () => {
    await open("workspace");
    editor.setArtboardView({ scale: 3, x: 9, y: 9 });
    await rest();
    commits.length = 0;
    show(EMBEDDED, "artboard");
    await rest();
    expect(commits[0].rect).toEqual(fitted(CROPPED, EMBEDDED, LARGE));
  });

  // The undo in the press of a key, the tool picked later in no event at all, as once a
  // template is there that was awaited.
  it.each([["nothing", 0], ["the layers alone", 1]])("of another tool is fitted after an undo and a redo of %s too", async (_of, steps) => {
    await open("workspace");
    if (steps) attach(editor, { node: newText({ text: "t" }, { id: "t" }), at: { x: 0.5, y: 0.5 } });
    await rest();
    expect(editor.history).toHaveLength(1 + steps);
    for (const step of [editor.undo, editor.redo]) {
      window.event = { type: "keydown" };
      editor.stepWithView(step, editor.editRef, () => { throw new Error("nothing to fit"); });
      window.event = undefined;
      await rest();
    }
    show(EMBEDDED, "artboard");
    await rest();
    expect(commits.at(-1).rect).toEqual(fitted(CROPPED, EMBEDDED, LARGE));
  });

  it("is fitted to the crop an undo and a redo bring back", async () => {
    await open("artboard");
    const wide = { ...CROPPED, crop: { cx: 0.5, cy: 0.5, w: 0.9, h: 0.3 } };
    editor.record(to(wide));
    await rest();
    for (const [step, geometry] of [["undo", CROPPED], ["redo", wide]]) {
      editor.stepWithView(editor[step], editor.editRef, editor.fitTransform);
      await rest();
      expect(commits.at(-1).rect).toEqual(fitted(geometry, EMBEDDED, LARGE));
    }
  });

  // Two undos before React gets to either: each fits the layout there is after it, not the
  // one the last leaves.
  it("is fitted in the margins the document is laid out with after the step", async () => {
    await open("artboard");
    editor.record((doc, { head }) => setRatio(setMargins(doc, { top: 0.1, right: 0.1, bottom: 0.6, left: 0.1 }, head), "9:16", head));
    await rest();
    expect(editor.layoutRef.current.pad.left).toBeGreaterThan(0.11); // widened to the ratio
    const stage = getStageBounds(LARGE);
    for (const [step, ratio] of [["undo", (0.2 * EMBEDDED.width) / (0.6 * EMBEDDED.height)], ["redo", 9 / 16]]) {
      editor.stepWithView(editor[step], editor.editRef, editor.fitTransform);
      await rest();
      const { x, y, width, height } = commits.at(-1).rect;
      expect(width / height).toBeCloseTo(ratio, 9);
      expect(height).toBeCloseTo(0.94 * stage.height, 9);
      expect([x + width / 2, y + height / 2]).toEqual([expect.closeTo(editor.placement.centerX, 6), expect.closeTo(editor.placement.centerY, 6)]);
    }
    // To the frame, then past it.
    editor.record((doc, { head }) => setRatio(doc, "1:1", head));
    await rest();
    const { undo, editRef, fitTransform } = editor;
    for (const aspect of ["9:16", null]) {
      editor.stepWithView(undo, editRef, fitTransform);
      expect(boardOf(editRef.current.doc).size.aspect).toBe(aspect);
    }
    await rest();
    expect(commits.at(-1).rect).toEqual(fitted(CROPPED, EMBEDDED, LARGE));
  });

  it("of a photo turned onto its side is fitted to that", async () => {
    await open("artboard");
    const turned = { ...CROPPED, orient: { q: 1, flop: false } };
    editor.apply(to(turned));
    await rest();
    expect(commits.at(-1).rect).toEqual(fitted(turned, EMBEDDED, LARGE));
  });

  // The geometry has a mirror top to bottom as one left to right and half a turn.
  it("of a photo mirrored, or turned upside down, is where it was: the picture is as large as before", async () => {
    await open("artboard");
    const moved = { scale: 3, x: 9, y: 9 };
    for (const [from, then] of [[[0, false], [2, true]], [[0, false], [2, false]], [[1, false], [3, true]]]) {
      const at = ([turns, flop]) => to({ ...CROPPED, orient: { q: turns, flop } });
      editor.apply(at(from));
      await rest();
      editor.setArtboardView(moved);
      await rest();
      editor.apply(at(then));
      await rest();
      expect(editor.artboardView).toEqual(moved);
    }
  });

  it("of another rendition is fitted to the crop as it is on that", async () => {
    await open("artboard");
    show(null);
    await rest();
    show(RENDER);
    await rest();
    const carried = carryCrop(CROPPED, EMBEDDED, RENDER, true);
    expect(carried.crop).not.toEqual(CROPPED.crop);
    expect(commits.at(-1).rect).toEqual(fitted(carried, RENDER, LARGE));
  });

  // Held until it was ready, and put in the place of the one there was.
  it("of another rendition is fitted to it with no moment of none in between too", async () => {
    await open("artboard");
    editor.setArtboardView({ scale: 3, x: 9, y: 9 });
    await rest();
    commits.length = 0;
    show(RENDER);
    await rest();
    expect(commits.at(-1).rect).toEqual(fitted(carryCrop(CROPPED, EMBEDDED, RENDER, true), RENDER, LARGE));
    expect([...new Set(commits.map((commit) => commit.turn))]).toHaveLength(1);
  });

  describe("of another picture made of the photo", () => {
    const MOVED = { scale: 3, x: 9, y: 9 };
    const seen = (from, to) => {
      for (const side of ["x", "y", "width", "height"]) expect(to[side]).toBeCloseTo(from[side], 6);
    };

    it("stays where it is for an output of the same shape, in the commit that shows it", async () => {
      await open("artboard");
      editor.setArtboardView(MOVED);
      await rest();
      const before = commits.at(-1).rect;
      commits.length = 0;
      show({ ...EMBEDDED }, "artboard", 0, "s2");
      await rest();
      seen(before, commits[0].rect);
      expect(editor.artboardView).toEqual(MOVED);
    });

    it("is fitted for one of another, in the commit that shows it, and by the way back", async () => {
      await open("artboard");
      for (const [picture, sid] of [[RENDER, "s2"], [EMBEDDED, "s1"]]) {
        editor.setArtboardView(MOVED);
        await rest();
        commits.length = 0;
        show(picture, "artboard", 0, sid);
        await rest();
        expect(commits[0].rect).toEqual(fitted(CROPPED, picture, LARGE));
        expect(commits.at(-1).rect).toEqual(commits[0].rect);
      }
    });

    // One that was let go of and is read again: there is none for a while.
    describe("that is read again", () => {
      let before;
      async function gone() {
        await open("artboard");
        editor.setArtboardView(MOVED);
        await rest();
        before = commits.at(-1).rect;
        show(null, "artboard", 0, "s2");
        await rest();
        commits.length = 0;
      }

      it("stays where it is for one of the same shape, in the commit that shows it", async () => {
        await gone();
        show({ width: 1100, height: 619 }, "artboard", 0, "s2");
        await rest();
        seen(before, commits[0].rect);
        seen(before, commits.at(-1).rect);
      });

      it("is fitted for one of another, in the commit that shows it", async () => {
        await gone();
        show(RENDER, "artboard", 0, "s2");
        await rest();
        expect(commits[0].rect).toEqual(fitted(CROPPED, RENDER, LARGE));
        expect(commits.at(-1).rect).toEqual(commits[0].rect);
      });

      it("stays where it is by the way back, where that one never came", async () => {
        await gone();
        show(EMBEDDED);
        await rest();
        seen(before, commits[0].rect);
        expect(editor.artboardView).toEqual(MOVED);
      });

      it("is fitted by the way back to an output of another shape, where that one never came", async () => {
        await gone();
        const whole = { ...CROPPED, crop: { cx: 0.5, cy: 0.5, w: 1, h: 1 } };
        editor.apply(to(whole));
        show(EMBEDDED);
        await rest();
        expect(commits.at(-1).rect).toEqual(fitted(whole, EMBEDDED, LARGE));
      });

      it("is fitted once it is there to a stage made another size meanwhile", async () => {
        await gone();
        measure(SMALL);
        await rest();
        show(EMBEDDED, "artboard", 0, "s2");
        await rest();
        expect(commits.at(-1).rect).toEqual(fitted(CROPPED, EMBEDDED, SMALL));
      });

      it("is fitted once it is there in a tool that was opened meanwhile", async () => {
        await open("workspace");
        editor.setArtboardView(MOVED);
        await rest();
        for (const kind of ["workspace", "artboard"]) {
          show(null, kind, 0, "s2");
          await rest();
        }
        commits.length = 0;
        show(EMBEDDED, "artboard", 0, "s2");
        await rest();
        expect(commits[0].rect).toEqual(fitted(CROPPED, EMBEDDED, LARGE));
      });

      it("is fitted for another photo, whatever picture of it is shown", async () => {
        await open("artboard");
        editor.setArtboardView(MOVED);
        await rest();
        for (const picture of [null, EMBEDDED]) {
          show(picture, "artboard", 0, "s2", "second");
          await rest();
        }
        expect(commits.at(-1).rect).toEqual(fitted(CROPPED, EMBEDDED, LARGE));
      });
    });
  });
});
