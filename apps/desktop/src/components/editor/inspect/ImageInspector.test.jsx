// Properties' panel of the photo: Crop, and a row of the LUT that is on (none without the
// LUT tool), each opening its tool with the button pressed.

import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import ImageInspector from "./ImageInspector";
import ToolRow from "./ToolRow";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/hookHost")).hooks }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));

const rows = (props) => elementsOf(hookHost(ImageInspector, props).tree).filter((el) => el.type === ToolRow).map((el) => el.props);

describe("the photo's panel", () => {
  it("has Crop, and the LUT's row with its name and strength, or None", () => {
    const onCrop = () => {};
    const onLut = () => {};
    expect(rows({ hasLut: true, lut: { name: "Film", strength: 0.45 }, onCrop, onLut })).toEqual([
      { testId: "image-crop", label: "overlay.tools.crop", onOpen: onCrop },
      { testId: "image-lut", label: "image.lut", value: "Film · 45%", onOpen: onLut },
    ]);
    expect(rows({ hasLut: true, lut: null }).at(-1).value).toBe("image.lutNone");
  });

  it("has no LUT row where this version has no LUT tool", () => {
    expect(rows({ hasLut: false, lut: { name: "Film", strength: 1 } }).map((row) => row.testId)).toEqual(["image-crop"]);
  });
});
