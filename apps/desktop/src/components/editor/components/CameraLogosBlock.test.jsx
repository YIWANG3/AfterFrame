// This photo's camera's logos in the frame's panel: its brand's and its model's side by side, the
// one in the frame marked, and the last cell, which opens the chooser of the brand's or the model's.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import CameraLogosBlock from "./CameraLogosBlock";
import LogoPicker, { LogoPreview } from "./LogoPicker";

// Effects run as it renders: it reads the logos when it is shown.
vi.mock("react", async (original) => ({
  ...(await original()), ...(await import("../../../testing/hookHost")).hooks, useEffect: (effect) => { effect(); },
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key, options) => [key, options?.name ?? options?.brand].filter(Boolean).join(" ") }) }));
const can = vi.hoisted(() => ({ upload: true }));
vi.mock("../../../api", () => ({ default: { has: () => can.upload } }));
const layer = vi.hoisted(() => ({ latest: null }));
vi.mock("../../../ui/layers", () => ({ insideRefs: () => () => false, useLayer: (isOpen, options) => { layer.latest = { isOpen, ...options }; } }));
const page = vi.hoisted(() => ({ press: null }));
vi.stubGlobal("document", { addEventListener: (_name, listener) => { page.press = listener; }, removeEventListener() {} });
vi.mock("../render/personalLogos", () => ({
  loadPersonalLogos: async () => [{ id: "studio", kind: "camera", brand: "sony", name: "Studio", path: "/studio.png", tintable: true }],
  subscribePersonalLogos: () => () => {},
}));

const ALPHA = { id: "alpha", src: "alpha.svg", tintable: false };
const SONY = { id: "sony", src: "sony.svg", tintable: true };
const MODEL = { id: "a7rv", src: "a7rv.svg", tintable: true };
const CAMERA = { brandKey: "sony", brandName: "Sony", modelKey: "ilce-7rm5", modelName: "α7R V", brandChoice: null, modelChoice: null, brandMarks: [ALPHA, SONY], modelMarks: [MODEL] };

beforeEach(() => { can.upload = true; });

async function block(props) {
  const [onPick, onChoose] = [vi.fn(), vi.fn()];
  const host = hookHost(CameraLogosBlock, { cameraLogo: CAMERA, onPick, onChoose, ...props });
  await new Promise((resolve) => { setTimeout(resolve); });
  host.render();
  const elements = () => elementsOf(host.tree);
  const cells = () => elements().filter((el) => el.props["data-place-camera-logo"]).map((el) => el.props);
  const more = () => elements().find((el) => el.props["data-change-camera-logo"])?.props ?? null;
  const picker = () => elements().find((el) => el.type === LogoPicker)?.props ?? null;
  const scopes = () => elements().filter((el) => el.props["data-camera-logo-scope"]).map((el) => el.props);
  const act = (run) => { run(); host.render(); };
  return { host, onPick, onChoose, cells, more, picker, scopes, act };
}
const marksOf = (cells) => cells.map((cell) => [cell["data-place-camera-logo"], cell["data-mark"]]);
const litOf = (cells) => cells.filter((cell) => cell["aria-pressed"]).map((cell) => cell["data-mark"]);

