// How the photo lies on the artboard: the ratio of the whole, the margins, and the background.

import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../../testing/hookHost";
import { Chip, SliderRow } from "../../../../ui";
import { ASPECTS } from "../../../../../shared/aspectRatios.mjs";
import AspectChoice from "../../../AspectChoice";
import ColorPickerPopover from "../../../collage/ColorPickerPopover";
import ArtboardSection from "./ArtboardSection";
import EdgeInputs from "./EdgeInputs";
import Swatch from "./Swatch";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../../testing/hookHost")).hooks }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));

const NO_PAD = { top: 0, right: 0, bottom: 0, left: 0 };

function section({ aspect = null, pad = NO_PAD, ...props } = {}) {
  const calls = [];
  const host = hookHost(ArtboardSection, {
    size: { mode: "hug", pad, aspect, target: "photo" }, onPad: (patch) => calls.push(["pad", patch]), onPadCommit: () => calls.push(["padCommit"]),
    fill: null, onFill: (fill) => calls.push(["fill", fill]), onAspect: (key) => calls.push(["aspect", key]),
    ...props,
  });
  const elements = () => elementsOf(host.tree);
  const ratios = () => elements().find((el) => el.type === AspectChoice)?.props ?? null;
  return { host, calls, elements, ratios };
}

// The artboard as it is drawn, but of one made from the photo: its own colour, which is what
// the picker behind it is of.
describe("the background's swatch", () => {
  const swatchOf = (fill) => elementsOf(section({ fill }).host.tree).find((el) => el.props?.title === "text.editColor").props.style.background;
  const gradient = { from: "#112233", to: "#445566", angle: 90 };
  it.each([
    ["none", null, "#ffffff"],
    ["a colour", { color: "#123456", kind: "solid" }, "#123456"],
    ["a colour, with the gradient it had before", { color: "#123456", gradient, kind: "solid" }, "#123456"],
    ["a gradient", { color: "#123456", gradient, kind: "gradient" }, "linear-gradient(90deg, rgba(17,34,51,1) 0%, rgba(68,85,102,1) 100%)"],
    ["the photo blurred, with the gradient it had before", { color: "#123456", gradient, kind: "derived", from: "photo", mode: "blur" }, "#123456"],
    ["the photo's colours", { kind: "derived", from: "photo", mode: "palette" }, "#ffffff"],
  ])("is of %s", (_name, fill, css) => expect(swatchOf(fill)).toBe(css));
});

describe("the artboard's ratio", () => {
  const litOf = (aspect, orientation) => section({ aspect, orientation }).ratios().value;

  it("is the photo's own or one of the ratios, in the order they always have, and nothing turns it", () => {
    const { elements, ratios } = section();
    expect(ratios().options).toEqual([{ key: "photo", label: "border.aspectPhoto" }, ...ASPECTS.map((key) => ({ key }))]);
    expect(ratios().label).toBe("overlay.aspectRatio");
    // Upright and lying are each a ratio of their own: no other button is by them.
    const aspect = elements().find((el) => el.props["data-frame-aspect"]);
    expect(elementsOf(aspect).some((el) => el.type === "button" || el.type === Chip)).toBe(false);
  });

  it("lights the one the artboard is, one made the other way round as the ratio that is", () => {
    expect(litOf("4:5", { cell: "4:5", inverted: false })).toBe("4:5");
    expect(litOf("5:4", { cell: "4:5", inverted: true })).toBe("5:4");
    expect(litOf(null, { cell: "photo", inverted: false })).toBe("photo");
    // The photo's own is told from the ratio it happens to have.
    expect(litOf("3:2", { cell: "photo", inverted: false })).toBe("photo");
    expect(litOf("7:3", { cell: null, inverted: false })).toBeNull();
  });

  it("the photo's own the other way round, in numbers in an older edit, lights the ratio that is, or none", () => {
    expect(litOf("1:1.5", { cell: "photo", inverted: true })).toBe("2:3");
    expect(litOf("4000:6001", { cell: "photo", inverted: true })).toBe("2:3");
    expect(litOf("4000:7003", { cell: "photo", inverted: true })).toBeNull();
  });

  it("goes by the ratio alone where that is all there is to go by", () => {
    expect([litOf("9:16"), litOf({ w: 4, h: 5 }), litOf(null), litOf("7:3")]).toEqual(["9:16", "4:5", "photo", null]);
  });

  it("is the one pressed, the photo's own as none; and is not there where it can't be changed", () => {
    const { calls, ratios } = section({ aspect: "5:4", orientation: { cell: "4:5", inverted: true } });
    for (const key of ["4:5", "photo"]) ratios().onPick(key);
    expect(calls).toEqual([["aspect", "4:5"], ["aspect", null]]);
    expect(section({ onAspect: null }).ratios()).toBeNull();
  });
});

describe("the margins", () => {
  it("are of the photo's short edge, shown and typed in percent, those that change alone, and a step once let go of", () => {
    const { calls, elements } = section({ pad: { top: 0.05, right: 0.052, bottom: 0.2, left: 0 } });
    const edges = elements().find((el) => el.type === EdgeInputs).props;
    expect([edges.label, edges.values]).toEqual(["border.margin", { top: 5, right: 5, bottom: 20, left: 0 }]);
    edges.onChange({ bottom: 25 });
    edges.onChange({ top: 7, right: 7, bottom: 7, left: 7 });
    edges.onCommit();
    expect(calls).toEqual([["pad", { bottom: 0.25 }], ["pad", { top: 0.07, right: 0.07, bottom: 0.07, left: 0.07 }], ["padCommit"]]);
  });
});

