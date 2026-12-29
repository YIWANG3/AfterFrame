// The photo's corners, shadow and inner border: each is there once the file would show it; what
// they write; and the inner border's width of each side and its colour.

import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import { SliderRow } from "../../../ui";
import ColorPickerPopover from "../../collage/ColorPickerPopover";
import EdgeInputs from "../components/frame/EdgeInputs";
import InnerBorderRows from "../components/frame/InnerBorderRows";
import { hasPad, resolveCanvasPad } from "../imageMath";
import { MOCKUPS } from "../mockups";
import PhotoStyleSection from "./PhotoStyleSection";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/hookHost")).hooks }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));

const opened = (props) => elementsOf(hookHost(PhotoStyleSection, { style: null, hasMargin: true, onStyle() {}, ...props }).tree);
const NAMES = new Map([["frame-photo-radius", "corners"], ["frame-photo-shadow", "shadow"], [InnerBorderRows, "border"]]);
/** Which of the three there are, in order. */
const rowsOf = (props) => opened(props).map(({ type, props: { testId } }) => NAMES.get(testId ?? type)).filter(Boolean);

describe("what there is of the photo's style", () => {
  // A 3:2 photo on an artboard, as the editor asks its layout.
  const around = (canvas) => ({ hasMargin: hasPad(resolveCanvasPad(canvas, 6000, 4000)) });
  const bare = around({ pad: { top: 0, right: 0, bottom: 0, left: 0 } });

  it("is the corners with nothing around the photo, and the shadow behind them once they are round", () => {
    expect(bare).toEqual({ hasMargin: false });
    expect(rowsOf(bare)).toEqual(["corners"]);
    expect(rowsOf({ ...bare, style: { radius: 0, shadow: 40, innerBorderWidth: 10 } })).toEqual(["corners"]);
    expect(rowsOf({ ...bare, style: { radius: 20, shadow: 0 } })).toEqual(["corners", "shadow"]);
  });

  it("is the same in a ratio that leaves no strip", () => {
    const strip = around({ aspect: "3:2" });
    expect(strip).toEqual({ hasMargin: false });
    expect([rowsOf(strip), rowsOf({ ...strip, style: { radius: 20, shadow: 0 } })]).toEqual([["corners"], ["corners", "shadow"]]);
  });

  it("is all of it with a margin on one side, a ratio with a strip, or a camera", () => {
    const camera = { mockup: { id: MOCKUPS[0].id, layout: "stack" } };
    for (const canvas of [{ pad: { bottom: 0.1 } }, { aspect: "1:1" }, camera]) {
      expect(rowsOf(around(canvas)), JSON.stringify(canvas)).toEqual(["corners", "shadow", "border"]);
    }
  });

  it("shows each as it is set, what it was while it could not be drawn too", () => {
    const values = (props) => opened(props).filter((el) => el.type === SliderRow).map((el) => el.props.value);
    expect([values({}), values({ style: { radius: 20, shadow: 40 } })]).toEqual([[0, 0], [20, 40]]);
    expect(values({ ...bare, style: { radius: 0, shadow: 40 } })).toEqual([0]);
    expect(values({ style: { radius: 0, shadow: 40 } })).toEqual([0, 40]);
  });

  // Dragged from 0 it brings the shadow's row: the drag goes on in the slider it began in.
  it("keeps the corners' slider where it is as the rows under it come and go", () => {
    const host = hookHost(PhotoStyleSection, { style: null, onStyle() {}, ...bare });
    const place = () => host.tree.props.children.findIndex((child) => child?.props?.testId === "frame-photo-radius");
    const before = place();
    for (const props of [{ style: { radius: 5, shadow: 0 } }, { hasMargin: true }]) {
      host.render(props);
      expect(place()).toBe(before);
    }
  });
});

