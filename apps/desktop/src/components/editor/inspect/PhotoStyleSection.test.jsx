// The photo's corners, shadow and inner border: which are live is what the file would show of
// them, and what is greyed says what it takes; the inner border's rows, and what they write.

import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import { SliderRow } from "../../../ui";
import ColorPickerPopover from "../../collage/ColorPickerPopover";
import InnerBorderRows from "../components/frame/InnerBorderRows";
import { canvasActive, hasPad, resolveCanvasPad } from "../imageMath";
import { MOCKUPS } from "../mockups";
import { SegGroup } from "../text/controls";
import PhotoStyleSection from "./PhotoStyleSection";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/hookHost")).hooks }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));

const opened = (props) => elementsOf(hookHost(PhotoStyleSection, { photo: null, onPhoto() {}, ...props }).tree);
const NAMES = ["corners", "shadow", "border"];
/** What each of the three needs before the file shows it (its row's title), null of one that is live. */
const needs = (props) => {
  const rows = opened(props).filter((el) => el.type === "fieldset");
  const drawn = rows.map((row) => elementsOf(row.props.children).find(({ type }) => typeof type !== "string"));
  expect(drawn.map(({ type, props: { testId } }) => testId ?? type))
    .toEqual(["frame-photo-radius", "frame-photo-shadow", InnerBorderRows]);
  return Object.fromEntries(rows.map(({ props: { disabled, title } }, i) => {
    expect(disabled).toBe(title !== undefined);
    return [NAMES[i], title ?? null];
  }));
};

describe("what of the photo's style is live", () => {
  // A 3:2 photo in a canvas, as the editor asks its layout.
  const around = (canvas) => ({ isDrawn: canvasActive(canvas), hasMargin: hasPad(resolveCanvasPad(canvas, 6000, 4000)) });
  const FRAME = "image.styleNeedsFrame";
  const MARGIN = "image.styleNeedsMargin";

  it("is none of it with nothing around the photo, round corners stored or not", () => {
    for (const photo of [null, { radius: 20, shadow: 40, innerBorderWidth: 10 }]) {
      expect(needs({ photo, ...around({ pad: { top: 0, right: 0, bottom: 0, left: 0 } }) })).toEqual({ corners: FRAME, shadow: FRAME, border: FRAME });
    }
  });

  it("is the corners in a ratio that leaves no strip, and the shadow behind them once they are round", () => {
    const strip = around({ aspect: "3:2" });
    expect(strip).toEqual({ isDrawn: true, hasMargin: false });
    expect(needs(strip)).toEqual({ corners: null, shadow: MARGIN, border: MARGIN });
    expect(needs({ ...strip, photo: { radius: 0, shadow: 40 } })).toEqual({ corners: null, shadow: MARGIN, border: MARGIN });
    expect(needs({ ...strip, photo: { radius: 20, shadow: 0 } })).toEqual({ corners: null, shadow: null, border: MARGIN });
  });

  it("is all of it with a margin on one side, a ratio with a strip, or a camera, and as the artboard's panel draws it", () => {
    const camera = { mockup: { id: MOCKUPS[0].id, layout: "stack" } };
    for (const canvas of [{ pad: { bottom: 0.1 } }, { aspect: "1:1" }, camera]) {
      expect(needs(around(canvas)), JSON.stringify(canvas)).toEqual({ corners: null, shadow: null, border: null });
    }
    expect(needs({})).toEqual({ corners: null, shadow: null, border: null });
  });

  it("greys a row without taking the pointer from its title, and shows what it is set to all the same", () => {
    const onPhotoCommit = () => {};
    const commits = (elements) => [
      ...elements.filter((el) => el.type === SliderRow).map((el) => el.props.onCommit),
      elements.find((el) => el.type === InnerBorderRows).props.onPhotoCommit,
    ];
    const photo = { radius: 20, shadow: 40 };
    const elements = opened({ photo, onPhotoCommit, isDrawn: false, hasMargin: false });
    // The pointer's events reach a disabled range: let go of, it is no step.
    expect(commits(elements)).toEqual([undefined, undefined, undefined]);
    expect(commits(opened({ photo, onPhotoCommit }))).toEqual([onPhotoCommit, onPhotoCommit, onPhotoCommit]);
    for (const row of elements.filter((el) => el.type === "fieldset")) {
      expect(row.props.className).toContain("disabled:opacity-35");
      expect(row.props.className).not.toContain("pointer-events-none");
    }
    expect(elements.filter((el) => el.type === SliderRow).map((el) => el.props.value)).toEqual([20, 40]);
  });
});

