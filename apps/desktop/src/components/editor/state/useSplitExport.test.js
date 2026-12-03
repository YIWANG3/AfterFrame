import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  has: vi.fn(() => true), processAndSavePanels: vi.fn(), quickRegister: vi.fn(),
  holdOriginal: vi.fn(), releaseOriginal: vi.fn(),
}));
vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/effectHost")).hooks }));
vi.mock("../../../api", () => ({ default: api }));

import { effectHost } from "../../../testing/effectHost";
import { useHeldOriginal } from "./useHeldOriginal";
import { useSplitExport } from "./useSplitExport";

const PHOTO = "/photos/a.jpg";
const REGION = { x: 0, y: 0, width: 1, height: 1 };
const settled = () => new Promise((resolve) => { setTimeout(resolve); });

beforeEach(() => {
  vi.clearAllMocks();
  api.processAndSavePanels.mockImplementation(async ({ savePaths }) => savePaths.map((path) => ({ path })));
  api.quickRegister.mockResolvedValue({ asset_id: "panel" });
  api.holdOriginal.mockResolvedValue({ id: "1", path: "/held/1/a.jpg" });
  api.releaseOriginal.mockResolvedValue(undefined);
});

// The editor around the hook. An owner of null is the editor closed.
function mount() {
  return effectHost(({ owner }) => {
    const original = useHeldOriginal(owner);
    return {
      original,
      ...useSplitExport({
        saveBasePath: PHOTO, sourcePath: original.copyPath || PHOTO, original,
        sourceImageRef: { current: null },
        editorStateRef: { current: { split: { rect: REGION }, quarterTurns: 0, freeAngle: 0, flipX: false, flipY: false } },
        getCount: () => 2, getBlockedReason: () => null, t: (key) => key,
      }),
    };
  }, { owner: "a" });
}

describe("a split export after an overwrite", () => {
  it("cuts the photo as it was, and keeps that copy while the editor closes", async () => {
    const host = mount();
    await host.result.original.overwrite(host.result.original.stay, PHOTO, "as loaded", async () => {});
    let finish;
    api.processAndSavePanels.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    const exporting = host.result.exportSplit({ outputDir: "/out", subfolder: false });
    expect(api.processAndSavePanels.mock.calls[0][0]).toMatchObject({
      sourcePath: "/held/1/a.jpg", savePaths: ["/out/a_split_01.jpg", "/out/a_split_02.jpg"], region: REGION,
    });
    host.render({ owner: null });
    await settled();
    expect(api.releaseOriginal).not.toHaveBeenCalled();
    finish([{ path: "/out/a_split_01.jpg" }, { path: "/out/a_split_02.jpg" }]);
    expect(await exporting).toHaveLength(2);
    await settled();
    expect(api.releaseOriginal.mock.calls).toEqual([["1"]]);
  });

  it("that is not begun keeps nothing", async () => {
    const host = mount();
    await host.result.original.overwrite(host.result.original.stay, PHOTO, "as loaded", async () => {});
    const first = host.result.exportSplit({ outputDir: "/out", subfolder: false });
    expect(await host.result.exportSplit({ outputDir: "/out", subfolder: false })).toBe(null); // one at a time
    await first;
    host.render({ owner: null });
    await settled();
    expect(api.processAndSavePanels).toHaveBeenCalledTimes(1);
    expect(api.releaseOriginal.mock.calls).toEqual([["1"]]);
  });
});
