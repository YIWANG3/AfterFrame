// The artboard section's ratio row, with the button that turns the artboard the other way
// round, and its export size: the photo's own, a long edge of 2048 or 4096, or one typed in,
// never past the photo's own size.

import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../../testing/hookHost";
import { Chip, NumberInput, SliderRow } from "../../../../ui";
import ColorPickerPopover from "../../../collage/ColorPickerPopover";
import { SegGroup } from "../../text/controls";
import ToolRow from "../../inspect/ToolRow";
import ArtboardSection, { exportChoiceOf } from "./ArtboardSection";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../../testing/hookHost")).hooks }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key, options) => (options?.px ? `${key} ${options.px}` : key) }) }));

const LONG = (px) => ({ mode: "long-edge", px });

const NO_PAD = { top: 0, right: 0, bottom: 0, left: 0 };

function section({ aspect = null, ...props } = {}) {
  const calls = [];
  const host = hookHost(ArtboardSection, {
    size: { mode: "hug", pad: NO_PAD, aspect, target: "photo" }, onPad() {}, fill: null, onFill() {}, onAspect: (key) => calls.push(["aspect", key]),
    onRotate: () => calls.push(["rotate"]), onExportScale: (scale) => calls.push(["scale", scale]),
    exportSize: "3000 × 2000", exportEdge: 3000, exportLimit: 3000,
    ...props,
  });
  const elements = () => elementsOf(host.tree);
  // In the row's order (an object would put "2048" first).
  const chipList = () => elements().filter((el) => el.type === Chip).map((el) => [String(el.props["data-export-size"]), el.props]);
  const chips = () => Object.fromEntries(chipList());
  const cells = () => elements().find((el) => el.type === SegGroup).props.options;
  const rotate = () => elements().find((el) => el.props?.["data-testid"] === "artboard-rotate")?.props ?? null;
  const box = () => elements().find((el) => el.type === NumberInput && el.props.testId === "export-px")?.props ?? null;
  const pixels = () => elements().find((el) => el.props?.["data-export-pixels"])?.props.children ?? null;
  return { host, calls, chipList, chips, cells, rotate, box, pixels };
}
const litChips = (chips) => Object.entries(chips).filter(([, props]) => props.on).map(([key]) => key);
const litCells = (cells) => cells.filter(({ active }) => active).map(({ key }) => key);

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
  it("lights the cell the artboard is, and that cell the other way round with the button pressed", () => {
    const upright = section({ aspect: "4:5", orientation: { cell: "4:5", inverted: false } });
    expect([litCells(upright.cells()), upright.rotate()["aria-pressed"]]).toEqual([["4:5"], false]);
    const turned = section({ aspect: "5:4", orientation: { cell: "4:5", inverted: true } });
    expect([litCells(turned.cells()), turned.rotate()["aria-pressed"]]).toEqual([["4:5"], true]);
    const photo = section({ aspect: "1:1.5", orientation: { cell: "photo", inverted: true } });
    expect(litCells(photo.cells())).toEqual(["photo"]);
    expect(litCells(section({ aspect: "7:3", orientation: { cell: null, inverted: false } }).cells())).toEqual([]);
  });

  it("goes by the ratio alone where the artboard has none to turn", () => {
    const { cells, rotate } = section({ aspect: "9:16", onRotate: undefined });
    expect(litCells(cells())).toEqual(["9:16"]);
    expect(rotate()).toBeNull();
    expect(litCells(section({ aspect: { w: 4, h: 5 }, onRotate: undefined }).cells())).toEqual(["4:5"]);
    expect(litCells(section({ aspect: null, onRotate: undefined }).cells())).toEqual(["photo"]);
  });

  it("is a cell's own when that cell is clicked, turned or not", () => {
    const { calls, cells } = section({ aspect: "5:4", orientation: { cell: "4:5", inverted: true } });
    cells().find(({ key }) => key === "4:5").onClick();
    cells().find(({ key }) => key === "photo").onClick();
    expect(calls).toEqual([["aspect", "4:5"], ["aspect", null]]);
  });

  it("is turned by its button, which shows the way it turns to", async () => {
    const { calls, rotate } = section({ orientation: { cell: "photo", inverted: false }, landscape: true });
    expect(rotate()).toMatchObject({ title: "artboard.rotate", "aria-label": "artboard.rotate", disabled: false });
    expect(rotate().children.type.displayName ?? rotate().children.type.render?.displayName).toMatch(/RectangleVertical/);
    rotate().onClick();
    expect(calls).toEqual([["rotate"]]);
    const upright = section({ orientation: { cell: "4:5", inverted: false }, landscape: false });
    expect(upright.rotate().children.type.displayName ?? upright.rotate().children.type.render?.displayName).toMatch(/RectangleHorizontal/);
  });

  it("is not turned by its button around a camera, which says why and still takes the pointer", () => {
    const { rotate } = section({ orientation: { cell: "photo", inverted: false }, rotateLocked: true });
    expect(rotate()).toMatchObject({ disabled: true, title: "artboard.rotateCamera", "aria-label": "artboard.rotate" });
    expect(rotate().className).not.toContain("pointer-events-none");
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

describe("the export size", () => {
  it("is four chips, the photo's own lit for a photo as it is opened, and the size it is saved at beside them", () => {
    const { chipList, chips, pixels, box } = section();
    expect(chipList().map(([key]) => key)).toEqual(["native", "2048", "4096", "custom"]);
    expect(chipList().map(([, { children }]) => children)).toEqual([
      "artboard.exportNative", "artboard.exportLongEdge 2048", "artboard.exportLongEdge 4096", "artboard.exportCustom",
    ]);
    expect(litChips(chips())).toEqual(["native"]);
    expect(pixels()).toBe("3000 × 2000");
    expect(box()).toBeNull();
  });

  it("chooses a long edge, or the photo's own, each a scale of its own", () => {
    const { calls, chips } = section({ exportScale: LONG(2048), exportLimit: 6000 });
    expect(litChips(chips())).toEqual(["2048"]);
    chips().native.onClick();
    chips()["2048"].onClick();
    chips()["4096"].onClick();
    expect(calls).toEqual([["scale", { mode: "native" }], ["scale", LONG(2048)], ["scale", LONG(4096)]]);
  });

  it("offers none past the photo's own size: on a camera of a 6000 px photo, 2048 and not 4096", () => {
    const { chips } = section({ exportLimit: 2545, exportEdge: 2545, exportSize: "2545 × 2156" });
    expect(chips()["4096"]).toMatchObject({ disabled: true, title: "artboard.exportLarger" });
    expect(chips()["2048"]).toMatchObject({ disabled: false, title: undefined });
    expect([chips().native.disabled, chips().custom.disabled]).toEqual([undefined, undefined]);
  });

  it("keeps the one chosen past the photo's own size lit and to be pressed, the size it comes to beside it", () => {
    const { chips, pixels } = section({ exportScale: LONG(2048), exportLimit: 2000, exportEdge: 2000, exportSize: "1500 × 2000" });
    expect(litChips(chips())).toEqual(["2048"]);
    expect(chips()["2048"]).toMatchObject({ on: true, disabled: false });
    expect(chips()["4096"].disabled).toBe(true);
    expect(pixels()).toBe("1500 × 2000");
  });

  it("is typed in once Custom is chosen, up to the photo's own size: 7000 of 7600 on margins of 0.2", () => {
    const { host, calls, chips, box } = section({ exportLimit: 7600, exportEdge: 7600, exportSize: "7600 × 5600" });
    chips().custom.onClick();
    host.render();
    expect(litChips(chips())).toEqual(["custom"]);
    expect(box()).toMatchObject({ testId: "export-px", value: 7600, max: 7600, min: 256, autoFocus: true });
    expect(calls).toEqual([]);
    box().onCommit(7000.4);
    expect(calls).toEqual([["scale", LONG(7000)]]);
    host.render({ exportScale: LONG(7000), exportEdge: 7000, exportSize: "7000 × 5158" });
    expect(litChips(chips())).toEqual(["custom"]);
    expect(box()).toMatchObject({ value: 7000, autoFocus: false });
  });

  it("closes the box Custom opened once another size is chosen, or the scale is another", () => {
    const { host, chips, box } = section();
    chips().custom.onClick();
    host.render();
    chips().native.onClick();
    host.render();
    expect([litChips(chips()), box()]).toEqual([["native"], null]);
    chips().custom.onClick();
    host.render({ exportScale: LONG(2048) });
    expect([litChips(chips()), box()]).toEqual([["2048"], null]);
  });

  it("lights Custom for a size no other chip is, an agent's width or factor too, its long edge in the box", () => {
    for (const scale of [LONG(1000), { mode: "width", px: 1080 }, { mode: "factor", k: 0.5 }]) {
      const { chips, box } = section({ exportScale: scale, exportEdge: 1080 });
      expect(litChips(chips()), scale.mode).toEqual(["custom"]);
      expect(box().value).toBe(1080);
    }
  });

  it("goes no further than the photo's own size where that is not known", () => {
    const { chips } = section({ exportLimit: null, exportEdge: null, exportSize: null });
    expect(Object.values(chips()).some(({ disabled }) => disabled)).toBe(false);
  });
});

describe("Split from the artboard", () => {
  it("is the section's last row, which opens it", () => {
    const onSplit = () => {};
    const last = (props) => elementsOf(section(props).host.tree).filter((el) => el.type === ToolRow).map((el) => el.props);
    const row = { testId: "artboard-split", label: "overlay.tools.split", onOpen: onSplit, locked: false };
    expect(last({ onSplit, canOpen: true })).toEqual([row]);
    // Till the edit has begun there is nothing to split.
    expect(last({ onSplit, canOpen: false })).toEqual([{ ...row, locked: true }]);
    const children = section({ onSplit }).host.tree.props.children.filter(Boolean);
    expect(children.at(-1).type).toBe(ToolRow);
  });
});

describe("exportChoiceOf", () => {
  it("is a scale's chip", () => {
    expect([null, { mode: "native" }, LONG(2048), LONG(4096), LONG(2047), { mode: "width", px: 2048 }, { mode: "factor", k: 1 }].map(exportChoiceOf))
      .toEqual(["native", "native", "2048", "4096", "custom", "custom", "custom"]);
  });
});
