// A shape's inspector: what it has of each kind, and what its controls write.
import { describe, expect, it, vi } from "vitest";
import en from "../../../i18n/locales/en/editor.json";
import zh from "../../../i18n/locales/zh-CN/editor.json";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import { SliderRow, Toggle } from "../../../ui";
import { lookOfKind } from "../shapes";
import { FieldCell, Section } from "./controls";
import DepthSection from "./DepthSection";
import LayerInspector from "./LayerInspector";
import { PaintRow, ShadowFieldRow, StrokeFieldRow } from "./PaintRow";
import ShapeLayerInspector from "./ShapeLayerInspector";

vi.hoisted(() => { globalThis.window ??= {}; }); // which platform it is, is asked as DepthSection is read
vi.mock("react", async (original) => ({
  ...(await original()), ...(await import("../../../testing/hookHost")).hooks, useEffectEvent: (fn) => fn,
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));

const shape = (kind, more) => ({ id: "s", type: "shape", ...lookOfKind(kind, 200), shape: kind, ...more });
function inspector(layer, props) {
  const update = vi.fn();
  const { tree } = hookHost(ShapeLayerInspector, { layer, update, ...props });
  // A section's switch is beside its name.
  const all = elementsOf(tree).flatMap((el) => [el, ...elementsOf(el.props.right)]);
  const of = (type) => all.filter((el) => el.type === type).map((el) => el.props);
  const cells = Object.fromEntries(of(FieldCell).map((cell) => [cell.label.replace("shape.", ""), cell]));
  const toggle = (label) => of(Toggle).find((props) => props.label === label);
  return { of, cells, toggle, sections: of(Section).map(({ label }) => label), written: () => update.mock.calls.map(([id, patch]) => { expect(id).toBe("s"); return patch; }) };
}
const DEPTH = { state: "ready" };

describe("a shape's inspector", () => {
  it("has what its kind has, and nothing greyed of what it has not", () => {
    const area = ["text.fill", "text.stroke", "shape.appearance", "text.shadow"];
    const cellsOf = (kind) => Object.keys(inspector(shape(kind)).cells);
    for (const kind of ["rect", "ellipse", "triangle", "polygon", "star"]) expect(inspector(shape(kind)).sections).toEqual(area);
    for (const kind of ["line", "arrow"]) expect(inspector(shape(kind)).sections).toEqual(area.slice(1));
    expect(Object.fromEntries(["rect", "ellipse", "triangle", "polygon", "star", "line", "arrow"].map((kind) => [kind, cellsOf(kind)]))).toEqual({
      rect: ["cornerRadius"], ellipse: [], triangle: ["cornerRadius"], polygon: ["cornerRadius", "sides"], star: ["cornerRadius", "points", "inner"], line: [], arrow: [],
    });
    for (const { shape: words } of [en, zh]) expect(["appearance", "cornerRadius", "sides", "points", "inner"].filter((key) => !words[key])).toEqual([]);
  });

  it("its fill and its stroke are turned on and off, and shown while they are on", () => {
    const { of, toggle, written } = inspector(shape("rect"));
    expect([toggle("text.fill").on, toggle("text.stroke").on, of(PaintRow).length, of(StrokeFieldRow).length]).toEqual([true, false, 1, 0]);
    toggle("text.stroke").onChange();
    toggle("text.fill").onChange();
    expect(written()).toEqual([expect.objectContaining({ strokeEnabled: true }), expect.objectContaining({ fillEnabled: false })]);
    const hollow = inspector(shape("rect", { fillEnabled: false, strokeEnabled: true, strokeWidth: 9 }));
    expect([hollow.of(PaintRow).length, hollow.of(StrokeFieldRow)[0].width]).toEqual([0, 9]);
  });

  it("a line is its stroke, which has no switch and is never of no width", () => {
    const { of, toggle, written } = inspector(shape("line"));
    expect(toggle("text.stroke")).toBe(undefined);
    const [row] = of(StrokeFieldRow);
    expect([row.width, row.paint.color]).toEqual([6, "#ffffff"]);
    row.onWidthChange(0);
    row.onPaintUpdate({ color: "#ff0000", opacity: 0.5 });
    expect(written()).toEqual([{ strokeWidth: 1 }, { strokeColor: "#ff0000", strokeOpacity: 50 }]);
  });

  it("is filled with a colour, or with a gradient, whose stops have their own opacity", () => {
    const { of, written } = inspector(shape("star"));
    const [paint] = of(PaintRow);
    expect([paint.availableModes, paint.opacityValue]).toEqual([["solid", "gradient"], 100]);
    paint.onOpacityChange(40);
    paint.onUpdate({ mode: "gradient" });
    expect(written()).toEqual([{ fillOpacity: 40 }, { fillMode: "gradient" }]);
    expect(inspector(shape("star", { fillMode: "gradient" })).of(PaintRow)[0].opacityValue).toBe(undefined);
  });

  it("its corners, in whole numbers, as far as they go", () => {
    const { cells, written } = inspector(shape("star", { height: 100, points: 7, inner: 0.5 }));
    expect([cells.cornerRadius.max, cells.points.value, cells.inner.value]).toEqual([50, 7, 50]);
    expect([cells.points.min, cells.points.max]).toEqual([3, 60]);
    cells.points.onChange(6.4);
    cells.inner.onChange(35);
    cells.cornerRadius.onChange(12);
    expect(written()).toEqual([{ points: 6 }, { inner: 0.35 }, { cornerRadius: 12 }]);
    // One that says nothing of them is drawn as a new one, and so shown.
    const bare = inspector({ id: "s", type: "shape", shape: "star", width: 100, height: 100 }).cells;
    expect([bare.cornerRadius.value, bare.points.value, bare.inner.value]).toEqual([0, 5, 38]);
  });

  it("its opacity, its shadow, and how deep it is where there is a depth", () => {
    const { of, toggle, written } = inspector(shape("ellipse"), { depth: DEPTH });
    expect(of(DepthSection)).toEqual([expect.objectContaining(DEPTH)]);
    of(SliderRow)[0].onChange(30);
    toggle("text.shadow").onChange();
    expect(written()).toEqual([{ opacity: 30 }, { shadow: true }]);
    expect(inspector(shape("ellipse")).of(DepthSection)).toEqual([]);
    expect(inspector(shape("ellipse", { shadow: true })).of(ShadowFieldRow)).toHaveLength(1);
  });

  it("is what Properties shows for a shape, and not for a wash", () => {
    const shown = (layer) => elementsOf(hookHost(LayerInspector, { layer, onPatchCoalesced: vi.fn(), depth: DEPTH }).tree).filter((el) => el.type === ShapeLayerInspector);
    const layer = shape("star");
    expect(shown(layer).map((el) => el.props)).toEqual([expect.objectContaining({ layer, depth: DEPTH })]);
    expect(shown({ id: "w", type: "shape", shape: "wash", mode: "solid", color: "#000000" })).toEqual([]);
  });
});
