// Which panel Properties shows for what is selected.

import { describe, expect, it } from "vitest";
import { createGroup } from "../../../../shared/editDocument.mjs";
import { FRAME_ID } from "../../../../shared/editRecipe.mjs";
import { boardOf, photoOf, setBoardChildren } from "../doc/commands";
import { componentFromBuiltin } from "../doc/components";
import { componentOf, frameOf } from "../doc/frameCommands";
import { elementKeys } from "../doc/resolveInstance";
import { openBoard, ownText, textAt } from "../doc/testing/boardEdit";
import { kindsOf, panelFor, panelOf } from "./panelOf";

const edit = openBoard()
  .template(componentFromBuiltin({ id: "bar-id" }))
  .add(ownText())
  .attach(textAt("on it", { text: "on it" }));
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

  it("is the artboard's, the photo's, the frame's for the template on it, a group's, a layer's, and multi for two", () => {
    const panels = Object.fromEntries(KINDS.map((kind) => [kind, panelOf(doc, [IDS[kind]])]));
    expect(panels).toEqual({
      artboard: "artboard", photo: "photo", attached: "layer", placed: "layer", group: "group", instance: "frame", element: "layer",
    });
    expect(panelOf(doc, new Set([IDS.attached, IDS.placed]))).toBe("multi");
    expect(panelOf(doc, new Set([IDS.photo, IDS.artboard]))).toBe("multi");
    expect(panelFor(["photo", "photo"])).toBe("multi");
    expect(panelOf(doc, ["g", IDS.placed])).toBe("multi");
  });

  it("is none with nothing selected, or what is there no more", () => {
    expect([panelOf(doc, new Set()), panelOf(doc, new Set(["gone"])), panelFor([])]).toEqual([null, null, null]);
  });

  it("is the frame's with no template on, to put one on, and only of the frame alone", () => {
    const bare = openBoard().add(ownText()).doc;
    expect(frameOf(bare) ?? null).toBeNull();
    expect([panelOf(bare, [FRAME_ID]), panelOf(bare, new Set([FRAME_ID]))]).toEqual(["frame", "frame"]);
    expect(panelOf(doc, [FRAME_ID, IDS.photo])).toBe("multi");
  });
});
