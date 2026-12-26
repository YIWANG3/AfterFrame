// Properties' right card: the component each panel is, the template's row over an element,
// what a group and several have, and the footer each has.

import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import FooterButton from "../components/FooterButton";
import { setLook } from "../doc/fieldCommands";
import { newText } from "../doc/newNodes";
import { shownNode } from "../doc/seenNodes";
import { opened as openedEdit, put } from "../doc/testing/edit";
import { pictureOf } from "../doc/testing/overPhoto";
import LayerInspector from "../text/LayerInspector";
import PresetStrip from "../text/PresetStrip";
import { ownLookOf } from "../text/textStyleMemory";
import { PRESETS } from "../textState";
import ArtboardInspector from "./ArtboardInspector";
import ImageInspector from "./ImageInspector";
import InspectPanel from "./InspectPanel";
import InstanceInspector from "./InstanceInspector";
import SelectionSection from "./SelectionSection";
import TemplateHeader from "./TemplateHeader";

// Effects run on every render while `effects.run` is so, as if what they depend on changed.
const effects = vi.hoisted(() => ({ run: false }));
vi.mock("react", async (original) => ({
  ...(await original()), ...(await import("../../../testing/hookHost")).hooks, useEffect: (effect) => { if (effects.run) effect(); },
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));
vi.mock("../../../api", () => ({ default: { platform: "darwin", capabilities: {}, has: () => false, can: () => false } }));

const TEXT = newText({ text: "a" }, { id: "a" });
const ARTBOARD = { framePresets: [{ id: "bar-id" }], currentTemplate: "bar-id", canvasMockup: null, detachFrame: { onDetach() {}, reason: null } };
const IMAGE = { lut: { name: "Film", strength: 0.5 }, onCrop() {}, onLut() {} };
const HISTORY = { onReset() {}, onUndo() {}, onRedo() {}, canUndo: true, canRedo: false };

const opened = (props) => hookHost(InspectPanel, { artboard: ARTBOARD, image: IMAGE, ...HISTORY, ...props }).tree;
const all = (props) => elementsOf(opened(props));
const one = (props, type) => all(props).filter((el) => el.type === type);
const footer = (props) => one(props, FooterButton).map((el) => el.props.label ?? el.props.title);

describe("Properties' panels", () => {
  it("with nothing selected is the artboard's, with this card's footer", () => {
    const tree = opened({ panel: "artboard" });
    expect(tree.type).toBe(ArtboardInspector);
    expect(tree.props).toMatchObject({ ...ARTBOARD, onReset: HISTORY.onReset, onUndo: HISTORY.onUndo, canUndo: true, canRedo: false });
  });

  it("of the instance has the artboard's templates and camera, and Reset in its footer", () => {
    expect(one({ panel: "instance" }, InstanceInspector)[0].props).toMatchObject(ARTBOARD);
    expect(footer({ panel: "instance" })).toEqual(["text.reset", "overlay.undo", "overlay.redo"]);
  });

  it("of the instance has a button to detach all of it, greyed where it can't be: its title says why, where there is something to say", () => {
    const button = (detachFrame) => {
      const [{ props }] = one({ panel: "instance", artboard: { ...ARTBOARD, detachFrame } }, InstanceInspector);
      return elementsOf(hookHost(InstanceInspector, props).tree.props.children[0].props.action).find((el) => el.props["data-testid"] === "instance-detach-all").props;
    };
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
    expect(footer({ panel: "image" })).toEqual(["overlay.undo", "overlay.redo"]);
  });

  it("of a layer is its inspector, with the template's row over a template's element", () => {
    const inspector = { onPatchCoalesced() {}, hasSceneDepth: true };
    const props = { panel: "layer", layer: TEXT, inspector };
    expect(one(props, LayerInspector)[0].props).toEqual({ layer: TEXT, ...inspector });
    expect(one(props, TemplateHeader)).toEqual([]);
    const template = { name: "Bar", changed: true, onSwitch() {}, onRestoreAll() {} };
    const types = all({ ...props, template }).map((el) => el.type).filter((type) => [TemplateHeader, PresetStrip, LayerInspector].includes(type));
    expect(types).toEqual([TemplateHeader, PresetStrip, LayerInspector]);
    expect(one({ ...props, template }, TemplateHeader)[0].props).toEqual(template);
    expect(footer(props)).toEqual(["overlay.undo", "overlay.redo"]);
  });

  it("of a text, a template's too, has the looks to choose from: one put on it is one step; of a sticker none", () => {
    const onPatchCoalesced = vi.fn();
    const strip = (layer) => one({ panel: "layer", layer, inspector: { onPatchCoalesced } }, PresetStrip)[0]?.props;
    const [{ name, style }] = PRESETS;
    expect(strip(TEXT).value ?? null).toBeNull();
    expect(strip({ ...TEXT, preset: name }).value).toBe(name);
    strip({ ...TEXT, id: "frame/model" }).onPick(PRESETS[0]);
    expect(onPatchCoalesced.mock.calls).toEqual([["frame/model", { ...style, preset: name }, expect.stringMatching(/^frame\/model\|/)]]);
    expect(strip(pictureOf({ src: "/s.png", natural: { w: 9, h: 6 } }, {}, { id: "s" }))).toBeUndefined();
    expect(one({ panel: "multi" }, PresetStrip)).toEqual([]);
  });

  // "Text" starts from the look of the text the user last styled (text/textStyleMemory.js).
  it("of a text on the photo keeps the look it is given for the next one, of one on the artboard not", () => {
    const remembered = (where) => {
      const edit = openedEdit();
      put(edit, [{ ...TEXT, ...where }]);
      const shown = () => {
        const { doc } = edit.live;
        const ctx = edit.contextOf(doc);
        return { layer: shownNode(doc, "a", ctx), ownLook: ownLookOf(doc, "a", ctx) };
      };
      const stored = new Map();
      vi.stubGlobal("localStorage", { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem() {} });
      effects.run = true;
      try {
        const host = hookHost(InspectPanel, { panel: "layer", ...shown() });
        edit.command((doc) => setLook(doc, "a", { fontFamily: "Space Mono" }, { ctx: edit.contextOf(doc) }));
        host.render(shown());
        return [...stored].filter(([key]) => key.endsWith("text.style")).map(([, value]) => JSON.parse(value).fontFamily);
      } finally {
        effects.run = false;
        vi.unstubAllGlobals();
      }
    };
    expect([remembered({ anchor: { u: 0.5, v: 0.5 } }), remembered({ at: [0.5, 0.5] })]).toEqual([["Space Mono"], []]);
  });

  it("of two or more has the align bar and the opacity they share, of a group its opacity; each where there is one", () => {
    const align = { count: 2, onAlign() {} };
    const opacity = { value: 50, onChange() {}, onCommit() {} };
    const section = (props) => {
      const [{ props: { align: bar, opacity: slider } }] = one(props, SelectionSection);
      return [bar, slider];
    };
    expect(section({ panel: "multi", align, opacity })).toEqual([align, opacity]);
    // A text and a wash; the photo and the artboard.
    expect(section({ panel: "multi", opacity })).toEqual([null, opacity]);
    expect(section({ panel: "multi" })).toEqual([null, null]);
    expect(section({ panel: "group", opacity })).toEqual([null, opacity]);
    expect(footer({ panel: "multi" })).toEqual(["overlay.undo", "overlay.redo"]);
  });

  it("is one body that scrolls in each, as high as the card leaves it, the footer under it", () => {
    for (const panel of ["instance", "image", "layer", "group", "multi"]) {
      const [body, footerRow, ...more] = elementsOf(opened({ panel, layer: TEXT }).props.children).filter((el) => el.type === "div");
      expect(body.props.className, panel).toMatch(/\bmin-h-0 flex-1 overflow-y-auto\b/);
      expect(elementsOf(footerRow.props.children).some((el) => el.type === FooterButton), panel).toBe(true);
      expect(more, panel).toEqual([]);
    }
  });
});
