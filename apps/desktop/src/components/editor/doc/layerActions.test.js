import { describe, expect, it } from "vitest";
import { createGroup, createShapeLayer } from "../../../../shared/editDocument.mjs";
import { layOutColoured } from "./boardLayout";
import { addAttached, setNodeFields } from "./commands";
import { detachFrame, frameOf } from "./frameCommands";
import { groupNodes, ungroupNodes } from "./groupCommands";
import { layerActionsOf } from "./layerActions";
import { gathered } from "./nodeTree";
import { attachToImage, detachFromImage } from "./reparent";
import { FULL, camera, contextOf, opened, sound, text } from "./testing/groupedEdit";

const wash = createShapeLayer({ id: "wash", mode: "solid", color: "#000000", gradient: null, edge: "bottom", coverage: 1 });

// Every kind of thing there is: `a` and a wash on the photo, a template, and on the artboard
// `b`, a group of `c`, and a camera's logo.
function everything() {
  const { doc: flat, blobs } = opened({ template: "bar-full", nodes: (at) => [...["a", "b", "c"].map((id, i) => at(text(id), 0.3 + i / 5, 0.4)), at(camera(), 0.5, 0.95)] });
  const on = addAttached(attachToImage(flat, ["a"], contextOf(flat, blobs)), { layerId: "photo", node: wash });
  return { doc: sound(gathered(on, ["c"], createGroup({ id: "g" }))), blobs };
}

const COMMANDS = {
  group: (doc, ids, ctx) => groupNodes(doc, ids, ctx, { id: "made" }),
  ungroup: ungroupNodes,
  attach: attachToImage,
  detach: detachFromImage,
};
const detachWhole = (doc, blobs) => detachFrame(doc, { env: FULL, seen: layOutColoured(doc, FULL), idOf: (key) => `own-${key}`, blobs, groupId: "made" });

describe("layerActionsOf", () => {
  const YES = null;
  it.each([
    [[], { group: "none", ungroup: "noGroup", attach: "none", detach: "none", detachFrame: "none" }],
    [["a"], { group: YES, ungroup: "noGroup", attach: "there", detach: YES, detachFrame: "none" }],
    [["b"], { group: YES, ungroup: "noGroup", attach: YES, detach: "there", detachFrame: "none" }],
    [["a", "b"], { group: YES, ungroup: "noGroup", attach: YES, detach: YES, detachFrame: "none" }],
    [["g"], { group: YES, ungroup: YES, attach: YES, detach: "there", detachFrame: "none" }],
    [["g", "a"], { group: YES, ungroup: YES, attach: YES, detach: YES, detachFrame: "none" }],
    [["cam"], { group: YES, ungroup: "noGroup", attach: YES, detach: "there", detachFrame: "none" }],
    [["wash"], { group: "wash", ungroup: "noGroup", attach: "wash", detach: "wash", detachFrame: "none" }],
    [["frame"], { group: "instance", ungroup: "noGroup", attach: "instance", detach: "instance", detachFrame: YES }],
    [["photo"], { group: "main", ungroup: "noGroup", attach: "none", detach: "none", detachFrame: "none" }],
    [["frame/model"], { group: "element", ungroup: "noGroup", attach: "element", detach: "element", detachFrame: "none" }],
    [["frame", "g"], { group: "instance", ungroup: YES, attach: "instance", detach: "instance", detachFrame: YES }],
  ])("%j", (ids, actions) => {
    const { doc, blobs } = everything();
    expect(layerActionsOf(doc, ids, contextOf(doc, blobs))).toEqual(actions);
  });

  it("the template is detached whole only where it has one that is no camera's, and is laid out", () => {
    const whyNot = (doc, ctx) => layerActionsOf(doc, ["frame"], ctx).detachFrame;
    const bare = opened();
    expect(whyNot(bare.doc, contextOf(bare.doc, bare.blobs))).toBe("none");
    const inCamera = opened({ template: "camera-screen" });
    expect(whyNot(inCamera.doc, contextOf(inCamera.doc, inCamera.blobs))).toBe("camera");
    // Hidden, no camera is drawn; it is one still.
    const hidden = sound(setNodeFields(inCamera.doc, frameOf(inCamera.doc).id, { visible: false }));
    expect(whyNot(hidden, contextOf(hidden, inCamera.blobs))).toBe("camera");
    const { doc, blobs } = everything();
    const ctx = contextOf(doc, blobs);
    expect(whyNot(doc, { ...ctx, layout: { ...ctx.layout, photo: null } })).toBe("notLaidOut");
  });

  it("says can of what the command then does, and only of that", () => {
    const { doc, blobs } = everything();
    const ctx = contextOf(doc, blobs);
    const ids = ["photo", "frame", "a", "b", "c", "g", "cam", "wash", "frame/model", "nothing"];
    const sets = ids.flatMap((one, i) => [[one], ...ids.slice(i + 1).map((other) => [one, other])]);
    for (const chosen of sets) {
      const { detachFrame: whole, ...actions } = layerActionsOf(doc, chosen, ctx);
      expect(whole).toBe(chosen.includes("frame") ? null : "none");
      for (const [name, reason] of Object.entries(actions)) {
        const out = sound(COMMANDS[name](doc, chosen, ctx));
        expect(out === doc, `${name} ${chosen}`).toBe(reason !== null);
      }
    }
    const out = sound(detachWhole(doc, blobs));
    expect([out === doc, frameOf(out)]).toEqual([false, null]);
    expect(detachWhole(out, blobs)).toBe(out);
    expect(layerActionsOf(out, ["frame"], contextOf(out, blobs)).detachFrame).toBe("none");
  });
});
