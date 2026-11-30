import { describe, expect, it } from "vitest";
import { FRAME_TEMPLATES } from "../components/editor/frameTemplates";
import { MOCKUPS } from "../components/editor/mockups";
import { frameCameras, hasFrameOptions, withFrameOptions } from "./frameOptions";

const byId = (id) => FRAME_TEMPLATES.find((t) => t.id === id);
const textColors = (template) => template.elements.filter((el) => el.type !== "logo").map((el) => el.style?.color || "#141414");

describe("withFrameOptions", () => {
  it("returns the template itself when nothing is asked", () => {
    const bar = byId("bar-id");
    expect(hasFrameOptions({})).toBe(false);
    expect(hasFrameOptions({ background: null, ratio: "" })).toBe(false);
    expect(withFrameOptions(bar, {})).toBe(bar);
  });

  it("turns a white bar's dark ink light on a black background, and leaves the template alone", () => {
    const bar = byId("bar-id");
    const before = JSON.stringify(bar);
    const black = withFrameOptions(bar, { background: "#000000" });
    expect(black.canvas.bg).toEqual({ type: "solid", color: "#000000" });
    // The model name in the template's dark ink turns light; the lens line's
    // grey reads on black as it is.
    expect(textColors(black)).toEqual(["#f4f4f4", "#9a9a9a"]);
    for (const logo of black.elements.filter((el) => el.type === "logo")) expect(logo.color).toBe("#ffffff");
    expect(JSON.stringify(bar)).toBe(before);
  });

  it("keeps colours that already read", () => {
    const bar = byId("bar-id");
    const white = withFrameOptions(bar, { background: "#fafafa" });
    expect(textColors(white)).toEqual(textColors(bar));
  });

  it("turns a blurred margin's white text dark on a light colour, and leaves it to the renderer on the photo's own", () => {
    const card = byId("blur-card");
    const light = withFrameOptions(card, { background: "#ffffff" });
    for (const color of textColors(light)) expect(["#1a1a1a", "#6e6e6e"]).toContain(color);
    const palette = withFrameOptions(card, { background: "palette" });
    expect(palette.canvas.bg).toEqual({ mode: "palette" });
    expect(textColors(palette)).toEqual(textColors(card));
  });

  it("sets the blur, keeping the template's when only the mode is given", () => {
    expect(withFrameOptions(byId("blur-card"), { background: "blur" }).canvas.bg).toEqual({ mode: "blur", blur: 60 });
    expect(withFrameOptions(byId("blur-card"), { backgroundBlur: 130 }).canvas.bg).toEqual({ mode: "blur", blur: 100 });
    expect(withFrameOptions(byId("bar-id"), { background: "blur", backgroundBlur: 20 }).canvas.bg).toEqual({ mode: "blur", blur: 20 });
    expect(() => withFrameOptions(byId("bar-id"), { backgroundBlur: 20 })).toThrow(/background_blur/);
    expect(() => withFrameOptions(byId("bar-id"), { background: "red" })).toThrow(/#rrggbb/);
  });

  it("sets or takes away a canvas ratio", () => {
    expect(withFrameOptions(byId("bar-id"), { ratio: "4:5" }).canvas.aspect).toBe("4:5");
    expect(withFrameOptions(byId("blur-story"), { ratio: "none" }).canvas).not.toHaveProperty("aspect");
    expect(() => withFrameOptions(byId("bar-id"), { ratio: "tall" })).toThrow(/W:H/);
  });

  it("rounds and shadows the photo, keeping what is not asked", () => {
    expect(withFrameOptions(byId("blur-card"), { photoCorner: 0 }).canvas.photo).toEqual({ radius: 0, shadow: 45 });
    expect(withFrameOptions(byId("bar-id"), { photoShadow: 40.4 }).canvas.photo).toEqual({ radius: 0, shadow: 40 });
  });

  it("puts the photo on another camera, only on a mockup template", () => {
    const other = MOCKUPS.find((m) => m.id !== "hasselblad-907x");
    expect(withFrameOptions(byId("camera-screen"), { camera: other.id }).canvas.mockup.id).toBe(other.id);
    expect(() => withFrameOptions(byId("camera-screen"), { camera: "no-such-camera" })).toThrow(/frame_cameras/);
    expect(() => withFrameOptions(byId("bar-id"), { camera: other.id })).toThrow(/mockup/);
  });

  it("lists every camera with its maker", () => {
    const cameras = frameCameras();
    expect(cameras.length).toBe(MOCKUPS.length);
    expect(cameras[0]).toEqual({ id: MOCKUPS[0].id, brand: MOCKUPS[0].brand, name: MOCKUPS[0].name });
  });
});
