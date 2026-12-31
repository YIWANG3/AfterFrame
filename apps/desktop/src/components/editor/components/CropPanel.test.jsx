import { Children } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ASPECTS } from "../../../../shared/aspectRatios.mjs";
import { Button } from "../../../ui";
import { ASPECT_PRESETS } from "../cropMath";
import CropPanel from "./CropPanel";

const nothing = () => {};
const panel = (patch) => (
  <CropPanel
    t={(key) => key} aspectKey="free" onCommitAspect={nothing} onTurn={nothing} onMirror={nothing}
    imageZoom={1} minZoom={1} onZoomChange={nothing} onZoomCommit={nothing} ready canDone
    onReset={nothing} onDone={nothing} {...patch}
  />
);

// The labels of the buttons that are shown as chosen.
function lit(patch) {
  return [...renderToStaticMarkup(panel(patch)).matchAll(/<button([^>]*)>(.*?)<\/button>/g)]
    .filter(([, attrs]) => /aria-pressed="true"/.test(attrs))
    .map(([, , inner]) => inner.replace(/<[^>]*>/g, ""));
}

// The button of a label, as the panel makes it.
function buttonOf(node, label) {
  for (const child of Children.toArray(node)) {
    if (child.type === Button && Children.toArray(child.props.children).includes(label)) return child;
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

  it("has every ratio in the order they always have, any and the photo's own first, and says of each whether it is the one", () => {
    const ratios = [...renderToStaticMarkup(panel({ aspectKey: "2.35:1" })).matchAll(/aria-pressed="(true|false)" data-aspect="([^"]*)"/g)];
    expect(ratios.map(([, , key]) => key)).toEqual(["free", "original", ...ASPECTS, "2.35:1"]);
    expect(ratios.map(([, , key]) => key).sort()).toEqual(ASPECT_PRESETS.map(({ key }) => key).sort());
    expect(ratios.filter(([, on]) => on === "true").map(([, , key]) => key)).toEqual(["2.35:1"]);
  });

  // Done leaves: it is not the picture's.
  it("is greyed but for Done while there is no picture, and Done until the edit has begun", () => {
    const greyed = (patch) => [...renderToStaticMarkup(panel(patch)).matchAll(/<(fieldset|button|input)([^>]*)>|<\/fieldset>/g)]
      .reduce(({ all, isIn }, [, tag, attrs]) => {
        if (!tag) return { all, isIn: false };
        const isDisabled = / disabled=""/.test(attrs);
        return tag === "fieldset" ? { all, isIn: isDisabled } : { all: [...all, isIn || isDisabled], isIn };
      }, { all: [], isIn: false }).all;
    const own = ASPECT_PRESETS.length + 4 + 1; // the ratios, the turns and mirrors, the slider
    expect(greyed({ ready: true })).toEqual(Array(own + 2).fill(false));
    // Reset with the picture's; Done is the last.
    expect(greyed({ ready: false })).toEqual([...Array(own + 1).fill(true), false]);
    expect(greyed({ ready: false, canDone: false })).toEqual(Array(own + 2).fill(true));
  });

  it("turns and mirrors by the buttons, once for each press", () => {
    const pressed = [];
    const made = CropPanel(panel({ onTurn: (dir) => pressed.push(dir), onMirror: (axis) => pressed.push(axis) }).props);
    const labels = ["rotateLeft", "rotateRight", "flipH", "flipV"];
    for (const label of labels) buttonOf(made, `overlay.${label}`).props.onClick();
    expect(pressed).toEqual([-1, 1, "h", "v"]);
  });
});
