// Which panel Properties shows for what is selected, and each panel's sections in order.

import { describe, expect, it } from "vitest";
import { createGroup } from "../../../../shared/editDocument.mjs";
import { boardOf, photoOf, setBoardChildren } from "../doc/commands";
import { componentFromBuiltin } from "../doc/components";
import { componentOf, frameOf } from "../doc/frameCommands";
import { FRAME_ID } from "../doc/legacy";
import { elementKeys } from "../doc/resolveInstance";
import { openBoard, ownText } from "../doc/testing/boardEdit";
import { createDefaultLayer } from "../textState";
import { kindsOf, panelFor, panelOf, sectionsOf } from "./panelOf";

const edit = openBoard()
  .template(componentFromBuiltin({ id: "bar-id" }))
  .add(ownText())
  .attach(createDefaultLayer({ id: "on it", text: "on it", x: 0.5, y: 0.5 }));
const doc = setBoardChildren(edit.doc, [...boardOf(edit.doc).children, createGroup({ id: "g", children: [] })]);
const IDS = {
  artboard: boardOf(doc).id,
  photo: photoOf(doc).id,
  attached: "on it",
  placed: "mine",
  group: "g",
  instance: frameOf(doc).id,
  element: `${FRAME_ID}/${elementKeys(componentOf(doc, frameOf(doc)))[0]}`,
};
const KINDS = Object.keys(IDS);

describe("Properties' panel", () => {
  it("knows each kind of row by its id, and leaves out what names nothing", () => {
    expect(kindsOf(doc, Object.values(IDS))).toEqual(KINDS);
    expect(kindsOf(doc, new Set(["gone", IDS.photo, `${FRAME_ID}/no-such`]))).toEqual(["photo"]);
  });

  it("is the artboard's with nothing, the photo's, the instance's, a group's, a layer's, and multi for two", () => {
    const panels = Object.fromEntries(KINDS.map((kind) => [kind, panelOf(doc, [IDS[kind]])]));
    expect(panels).toEqual({
      artboard: "artboard", photo: "image", attached: "layer", placed: "layer", group: "group", instance: "instance", element: "layer",
    });
    expect(panelOf(doc, new Set())).toBe("artboard");
    expect(panelOf(doc, new Set(["gone"]))).toBe("artboard");
    expect(panelOf(doc, new Set([IDS.attached, IDS.placed]))).toBe("multi");
    expect(panelOf(doc, new Set([IDS.photo, IDS.artboard]))).toBe("multi");
    expect(panelFor(["photo", "photo"])).toBe("multi");
    expect(panelOf(doc, ["g", IDS.placed])).toBe("multi");
  });
});

describe("each panel's sections", () => {
  it("are in the panel's order, with what there is", () => {
    expect(sectionsOf("artboard")).toEqual(["templates", "artboard", "add"]);
    expect(sectionsOf("artboard", { camera: true })).toEqual(["templates", "artboard", "camera", "add"]);
    expect(sectionsOf("instance")).toEqual(["templates"]);
    expect(sectionsOf("instance", { camera: true })).toEqual(["templates", "camera"]);
    expect(sectionsOf("image")).toEqual(["crop", "cutout", "repaint", "depth"]);
    expect(sectionsOf("image", { lut: true, versions: true })).toEqual(["crop", "lut", "cutout", "repaint", "versions", "depth"]);
    expect(sectionsOf("image", { style: true })).toEqual(["crop", "cutout", "repaint", "style", "depth"]);
    expect(sectionsOf("image", { versions: true, style: true })).toEqual(["crop", "cutout", "repaint", "versions", "style", "depth"]);
    expect(sectionsOf("layer")).toEqual(["inspector"]);
    expect(sectionsOf("layer", { element: true })).toEqual(["template", "element", "inspector"]);
    expect(sectionsOf("multi")).toEqual([]);
    expect(sectionsOf("multi", { align: true })).toEqual(["align"]);
    // A text and a wash: nothing to align, two that have an opacity.
    expect(sectionsOf("multi", { opacity: true })).toEqual(["opacity"]);
    expect(sectionsOf("multi", { align: true, opacity: true })).toEqual(["align", "opacity"]);
    expect(sectionsOf("group")).toEqual(["opacity"]);
  });
});