describe("the background to press", () => {
  const swatches = (props) => section(props).elements().filter((el) => el.type === Swatch).map((el) => el.props);
  const ofPhoto = (props) => section(props).elements().filter((el) => el.props["data-bg-mode"]).map((el) => el.props);

  it("is a plain colour, named, the one there is lit", () => {
    expect(swatches().map(({ label, color }) => [label, color])).toEqual([["border.bg.white", "#ffffff"], ["border.bg.black", "#000000"], ["border.bg.lightGray", "#f2f2f2"]]);
    const lit = (fill) => swatches({ fill }).filter(({ isOn }) => isOn).map(({ color }) => color);
    expect([lit({ kind: "solid", color: "#F2F2F2" }), lit({ kind: "solid", color: "#123456" })]).toEqual([["#f2f2f2"], []]);
    // A gradient, or the photo's own colours, keep the colour there was before them.
    for (const fill of [{ kind: "gradient", color: "#000000", gradient: {} }, { kind: "derived", mode: "blur", color: "#000000" }]) expect(lit(fill), fill.kind).toEqual([]);
    const onFill = vi.fn();
    swatches({ onFill })[1].onClick();
    expect(onFill.mock.calls).toEqual([[{ kind: "solid", color: "#000000" }]]);
  });

  it("is the photo's colours, or the photo blurred as much as it was; pressed again, as it is", () => {
    const pressedOf = (fill) => ofPhoto({ fill }).map((button) => [button["data-bg-mode"], button["aria-pressed"]]);
    const BLUR = { kind: "derived", from: "photo", mode: "blur", blur: 30 };
    expect(pressedOf(null)).toEqual([["palette", false], ["blur", false]]);
    expect(pressedOf(BLUR)).toEqual([["palette", false], ["blur", true]]);
    const pressed = (fill) => {
      const onFill = vi.fn();
      for (const { onClick } of ofPhoto({ fill, onFill })) onClick();
      return onFill.mock.calls.map(([next]) => next);
    };
    expect(pressed({ kind: "solid", color: "#000000", blur: 30 })).toEqual([{ kind: "derived", mode: "palette" }, { kind: "derived", mode: "blur", blur: 30 }]);
    expect(pressed(BLUR)[1]).toBe(BLUR);
  });
});

describe("the background's colour picker", () => {
  // The panel over a background that changes as the editor's does: what is live, and the steps.
  function picking(fill = null) {
    const at = { fill };
    const steps = [];
    const { host } = section({
      fill,
      onFill: (next, { live = false } = {}) => { at.fill = next; if (!live) steps.push(next); },
      onFillCommit: () => steps.push(at.fill),
    });
    const elements = () => elementsOf(host.render({ fill: at.fill }));
    elements().find((el) => el.props?.title === "text.editColor").props.onClick();
    return { at, steps, picker: () => elements().find((el) => el.type === ColorPickerPopover)?.props ?? null };
  }

  it("shows a colour on its way, and a step once it is let go of or the picker closed", () => {
    const { at, steps, picker } = picking({ blur: 40, kind: "derived", from: "photo", mode: "blur" });
    for (const colour of ["#100000", "#800000", "#ff0000"]) picker().onChange(colour);
    expect(at.fill).toEqual({ kind: "solid", color: "#ff0000", blur: 40 });
    expect(steps).toEqual([]);
    picker().onCommit();
    expect(steps).toEqual([at.fill]);
    picker().onChange("#00ff00");
    picker().onClose();
    expect(picker()).toBeNull();
    expect(steps.slice(1)).toEqual([{ kind: "solid", color: "#00ff00", blur: 40 }]);
  });

  it("is the same for a gradient; another kind of background is a step at once", () => {
    const { at, steps, picker } = picking();
    picker().onModeChange("gradient");
    expect(steps).toHaveLength(1);
    for (const angle of [170, 120, 90]) picker().onGradientChange({ angle });
    expect(at.fill).toMatchObject({ kind: "gradient", gradient: { from: "#ffffff", to: "#000000", angle: 90 } });
    expect(steps).toHaveLength(1);
    picker().onCommit();
    expect(steps.slice(1)).toEqual([at.fill]);
  });

  it("offers an opacity for a gradient's stops alone: a colour has none to change", () => {
    const gradient = { from: "#112233", to: "#445566", angle: 90 };
    const offered = (fill) => picking(fill).picker().showOpacity;
    expect([null, { kind: "solid", color: "#123456", gradient }, { kind: "derived", from: "photo", mode: "blur", gradient }].map(offered)).toEqual([false, false, false]);
    expect(offered({ kind: "gradient", gradient })).toBe(true);
  });
});

describe("the background's blur", () => {
  const BLUR = { blur: 30, kind: "derived", from: "photo", mode: "blur" };
  const blurOf = (fill, props) => elementsOf(section({ fill, ...props }).host.tree).find((el) => el.type === SliderRow)?.props;

  it("is a slider while the background is a blur of the photo", () => {
    expect([blurOf(null), blurOf({ kind: "derived", from: "photo", mode: "palette" })]).toEqual([undefined, undefined]);
    const onFill = vi.fn();
    const blur = blurOf(BLUR, { onFill });
    expect(blur).toMatchObject({ value: 30, testId: "frame-bg-blur" });
    blur.onChange(40);
    blur.onCommit(45);
    expect(onFill.mock.calls).toEqual([[{ ...BLUR, blur: 40 }, { live: true }], [{ ...BLUR, blur: 45 }]]);
  });
});
