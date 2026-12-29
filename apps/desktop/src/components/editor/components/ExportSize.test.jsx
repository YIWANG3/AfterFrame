// The export size: the photo's own, a long edge of 4096 or 2048, or one typed in, never past the
// photo's own size; and what the button in the top bar says of it.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import { Chip, NumberInput } from "../../../ui";
import ExportPresetPicker from "../../ExportPresetPicker";
import { Section } from "../text/controls";
import ExportSize, { ExportMenu, exportChoiceOf } from "./ExportSize";
import HeaderPopover from "./HeaderPopover";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/hookHost")).hooks }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key, options) => (options?.px ? `${key} ${options.px}` : key) }) }));
const presets = vi.hoisted(() => ({ preset: null }));
vi.mock("../../../exports/presets", () => ({ useExportPresets: () => presets }));

const LONG = (px) => ({ mode: "long-edge", px });

function sizes(props = {}) {
  const calls = [];
  const host = hookHost(ExportSize, { size: "3000 × 2000", edge: 3000, limit: 3000, onScale: (scale) => calls.push(scale), ...props });
  const elements = () => elementsOf(host.tree);
  // In the order they are shown (an object would put "2048" first).
  const chipList = () => elements().filter((el) => el.type === Chip).map((el) => [String(el.props["data-export-size"]), el.props]);
  const chips = () => Object.fromEntries(chipList());
  const box = () => elements().find((el) => el.type === NumberInput)?.props ?? null;
  const pixels = () => elements().find((el) => el.props["data-export-pixels"])?.props.children ?? null;
  const lit = () => {
    for (const [, { on, "aria-pressed": pressed }] of chipList()) expect(pressed).toBe(on);
    return chipList().filter(([, { on }]) => on).map(([key]) => key);
  };
  return { host, calls, chipList, chips, box, pixels, lit };
}

describe("the export size", () => {
  it("is four chips, the photo's own lit for a photo as it is opened, and the size it is saved at under them", () => {
    const { chipList, lit, pixels, box } = sizes();
    expect(chipList().map(([key]) => key)).toEqual(["native", "4096", "2048", "custom"]);
    expect(chipList().map(([, { children }]) => children)).toEqual([
      "artboard.exportNative", "artboard.exportLongEdge 4096", "artboard.exportLongEdge 2048", "artboard.exportCustom",
    ]);
    expect(lit()).toEqual(["native"]);
    expect(pixels()).toBe("3000 × 2000");
    expect(box()).toBeNull();
  });

  it("chooses a long edge, or the photo's own, each a scale of its own", () => {
    const { calls, chips, lit } = sizes({ scale: LONG(2048), limit: 6000 });
    expect(lit()).toEqual(["2048"]);
    chips().native.onClick();
    chips()["2048"].onClick();
    chips()["4096"].onClick();
    expect(calls).toEqual([{ mode: "native" }, LONG(2048), LONG(4096)]);
  });

  it("offers none past the photo's own size: on a camera of a 6000 px photo, 2048 and not 4096", () => {
    const { chips } = sizes({ limit: 2545, edge: 2545, size: "2545 × 2156" });
    expect(chips()["4096"]).toMatchObject({ disabled: true, title: "artboard.exportLarger" });
    expect(chips()["2048"]).toMatchObject({ disabled: false, title: undefined });
    expect([chips().native.disabled, chips().custom.disabled]).toEqual([undefined, undefined]);
  });

  it("keeps the one chosen past the photo's own size lit and to be pressed, the size it comes to under it", () => {
    const { chips, lit, pixels } = sizes({ scale: LONG(2048), limit: 2000, edge: 2000, size: "1500 × 2000" });
    expect(lit()).toEqual(["2048"]);
    expect(chips()["2048"].disabled).toBe(false);
    expect(chips()["4096"].disabled).toBe(true);
    expect(pixels()).toBe("1500 × 2000");
  });

  it("is typed in once Custom is chosen, up to the photo's own size: 7000 of 7600 on margins of 0.2", () => {
    const { host, calls, chips, lit, box } = sizes({ limit: 7600, edge: 7600, size: "7600 × 5600" });
    chips().custom.onClick();
    host.render();
    expect(lit()).toEqual(["custom"]);
    expect(box()).toMatchObject({ testId: "export-px", value: 7600, max: 7600, min: 256, autoFocus: true });
    expect(calls).toEqual([]);
    box().onCommit(7000.4);
    expect(calls).toEqual([LONG(7000)]);
    host.render({ scale: LONG(7000), edge: 7000, size: "7000 × 5158" });
    expect(lit()).toEqual(["custom"]);
    expect(box()).toMatchObject({ value: 7000, autoFocus: false });
  });

  it("closes the box Custom opened once another size is chosen, or the scale is another", () => {
    const { host, chips, lit, box } = sizes();
    chips().custom.onClick();
    host.render();
    chips().native.onClick();
    host.render();
    expect([lit(), box()]).toEqual([["native"], null]);
    chips().custom.onClick();
    host.render({ scale: LONG(2048) });
    expect([lit(), box()]).toEqual([["2048"], null]);
  });

  it("lights Custom for a size no other chip is, an agent's width or factor too, its long edge in the box", () => {
    for (const scale of [LONG(1000), { mode: "width", px: 1080 }, { mode: "factor", k: 0.5 }]) {
      const { lit, box } = sizes({ scale, edge: 1080 });
      expect(lit(), scale.mode).toEqual(["custom"]);
      expect(box().value).toBe(1080);
    }
  });

  it("goes no further than the photo's own size where that is not known", () => {
    const { chipList, pixels } = sizes({ limit: null, edge: null, size: null });
    expect(chipList().some(([, { disabled }]) => disabled)).toBe(false);
    expect(pixels()).toBeNull();
  });
});

