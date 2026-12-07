import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  has: vi.fn(() => true), processAndSavePanels: vi.fn(), quickRegister: vi.fn(), saveImage: vi.fn(),
  holdOriginal: vi.fn(), releaseOriginal: vi.fn(),
}));
vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/effectHost")).hooks }));
vi.mock("../../../api", () => ({ default: api }));

import { effectHost } from "../../../testing/effectHost";
import { SoftCanvas } from "../../../testing/softCanvas";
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
        getPanels: () => ({ region: REGION, count: 2 }), getBlockedReason: () => null, t: (key) => key,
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

// Finding F21: the state was read again once the main process had failed, and the
// picture only then.
describe("a split export", () => {
  afterEach(() => vi.unstubAllGlobals());

  // Two halves of 40 px, each in a colour.
  function picture(left, right) {
    const canvas = new SoftCanvas(80, 60);
    const ctx = canvas.getContext("2d");
    for (const [i, color] of [left, right].entries()) {
      ctx.fillStyle = color;
      ctx.fillRect(i * 40, 0, 40, 60);
    }
    return canvas;
  }
  const RED = [255, 0, 0, 255];
  const BLUE = [0, 0, 255, 255];

  it("is all of the edit and the picture there were when it was asked for", async () => {
    vi.stubGlobal("document", {
      createElement: () => Object.assign(new SoftCanvas(), {
        // The "file" of a panel: how big it is, and its middle.
        toBlob(done) {
          const file = [this.width, this.height, this.at(this.width / 2, this.height / 2)];
          done({ arrayBuffer: async () => file });
        },
      }),
    });
    // The region of it is of a crop before: what is cut is what the tool says.
    const state = { split: { rect: { ...REGION, height: 0.5 } }, quarterTurns: 0, freeAngle: 0, flipX: true, flipY: false, lut: { id: "L" } };
    const editorStateRef = { current: state };
    const sourceImageRef = { current: picture("#ff0000", "#0000ff") };
    const getPanels = vi.fn((s) => (s === state ? { region: REGION, count: 2 } : { region: s.split.rect, count: 3 }));
    const getGrader = vi.fn(() => null);
    let fail;
    api.processAndSavePanels.mockReturnValueOnce(new Promise((resolve, reject) => { fail = reject; }));
    const host = effectHost(() => {
      const original = useHeldOriginal("a");
      return useSplitExport({
        saveBasePath: "/photos/a.heic", sourcePath: "/photos/a.heic", original, sourceImageRef, editorStateRef,
        getPanels, getGrader, getBlockedReason: () => null, t: (key) => key,
      });
    }, {});
    const exporting = host.result.exportSplit({ outputDir: "/out", subfolder: false });
    // While the main process finds that it cannot read a HEIC, the edit goes on.
    editorStateRef.current = { ...state, split: { rect: { x: 0, y: 0, width: 0.5, height: 0.5 } }, flipX: false };
    sourceImageRef.current = null;
    fail(new Error("no HEVC"));
    expect(await exporting).toHaveLength(2);
    expect(getPanels.mock.calls).toEqual([[state]]);
    expect(api.processAndSavePanels.mock.calls[0][0].region).toBe(REGION);
    expect(getGrader.mock.calls).toEqual([[{ id: "L" }]]);
    // Mirrored, both halves whole.
    expect(api.saveImage.mock.calls.map(([, file]) => file)).toEqual([[40, 60, BLUE], [40, 60, RED]]);
    // Cut on the canvas, from the picture there was.
    expect(host.result.lastExportRef.current).toMatchObject({
      route: "canvas", board: { w: 80, h: 60 },
      windows: [{ left: 0, top: 0, width: 40, height: 60 }, { left: 40, top: 0, width: 40, height: 60 }],
    });
  });

  it("is recorded for the e2e backdoor: which way it went, its files, and each panel on the picture turned", async () => {
    const host = effectHost(() => useSplitExport({
      saveBasePath: PHOTO, sourcePath: PHOTO, original: useHeldOriginal("a"),
      sourceImageRef: { current: { width: 80, height: 60 } },
      editorStateRef: { current: { split: { rect: REGION }, quarterTurns: 1, freeAngle: 0, flipX: false, flipY: false } },
      getPanels: () => ({ region: REGION, count: 2 }), getBlockedReason: () => null, t: (key) => key,
    }), {});
    expect(host.result.lastExportRef.current).toBe(null);
    await host.result.exportSplit({ outputDir: "/out", subfolder: false });
    expect(host.result.lastExportRef.current).toEqual({
      route: "sharp", paths: ["/out/a_split_01.jpg", "/out/a_split_02.jpg"], board: { w: 60, h: 80 },
      windows: [{ left: 0, top: 0, width: 30, height: 80 }, { left: 30, top: 0, width: 30, height: 80 }], smaller: null,
    });
  });

  it("is forgotten as another export begins: one that fails leaves none", async () => {
    const host = effectHost(() => useSplitExport({
      saveBasePath: PHOTO, sourcePath: PHOTO, original: useHeldOriginal("a"),
      sourceImageRef: { current: { width: 80, height: 60 } },
      editorStateRef: { current: { split: { rect: REGION }, quarterTurns: 0, freeAngle: 0, flipX: false, flipY: false } },
      getPanels: () => ({ region: REGION, count: 2 }), getBlockedReason: () => null, t: (key) => key,
    }), {});
    await host.result.exportSplit({ outputDir: "/out", subfolder: false });
    expect(host.result.lastExportRef.current).toMatchObject({ route: "sharp" });
    let fail;
    api.processAndSavePanels.mockReturnValueOnce(new Promise((resolve, reject) => { fail = reject; }));
    const exporting = host.result.exportSplit({ outputDir: "/out", subfolder: false });
    expect(host.result.lastExportRef.current).toBe(null); // while it runs
    fail(new Error("disk full"));
    expect(await exporting).toBe(null);
    expect(host.result.lastExportRef.current).toBe(null);
  });

  // The main process cuts the file; a picture decoded at preview size is not its size.
  it("from a photo the editor has at preview size: the main process's panels are not on that picture, the canvas's are", async () => {
    const small = picture("#ff0000", "#0000ff");
    small.downsampled = true;
    const hostOf = (getGrader) => effectHost(() => useSplitExport({
      saveBasePath: PHOTO, sourcePath: PHOTO, original: useHeldOriginal("a"), sourceImageRef: { current: small },
      editorStateRef: { current: { split: { rect: REGION }, quarterTurns: 0, freeAngle: 0, flipX: false, flipY: false, lut: { id: "L" } } },
      getPanels: () => ({ region: REGION, count: 2 }), getGrader, getBlockedReason: () => null, t: (key) => key,
    }), {});
    const native = hostOf(() => null);
    await native.result.exportSplit({ outputDir: "/out", subfolder: false });
    expect(native.result.lastExportRef.current).toMatchObject({ route: "sharp", board: null, windows: null });

    // A LUT: cut here, from that very picture.
    vi.stubGlobal("document", {
      createElement: () => Object.assign(new SoftCanvas(), { toBlob: (done) => done({ arrayBuffer: async () => null }) }),
    });
    const copy = async (cut) => {
      const graded = new SoftCanvas(cut.width, cut.height);
      graded.getContext("2d").drawImage(cut, 0, 0);
      return graded;
    };
    const canvas = hostOf(() => copy);
    expect(await canvas.result.exportSplit({ outputDir: "/out", subfolder: false })).toHaveLength(2);
    expect(canvas.result.lastExportRef.current).toMatchObject({
      route: "canvas", board: { w: 80, h: 60 },
      windows: [{ left: 0, top: 0, width: 40, height: 60 }, { left: 40, top: 0, width: 40, height: 60 }],
    });
  });
});
