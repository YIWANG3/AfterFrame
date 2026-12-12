import { Children } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ASPECT_PRESETS } from "../cropMath";
import CropPanel from "./CropPanel";

const nothing = () => {};
const panel = (patch) => (
  <CropPanel
    t={(key) => key} aspectKey="free" onCommitAspect={nothing} onTurn={nothing} onMirror={nothing}
    imageZoom={1} minZoom={1} onZoomChange={nothing} onZoomCommit={nothing}
    onReset={nothing} onUndo={nothing} onRedo={nothing} onDone={nothing} {...patch}
  />
);

// The labels of the buttons that are shown as chosen.
function lit(patch) {
  return [...renderToStaticMarkup(panel(patch)).matchAll(/<button([^>]*)>(.*?)<\/button>/g)]
    .filter(([, attrs]) => /bg-selected/.test(/class="([^"]*)"/.exec(attrs)[1]))
    .map(([, , inner]) => inner.replace(/<[^>]*>/g, ""));
}

// The button of a label, as the panel makes it.
function buttonOf(node, label) {
  for (const child of Children.toArray(node)) {
    if (child.type === "button" && Children.toArray(child.props.children).includes(label)) return child;
    const found = child.props && buttonOf(child.props.children, label);
    if (found) return found;
  }
  return null;
}

describe("the crop panel", () => {
  it("lights the ratio there is", () => {
    for (const { key } of ASPECT_PRESETS) expect(lit({ aspectKey: key }), key).toHaveLength(1);
    expect(lit({ aspectKey: "2.35:1" })).toEqual(["2.35:1"]);
  });

  it("lights none for a ratio of its own", () => {
    expect(lit({ aspectKey: "custom" })).toEqual([]);
  });

  it("turns and mirrors by the buttons, once for each press", () => {
    const pressed = [];
    const made = CropPanel(panel({ onTurn: (dir) => pressed.push(dir), onMirror: (axis) => pressed.push(axis) }).props);
    const labels = ["rotateLeft", "rotateRight", "flipH", "flipV"];
    for (const label of labels) buttonOf(made, `overlay.${label}`).props.onClick();
    expect(pressed).toEqual([-1, 1, "h", "v"]);
  });
});