describe("exportChoiceOf", () => {
  it("is a scale's chip", () => {
    expect([null, { mode: "native" }, LONG(2048), LONG(4096), LONG(2047), { mode: "width", px: 2048 }, { mode: "factor", k: 1 }].map(exportChoiceOf))
      .toEqual(["native", "native", "2048", "4096", "custom", "custom", "custom"]);
  });
});

describe("the size in the top bar", () => {
  const SIZE = { scale: null, size: "3000 × 2000", edge: 3000, limit: 3000, onScale() {} };
  beforeEach(() => { presets.preset = null; });
  const menu = (props) => hookHost(ExportMenu, { size: SIZE, hasPresets: true, disabled: false, ...props }).tree;
  const words = (props) => elementsOf(menu(props).props.label).find((el) => typeof el.props.children === "string").props.children;
  const inIt = (props, close = () => {}) => elementsOf(menu(props).props.children(close));

  it("says the size asked for: the photo's own, or its long edge, one typed in or of an agent's by what it comes to", () => {
    expect(menu()).toMatchObject({ type: HeaderPopover, props: { testId: "export-menu", title: "artboard.export", disabled: false } });
    expect(words()).toBe("artboard.exportNative");
    expect(words({ size: { ...SIZE, scale: LONG(2048), edge: 2000 } })).toBe("artboard.exportLongEdge 2048");
    expect(words({ size: { ...SIZE, scale: LONG(1000), edge: 1000 } })).toBe("artboard.exportLongEdge 1000");
    expect(words({ size: { ...SIZE, scale: { mode: "factor", k: 0.5 }, edge: 1500 } })).toBe("artboard.exportLongEdge 1500");
  });

  it("says the preset the files go by after it, one without a name as such, and none where no file is written", () => {
    presets.preset = { id: "p", name: " Blog " };
    expect(words()).toBe("artboard.exportNative · Blog");
    expect(words({ hasPresets: false })).toBe("artboard.exportNative");
    presets.preset = { id: "p", name: "  " };
    expect(words()).toBe("artboard.exportNative · exports.untitled");
  });

  it("opens the size, and the preset under it, each where there is one; the preset's settings close it", () => {
    const labels = (props) => inIt(props).filter((el) => el.type === Section).map((el) => el.props.label);
    expect(labels()).toEqual(["artboard.export", "exports.preset"]);
    expect(labels({ hasPresets: false })).toEqual(["artboard.export"]);
    expect(inIt().find((el) => el.type === ExportSize).props).toEqual(SIZE);
    const close = () => {};
    expect(inIt({}, close).find((el) => el.type === ExportPresetPicker).props.onManage).toBe(close);
  });

  // Split's panels have a size of their own.
  it("in Split is the preset alone, and is not there where there is none of either", () => {
    expect(words({ size: null })).toBe("exports.defaults");
    expect(inIt({ size: null }).some((el) => el.type === ExportSize)).toBe(false);
    expect(menu({ size: null, hasPresets: false })).toBeNull();
  });
});
