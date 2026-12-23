import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ has: vi.fn(() => true), exportSetTargets: vi.fn(), prepareExportDirectory: vi.fn() }));
const dialog = vi.hoisted(() => ({ choose: vi.fn() }));
vi.mock("../api", () => ({ default: api }));
vi.mock("../components/confirm", () => dialog);

import { claimExportSet } from "./exportSet";

const t = (key, values) => (values ? `${key} ${JSON.stringify(values)}` : key);
const NAMES = ["pano_split_01.png", "pano_split_02.png"];
const SET = { dir: "/photos", folder: "pano_split", names: NAMES, t };
const PATHS = NAMES.map((name) => `/photos/pano_split/${name}`);
const KEPT = NAMES.map((name) => `/photos/pano_split 2/${name}`);

// The main process's answers: what is at the names, or the set under a free name.
function disk({ existing = [], unreplaceable = [] } = {}) {
  api.exportSetTargets.mockImplementation(async (request) => (request.keepBoth
    ? { paths: KEPT, existing: [], unreplaceable: [] }
    : { paths: PATHS, existing, unreplaceable, ...(existing.length ? { home: "/photos/pano_split" } : null) }));
}

beforeEach(() => {
  vi.clearAllMocks();
  api.has.mockReturnValue(true);
});

describe("a set of files to export", () => {
  it("with none of its names taken is written where it goes, never over a file, unasked", async () => {
    disk();
    // Its folder made at the first file's write, as the tool always made it.
    expect(await claimExportSet(SET)).toEqual({ paths: PATHS, output: { unique: true, create: true } });
    expect(api.exportSetTargets).toHaveBeenCalledWith({ dir: "/photos", folder: "pano_split", names: NAMES });
    expect(dialog.choose).not.toHaveBeenCalled();
  });

  it("with some taken asks once: how many and where, Replace, Keep Both, Cancel", async () => {
    disk({ existing: [PATHS[0]] });
    dialog.choose.mockResolvedValue("replace");
    // Written over: the file the dialog counted, not one that comes at another name meanwhile,
    // and in the folder it was counted in.
    expect(await claimExportSet(SET)).toStrictEqual({
      paths: PATHS, output: { replace: [PATHS[0]], replaceIn: "/photos/pano_split", create: true },
    });
    expect(dialog.choose).toHaveBeenCalledTimes(1);
    const [[asked]] = dialog.choose.mock.calls;
    expect(asked.title).toBe('exports.clashTitle {"ns":"settings"}');
    expect(asked.message).toBe('exports.clashMessage {"ns":"settings","count":1,"folder":"pano_split"}');
    expect(asked.choices.map(({ id }) => id)).toEqual(["replace", "keep"]);
    expect(asked.cancelLabel).toBe('actions.cancel {"ns":"common"}');
  });

  it("kept both: the whole set under the free name the main process made", async () => {
    disk({ existing: PATHS });
    dialog.choose.mockResolvedValue("keep");
    expect(await claimExportSet(SET)).toEqual({ paths: KEPT, output: { unique: true, create: true } });
    expect(api.exportSetTargets).toHaveBeenLastCalledWith({ dir: "/photos", folder: "pano_split", names: NAMES, keepBoth: true });
  });

  it("made again of a panel that was saved is kept beside the set there is, unasked", async () => {
    disk({ existing: PATHS });
    expect(await claimExportSet({ ...SET, keepsBoth: true })).toEqual({ paths: KEPT, output: { unique: true, create: true } });
    expect(dialog.choose).not.toHaveBeenCalled();
    disk();
    expect((await claimExportSet({ ...SET, keepsBoth: true })).paths).toEqual(PATHS);
  });

  it("cancelled: nothing", async () => {
    disk({ existing: PATHS });
    dialog.choose.mockResolvedValue(null);
    expect(await claimExportSet(SET)).toBe(null);
    expect(api.exportSetTargets).toHaveBeenCalledTimes(1);
  });

  it("replaced where one of the names is a link, a folder or a locked file: refused, nothing of the set written", async () => {
    disk({ existing: PATHS, unreplaceable: [PATHS[1]] });
    dialog.choose.mockResolvedValue("replace");
    await expect(claimExportSet(SET)).rejects.toThrow('exports.notReplaced {"ns":"settings","name":"pano_split_02.png"}');
  });

  it("of a preset never writes over a file and is not asked about: the free name", async () => {
    disk({ existing: [PATHS[0]] });
    const preset = { id: "p", destination: "source" };
    // Its folder is prepare-export-directory's, not made by the write.
    expect(await claimExportSet({ ...SET, folder: "", preset })).toEqual({ paths: KEPT, output: { unique: true } });
    expect(dialog.choose).not.toHaveBeenCalled();
  });

  // A main process without the look (a dev window's, older than this) takes the same path:
  // never over a file there.
  it("in the browser is downloaded, which never replaces a file", async () => {
    api.has.mockReturnValue(false);
    expect(await claimExportSet(SET)).toEqual({ paths: PATHS, output: { unique: true, create: true } });
    expect(await claimExportSet({ ...SET, folder: "" })).toEqual({
      paths: NAMES.map((name) => `/photos/${name}`), output: { unique: true, create: true },
    });
    expect(api.exportSetTargets).not.toHaveBeenCalled();
    expect(api.prepareExportDirectory).not.toHaveBeenCalled();
  });

  // Nor does it know `create`: its writes never make the folder, and the first file of a
  // set into a new pano_split would fail.
  it("from a main process older than the look, makes the set's own folder first", async () => {
    api.has.mockImplementation((method) => method === "prepareExportDirectory");
    expect(await claimExportSet(SET)).toEqual({ paths: PATHS, output: { unique: true, create: true } });
    expect(api.prepareExportDirectory).toHaveBeenCalledWith("/photos", "pano_split");
    api.prepareExportDirectory.mockClear();
    await claimExportSet({ ...SET, folder: "" });
    expect(api.prepareExportDirectory).not.toHaveBeenCalled();
  });

  it("names the folder the files are in, a Windows one too", async () => {
    disk({ existing: PATHS });
    dialog.choose.mockResolvedValue(null);
    await claimExportSet({ ...SET, dir: "C:\\Photos\\Trip", folder: "" });
    expect(dialog.choose.mock.calls[0][0].message).toContain('"folder":"Trip"');
  });
});