it("the corners and the shadow are live as they are dragged, a step let go of, and leave the inner border", () => {
  const styles = [];
  const onStyleCommit = vi.fn();
  const line = { innerBorderWidths: { top: 0, right: 0, bottom: 20, left: 0 } };
  const elements = opened({ style: line, onStyle: (next) => styles.push(next), onStyleCommit });
  const slider = (testId) => elements.find((el) => el.props.testId === testId).props;
  slider("frame-photo-radius").onChange(30);
  slider("frame-photo-shadow").onChange(40);
  expect(styles).toEqual([{ radius: 30, shadow: 0, ...line }, { radius: 0, shadow: 40, ...line }]);
  expect(onStyleCommit).not.toHaveBeenCalled();
  slider("frame-photo-radius").onCommit();
  slider("frame-photo-shadow").onCommit();
  expect(onStyleCommit).toHaveBeenCalledTimes(2);
});

describe("the photo's inner border", () => {
  // The rows of the panel, over a photo's style that changes as the editor's does.
  function rows(style = null) {
    const steps = [];
    const at = { style };
    const { type, props } = opened({ style, onStyle: (next) => { at.style = next; }, onStyleCommit: () => steps.push(at.style) })
      .find((el) => el.type === InnerBorderRows);
    const host = hookHost(type, props);
    const render = () => elementsOf(host.render({ style: at.style }));
    return {
      steps, at,
      edges: () => render().find((el) => el.type === EdgeInputs).props,
      swatch: () => render().find((el) => el.props?.title === "border.innerBorderColor")?.props ?? null,
      picker: () => render().find((el) => el.type === ColorPickerPopover)?.props ?? null,
    };
  }
  const all = (width) => ({ top: width, right: width, bottom: width, left: width });

  it("is a width of each side, and a colour once one of them has any", () => {
    const panel = rows();
    expect(panel.edges()).toMatchObject({ label: "border.innerBorder", values: all(0) });
    expect(panel.swatch()).toBeNull();
    panel.edges().onChange(all(20));
    expect([panel.at.style, panel.edges().values]).toEqual([{ innerBorderWidth: 20 }, all(20)]);
    expect(panel.swatch().style.background).toBe("#000000");
    panel.edges().onChange({ top: 0, left: 0, right: 0 });
    expect(panel.at.style).toEqual({ innerBorderWidths: { ...all(0), bottom: 20 } });
    expect(panel.swatch()).not.toBeNull();
    panel.edges().onChange({ bottom: 0 });
    expect([panel.at.style, panel.swatch()]).toEqual([null, null]);
  });

  it("of some of the sides, as a template of the app's has it, is shown and changed as widths", () => {
    const panel = rows({ innerBorderWidth: 20, innerBorderSides: ["bottom"] });
    expect(panel.edges().values).toEqual({ ...all(0), bottom: 20 });
    panel.edges().onChange({ top: 5 });
    expect(panel.at.style).toEqual({ innerBorderWidths: { ...all(0), top: 5, bottom: 20 } });
  });

  it("is one step for a drag of a width, and the style there was where it ends as it began", () => {
    for (const before of [null, { radius: 15, shadow: 45 }]) {
      const panel = rows(before);
      for (const width of [5, 30, 12, 0]) panel.edges().onChange(all(width));
      expect(panel.steps).toEqual([]);
      panel.edges().onCommit(0);
      expect(panel.steps).toEqual([before]);
    }
  });

  it("is one step for a drag in the colour picker, or for closing it", () => {
    const panel = rows({ innerBorderWidth: 20 });
    expect(panel.picker()).toBeNull();
    panel.swatch().onClick();
    for (const colour of ["#100000", "#800000", "#ff0000"]) panel.picker().onChange(colour);
    expect(panel.at.style).toEqual({ innerBorderWidth: 20, innerBorderColor: "#ff0000" });
    expect(panel.steps).toEqual([]);
    panel.picker().onCommit();
    expect(panel.steps).toEqual([{ innerBorderWidth: 20, innerBorderColor: "#ff0000" }]);
    panel.picker().onClose();
    expect(panel.picker()).toBeNull();
    expect(panel.steps).toHaveLength(2); // the same again: no step in the history
  });
});
