// Properties' right card: the component each panel is, the template's row over an element,
// the align bar only over layers that can be aligned, and the footer each has.

import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import { createDefaultLayer, createOverlayLayer, createStickerLayer } from "../textState";
import FooterButton from "../components/FooterButton";
import { AlignBar } from "../text/controls";
import LayerInspector from "../text/LayerInspector";
import ArtboardInspector from "./ArtboardInspector";
import ImageInspector from "./ImageInspector";
import InspectPanel from "./InspectPanel";
import InstanceInspector from "./InstanceInspector";
import TemplateHeader from "./TemplateHeader";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/hookHost")).hooks }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));
vi.mock("../../../api", () => ({ default: { platform: "darwin", capabilities: {}, has: () => false, can: () => false } }));

const TEXT = createDefaultLayer({ id: "a", text: "a" });
const OTHER = createDefaultLayer({ id: "b", text: "b" });
const STICKER = { ...createStickerLayer({ stickerPath: "/s.png", naturalWidth: 9, naturalHeight: 6, sourceLabel: "s" }), id: "s" };
const WASH = { ...createOverlayLayer({ sourceLabel: "wash" }), id: "w" };
const ARTBOARD = { framePresets: [{ id: "bar-id" }], currentTemplate: "bar-id", canvasMockup: null };
const IMAGE = { lut: { name: "Film", strength: 0.5 }, hasLut: true, onCrop() {}, onLut() {} };
const HISTORY = { onReset() {}, onUndo() {}, onRedo() {}, canUndo: true, canRedo: false };

const opened = (props) => hookHost(InspectPanel, { artboard: ARTBOARD, image: IMAGE, ...HISTORY, ...props }).tree;
const all = (props) => elementsOf(opened(props));
const one = (props, type) => all(props).filter((el) => el.type === type);
const footer = (props) => one(props, FooterButton).map((el) => el.props.label ?? "icon");

describe("Properties' panels", () => {
  it("with nothing selected is the artboard's, the Frame tool's, with this card's footer", () => {
    const tree = opened({ panel: "artboard" });
    expect(tree.type).toBe(ArtboardInspector);
    expect(tree.props).toMatchObject({ ...ARTBOARD, onReset: HISTORY.onReset, onUndo: HISTORY.onUndo, canUndo: true, canRedo: false });
  });

  it("of the instance has the artboard's templates and camera, and Reset in its footer", () => {
    expect(one({ panel: "instance" }, InstanceInspector)[0].props).toMatchObject(ARTBOARD);
    expect(footer({ panel: "instance" })).toEqual(["text.reset", "icon", "icon"]);
  });

  it("of the instance has a button to detach all of it where there is one to have, greyed where it can't be: its title says why, where there is something to say", () => {
    const button = (detachFrame) => {
      const [{ props }] = one({ panel: "instance", artboard: { ...ARTBOARD, ...(detachFrame && { detachFrame }) } }, InstanceInspector);
      return elementsOf(hookHost(InstanceInspector, props).tree.props.children[0].props.action).find((el) => el.props["data-testid"] === "instance-detach-all")?.props;
    };
    expect(button(null)).toBeUndefined();
    const onDetach = vi.fn();
    const can = button({ onDetach, reason: null });
    expect([can.disabled, can.title]).toEqual([false, undefined]);
    can.onClick({ type: "click" });
    expect(onDetach.mock.calls).toEqual([[]]);
    for (const [reason, title] of [["camera", "layers.menu.reason.camera"], ["notLaidOut", undefined]]) {
      const props = button({ onDetach, reason });
      expect([props.disabled, props.title], reason).toEqual([true, title]);
      // One the pointer goes through has no title to show.
      expect(props.className).not.toContain("pointer-events-none");
    }
  });

  it("of the photo is its own, with Undo and Redo alone", () => {
    expect(one({ panel: "image" }, ImageInspector)[0].props).toEqual(IMAGE);
    expect(footer({ panel: "image" })).toEqual(["icon", "icon"]);
  });

  it("of a layer is its inspector, with the template's row over a template's element", () => {
    const inspector = { onPatchCoalesced() {}, hasSceneDepth: true };
    const props = { panel: "layer", layer: TEXT, inspector };
    expect(one(props, LayerInspector)[0].props).toEqual({ layer: TEXT, ...inspector });
    expect(one(props, TemplateHeader)).toEqual([]);
    const template = { name: "Bar", changed: true, onSwitch() {}, onRestoreAll() {} };
    const types = all({ ...props, template }).map((el) => el.type).filter((type) => type === TemplateHeader || type === LayerInspector);
    expect(types).toEqual([TemplateHeader, LayerInspector]);
    expect(one({ ...props, template }, TemplateHeader)[0].props).toEqual(template);
    expect(footer(props)).toEqual(["icon", "icon"]);
  });

  it("of two or more has the align bar over those that can be aligned, and none without two of them", () => {
    const onAlign = () => {};
    const bar = (selected) => one({ panel: "multi", selected, onAlign }, AlignBar).map((el) => el.props);
    expect(bar([TEXT, STICKER, WASH])).toEqual([{ layers: [TEXT, STICKER], onPatch: onAlign }]);
    expect(bar([TEXT, OTHER])[0].layers).toEqual([TEXT, OTHER]);
    // The photo and the artboard, or one text and a wash: nothing to align.
    expect(bar([])).toEqual([]);
    expect(bar([TEXT, WASH])).toEqual([]);
    expect(footer({ panel: "multi", selected: [] })).toEqual(["icon", "icon"]);
  });

  it("is a body of the same height in each, the footer under it", () => {
    for (const panel of ["instance", "image", "layer", "multi"]) {
      const bodies = all({ panel, layer: TEXT }).filter((el) => el.props.className?.includes("h-[calc(100vh-10rem)]"));
      expect(bodies, panel).toHaveLength(1);
    }
  });
});
