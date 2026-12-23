import { describe, expect, it } from "vitest";
import { createGroup, createShapeLayer } from "../../../../shared/editDocument.mjs";
import { addAttached } from "./commands";
import { groupNodes, ungroupNodes } from "./groupCommands";
import { layerActionsOf } from "./layerActions";
import { gathered } from "./nodeTree";
import { attachToImage, detachFromImage } from "./reparent";
import { camera, contextOf, opened, sound, text } from "./testing/groupedEdit";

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

describe("layerActionsOf", () => {
  const YES = null;
  it.each([
    [[], { group: "none", ungroup: "noGroup", attach: "none", detach: "none" }],
    [["a"], { group: YES, ungroup: "noGroup", attach: "there", detach: YES }],
    [["b"], { group: YES, ungroup: "noGroup", attach: YES, detach: "there" }],
    [["a", "b"], { group: YES, ungroup: "noGroup", attach: YES, detach: YES }],
    [["g"], { group: YES, ungroup: YES, attach: YES, detach: "there" }],
    [["g", "a"], { group: YES, ungroup: YES, attach: YES, detach: YES }],
    [["cam"], { group: YES, ungroup: "noGroup", attach: YES, detach: "there" }],
    [["wash"], { group: "wash", ungroup: "noGroup", attach: "wash", detach: "wash" }],
    [["frame"], { group: "instance", ungroup: "noGroup", attach: "instance", detach: "instance" }],
    [["photo"], { group: "main", ungroup: "noGroup", attach: "none", detach: "none" }],
    [["frame/model"], { group: "element", ungroup: "noGroup", attach: "element", detach: "element" }],
    [["frame", "g"], { group: "instance", ungroup: YES, attach: "instance", detach: "instance" }],
  ])("%j", (ids, actions) => {
    const { doc, blobs } = everything();
    expect(layerActionsOf(doc, ids, contextOf(doc, blobs))).toEqual(actions);
  });

  it("says can of what the command then does, and only of that", () => {
    const { doc, blobs } = everything();
    const ctx = contextOf(doc, blobs);
    const ids = ["photo", "frame", "a", "b", "c", "g", "cam", "wash", "frame/model", "nothing"];
    const sets = ids.flatMap((one, i) => [[one], ...ids.slice(i + 1).map((other) => [one, other])]);
    for (const chosen of sets) {
      const actions = layerActionsOf(doc, chosen, ctx);
      for (const [name, reason] of Object.entries(actions)) {
        const out = sound(COMMANDS[name](doc, chosen, ctx));
        expect(out === doc, `${name} ${chosen}`).toBe(reason !== null);
      }
    }
  });
});
