// Properties' right card: what each panel is, what is in it, the way back to the frame from a
// template's element, and that it is one body that scrolls under its name.

import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import FooterButton from "../components/FooterButton";
import PanelFooter from "../components/PanelFooter";
import PanelHeader from "../components/PanelHeader";
import ArtboardSection from "../components/frame/ArtboardSection";
import { setLook } from "../doc/fieldCommands";
import { newText } from "../doc/newNodes";
import { shownNode } from "../doc/seenNodes";
import { opened as openedEdit, put } from "../doc/testing/edit";
import { pictureOf } from "../doc/testing/overPhoto";
import LayerInspector from "../text/LayerInspector";
import PresetStrip from "../text/PresetStrip";
import { ownLookOf } from "../text/textStyleMemory";
import { PRESETS } from "../textState";
import FramePanel from "./FramePanel";
import InspectPanel from "./InspectPanel";
import PhotoStyleSection from "./PhotoStyleSection";
import SelectionSection from "./SelectionSection";
import ToolRow from "./ToolRow";

// Effects run on every render while `effects.run` is so, as if what they depend on changed.
const effects = vi.hoisted(() => ({ run: false }));
vi.mock("react", async (original) => ({
  ...(await original()), ...(await import("../../../testing/hookHost")).hooks, useEffect: (effect) => { if (effects.run) effect(); },
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));
vi.mock("../../../api", () => ({ default: { platform: "darwin", capabilities: {}, has: () => false, can: () => false } }));

const TEXT = newText({ text: "a" }, { id: "a" });
const STICKER = pictureOf({ src: "/s.png", natural: { w: 9, h: 6 } }, {}, { id: "s" });

const opened = (props) => hookHost(InspectPanel, { title: "Title", ...props }).tree;
const all = (props) => elementsOf(opened(props));
const one = (props, type) => all(props).filter((el) => el.type === type);

describe("Properties' panels", () => {
  it("of the frame is all of it, given as it is", () => {
    const frame = { templates: { list: [] }, info: {}, artboard: {}, onDone() {} };
    const tree = opened({ panel: "frame", frame });
    expect([tree.type, tree.props]).toEqual([FramePanel, frame]);
  });

  it("of the artboard is how the photo lies on it, and Done, which is given its button", () => {
    const artboard = { size: { pad: {}, aspect: "4:5" }, onPad() {} };
    const onDone = vi.fn();
    const props = { panel: "artboard", artboard: { artboard, onDone } };
    expect(one(props, PanelHeader).map((el) => el.props.title)).toEqual(["layers.artboard"]);
    expect(one(props, ArtboardSection).map((el) => el.props)).toEqual([artboard]);
    const [foot] = one(props, PanelFooter);
    // Its size and its background are not put back as one: Undo is.
    expect(foot.props.onReset).toBeUndefined();
    foot.props.onDone("button");
    expect(onDone.mock.calls).toEqual([["button"]]);
    expect(one(props, PhotoStyleSection)).toEqual([]);
  });

  it("of the photo is its corners, its shadow and its border, where they can be set", () => {
    const photo = { style: { radius: 5, shadow: 0 }, onStyle() {}, onStyleCommit() {}, hasMargin: true };
    expect(one({ panel: "photo", photo }, PhotoStyleSection).map((el) => el.props)).toEqual([photo]);
    expect(one({ panel: "photo", photo: null }, PhotoStyleSection)).toEqual([]);
    expect(one({ panel: "photo", photo }, LayerInspector)).toEqual([]);
  });

  it("of a layer is its inspector", () => {
    const inspector = { onPatchCoalesced() {}, depth: { hasSceneDepth: true } };
    expect(one({ panel: "layer", layer: TEXT, inspector }, LayerInspector).map((el) => el.props)).toEqual([{ layer: TEXT, ...inspector }]);
  });

  it("says what it is of, and over what is in the frame the way back to the frame's panel", () => {
    const over = (props) => one(props, PanelHeader).map((el) => [el.props.title, el.props.parent?.label ?? null]);
    for (const panel of ["photo", "layer", "group", "multi"]) expect(over({ panel, layer: TEXT }), panel).toEqual([["Title", null]]);
    const onOpenFrame = vi.fn();
    const element = { panel: "layer", layer: TEXT, onOpenFrame };
    expect(over(element)).toEqual([["Title", "frame.back"]]);
    one(element, PanelHeader)[0].props.parent.onOpen();
    expect(onOpenFrame).toHaveBeenCalledTimes(1);
  });

  it("of a text of the user's own has a row that writes it by hand, over its looks; without what that takes it says so", () => {
    const row = (props) => {
      const [found] = one({ panel: "layer", layer: TEXT, ...props }, ToolRow);
      return found ? hookHost(ToolRow, found.props).tree.props : null;
    };
    expect(row()).toBeNull();
    const onOpen = vi.fn();
    const can = row({ handwriting: { hint: null, onOpen } });
    expect([can["data-testid"], can["aria-disabled"], can.title]).toEqual(["text-handwriting", undefined, undefined]);
    can.onClick({ currentTarget: "row" });
    expect(onOpen.mock.calls).toEqual([["row"]]);
    const lacks = row({ handwriting: { hint: "Needs a key", onOpen } });
    expect([lacks["aria-disabled"], lacks.title]).toEqual([true, "Needs a key"]);
    expect(elementsOf(lacks.children).map((el) => el.props.children)).toContain("image.unavailable");
    lacks.onClick({ currentTarget: "row" });
    expect(onOpen).toHaveBeenCalledTimes(1);
    const order = all({ panel: "layer", layer: TEXT, handwriting: { hint: null } }).map((el) => el.type).filter((type) => [ToolRow, PresetStrip, LayerInspector].includes(type));
    expect(order).toEqual([ToolRow, PresetStrip, LayerInspector]);
  });

  it("of a text, a template's too, has the looks to choose from: one put on it is one step; of a sticker none", () => {
    const onPatchCoalesced = vi.fn();
    const strip = (layer) => one({ panel: "layer", layer, inspector: { onPatchCoalesced } }, PresetStrip)[0]?.props;
    const [{ name, style }] = PRESETS;
    expect(strip(TEXT).value ?? null).toBeNull();
    expect(strip({ ...TEXT, preset: name }).value).toBe(name);
    strip({ ...TEXT, id: "frame/model" }).onPick(PRESETS[0]);
    expect(onPatchCoalesced.mock.calls).toEqual([["frame/model", { ...style, preset: name }, expect.stringMatching(/^frame\/model\|/)]]);
    expect(strip(STICKER)).toBeUndefined();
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
  });

  it("is one body that scrolls in each, under its name, as high as the card leaves it", () => {
    for (const panel of ["artboard", "photo", "layer", "group", "multi"]) {
      const parts = opened({ panel, layer: TEXT, artboard: { artboard: {} } }).props.children;
      expect(parts[0].type, panel).toBe(PanelHeader);
      expect(parts[1].props.className, panel).toMatch(/\bmin-h-0 flex-1 overflow-y-auto\b/);
      expect(elementsOf(parts).filter((el) => /overflow-y-auto/.test(el.props.className ?? "")), panel).toHaveLength(1);
    }
  });

  it("leaves Undo and Redo to the bar over the photo, and has no foot but the artboard's", () => {
    for (const panel of ["photo", "layer", "group", "multi"]) {
      const types = all({ panel, layer: TEXT }).map((el) => el.type);
      expect([types.includes(FooterButton), types.includes(PanelFooter)], panel).toEqual([false, false]);
    }
  });
});