describe("the camera's logos", () => {
  it("are the brand's and then the model's own, each in a cell, none marked with none in the frame", async () => {
    const { cells } = await block();
    expect(marksOf(cells())).toEqual([["brand", "alpha"], ["brand", "sony"], ["model", "a7rv"]]);
    expect(litOf(cells())).toEqual([]);
    expect(cells().map((cell) => cell.children).map(({ type, props }) => [type, props.src])).toEqual([[LogoPreview, "alpha.svg"], [LogoPreview, "sony.svg"], [LogoPreview, "a7rv.svg"]]);
  });

  it("give the one pressed; the one in the frame is marked, and pressed is as it is", async () => {
    const { cells, onPick } = await block({ current: { id: "sony", mine: null } });
    expect(litOf(cells())).toEqual(["sony"]);
    for (const cell of cells()) cell.onClick();
    expect(onPick.mock.calls).toEqual([[{ level: "brand", variant: "alpha" }], [{ level: "model", variant: "a7rv" }]]);
  });

  it("are the user's own in place of the brand's where it was given one, told from the brand's by whose it is", async () => {
    const given = { cameraLogo: { ...CAMERA, brandChoice: "studio" } };
    const { cells, onPick } = await block(given);
    expect(marksOf(cells())).toEqual([["brand", "mine"], ["model", "a7rv"]]);
    cells()[0].onClick();
    expect(onPick.mock.calls).toEqual([[{ level: "brand", variant: undefined }]]);
    expect(litOf((await block({ ...given, current: { id: null, mine: "studio" } })).cells())).toEqual(["mine"]);
    expect(litOf((await block({ ...given, current: { id: null, mine: "another" } })).cells())).toEqual([]);
    // One that is there no more leaves the brand's own.
    expect(marksOf((await block({ cameraLogo: { ...CAMERA, brandChoice: "gone" } })).cells())).toHaveLength(3);
  });
});

describe("which logo the brand has", () => {
  it("is chosen in what the last cell opens and closes, a layer of its own, where a logo can be kept", async () => {
    const { more, picker, act } = await block();
    expect([more()["aria-expanded"], picker(), layer.latest.isOpen]).toEqual([false, null, false]);
    act(() => more().onClick());
    expect([more()["aria-expanded"], layer.latest.isOpen]).toEqual([true, true]);
    expect(picker()).toMatchObject({ title: "frame.brandLogoFor Sony", selectedId: null, defaultMarks: [ALPHA, SONY], importOptions: { kind: "camera", brand: "sony" } });
    act(() => more().onClick());
    expect(picker()).toBeNull();
    act(() => more().onClick());
    act(() => layer.latest.onEscape());
    expect(picker()).toBeNull();
    act(() => more().onClick());
    act(() => page.press({ target: "elsewhere" }));
    expect(picker()).toBeNull();
    can.upload = false;
    expect((await block()).more()).toBeNull();
  });

  it("is of the brand's own logos alone", async () => {
    const { more, picker, act } = await block();
    act(() => more().onClick());
    const rank = picker().rankOf;
    expect([rank({ kind: "camera", brand: "sony" }), rank({ kind: "camera", brand: "canon" }), rank({ kind: "custom", brand: "sony" })]).toEqual([0, Infinity, Infinity]);
  });

  it("is for every model, or for this one alone, and closes once it is chosen", async () => {
    const { more, picker, scopes, act, onChoose } = await block();
    act(() => more().onClick());
    act(() => picker().onPick({ id: "studio" }));
    expect([onChoose.mock.calls, picker()]).toEqual([[[{ id: "studio" }, "brand"]], null]);
    act(() => more().onClick());
    expect(scopes().map((scope) => [scope.children, scope["aria-pressed"]])).toEqual([["Sony", true], ["α7R V", false]]);
    act(() => scopes()[1].onClick());
    expect(picker()).toMatchObject({ title: "frame.modelLogoFor α7R V", defaultMarks: [MODEL], defaultLabel: undefined });
    act(() => picker().onPick(null));
    expect(onChoose.mock.lastCall).toEqual([null, "model"]);
  });

  it("of a model that has none of its own is the brand's, and says so; a camera of no known model has its brand's alone", async () => {
    const plain = await block({ cameraLogo: { ...CAMERA, modelMarks: [] } });
    plain.act(() => plain.more().onClick());
    plain.act(() => plain.scopes()[1].onClick());
    expect(plain.picker()).toMatchObject({ defaultMarks: [ALPHA, SONY], defaultLabel: "frame.followBrand" });
    const unknown = await block({ cameraLogo: { ...CAMERA, modelKey: null, modelName: null, modelMarks: [] } });
    unknown.act(() => unknown.more().onClick());
    expect([unknown.scopes(), !!unknown.picker()]).toEqual([[], true]);
  });
});
