import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  has: vi.fn(() => true), revealPath: vi.fn(), holdOriginal: vi.fn(), releaseOriginal: vi.fn(), exportSetTargets: vi.fn(),
  isSameFile: vi.fn(async () => false), fileVersion: vi.fn(async () => "now"),
}));
const dialog = vi.hoisted(() => ({ choose: vi.fn() }));
const { saveDocument } = vi.hoisted(() => ({ saveDocument: vi.fn() }));
vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/effectHost")).hooks }));
vi.mock("../../../api", () => ({ default: api }));
vi.mock("../../../components/confirm", () => dialog);
vi.mock("../render/saveDocument", () => ({ saveDocument }));
// The document's count of panels: what the edit says (doc/slices.test.js has the rest).
vi.mock("../doc/slices", () => ({ resolveSlices: (doc) => ({ count: doc.count }) }));

import { effectHost } from "../../../testing/effectHost";
import { testHooksInPlace } from "../../../testing/testHooksInPlace";
import { LayerTooLarge } from "../render/layerCut";
import { useEditorSave } from "./useEditorSave";
import { useHeldOriginal } from "./useHeldOriginal";
import { useSplitExport } from "./useSplitExport";

const hooks = testHooksInPlace();

const PHOTO = "/photos/a.jpg";
const panel = (left) => ({ left, top: 0, width: 40, height: 60 });
const WINDOWS = [panel(0), panel(40)];
const settled = () => new Promise((resolve) => { setTimeout(resolve); });
const t = (key, values) => (values ? `${key} ${JSON.stringify(values)}` : key);

// What saveDocument gives of the slices: its files, registered, and how they were cut.
const madeOf = ({ savePaths }, patch = {}) => ({
  files: savePaths.map((path, index) => ({ path, width: 40, height: 60, index, assetId: `a${index}` })),
  route: "sharp", windows: savePaths.map((_, i) => panel(i * 40)), board: { w: 40 * savePaths.length, h: 60 }, smaller: null, ...patch,
});

let edits; // what buildSave gave, in order
let edit; // what it gives next
let ready;
let writeSlices;
let toasts;
let joined;
beforeEach(() => {
  vi.clearAllMocks();
  api.holdOriginal.mockResolvedValue({ id: "1", path: "/held/1/a.jpg" });
  // The main process's look at the panels' names (exports/exportSet.js): none taken.
  api.exportSetTargets.mockImplementation(async ({ dir, folder, names, keepBoth }) => {
    const home = keepBoth ? `${dir}/${folder} 2` : folder ? `${dir}/${folder}` : dir;
    return { paths: names.map((name) => `${home}/${name}`), existing: [], unreplaceable: [] };
  });
  api.releaseOriginal.mockResolvedValue(undefined);
  edits = [];
  edit = { doc: { count: 2 }, env: { layout: {} }, photo: { sid: "s1" } };
  ready = vi.fn(async () => true);
  writeSlices = vi.fn(async (save, slices) => madeOf(slices));
  toasts = [];
  joined = [];
});

// The editor around the hook. An owner of null is the editor closed.
function mount(patch = {}) {
  return effectHost(({ owner }) => {
    const original = useHeldOriginal(owner);
    return {
      original,
      ...useSplitExport({
        originPath: PHOTO, original, ready: (...args) => ready(...args), whyNotTo: async () => null, usingPicture: (_edit, work) => work, whileWriting: (_write, work) => work(), writeSlices: (...args) => writeSlices(...args),
        buildSave: () => {
          edits.push(edit);
          return edit;
        },
        getWindows: () => WINDOWS, t,
        pushToast: (toast) => toasts.push(toast), joinFolder: async (ids) => { joined.push(ids); },
        ...patch,
      }),
    };
  }, { owner: "a" });
}

