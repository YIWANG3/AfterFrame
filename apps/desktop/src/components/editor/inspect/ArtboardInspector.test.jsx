// The artboard's panel, the Frame tool's: its sections in the order 8.6 gives them, and the
// inspector of the layer selected under them, of none when nothing is.

import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import { createDefaultLayer, createStickerLayer } from "../textState";
import MockupControls from "../components/MockupControls";
import ArtboardSection from "../components/frame/ArtboardSection";
import TemplateSection from "../components/frame/TemplateSection";
import { Section } from "../text/controls";
import LayerInspector from "../text/LayerInspector";
import ArtboardInspector from "./ArtboardInspector";
import SelectionSection from "./SelectionSection";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/hookHost")).hooks }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));

const TEXTS = [createDefaultLayer({ id: "a", text: "a" }), createDefaultLayer({ id: "b", text: "b" })];
const STICKER = { ...createStickerLayer({ stickerPath: "/s.png", naturalWidth: 9, naturalHeight: 6, sourceLabel: "s" }), id: "s" };
const LAYERS = [...TEXTS, STICKER];
const CAMERA = { id: "camera-screen", camera: "x100vi" };

const opened = (props = {}) => elementsOf(hookHost(ArtboardInspector, {
  layers: LAYERS, selectedIds: new Set(), onPatchCoalesced() {}, onCanvasPad() {}, ...props,
}).tree);
const sections = (props) => opened(props).filter((el) => el.type === Section).map((el) => el.props.label);
const inspected = (selected, props) => opened({ selectedIds: new Set(selected), ...props }).find((el) => el.type === LayerInspector).props;

describe("the artboard's panel", () => {
  it("is the templates, the artboard, the camera when there is one, and what to add, in that order", () => {
    expect(sections()).toEqual(["frame.templates", "frame.canvas", "frame.add"]);
    expect(sections({ canvasMockup: CAMERA })).toEqual(["frame.templates", "frame.canvas", "border.mockup.title", "frame.add"]);
    expect(opened({ canvasMockup: CAMERA }).find((el) => el.type === MockupControls).props.mockup).toBe(CAMERA);
  });

  it("tells the templates which one is on", () => {
    const current = (props) => opened(props).find((el) => el.type === TemplateSection).props.current;
    expect([current(), current({ currentTemplate: "bar-id" })]).toEqual([null, "bar-id"]);
  });

  it("gives the artboard's section its turn, its export size and Split", () => {
    const onRotate = () => {};
    const onExportScale = () => {};
    const onSplit = () => {};
    const props = opened({
      canvasOrientation: { cell: "4:5", inverted: true }, canvasLandscape: true, onCanvasRotate: onRotate, canvasRotateLocked: true,
      exportScale: { mode: "long-edge", px: 2048 }, exportSize: "2048 × 1365", exportEdge: 2048, exportLimit: 6000, onExportScale, onSplit,
    }).find((el) => el.type === ArtboardSection).props;
    expect(props).toMatchObject({
      orientation: { cell: "4:5", inverted: true }, landscape: true, onRotate, rotateLocked: true,
      exportScale: { mode: "long-edge", px: 2048 }, exportSize: "2048 × 1365", exportEdge: 2048, exportLimit: 6000, onExportScale, onSplit,
    });
  });

  it("inspects the one layer selected, and none with nothing, two or a row that is no layer selected", () => {
    expect(inspected(["a"]).layer).toBe(TEXTS[0]);
    expect(inspected(["a", "photo"]).layer).toBe(TEXTS[0]);
    for (const selected of [[], ["a", "b"], ["photo"], ["artboard"], ["frame"]]) expect(inspected(selected).layer, String(selected)).toBeNull();
  });

  it("has what several and a group have in the place of the inspector", () => {
    const several = { align: { items: [], onAlign() {} }, opacity: { value: null, onChange() {}, onCommit() {} } };
    const section = (props) => opened(props).find((el) => el.type === SelectionSection).props;
    expect(section({ selectedIds: new Set(["a", "b"]), ...several })).toMatchObject(several);
    expect(section()).toMatchObject({ align: null, opacity: null });
  });

  it("lets a sticker on the photo be set in the depth, and not one on the artboard around it", () => {
    expect(inspected(["s"], { hasSceneDepth: true }).hasSceneDepth).toBe(true);
    expect(inspected(["s"], { hasSceneDepth: true, isAttached: (id) => id !== "s" }).hasSceneDepth).toBe(false);
    expect(inspected(["s"], { hasSceneDepth: false }).hasSceneDepth).toBe(false);
  });
});
