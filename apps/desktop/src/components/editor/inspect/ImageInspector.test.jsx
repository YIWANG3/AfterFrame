// Properties' panel of the photo: Crop, a row of the LUT that is on (none without the LUT
// tool), Cut Out Subject and AI Repaint, each opening its tool with the button pressed; the
// photo's versions; and its scene depth: what makes it and shows it, or, without a depth
// engine, where it is to be had. Its model is the one the app comes with or a file of the
// user's, a choice of the two.

import { afterEach, describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import api from "../../../api";
import { Chip, SliderRow } from "../../../ui";
import { LOCKED_HINT_KEY } from "../../DesktopOnly";
import { Section } from "../text/controls";
import DepthSection from "./DepthSection";
import ImageInspector from "./ImageInspector";
import ToolRow from "./ToolRow";
import VersionsSection from "./VersionsSection";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/hookHost")).hooks }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));
vi.mock("../../../api", () => ({ default: { platform: "darwin", capabilities: {}, has: () => false, can: () => false } }));

const opened = (props) => elementsOf(hookHost(ImageInspector, props).tree);
const rows = (props) => opened(props).filter((el) => el.type === ToolRow).map((el) => el.props);

describe("the photo's panel", () => {
  it("has Crop, the LUT's row with its name and strength, or None, Cut Out Subject and AI Repaint", () => {
    const [onCrop, onLut, onCutOut, onRepaint] = [() => {}, () => {}, () => {}, () => {}];
    const tools = { onCrop, onLut, cutout: { onOpen: onCutOut, locked: false, hint: "macOS 14" }, repaint: { onOpen: onRepaint, busy: false } };
    expect(rows({ hasLut: true, lut: { name: "Film", strength: 0.45 }, ...tools })).toEqual([
      { testId: "image-crop", label: "overlay.tools.crop", onOpen: onCrop },
      { testId: "image-lut", label: "image.lut", value: "Film · 45%", onOpen: onLut },
      { testId: "image-cutout", label: "image.cutOut", value: null, locked: false, hint: "macOS 14", onOpen: onCutOut },
      // The tool's own name, as on the rail.
      { testId: "image-repaint", label: "repaint:tool", value: null, onOpen: onRepaint },
    ]);
    expect(rows({ hasLut: true, lut: null })[1].value).toBe("image.lutNone");
  });

  it("has no LUT row where this version has no LUT tool", () => {
    expect(rows({ hasLut: false, lut: { name: "Film", strength: 1 } }).map((row) => row.testId)).toEqual(["image-crop", "image-cutout", "image-repaint"]);
  });

  it("says that a repaint of the photo is being made, and opens the tool all the same", () => {
    const onOpen = vi.fn();
    const row = rows({ repaint: { onOpen, busy: true } }).at(-1);
    expect(row).toMatchObject({ value: "image.repainting" });
    hookHost(ToolRow, row).tree.props.onClick({ currentTarget: "row" });
    expect(onOpen.mock.calls).toEqual([["row"]]);
  });

  it("keeps Cut Out Subject in its place where this version can't do it: greyed, what it takes its title, and nothing opened", () => {
    const onOpen = vi.fn();
    const button = (cutout) => hookHost(ToolRow, rows({ cutout: { onOpen, hint: "macOS 14", ...cutout } }).at(-2)).tree.props;
    const texts = ({ children }) => elementsOf(children).map((el) => el.props.children).filter((child) => typeof child === "string");
    const locked = button({ locked: true });
    expect([texts(locked), locked.title, locked["data-testid"]]).toEqual([["image.cutOut", "image.unavailable"], "macOS 14", undefined]);
    expect([locked["aria-disabled"], locked.disabled]).toEqual([true, undefined]);
    // The skin (index.css, 11b) writes a panel's full-width bg-app button in the text's colour.
    expect(locked.className).not.toContain("bg-app");
    locked.onClick({ currentTarget: "row" });
    expect(onOpen).not.toHaveBeenCalled();
    const open = button({ locked: false });
    expect([texts(open), open.title, open["data-testid"], open["aria-disabled"]]).toEqual([["image.cutOut"], undefined, "image-cutout", undefined]);
    open.onClick({ currentTarget: "row" });
    expect(onOpen.mock.calls).toEqual([["row"]]);
  });

  it("has the photo's versions under them, where it is given any, and the scene depth last", () => {
    const depth = { hasSceneDepth: true, depthFeather: 0.1 };
    const versions = { rows: [], onUse() {}, onCompare() {}, newVersion: null };
    const sections = (props) => opened({ hasLut: true, depth, ...props }).filter((el) => [ToolRow, VersionsSection, DepthSection].includes(el.type));
    const all = sections({ versions });
    expect(all.map((el) => el.type)).toEqual([ToolRow, ToolRow, ToolRow, ToolRow, VersionsSection, DepthSection]);
    expect(all.slice(-2).map((el) => el.props)).toEqual([versions, depth]);
    expect(sections({ versions: null }).map((el) => el.type)).toEqual([ToolRow, ToolRow, ToolRow, ToolRow, DepthSection]);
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
