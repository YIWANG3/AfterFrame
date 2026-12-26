// The artboard's panel: its sections in the order 8.6 gives them, and what it gives each.

import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import MockupControls from "../components/MockupControls";
import ArtboardSection from "../components/frame/ArtboardSection";
import TemplateSection from "../components/frame/TemplateSection";
import { Section } from "../text/controls";
import ArtboardInspector from "./ArtboardInspector";
import PhotoStyleSection from "./PhotoStyleSection";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/hookHost")).hooks }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));

const CAMERA = { id: "camera-screen", camera: "x100vi" };

const SIZE = { mode: "hug", pad: { top: 0, right: 0, bottom: 0, left: 0 }, aspect: null, target: "photo" };

const opened = (props = {}) => elementsOf(hookHost(ArtboardInspector, { canvasSize: SIZE, canvasFill: null, onCanvasPad() {}, ...props }).tree);
const sections = (props) => opened(props).filter((el) => el.type === Section).map((el) => el.props.label);
const artboardOf = (props) => opened(props).find((el) => el.type === ArtboardSection).props;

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
    const props = artboardOf({
      canvasOrientation: { cell: "4:5", inverted: true }, canvasLandscape: true, onCanvasRotate: onRotate, canvasRotateLocked: true,
      exportScale: { mode: "long-edge", px: 2048 }, exportSize: "2048 × 1365", exportEdge: 2048, exportLimit: 6000, onExportScale, onSplit,
    });
    expect(props).toMatchObject({
      orientation: { cell: "4:5", inverted: true }, landscape: true, onRotate, rotateLocked: true,
      exportScale: { mode: "long-edge", px: 2048 }, exportSize: "2048 × 1365", exportEdge: 2048, exportLimit: 6000, onExportScale, onSplit,
    });
  });

  it("has Split greyed until the edit has begun", () => {
    const canSplit = (props) => {
      const { type, props: given } = opened({ onSplit() {}, ...props }).find((el) => el.type === ArtboardSection);
      return elementsOf(hookHost(type, given).tree).find((el) => el.props.testId === "artboard-split").props.locked === false;
    };
    expect([canSplit({ canOpen: true }), canSplit({ canOpen: false })]).toEqual([true, false]);
  });

  // They are the photo's, in the panel it has when it is selected.
  it("has not the photo's corners, shadow and inner border", () => {
    const { type, props } = opened().find((el) => el.type === ArtboardSection);
    for (const elements of [opened(), elementsOf(hookHost(type, props).tree)]) {
      expect(elements.some((el) => el.type === PhotoStyleSection)).toBe(false);
    }
  });
});