// A row that came into a flex fieldset ended the drag of its slider (80-frame-backgrounds
// drags it in the app).
it("lays its rows out in a box inside the fieldset, not by the fieldset", () => {
  for (const { props: { className, children } } of opened({}).filter((el) => el.type === "fieldset")) {
    expect(className.split(" ")).not.toContain("flex");
    expect(elementsOf(children)[0].props.className.split(" ")).toContain("flex");
  }
});

describe("the photo's inner border", () => {
  // The rows of the panel, over a photo's style that changes as the editor's does.
  function rows(photo = null) {
    const steps = [];
    const at = { photo };
    const { type, props } = opened({ photo, onPhoto: (next) => { at.photo = next; }, onPhotoCommit: () => steps.push(at.photo) })
      .find((el) => el.type === InnerBorderRows);
    const host = hookHost(type, props);
    const render = () => host.render({ photo: at.photo });
    const find = (kind) => elementsOf(render()).find((el) => el.type === kind)?.props ?? null;
    return {
      steps, at,
      slider: () => find(SliderRow),
      sides: () => find(SegGroup)?.options ?? null,
      swatch: () => elementsOf(render()).find((el) => el.props?.title === "border.innerBorderColor")?.props ?? null,
      picker: () => find(ColorPickerPopover),
    };
  }
  const litSides = (panel) => panel.sides().filter(({ active }) => active).map(({ key }) => key);

  it("is a width, and once there is one the sides, in the margins' order, and a colour", () => {
    const panel = rows();
    expect(panel.slider()).toMatchObject({ value: 0, min: 0, max: 100, testId: "frame-photo-inner-border" });
    expect([panel.sides(), panel.swatch()]).toEqual([null, null]);
    panel.slider().onChange(20);
    expect(panel.at.photo).toEqual({ innerBorderWidth: 20 });
    expect(panel.sides().map(({ key, title }) => [key, title])).toEqual(
      ["top", "bottom", "left", "right"].map((side) => [side, `border.innerBorderSide.${side}`]));
    expect(litSides(panel)).toEqual(["top", "bottom", "left", "right"]);
    expect(panel.swatch().style.background).toBe("#000000");
  });

  it("is one step for a drag of the width, and the style there was where it ends as it began", () => {
    for (const before of [null, { radius: 15, shadow: 45 }]) {
      const panel = rows(before);
      for (const width of [5, 30, 12, 0]) panel.slider().onChange(width);
      expect(panel.steps).toEqual([]);
      panel.slider().onCommit(0);
      expect(panel.steps).toEqual([before]);
    }
  });

  it("turns a side off and on, each a step", () => {
    const panel = rows({ innerBorderWidth: 20 });
    const press = (side) => panel.sides().find(({ key }) => key === side).onClick();
    for (const side of ["top", "left", "right"]) press(side);
    expect(litSides(panel)).toEqual(["bottom"]);
    press("top");
    expect(panel.steps.map(({ innerBorderSides }) => innerBorderSides)).toEqual([["right", "bottom", "left"], ["right", "bottom"], ["bottom"], ["top", "bottom"]]);
    press("bottom");
    press("top");
    expect(panel.at.photo).toEqual({ innerBorderWidth: 20, innerBorderSides: [] });
    expect(litSides(panel)).toEqual([]);
  });

  it("is one step for a drag in the colour picker, or for closing it", () => {
    const panel = rows({ innerBorderWidth: 20 });
    expect(panel.picker()).toBeNull();
    panel.swatch().onClick();
    for (const colour of ["#100000", "#800000", "#ff0000"]) panel.picker().onChange(colour);
    expect(panel.at.photo).toEqual({ innerBorderWidth: 20, innerBorderColor: "#ff0000" });
    expect(panel.steps).toEqual([]);
    panel.picker().onCommit();
    expect(panel.steps).toEqual([{ innerBorderWidth: 20, innerBorderColor: "#ff0000" }]);
    panel.picker().onClose();
    expect(panel.picker()).toBeNull();
    expect(panel.steps).toHaveLength(2); // the same again: no step in the history
  });

  it("stays under the corners and the shadow", () => {
    const photos = [];
    const line = { innerBorderWidth: 20, innerBorderSides: ["bottom"] };
    const elements = opened({ photo: line, onPhoto: (next) => photos.push(next) });
    const slider = (testId) => elements.find((el) => el.props.testId === testId).props;
    slider("frame-photo-radius").onChange(30);
    slider("frame-photo-shadow").onChange(40);
    expect(photos).toEqual([{ radius: 30, shadow: 0, ...line }, { radius: 0, shadow: 40, ...line }]);
  });
});
