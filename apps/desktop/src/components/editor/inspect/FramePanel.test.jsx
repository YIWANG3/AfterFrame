// The frame's panel: its sections in the order 8.6 gives them and what it gives each, what its ⋯
// does to the frame as a whole, and its foot.

import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import MockupControls from "../components/MockupControls";
import PanelFooter from "../components/PanelFooter";
import PanelHeader from "../components/PanelHeader";
import ArtboardSection from "../components/frame/ArtboardSection";
import FrameInfo from "../components/frame/FrameInfo";
import MoreMenu from "../components/frame/MoreMenu";
import TemplateSection from "../components/frame/TemplateSection";
import { Section } from "../text/controls";
import FramePanel from "./FramePanel";
import PhotoStyleSection from "./PhotoStyleSection";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/hookHost")).hooks }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));
vi.mock("../../../api", () => ({ default: { platform: "darwin", capabilities: {}, has: () => false, can: () => false } }));

const CAMERA = { mockup: { id: "camera-screen", camera: "x100vi" }, rotation: 0 };
const SIZE = { mode: "hug", pad: { top: 0, right: 0, bottom: 0, left: 0 }, aspect: null, target: "photo" };
const TEMPLATES = { list: [{ id: "bar-id" }], thumbs: new Map(), current: "bar-id", onApply() {}, onClear() {}, onRename() {}, onDuplicate() {}, onDelete() {} };

function panel({ templates, ...props } = {}) {
  const host = hookHost(FramePanel, {
    templates: { ...TEMPLATES, onSave() {}, ...templates }, info: { rows: [], removed: [] }, artboard: { size: SIZE }, isChanged: false, onDone() {}, ...props,
  });
  const elements = () => elementsOf(host.tree);
  const one = (type) => elements().find((el) => el.type === type)?.props ?? null;
  const menu = () => one(MoreMenu);
  const item = (key) => menu()?.items.find((each) => each.key === key) ?? null;
  return { host, elements, one, menu, item };
}

describe("the frame's panel", () => {
  it("is the templates, what the frame says, the camera when there is one, and how the photo lies in it, in that order", () => {
    const order = (props) => panel(props).elements().map((el) => (el.type === Section ? el.props.label : el.type === TemplateSection ? "templates" : null)).filter(Boolean);
    expect(order()).toEqual(["templates", "frame.info", "frame.canvas"]);
    expect(order({ camera: CAMERA })).toEqual(["templates", "frame.info", "border.mockup.title", "frame.canvas"]);
    expect(panel().one(PanelHeader).title).toBe("frame.title");
  });

  it("gives each what is its own", () => {
    const info = { rows: [], removed: [], isReady: true };
    const artboard = { size: SIZE, onPad() {}, orientation: { cell: "4:5", inverted: true } };
    const { one } = panel({ info, artboard, camera: CAMERA });
    expect([one(FrameInfo), one(ArtboardSection), one(MockupControls)]).toEqual([info, artboard, CAMERA]);
    const { list, ...given } = TEMPLATES;
    expect(one(TemplateSection)).toMatchObject({ ...given, templates: list });
    expect(panel({ templates: { current: null } }).one(TemplateSection).current).toBeNull();
  });

  // They are the photo's, in the panel it has when it is selected.
  it("has not the photo's corners, shadow and inner border", () => {
    const { elements } = panel();
    expect(elements().some((el) => el.type === PhotoStyleSection)).toBe(false);
  });

  it("scrolls between its name and its foot", () => {
    const parts = elementsOf(panel().host.tree.props.children).filter((el) => [PanelHeader, PanelFooter].includes(el.type) || /overflow-y-auto/.test(el.props.className ?? ""));
    expect(parts.map((el) => (typeof el.type === "string" ? "what scrolls" : el.type))).toEqual([PanelHeader, "what scrolls", PanelFooter]);
  });

  it("is reset to no template by its foot, and done with, given the button pressed", () => {
    const [onClear, onDone] = [vi.fn(), vi.fn()];
    const foot = panel({ templates: { onClear }, onDone }).one(PanelFooter);
    foot.onReset();
    foot.onDone("button");
    expect([onClear.mock.calls.length, onDone.mock.calls]).toEqual([1, [["button"]]]);
  });
});

describe("what is done to the frame as a whole", () => {
  const DETACH = { onDetach() {}, reason: null };

  it("is in the ⋯ by its name, each while there is something for it to do, and no ⋯ with nothing", () => {
    const keys = (props) => panel(props).menu()?.items.map(({ key }) => key) ?? null;
    expect(panel().menu()).toMatchObject({ title: "border.more", data: { "data-testid": "frame-more" } });
    expect(keys()).toEqual(["save"]);
    expect(keys({ isChanged: true, detach: DETACH })).toEqual(["save", "restore", "detach"]);
    expect(keys({ detach: DETACH })).toEqual(["save", "detach"]);
    // Where no template can be kept.
    expect([keys({ templates: { onSave: undefined }, detach: DETACH }), keys({ templates: { onSave: undefined } })]).toEqual([["detach"], null]);
  });

  it("keeps the look as a template, under a name typed over the templates", () => {
    const onSave = vi.fn();
    const { host, one, item } = panel({ templates: { onSave } });
    const naming = () => one(TemplateSection).isNaming;
    const save = () => { item("save").onSelect({}); host.render(); };
    expect([item("save").data, naming()]).toEqual([{ "data-save-frame-template": "true" }, false]);
    save();
    expect([naming(), onSave.mock.calls]).toEqual([true, []]);
    one(TemplateSection).onNamed("Ours");
    host.render();
    expect([naming(), onSave.mock.calls]).toEqual([false, [["Ours"]]]);
    save();
    one(TemplateSection).onNamed(null);
    host.render();
    expect([naming(), onSave.mock.calls.length]).toEqual([false, 1]);
  });

  it("puts the template back as it was made", () => {
    const onRestoreAll = vi.fn();
    const { item } = panel({ isChanged: true, onRestoreAll });
    expect(item("restore")).toMatchObject({ label: "instance.restoreAll", data: { "data-testid": "instance-restore-all" } });
    item("restore").onSelect({ type: "click" });
    expect(onRestoreAll.mock.calls).toEqual([[]]);
  });

  it("detaches all of it, greyed where it can't be: its title says why, where there is something to say", () => {
    const onDetach = vi.fn();
    const detachOf = (reason) => panel({ detach: { onDetach, reason } }).item("detach");
    const can = detachOf(null);
    expect([can.data, can.disabled, can.title]).toEqual([{ "data-testid": "instance-detach-all" }, false, undefined]);
    can.onSelect({ type: "click" });
    expect(onDetach.mock.calls).toEqual([[]]);
    for (const [reason, title] of [["camera", "layers.menu.reason.camera"], ["notLaidOut", undefined]]) {
      expect([detachOf(reason).disabled, detachOf(reason).title], reason).toEqual([true, title]);
    }
  });
});