describe("a split export", () => {
  it("of a panel that was saved goes beside its set, and asks nothing", async () => {
    api.exportSetTargets.mockImplementation(async ({ dir, folder, names, keepBoth }) => ({
      paths: names.map((name) => `${dir}/${folder}${keepBoth ? " 2" : ""}/${name}`), existing: keepBoth ? [] : ["one"], unreplaceable: [],
    }));
    const files = await mount({ keepsBoth: true }).result.exportSplit({ outputDir: "/out", subfolder: true });
    expect(files.map(({ path }) => path)).toEqual(["/out/a_split 2/a_split_01.jpg", "/out/a_split 2/a_split_02.jpg"]);
    expect(dialog.choose).not.toHaveBeenCalled();
  });

  // A photo is drawn from its panels where one was opened, or made a version of it.
  it("does not replace a file that the photo is drawn from, and writes none of the set", async () => {
    const used = "/out/a_split_02.jpg";
    api.exportSetTargets.mockImplementation(async ({ dir, names }) => {
      const paths = names.map((name) => `${dir}/${name}`);
      return { paths, existing: paths, unreplaceable: [], home: dir };
    });
    dialog.choose.mockResolvedValue("replace");
    const whyNotTo = vi.fn(async (path) => (path === used ? "in use" : null));
    expect(await mount({ whyNotTo }).result.exportSplit({ outputDir: "/out", subfolder: false })).toBe(null);
    expect([toasts, writeSlices.mock.calls]).toEqual([[expect.objectContaining({ title: "split.failed", message: "in use" })], []]);
    whyNotTo.mockResolvedValue(null);
    const writes = [];
    const whileWriting = vi.fn(async (write, work) => {
      writes.push([write.paths, whyNotTo.mock.calls.length]);
      return work();
    });
    whyNotTo.mockClear();
    expect(await mount({ whyNotTo, whileWriting }).result.exportSplit({ outputDir: "/out", subfolder: false })).toHaveLength(2);
    expect(writes).toEqual([[["/out/a_split_01.jpg", used], 0]]); // from the Replace on
  });

  // With the editor's own save around it, which knows of the photo that is open.
  describe("while another photo is opened before the Replace is answered", () => {
    const TAKEN = "/out/a_split_02.jpg";
    // The Replace of photo a's panels, answered with photo b open. `files`: what each is drawn from.
    async function replaced(files) {
      const host = effectHost(({ owner }) => {
        const original = useHeldOriginal(owner);
        const originPath = `/photos/${owner}.jpg`;
        const save = useEditorSave({
          output: { asset_id: owner, asset_type: "image", image_path: originPath }, outputPath: originPath, outputVersion: "as loaded",
          source: { asset_id: owner, asset_type: "image" }, originPath, original, shownEdit: {}, savedEdit: () => ({}), canSave: () => true,
          buildSave: () => ({
            doc: { count: 2, sources: { s1: { path: originPath } } }, env: { layout: {} },
            photo: { sid: "s1", picture: owner, pixelPath: originPath, rendition: "original", version: "as loaded" },
          }),
          pushToast: (toast) => toasts.push(toast), t, shownSid: "s1", pathOf: (sid, doc) => doc.sources[sid].path, using: () => {}, knownSources: () => ({}),
          sourceFiles: () => files[host.props.owner], // the history's, which goes on with the next photo
        });
        return useSplitExport({
          originPath, original, ready: save.ready, whyNotTo: save.whyNotTo, usingPicture: save.usingPicture, whileWriting: save.whileWriting, writeSlices: save.writeSlices,
          buildSave: save.takeEdit, getWindows: () => WINDOWS, t, pushToast: (toast) => toasts.push(toast),
        });
      }, { owner: "a" });
      api.exportSetTargets.mockImplementation(async ({ dir, names }) => {
        const paths = names.map((name) => `${dir}/${name}`);
        return { paths, existing: paths, unreplaceable: [], home: dir };
      });
      saveDocument.mockImplementation(async (doc, env, { slices }) => madeOf(slices));
      dialog.choose.mockImplementation(async () => {
        host.render({ owner: "b" });
        return "replace";
      });
      return host.result.exportSplit({ outputDir: "/out", subfolder: false });
    }

    it("does not replace a file of the photo it was pressed on, which the other one has nothing of", async () => {
      expect(await replaced({ a: [PHOTO, TAKEN], b: ["/photos/b.jpg"] })).toBe(null);
      expect(toasts).toEqual([expect.objectContaining({ title: "split.failed", message: "overlay.pickedVersion" })]);
      expect(saveDocument).not.toHaveBeenCalled();
    });

    it("replaces one that only the other photo is drawn from, as it does with that closed", async () => {
      expect(await replaced({ a: [PHOTO], b: ["/photos/b.jpg", TAKEN] })).toHaveLength(2);
      expect(saveDocument.mock.calls[0][2].slices.savePaths).toEqual(["/out/a_split_01.jpg", TAKEN]);
    });
  });

  it("writes the slices of the edit as it is once it has come, where the panels go, and joins the folder", async () => {
    const host = mount();
    const pressed = edit;
    // A font came while it waited, and with it another count.
    ready = vi.fn(async () => {
      edit = { ...edit, doc: { count: 3 } };
      return true;
    });
    const files = await host.result.exportSplit({ outputDir: "/out", subfolder: false });
    expect(edits).toEqual([pressed, edit]);
    expect(ready.mock.calls[0][1]).toBe("split.notReady");
    const [[save, { savePaths }]] = writeSlices.mock.calls;
    expect(save).toBe(edit);
    expect(savePaths).toEqual(["/out/a_split_01.jpg", "/out/a_split_02.jpg", "/out/a_split_03.jpg"]);
    expect(files).toEqual(savePaths.map((path, index) => ({ path, width: 40, height: 60, index })));
    expect(joined).toEqual([["a0", "a1", "a2"]]);
    expect(toasts).toEqual([expect.objectContaining({ title: 'split.done {"count":3}', message: "/out" })]);
  });

  it("says the progress as each panel is written", async () => {
    const seen = [];
    writeSlices = vi.fn(async (save, slices) => {
      slices.onProgress(1);
      seen.push(host.result.progress);
      return madeOf(slices);
    });
    const host = mount();
    await host.result.exportSplit({ outputDir: "/out", subfolder: false });
    expect(seen).toEqual([{ done: 1, total: 2 }]);
    expect(host.result.progress).toBe(null);
  });

  it("is one at a time, from the press: another while it waits is none", async () => {
    let go;
    ready = vi.fn(() => new Promise((resolve) => { go = resolve; }));
    const host = mount();
    const first = host.result.exportSplit({ outputDir: "/out", subfolder: false });
    expect(await host.result.exportSplit({ outputDir: "/out", subfolder: false })).toBe(null);
    go(true);
    expect(await first).toHaveLength(2);
    expect(writeSlices).toHaveBeenCalledTimes(1);
  });

  // The full-size picture is what the wait is for: the render it comes in has another
  // buildSave, which the export is of, not the one of the render Export was pressed in.
  it("is of the edit as the render after the wait has it", async () => {
    let go;
    ready = vi.fn(() => new Promise((resolve) => { go = resolve; }));
    const preview = { ...edit, picture: "preview" };
    const fullSize = { ...edit, picture: "full-size" };
    const host = effectHost(({ owner, buildSave }) => {
      const original = useHeldOriginal(owner);
      return useSplitExport({
        originPath: PHOTO, original, ready: (...args) => ready(...args), whyNotTo: async () => null, usingPicture: (_edit, work) => work, whileWriting: (_write, work) => work(), writeSlices: (...args) => writeSlices(...args),
        buildSave, getWindows: () => WINDOWS, t,
      });
    }, { owner: "a", buildSave: () => preview });
    const exporting = host.result.exportSplit({ outputDir: "/out", subfolder: false });
    host.render({ buildSave: () => fullSize });
    go(true);
    expect(await exporting).toHaveLength(2);
    expect(writeSlices.mock.calls[0][0].picture).toBe("full-size");
  });

  it("of an editor closed while it waited is of the edit as it was pressed on", async () => {
    let go;
    ready = vi.fn(() => new Promise((resolve) => { go = resolve; }));
    const host = mount();
    const pressed = edit;
    const exporting = host.result.exportSplit({ outputDir: "/out", subfolder: false });
    host.render({ owner: null });
    edit = { ...edit, doc: { count: 5 } };
    go(false);
    expect(await exporting).toHaveLength(2);
    expect(writeSlices.mock.calls[0][0]).toBe(pressed);
    expect(edits).toEqual([pressed]);
  });

  it("keeps the picture it is drawn from, from the press until the panels are written", async () => {
    let [go, finish] = [];
    ready = vi.fn(() => new Promise((resolve) => { go = resolve; }));
    writeSlices = vi.fn((save, slices) => new Promise((resolve) => { finish = () => resolve(madeOf(slices)); }));
    const kept = [];
    const usingPicture = vi.fn((save, work) => {
      kept.push(save);
      void work.then(() => kept.pop());
      return work;
    });
    const exporting = mount({ usingPicture }).result.exportSplit({ outputDir: "/out", subfolder: false });
    expect(kept).toEqual([edit]);
    go(true);
    await settled();
    expect(kept).toEqual([edit]);
    finish();
    expect(await exporting).toHaveLength(2);
    expect(kept).toEqual([]);
  });

  it("is not where what the edit is drawn with took too long (ready says so)", async () => {
    ready = vi.fn(async () => false);
    const host = mount();
    expect(await host.result.exportSplit({ outputDir: "/out", subfolder: false })).toBe(null);
    expect(writeSlices).not.toHaveBeenCalled();
    expect(toasts).toEqual([]);
    expect(host.result.exporting).toBe(false);
  });

  it("is not where it may not be", async () => {
    for (const patch of [{ getWindows: () => null }, { getWindows: () => WINDOWS.slice(0, 1) }, { originPath: null }, { isMakingVersion: true }]) {
      expect(await mount(patch).result.exportSplit({ outputDir: "/out" })).toBe(null);
    }
    expect(ready).not.toHaveBeenCalled();
  });

  it("says in its one message what there is to say of the panels, where they can be found", async () => {
    writeSlices = vi.fn(async (save, slices) => madeOf(slices, { recipe: { stored: false, reason: "too_large" } }));
    await mount().result.exportSplit({ outputDir: "/out", subfolder: false });
    writeSlices = vi.fn(async (save, slices) => madeOf(slices, { unregistered: true }));
    await mount().result.exportSplit({ outputDir: "/out", subfolder: false });
    writeSlices = vi.fn(async (save, slices) => madeOf(slices, { recipe: { stored: true } }));
    await mount().result.exportSplit({ outputDir: "/out", subfolder: false });
    expect(toasts.map(({ title, message }) => [title, message])).toEqual([
      ['split.done {"count":2}', "overlay.savedWithoutRecipe overlay.notStored.too_large"],
      ['split.done {"count":2}', "overlay.savedNotInLibrary"],
      ['split.done {"count":2}', "/out"],
    ]);
    expect(toasts[0].actions).toHaveLength(1);
  });

  it("drawn smaller says each panel's size, and why", async () => {
    writeSlices = vi.fn(async (save, slices) => madeOf(slices, {
      route: "canvas", windows: [{ left: 0, top: 0, width: 1080, height: 1440 }, { left: 1080, top: 0, width: 1081, height: 1440 }], smaller: { w: 2161, h: 1440 },
    }));
    await mount().result.exportSplit({ outputDir: "/out", subfolder: false });
    expect(toasts).toEqual([expect.objectContaining({ title: 'split.doneSmaller {"count":2,"size":"1080–1081 × 1440"}', message: "overlay.savedSmallerMsg" })]);
  });

  it("is recorded for the e2e backdoor, and forgotten as another begins: one that fails leaves none, and says so", async () => {
    const host = mount();
    expect(hooks().lastSplitExport()).toBe(null);
    await host.result.exportSplit({ outputDir: "/out", subfolder: false });
    expect(hooks().lastSplitExport()).toEqual({
      route: "sharp", paths: ["/out/a_split_01.jpg", "/out/a_split_02.jpg"], windows: WINDOWS, board: { w: 80, h: 60 }, smaller: null,
    });
    let fail;
    writeSlices = vi.fn(() => new Promise((resolve, reject) => { fail = reject; }));
    const exporting = host.result.exportSplit({ outputDir: "/out", subfolder: false });
    expect(hooks().lastSplitExport()).toBe(null); // while it runs
    await settled();
    expect([host.result.isExporting(), host.result.failures()]).toEqual([true, 0]);
    fail(new Error("disk full"));
    expect(await exporting).toBe(null);
    expect([host.result.isExporting(), host.result.failures()]).toEqual([false, 1]);
    expect(hooks().lastSplitExport()).toBe(null);
    expect(toasts.at(-1)).toEqual(expect.objectContaining({ title: "split.failed", message: "disk full" }));
  });

  // A text or a sticker too large to draw (render/layerCut.js) at the slices' size, the
  // photo's own: said in words, none written.
  it("of a layer too large to draw says so in words", async () => {
    writeSlices = vi.fn(async () => {
      throw new LayerTooLarge({ width: 30000, height: 30000 });
    });
    const host = mount();
    expect(await host.result.exportSplit({ outputDir: "/out", subfolder: false })).toBe(null);
    expect(hooks().lastSplitExport()).toBe(null);
    expect(toasts).toEqual([expect.objectContaining({ title: "split.failed", message: "overlay.layerTooLargeFullSize" })]);
    expect(joined).toEqual([]);
  });
});

