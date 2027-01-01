// A layer behind what is nearer in the photo: the photo's depth, made and cleared from here or,
// where this version makes none, what it takes; where the layer is in it; and the row that opens
// the settings of its model.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import en from "../../../i18n/locales/en/editor.json";
import zh from "../../../i18n/locales/zh-CN/editor.json";
import { SliderRow } from "../../../ui";
import { LOCKED_HINT_KEY } from "../../DesktopOnly";
import DepthSection from "./DepthSection";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/hookHost")).hooks }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));
const engine = vi.hoisted(() => ({ has: true, can: true, platform: "darwin" }));
vi.mock("../../../api", () => ({ default: { get platform() { return engine.platform; }, capabilities: {}, has: (name) => name === "computeDepth" && engine.has, can: (name) => name === "depth" && engine.can } }));

const TEXT = { id: "a", type: "text", text: "a" };

// pressedByKeys asks whether a button has the keyboard's focus: these are clicked, but for one.
class Control { hasAttribute() { return false; } }
const clicked = { currentTarget: {} };
beforeEach(() => { Object.assign(engine, { has: true, can: true, platform: "darwin" }); vi.stubGlobal("Element", Control); });
afterEach(() => { vi.unstubAllGlobals(); });

function section(props) {
  const { tree } = hookHost(DepthSection, { layer: TEXT, onComputeDepth() {}, ...props });
  // What is beside its name, and what is under it.
  const elements = [...elementsOf(tree), ...elementsOf(tree.props.action)];
  const by = (testId) => elements.find((el) => el.props["data-testid"] === testId)?.props ?? null;
  const slider = (testId) => elements.find((el) => el.type === SliderRow && el.props.testId === testId)?.props ?? null;
  const map = () => elements.find((el) => el.type === "input")?.props ?? null;
  return { label: tree.props.label, elements, by, slider, map, words: () => by("depth-make").children.at(-1) };
}

