// When an edit begins, and that it goes on over another picture of the same photo (review
// N27): the document and its history are the editor's own, the picture is this test's.

import { act, StrictMode, useEffect, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { photoOf } from "../doc/commands";
import { newText } from "../doc/newNodes";
import { UPRIGHT } from "../doc/photoDoc";
import { geometry, put } from "../doc/testing/edit";
import { useCarriedCrop } from "./useCarriedCrop";
import { useEditDocument } from "./useEditDocument";
import { useEditorView } from "./useEditorView";
import { filesOf, openingOf, useOpening } from "./useOpening";

const RAW = { asset_id: "raw", asset_type: "raw", image_path: "/raws/a.dng" };
const JPG = { asset_id: "jpg", asset_type: "image", image_path: "/photos/b.jpg" };
const THUMB = { path: "/previews/a.webp", width: 512, height: 341 };
const HD = { path: "/previews-hd/a.jpg", width: 2200, height: 1467 };
const SQUARE = { aspect: "1:1", crop: { cx: 0.4, cy: 0.5, w: 341 / 512, h: 1 } };

describe("openingOf", () => {
  it("is by the photo opened, by its file where it is in no library", () => {
    expect(openingOf({ output: JPG, source: JPG })).toBe("jpg");
    expect(openingOf({ output: { image_path: "/p/a.jpg" }, source: { image_path: "/p/a.jpg" } })).toBe("/p/a.jpg");
    expect(openingOf({ output: null, source: null })).toBe(null);
  });

  it("tells an output's own file from its original, and two outputs of one original apart", () => {
    const openings = [
      { output: JPG, source: JPG }, { output: JPG, source: RAW }, { output: { ...JPG, asset_id: "other" }, source: RAW }, { output: RAW, source: RAW },
    ].map(openingOf);
    expect(new Set(openings).size).toBe(4);
  });
});

describe("filesOf", () => {
  const paths = (patch) => filesOf({ output: JPG, source: JPG, sourcePath: JPG.image_path, copyPath: null, ...patch });

  it("are one file of a photo opened as it is; its pixels are the copy's once it is overwritten", () => {
    expect(paths()).toEqual({ originPath: JPG.image_path, outputPath: JPG.image_path, pixelPath: JPG.image_path });
    expect(paths({ copyPath: "/held/1/b.jpg" })).toEqual({ originPath: JPG.image_path, outputPath: JPG.image_path, pixelPath: "/held/1/b.jpg" });
    expect(paths({ output: RAW, source: RAW, sourcePath: HD.path })).toEqual({ originPath: RAW.image_path, outputPath: RAW.image_path, pixelPath: HD.path });
    // A photo whose file nothing says: the picture there is of it.
    expect(paths({ output: {}, source: {}, sourcePath: THUMB.path })).toEqual({ originPath: THUMB.path, outputPath: THUMB.path, pixelPath: THUMB.path });
  });

  it("are each their own of an output edited from its original, whose pixels no copy of the output has", () => {
    expect(paths({ source: RAW, sourcePath: HD.path, copyPath: "/held/1/b.jpg" }))
      .toEqual({ originPath: RAW.image_path, outputPath: JPG.image_path, pixelPath: HD.path });
  });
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

// The editor around the hook, as EditorOverlay has it: what begins an edit, what is recorded
// first, and what another picture does to it. `picture`: the one decoded, null while it loads.
let root, editor, begins;
function Editor({ output, source = output, sourcePath, picture }) {
  const edits = useEditDocument(useEditorView());
  const { editRef, historyRef, apply, mapHistory, end, seed, setPhoto } = edits;
  const isOpen = () => historyRef.current.length > 0; // its first step is the photo as it was opened
  const carried = useCarriedCrop({ previewSource: picture, editRef, apply, mapHistory });
  const begun = useOpening({
    open: !!output, opening: openingOf({ output, source }), sourcePath,
    begin() {
      begins += 1;
      carried.end();
      end();
    },
  });
  const photo = () => ({
    s1: { w: picture.width, h: picture.height },
    source: { assetId: source.asset_id, path: filesOf({ output, source, sourcePath, copyPath: null }).originPath },
  });
  useEffect(() => {
    if (!begun || !picture || isOpen()) return;
    seed({ ...photo(), slices: null });
    carried.begin(picture);
  }, [begun, picture]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    if (isOpen() && picture) setPhoto(photo());
  }, [picture]); // eslint-disable-line react-hooks/exhaustive-deps
  editor = { ...edits, begun };
  return null;
}

describe.each([["", false], [" in StrictMode", true]])("an opening%s", (_, strict) => {
  let props;
  const show = (patch) => {
    props = { ...props, ...patch };
    const element = <Editor {...props} />;
    act(() => root.render(strict ? <StrictMode>{element}</StrictMode> : element));
  };
  // The picture asked for, then decoded.
  const shown = (picture, patch) => {
    show({ ...patch, sourcePath: picture.path, picture: null });
    show({ picture });
  };
  // A crop, then a text on it: two steps after the first.
  const cropAndText = () => {
    act(() => geometry(editor, SQUARE));
    act(() => put(editor, [newText({ text: "kept", anchor: { u: 0.4, v: 0.5 } }, { id: "t" })]));
  };
  const texts = () => photoOf(editor.edit.doc).children.map(({ text }) => text);
  const geometryNow = () => photoOf(editor.edit.doc).geometry;
  const steps = () => [editor.historyIndex, editor.history.length];

  beforeEach(() => {
    begins = 0;
    props = { output: null, sourcePath: null, picture: null };
    root = createRoot(stubDocument());
    show();
  });
  afterEach(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  });

  it("begins once it has a picture; until then the edit there is, is the photo before's", () => {
    shown({ ...HD, path: JPG.image_path }, { output: JPG });
    cropAndText();
    show({ output: RAW, sourcePath: null, picture: null }); // its HD is being made
    expect([editor.begun, texts(), begins]).toEqual([false, ["kept"], 1]);
    shown(HD);
    expect([editor.begun, texts(), steps(), begins]).toEqual([true, [], [0, 1], 2]);
  });

  // An HD preview that failed at first and was made after all; and one the grid's row had by
  // the time the photo was opened again, from an agent say, with the editor still on it.
  it.each([["after a wait for it", true], ["at once", false]])("keeps the edit when another picture of the photo comes, %s", (_how, waits) => {
    shown(THUMB, { output: RAW });
    cropAndText();
    act(() => editor.undo());
    if (waits) show({ sourcePath: null, picture: null });
    shown(HD, { output: { ...RAW, preview_hd_path: HD.path } });
    expect([editor.begun, begins, steps()]).toEqual([true, 1, [1, 3]]);
    expect(geometryNow()).toMatchObject(SQUARE);
    act(() => editor.redo());
    expect(texts()).toEqual(["kept"]);
    act(() => editor.undo());
    act(() => editor.undo());
    expect([steps(), geometryNow().crop, editor.edited]).toEqual([[0, 3], UPRIGHT.crop, false]);
    expect(editor.edit.doc.sources.s1).toMatchObject({ assetId: "raw", path: RAW.image_path, s1Aspect: HD.width / HD.height });
  });

  it("is another once the same photo is opened again", () => {
    shown(THUMB, { output: RAW });
    cropAndText();
    show({ output: null });
    expect(editor.begun).toBe(false);
    show({ output: RAW });
    expect([editor.begun, texts(), steps(), begins]).toEqual([true, [], [0, 1], 2]);
  });

  // What was saved over the photo is in its file now: the edit is not to be laid on it again.
  it("is another once the photo is shown again after one that never had a picture", () => {
    shown({ ...HD, path: JPG.image_path }, { output: JPG });
    cropAndText();
    show({ output: RAW, sourcePath: null, picture: null });
    show({ output: JPG, sourcePath: JPG.image_path });
    show({ picture: { ...HD, path: JPG.image_path } });
    expect([editor.begun, texts(), steps(), begins]).toEqual([true, [], [0, 1], 2]);
    expect(geometryNow()).toMatchObject({ aspect: UPRIGHT.aspect, crop: UPRIGHT.crop });
  });

  it("is another for each output of one original, whose picture is there already", () => {
    shown(HD, { output: JPG, source: RAW });
    cropAndText();
    show({ output: { ...JPG, asset_id: "other", image_path: "/photos/c.jpg" } });
    expect([editor.begun, texts(), steps(), begins]).toEqual([true, [], [0, 1], 2]);
  });
});
