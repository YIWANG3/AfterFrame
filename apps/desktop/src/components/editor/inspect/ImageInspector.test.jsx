// Properties' panel of the photo: Crop, a row of the LUT that is on with its strength, Cut Out
// Subject and AI Repaint, each opening its tool with the button pressed once the edit has begun,
// and each as its manifest says where this version lacks it; the photo's versions; its style; and its scene
// depth: what makes it and shows it, or, without a depth engine, where it is to be had. Its
// model is the one the app comes with or a file of the user's, a choice of the two.

import { afterEach, describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import api from "../../../api";
import { Chip, SliderRow } from "../../../ui";
import { LOCKED_HINT_KEY } from "../../DesktopOnly";
import LutRow from "../../../../features/lut/renderer/LutRow.jsx";
import { Section } from "../text/controls";
import DepthSection from "./DepthSection";
import ImageInspector from "./ImageInspector";
import PhotoStyleSection from "./PhotoStyleSection";
import ToolRow from "./ToolRow";
import VersionsSection from "./VersionsSection";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/hookHost")).hooks }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));
vi.mock("../../../api", () => ({ default: { platform: "darwin", capabilities: {}, has: () => false, can: () => false } }));

const opened = (props) => elementsOf(hookHost(ImageInspector, props).tree);
const rows = (props) => opened(props).filter((el) => el.type === ToolRow).map((el) => el.props);

describe("the photo's panel", () => {
  it("has Crop, the LUT's row with its name, or None, Cut Out Subject and AI Repaint", () => {
    const [onCrop, onLut, onCutOut, onRepaint] = [() => {}, () => {}, () => {}, () => {}];
    const tools = { canOpen: true, onCrop, onLut, onCutOut, repaint: { onOpen: onRepaint, busy: false } };
    expect(rows({ lut: { name: "Film", strength: 0.45 }, ...tools })).toEqual([
      { testId: "image-crop", label: "overlay.tools.crop", locked: false, onOpen: onCrop },
      { testId: "image-lut", label: "image.lut", value: "Film", locked: false, onOpen: onLut },
      { testId: "image-cutout", label: "image.cutOut", value: null, locked: false, onOpen: onCutOut },
      // The tool's own name.
      { testId: "image-repaint", label: "repaint:tool", value: null, locked: false, onOpen: onRepaint },
    ]);
    expect(rows({ lut: null })[1].value).toBe("image.lutNone");
  });

  it("has no row of a page this version lacks and hides, nor anything of the LUT that is on", () => {
    const ids = (lacking) => rows({ lacking, lut: { name: "Film", strength: 1 } }).map((row) => row.testId);
    expect(ids({ lut: "hidden" })).toEqual(["image-crop", "image-cutout", "image-repaint"]);
    expect(ids({ cutout: "hidden", repaint: "hidden" })).toEqual(["image-crop", "image-lut"]);
  });

  it("has the strength of the LUT that is on under its row, and what takes it off", () => {
    const lut = { name: "Film", strength: 0.45, fault: "missing", onStrength() {}, onRemove() {} };
    const elements = opened({ lut }).filter((el) => el.type === ToolRow || el.type === LutRow);
    expect(elements.map((el) => el.props.testId ?? "strength")).toEqual(["image-crop", "image-lut", "strength", "image-cutout", "image-repaint"]);
    const { name: _name, ...given } = lut;
    expect(elements[2].props).toEqual(given);
    const strengths = (props) => opened(props).filter((el) => el.type === LutRow).map((el) => el.props.strength);
    // With no strength of its own it is whole; without a LUT, or the LUT tool, there is none.
    expect(strengths({ lut: { ...lut, strength: undefined } })).toEqual([1]);
    expect([strengths({ lut: null }), strengths({ lacking: { lut: "hidden" }, lut })]).toEqual([[], []]);
  });

  it("opens nothing until the edit has begun: each row greyed, and no title that says it can't be done here", () => {
    const onOpen = vi.fn();
    const props = { lockedHint: "macOS 14", onCrop: onOpen, onLut: onOpen, onCutOut: onOpen, repaint: { onOpen } };
    const press = (more) => rows({ ...props, ...more }).map((row) => {
      const button = hookHost(ToolRow, row).tree.props;
      button.onClick({ currentTarget: row.testId });
      return [button["aria-disabled"], button.title];
    });
    expect(press({ canOpen: false })).toEqual(Array(4).fill([true, undefined]));
    expect(onOpen).not.toHaveBeenCalled();
    expect(press({ canOpen: true })).toEqual(Array(4).fill([undefined, undefined]));
    expect(onOpen.mock.calls.flat()).toEqual(["image-crop", "image-lut", "image-cutout", "image-repaint"]);
  });

  it("says that a repaint of the photo is being made, and opens the tool all the same", () => {
    const onOpen = vi.fn();
    const row = rows({ canOpen: true, repaint: { onOpen, busy: true } }).at(-1);
    expect(row).toMatchObject({ value: "image.repainting" });
    hookHost(ToolRow, row).tree.props.onClick({ currentTarget: "row" });
    expect(onOpen.mock.calls).toEqual([["row"]]);
  });

  it.each([["cutout", "image.cutOut"], ["lut", "image.lut"], ["repaint", "repaint:tool"]])("keeps the row of a page this version lacks and locks (%s): greyed, what it takes its title, and nothing opened", (key, label) => {
    const onOpen = vi.fn();
    const button = (lacking) => {
      const row = rows({ canOpen: true, lacking, lockedHint: "macOS 14", onCutOut: onOpen, onLut: onOpen, repaint: { onOpen } }).find(({ testId }) => testId === `image-${key}`);
      return hookHost(ToolRow, row).tree.props;
    };
    const texts = ({ children }) => elementsOf(children).map((el) => el.props.children).filter((child) => typeof child === "string");
    const locked = button({ [key]: "locked" });
    expect([texts(locked), locked.title, locked["data-testid"]]).toEqual([[label, "image.unavailable"], "macOS 14", undefined]);
    expect([locked["aria-disabled"], locked.disabled]).toEqual([true, undefined]);
    // The skin (index.css, 11b) writes a panel's full-width bg-app button in the text's colour.
    expect(locked.className).not.toContain("bg-app");
    locked.onClick({ currentTarget: "row" });
    expect(onOpen).not.toHaveBeenCalled();
    const open = button({});
    expect([texts(open)[0], open.title, open["data-testid"], open["aria-disabled"]]).toEqual([label, undefined, `image-${key}`, undefined]);
    open.onClick({ currentTarget: "row" });
    expect(onOpen.mock.calls).toEqual([["row"]]);
  });

  it("has the photo's versions under them and then its style, each where it is given, and the scene depth last", () => {
    const given = {
      versions: { rows: [], onUse() {}, onCompare() {}, newVersion: null },
      style: { style: { radius: 15, shadow: 0 }, onStyle() {}, onStyleCommit() {}, isDrawn: true, hasMargin: false },
      depth: { hasSceneDepth: true, depthFeather: 0.1 },
    };
    const sections = (props) => opened(props).filter((el) => [VersionsSection, PhotoStyleSection, DepthSection].includes(el.type));
    expect(sections(given).map((el) => el.type)).toEqual([VersionsSection, PhotoStyleSection, DepthSection]);
    expect(sections(given).map((el) => el.props)).toEqual([given.versions, given.style, given.depth]);
    expect(sections({ depth: given.depth }).map((el) => el.type)).toEqual([DepthSection]);
    const all = opened(given).map((el) => el.type);
    expect(all.lastIndexOf(ToolRow)).toBeLessThan(all.indexOf(VersionsSection));
  });
});

describe("the photo's scene depth", () => {
  const can = (yes) => Object.assign(api, { has: () => yes, can: () => yes });
  afterEach(() => can(false));
  const section = (props) => elementsOf(hookHost(DepthSection, props).tree);
  const texts = (elements) => elements.filter((el) => typeof el.props?.children === "string").map((el) => el.props.children);
  const chips = (props) => section(props).filter((el) => el.type === Chip).map((el) => el.props);

  // An edit saved with a depth is not saved again without one, but for this.
  it("can be cleared where there is one, or one is due, whether or not it can be made here", () => {
    const onClearDepth = () => {};
    const clearIn = (props) => section({ ...props, onClearDepth })[0].props.action?.props.onClick;
    for (const engine of [true, false]) {
      can(engine);
      expect(clearIn({ depthDue: true })).toBe(onClearDepth);
      expect(clearIn({})).toBe(undefined);
    }
    can(true);
    expect(clearIn({ hasSceneDepth: true })).toBe(onClearDepth);
  });

  it("without a depth engine says where it is to be had, and has nothing to make it", () => {
    const elements = section({ hasSceneDepth: true });
    expect(elements[0]).toMatchObject({ type: Section, props: { label: "text.depth.title" } });
    expect(texts(elements)).toEqual([LOCKED_HINT_KEY]);
    expect(elements.some((el) => el.type === "button" || el.type === Chip || el.type === SliderRow)).toBe(false);
  });

  it("with one makes it, and once made has its softness and its map", () => {
    can(true);
    const made = section({ hasSceneDepth: true, depthFeather: 0.12 });
    expect(made[0].props.label).toBe("text.depth.title");
    expect(made.filter((el) => el.type === SliderRow).map((el) => [el.props.label, el.props.value])).toEqual([["text.soft", 12]]);
    expect(made.some((el) => el.type === "input" && el.props.type === "checkbox")).toBe(true);
    // No place of a layer in it here: that is in the layer's own inspector.
    expect(made.filter((el) => el.type === SliderRow)).toHaveLength(1);
    const none = section({ hasSceneDepth: false });
    expect(none.some((el) => el.type === SliderRow || el.type === "input")).toBe(false);
  });

  it("has its model as a choice of two: the one the app comes with, or a file of the user's", () => {
    can(true);
    const [onPickDepthModel, onResetDepthModel] = [vi.fn(), vi.fn()];
    const bundled = chips({ depthModel: { name: "Depth Anything V2", path: "/app/model", isCustom: false }, onPickDepthModel, onResetDepthModel });
    expect(bundled.map((chip) => [chip["data-depth-model"], chip.on, chip["aria-pressed"]])).toEqual([["bundled", true, true], ["custom", false, false]]);
    expect(bundled.map((chip) => chip.variant)).toEqual(["option", "option"]);
    expect(texts(elementsOf(bundled[1].children))).toEqual(["text.depth.modelCustom"]);
    expect(bundled[1].title).toBe("text.depth.selectModel");
    bundled[0].onClick();
    expect(onResetDepthModel).not.toHaveBeenCalled();
    bundled[1].onClick();
    expect(onPickDepthModel).toHaveBeenCalledTimes(1);

    const custom = chips({ depthModel: { name: "Mine.mlpackage", path: "/u/Mine.mlpackage", isCustom: true }, onPickDepthModel, onResetDepthModel });
    expect(custom.map((chip) => chip.on)).toEqual([false, true]);
    expect([texts(elementsOf(custom[1].children)), custom[1].title]).toEqual([["Mine.mlpackage"], "/u/Mine.mlpackage"]);
    custom[0].onClick();
    expect(onResetDepthModel).toHaveBeenCalledTimes(1);
  });
});