describe("the photo's depth", () => {
  it("is made by a button that says so, and is made again by the same one", () => {
    const onComputeDepth = vi.fn();
    const none = section({ onComputeDepth });
    expect([none.label, none.words(), none.by("depth-make")["aria-disabled"], none.by("depth-make").title]).toEqual(["text.depth.title", "text.depth.generate", undefined, undefined]);
    none.by("depth-make").onClick();
    const made = section({ onComputeDepth, hasSceneDepth: true });
    expect(made.words()).toBe("text.depth.again");
    made.by("depth-make").onClick();
    expect(onComputeDepth.mock.calls).toEqual([[{ force: false }], [{ force: true }]]);
  });

  it("is not made twice at once, nor of nothing; the button stays, the keys on it", () => {
    const onComputeDepth = vi.fn();
    const making = section({ onComputeDepth, depthGenerating: true });
    expect([making.words(), making.by("depth-make")["aria-busy"]]).toEqual(["text.depth.inferring", true]);
    for (const { by } of [making, section({ onComputeDepth: null })]) {
      expect([by("depth-make")["aria-disabled"], by("depth-make").disabled]).toEqual([true, undefined]);
      by("depth-make").onClick();
    }
    expect(onComputeDepth).not.toHaveBeenCalled();
  });

  it("where this version makes none is greyed and says what it takes", () => {
    const onComputeDepth = vi.fn();
    for (const lacks of [{ has: false }, { can: false }]) {
      Object.assign(engine, { has: true, can: true }, lacks);
      const { by } = section({ onComputeDepth });
      expect([by("depth-make")["aria-disabled"], by("depth-make").title]).toEqual([true, LOCKED_HINT_KEY]);
      by("depth-make").onClick();
    }
    expect(onComputeDepth).not.toHaveBeenCalled();
  });

  // An edit saved with a depth is not saved again without one, but for this.
  it("can be cleared where there is one, or one is due, whether or not it can be made here", () => {
    for (const can of [true, false]) {
      engine.can = can;
      const onClearDepth = vi.fn();
      expect(section({ onClearDepth }).by("depth-clear")).toBeNull();
      for (const props of [{ hasSceneDepth: true }, { depthDue: true }]) section({ ...props, onClearDepth }).by("depth-clear").onClick(clicked);
      expect(onClearDepth).toHaveBeenCalledTimes(2);
    }
  });

  it("cleared from the keys hands the focus on to the button that makes it", () => {
    const onClearDepth = vi.fn();
    const { by } = section({ hasSceneDepth: true, onClearDepth });
    const focus = vi.fn();
    by("depth-make").ref.current = { focus };
    const button = new Control();
    vi.stubGlobal("document", { activeElement: button });
    by("depth-clear").onClick({ currentTarget: button });
    expect([focus.mock.calls.length, onClearDepth.mock.calls.length]).toEqual([1, 1]);
    vi.stubGlobal("document", { activeElement: null });
    by("depth-clear").onClick({ currentTarget: button });
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it("says what went wrong", () => {
    const said = (props) => section(props).elements.map((el) => el.props.children).includes("No memory");
    expect([said({ depthError: "No memory" }), said({})]).toEqual([true, false]);
  });
});

describe("a layer in the photo's depth", () => {
  it("has nothing to set until the photo has its depth", () => {
    const { slider, map } = section();
    expect([slider("depth-position"), slider("depth-feather"), map()]).toEqual([null, null, null]);
  });

  it("has where it is in it, from 0 to 1 by its id, in front of everything at first; a drag one step its release ends", () => {
    const [onDepthPosition, onDepthCommit] = [vi.fn(), () => {}];
    const at = (occlusion) => section({ layer: { ...TEXT, occlusion }, hasSceneDepth: true, onDepthPosition, onDepthCommit }).slider("depth-position");
    expect(at({ z: 0.4 })).toMatchObject({ min: 0, max: 100, value: 40, suffix: "%", ariaLabel: "text.depthPosition", onCommit: onDepthCommit });
    expect([at(null).value, at(undefined).value, at({ z: 0 }).value]).toEqual([100, 100, 0]);
    at({ z: 1 }).onChange(25);
    expect(onDepthPosition.mock.calls).toEqual([["a", 0.25]]);
  });

  it("goes softly behind what is nearer, as much for every layer, and its map can be shown", () => {
    const [onDepthFeatherChange, onDepthFeatherCommit, onToggleDepthMap] = [vi.fn(), () => {}, vi.fn()];
    const { slider, map } = section({ hasSceneDepth: true, depthFeather: 0.12, depthMapVisible: true, onDepthFeatherChange, onDepthFeatherCommit, onToggleDepthMap });
    expect(slider("depth-feather")).toMatchObject({ min: 0, max: 30, value: 12, suffix: "%", onCommit: onDepthFeatherCommit });
    slider("depth-feather").onChange(20);
    expect(onDepthFeatherChange.mock.calls).toEqual([[0.2]]);
    expect([map().type, map().checked]).toEqual(["checkbox", true]);
    map().onChange({ target: { checked: false } });
    expect(onToggleDepthMap.mock.calls).toEqual([[false]]);
  });
});

describe("the model it is made with", () => {
  const row = (props) => section(props).by("depth-model-settings");
  const said = (props) => elementsOf(row(props).children).map((el) => el.props.children).find((words) => typeof words === "string");
  const CUSTOM = { path: "/u/Mine.mlpackage", isCustom: true };

  it("is a row once there is a reason to look at it: a depth, one that went wrong, or a model of the user's", () => {
    expect([row(), row({ depthModel: { path: "/app/model", isCustom: false } })]).toEqual([null, null]);
    for (const props of [{ hasSceneDepth: true }, { depthError: "No memory" }, { depthModel: CUSTOM }]) expect(row(props), Object.keys(props)[0]).not.toBeNull();
    engine.can = false;
    expect(row({ hasSceneDepth: true, depthModel: CUSTOM })).toBeNull();
  });

  it("says which it is, a file of the user's by where that is", () => {
    expect([said({ hasSceneDepth: true }), row({ hasSceneDepth: true }).title]).toEqual(["text.depth.modelBundled", undefined]);
    expect([said({ depthModel: CUSTOM }), row({ depthModel: CUSTOM }).title]).toEqual(["text.depth.customModel", "/u/Mine.mlpackage"]);
  });

  it("is no row on Windows, where there is no choosing one", () => {
    engine.platform = "win32";
    expect([row({ hasSceneDepth: true }), row({ depthError: "No memory" })]).toEqual([null, null]);
    expect(section({ hasSceneDepth: true }).by("depth-make")["aria-disabled"]).toBeUndefined();
  });

  it("opens the settings where it is chosen", () => {
    const opened = [];
    vi.stubGlobal("window", { dispatchEvent: ({ type, detail }) => opened.push([type, detail]) });
    row({ hasSceneDepth: true }).onClick();
    expect(opened).toEqual([["afterframe:open-settings", { tab: "analysis" }]]);
  });
});

it("has its words in both languages", () => {
  const keys = ["title", "generate", "again", "inferring", "position", "showMap", "customModel", "modelBundled"];
  for (const strings of [en, zh]) expect(keys.filter((key) => !strings.text.depth[key])).toEqual([]);
});
