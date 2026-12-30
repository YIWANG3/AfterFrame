// The two questions before photos leave the library: what they say of the versions made from
// them, which can't be edited from their original any more.
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import api from "../api";
import { confirm } from "../components/confirm";
import useAssetActions from "./useAssetActions";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key, values) => (values ? `${key}:${values.count ?? values.raw}` : key) }) }));
vi.mock("../components/confirm", () => ({ confirm: vi.fn(async () => false) }));
vi.mock("../api", () => ({ default: { has: vi.fn(), listEditOutputs: vi.fn() } }));

const itemById = new Map(["a", "b"].map((id) => [id, { asset_id: id, image_path: `/photos/${id}.jpg` }]));
const workspaceRef = { current: { info: { catalogPath: "/lib.afcatalog" } } };
let actions;
function Host() {
  actions = useAssetActions({ workspaceRef, itemById });
  return null;
}
const outputs = (...ids) => ids.map((id) => ({ asset_id: id, path: `/photos/${id}.jpg`, name: `${id}.jpg`, slice: null, made_from: "original" }));
const onVersion = (...ids) => outputs(...ids).map((output) => ({ ...output, made_from: "version" }));
const said = () => confirm.mock.lastCall[0].detail;

beforeEach(() => {
  api.has.mockReset().mockReturnValue(true);
  api.listEditOutputs.mockReset().mockResolvedValue([]);
  confirm.mockClear();
  renderToStaticMarkup(<Host />);
});
afterEach(() => vi.useRealTimers());

it("counts the files that go to the Trash, a pair's RAW among them", async () => {
  itemById.set("pair", { asset_id: "pair", image_path: "/photos/p.jpg", pair_raw_path: "/photos/p.dng" });
  await actions.deleteFromDisk(["a", "b"]);
  expect(confirm.mock.lastCall[0]).toMatchObject({ message: "diskDeleteMsg:2", detail: "diskDeleteDetail" });
  await actions.deleteFromDisk(["pair", "b"]);
  expect(confirm.mock.lastCall[0]).toMatchObject({ message: "diskDeleteMsg:3", detail: "diskDeleteDetailRaw:pairedRawFiles:1" });
});

describe.each([["deleteAssets", "deleteDetail"], ["deleteFromDisk", "diskDeleteDetail"]])("%s", (remove, detail) => {
  it("says how many versions lose their original, asked once for the whole selection", async () => {
    api.listEditOutputs.mockResolvedValue(outputs("x", "y"));
    await actions[remove](["a", "b", "a"]);
    expect(api.listEditOutputs.mock.calls).toEqual([[["a", "b"]]]);
    expect(said()).toBe(`${detail} deleteDetailEdited:2`);
  });

  it("says how many lose the picture made of it that they are on, by itself or as well", async () => {
    api.listEditOutputs.mockResolvedValue(onVersion("x", "y"));
    await actions[remove](["a"]);
    expect(said()).toBe(`${detail} deleteDetailOnVersion:2`);
    api.listEditOutputs.mockResolvedValue([...outputs("x"), ...onVersion("b", "y")]);
    await actions[remove](["a", "b"]);
    expect(said()).toBe(`${detail} deleteDetailEdited:1 deleteDetailOnVersion:1`);
  });

  it("says nothing where there are none, or where they go as well", async () => {
    await actions[remove](["a"]);
    expect(said()).toBe(detail);
    api.listEditOutputs.mockResolvedValue(outputs("b"));
    await actions[remove](["a", "b"]);
    expect(said()).toBe(detail);
  });

  it("asks without it when the library is busy, cannot say, or has no versions at all", async () => {
    vi.useFakeTimers();
    api.listEditOutputs.mockReturnValue(new Promise(() => {}));
    const asked = actions[remove](["a"]);
    await vi.advanceTimersByTimeAsync(499);
    expect(confirm).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await asked;
    expect(said()).toBe(detail);

    api.listEditOutputs.mockRejectedValue(new Error("busy"));
    await actions[remove](["a"]);
    expect(said()).toBe(detail);

    api.has.mockReturnValue(false);
    api.listEditOutputs.mockClear();
    await actions[remove](["a"]);
    expect(said()).toBe(detail);
    expect(api.listEditOutputs).not.toHaveBeenCalled();
  });
});