describe("a split export into a folder with panels of its names", () => {
  const taken = (patch = {}) => api.exportSetTargets.mockImplementationOnce(async ({ dir, folder, names }) => ({
    paths: names.map((name) => `${dir}/${folder}/${name}`), existing: [`${dir}/${folder}/${names[0]}`], unreplaceable: [],
    home: `${dir}/${folder}`, ...patch,
  }));

  it("with none taken writes them unasked, never over a file that comes meanwhile", async () => {
    await mount().result.exportSplit({ outputDir: "/out" });
    expect(dialog.choose).not.toHaveBeenCalled();
    expect(writeSlices.mock.calls[0][1].savePaths).toEqual(["/out/a_split/a_split_01.jpg", "/out/a_split/a_split_02.jpg"]);
    expect(writeSlices.mock.calls[0][2]).toEqual({ unique: true, create: true });
    expect(api.exportSetTargets.mock.calls[0][0]).toEqual({
      dir: "/out", folder: "a_split", names: ["a_split_01.jpg", "a_split_02.jpg"],
    });
  });

  it("cancelled writes nothing and says nothing", async () => {
    taken();
    dialog.choose.mockResolvedValue(null);
    const host = mount();
    expect(await host.result.exportSplit({ outputDir: "/out" })).toBe(null);
    expect(dialog.choose).toHaveBeenCalledTimes(1);
    expect(writeSlices).not.toHaveBeenCalled();
    expect(toasts).toEqual([]);
    expect(host.result.exporting).toBe(false);
  });

  it("replaced writes over the files of their names that were counted", async () => {
    taken();
    dialog.choose.mockResolvedValue("replace");
    await mount().result.exportSplit({ outputDir: "/out" });
    const [[, { savePaths }, options]] = writeSlices.mock.calls;
    expect(savePaths).toEqual(["/out/a_split/a_split_01.jpg", "/out/a_split/a_split_02.jpg"]);
    // In the folder they were counted in, as the main process found it.
    expect(options).toStrictEqual({ replace: ["/out/a_split/a_split_01.jpg"], replaceIn: "/out/a_split", create: true });
  });

  it("kept both writes the whole set into a folder of its own, and says where", async () => {
    taken();
    dialog.choose.mockResolvedValue("keep");
    await mount().result.exportSplit({ outputDir: "/out" });
    const [[, { savePaths }, options]] = writeSlices.mock.calls;
    expect(savePaths).toEqual(["/out/a_split 2/a_split_01.jpg", "/out/a_split 2/a_split_02.jpg"]);
    expect(options).toEqual({ unique: true, create: true });
    expect(toasts).toEqual([expect.objectContaining({ title: 'split.done {"count":2}', message: "/out/a_split 2" })]);
  });

  it("refused where one of the names is a link: nothing written, and said", async () => {
    taken({ unreplaceable: ["/out/a_split/a_split_01.jpg"] });
    dialog.choose.mockResolvedValue("replace");
    expect(await mount().result.exportSplit({ outputDir: "/out" })).toBe(null);
    expect(writeSlices).not.toHaveBeenCalled();
    expect(toasts).toEqual([expect.objectContaining({ title: "split.failed", message: expect.stringContaining("exports.notReplaced") })]);
  });
});

describe("a split export after an overwrite", () => {
  it("keeps the copy of the photo as it was while the editor closes", async () => {
    const host = mount();
    await host.result.original.overwrite(host.result.original.stay, PHOTO, "as loaded", async () => {});
    let finish;
    writeSlices = vi.fn((save, slices) => new Promise((resolve) => { finish = () => resolve(madeOf(slices)); }));
    const exporting = host.result.exportSplit({ outputDir: "/out", subfolder: false });
    await settled();
    host.render({ owner: null });
    await settled();
    expect(api.releaseOriginal).not.toHaveBeenCalled();
    finish();
    expect(await exporting).toHaveLength(2);
    await settled();
    expect(api.releaseOriginal.mock.calls).toEqual([["1"]]);
  });
});
