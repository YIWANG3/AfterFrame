import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  platform: "darwin", has: vi.fn(), pickSavePath: vi.fn(), getAssetDetailById: vi.fn(),
  holdOriginal: vi.fn(), releaseOriginal: vi.fn(), isSameFile: vi.fn(), prepareExportDirectory: vi.fn(), exportSetTargets: vi.fn(),
}));
const { saveDocument } = vi.hoisted(() => ({ saveDocument: vi.fn() }));
const { confirm } = vi.hoisted(() => ({ confirm: vi.fn() }));
vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/effectHost")).hooks }));
vi.mock("../../../api", () => ({ default: api }));
vi.mock("../render/saveDocument", () => ({ saveDocument }));
vi.mock("../../confirm", () => ({ confirm }));

import { effectHost } from "../../../testing/effectHost";
import { timesReplaced } from "../../../utils/replacedFiles";
import { OverwriteRefused } from "../overwriteRefused";
import { LayerTooLarge } from "../render/layerCut";
import { outputOf } from "./savedOutput";
import { useEditorSave } from "./useEditorSave";
import { OPENING_TOASTS } from "../openRecipe";
import { useHeldOriginal } from "./useHeldOriginal";
import { filesOf } from "./useOpening";

const settled = () => new Promise((resolve) => { setTimeout(resolve); });
const layer = (text) => ({ id: "t", type: "text", text });

let files = 0;
let photo, onSaveComplete, pushToast, joinFolder;
beforeEach(() => {
  files += 1; // replacedFiles counts over the whole run
  photo = { asset_id: "a", asset_type: "image", image_path: `/photos/a${files}.jpg`, preview_path: `/previews/a${files}.webp` };
  onSaveComplete = vi.fn();
  pushToast = vi.fn();
  joinFolder = vi.fn(async () => {});
  api.has.mockReset().mockReturnValue(true);
  api.pickSavePath.mockReset().mockResolvedValue("/out/copy.jpg");
  api.getAssetDetailById.mockReset().mockImplementation(async (id) => ({ asset_id: id, image_preview_hd_path: `/previews/hd${files}.webp` }));
  api.holdOriginal.mockReset().mockResolvedValue({ id: "1", path: "/held/1/a.jpg" });
  api.releaseOriginal.mockReset().mockResolvedValue(undefined);
  api.isSameFile.mockReset().mockResolvedValue(false);
  api.prepareExportDirectory.mockReset().mockImplementation(async (dir) => dir);
  api.exportSetTargets.mockReset().mockResolvedValue({ existing: [] });
  saveDocument.mockReset().mockResolvedValue({ assetId: "a" });
  confirm.mockReset().mockResolvedValue(true);
});

// The version of the photo's own file its picture is of.
const OF_ITS_FILE = "of its file";

// The editor around the hook: what is edited are its layers, `edit.layers` those
// that nothing has rendered yet. The document a save is given stands for them, and so
// does what goes into the file of it. `source`: the photo that is edited, where `item` is
// an output made of it.
function mount(patch = {}, strict = false) {
  return effectHost(({ item, source = item, layers, edit = { layers }, ready, sourcePath, settle, exportNative, preset, copyOf, again, keptBack, version = OF_ITS_FILE }) => {
    const original = useHeldOriginal(item?.asset_id ?? null, { reopens: !!again });
    const { originPath, outputPath, pixelPath } = filesOf({
      output: item, source, sourcePath: sourcePath || source?.image_path || null, copyPath: original.copyPath,
    });
    const buildSave = () => ({
      doc: { layers: edit.layers }, env: { layout: "laid out" },
      photo: { sid: SID, picture: "picture", pixelPath, rendition: "raw-hd", version },
    });
    return {
      original,
      buildSave,
      ...useEditorSave({
        output: item, outputPath, outputVersion: source === item ? "as loaded" : "as opened",
        source, originPath, sourceVersion: "as loaded",
        original, onSaveComplete, pushToast, joinFolder,
        shownEdit: { layers },
        buildSave,
        savedEdit: () => ({ layers: edit.layers }),
        canSave: () => ready,
        t: (key, values) => (values?.name ? `${key} ${values.name}` : values?.w ? `${key} ${values.w} × ${values.h}` : key),
        settle,
        exportNative,
        preset,
        copyOf,
        again,
        keptBack,
      }),
    };
  }, { item: photo, layers: [], ready: true, ...patch }, { strict });
}

// What a save was given: the document's layers, where its photo is read from and which
// version of that file is on screen (null: not asked), where it is written and how.
const SID = "s1";
function saveOf(i = 0) {
  const [doc, env, target] = saveDocument.mock.calls[i];
  return {
    layers: doc.layers, layout: env.layout, ...env.sources[SID], savePath: target.savePath, originPath: target.originPath,
    metadataPath: target.metadataPath, register: target.register, overwrite: target.overwrite,
  };
}
const savesOf = () => saveDocument.mock.calls.map((_, i) => saveOf(i));

describe("what Overwrite is for", () => {
  it("a photo in a format an edit is saved in, where there is an original to write", () => {
    expect(mount().result.canOverwrite).toBe(true);
    expect(mount({ item: { ...photo, image_path: "/photos/a.heic" } }).result.canOverwrite).toBe(false);
    expect(mount({ item: { ...photo, asset_type: "raw" } }).result.canOverwrite).toBe(false);
    expect(mount({ item: null }).result.canOverwrite).toBe(false);
    api.has.mockImplementation((name) => name !== "overwriteOriginal"); // the web
    expect(mount().result.canOverwrite).toBe(false);
  });

  it("an edit", async () => {
    const host = mount();
    expect(host.result.hasChanges).toBe(false);
    await host.result.handleSave();
    expect(confirm).not.toHaveBeenCalled();
    expect(api.holdOriginal).not.toHaveBeenCalled();
    expect(saveDocument).not.toHaveBeenCalled();
    expect(api.pickSavePath).not.toHaveBeenCalled();
    expect(host.render({ layers: [layer("one")] }).hasChanges).toBe(true);
  });
});

describe.each([["", false], [" in StrictMode", true]])("Overwrite%s", (_, strict) => {
  it("asks, then writes the edit of the photo as it was, over the photo", async () => {
    const host = mount({ layers: [layer("one")] }, strict);
    await host.result.handleSave();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0][0]).toMatchObject({
      title: `overlay.overwriteConfirmTitle a${files}.jpg`, message: "overlay.overwriteConfirmMessage", danger: true,
      confirmLabel: "overlay.overwrite", cancelLabel: "actions.cancel",
    });
    expect(api.holdOriginal).toHaveBeenCalledWith(photo.image_path, "as loaded");
    expect(saveDocument).toHaveBeenCalledTimes(1);
    expect(saveOf(0)).toEqual({
      savePath: photo.image_path, pixelPath: "/held/1/a.jpg", version: null, layers: [layer("one")],
      overwrite: { id: "1", restore: false, tooLargeLabel: "overlay.overwriteTooLarge" },
      picture: "picture", layout: "laid out", originPath: photo.image_path, register: "best-effort",
    });
    expect(onSaveComplete).toHaveBeenCalledWith(photo.image_path, null);
    expect(joinFolder).not.toHaveBeenCalled(); // the photo is in its folders already
    expect(pushToast).not.toHaveBeenCalled();
  });

  it("once it is asked, not again, and only when there is something new", async () => {
    const host = mount({ layers: [layer("one")] }, strict);
    await host.result.handleOverwrite();
    expect(host.result.hasChanges).toBe(false);
    await host.result.handleOverwrite();
    expect(saveDocument).toHaveBeenCalledTimes(1);
    host.render({ layers: [layer("two")] });
    expect(host.result.hasChanges).toBe(true);
    await host.result.handleOverwrite();
    expect(saveDocument).toHaveBeenCalledTimes(2);
    expect(saveOf(1)).toMatchObject({ pixelPath: "/held/1/a.jpg", overwrite: { id: "1", restore: false } });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(api.holdOriginal).toHaveBeenCalledTimes(1);
    // Taken back to the photo as it was: the file does not hold that.
    expect(host.render({ layers: [] }).hasChanges).toBe(true);
    await host.result.handleOverwrite();
    expect(saveOf(2)).toMatchObject({ overwrite: { id: "1", restore: true } });
    expect(host.result.hasChanges).toBe(false);
  });

  it("asks again the next time the photo is opened", async () => {
    const host = mount({ layers: [layer("one")] }, strict);
    await host.result.handleOverwrite();
    host.render({ item: null, layers: [] });
    host.render({ item: photo });
    expect(host.result.hasChanges).toBe(false);
    host.render({ layers: [layer("two")] });
    await host.result.handleOverwrite();
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(api.holdOriginal).toHaveBeenCalledTimes(2);
  });
});

describe("Overwrite", () => {
  it("cancelled touches nothing, and asks again", async () => {
    confirm.mockResolvedValueOnce(false);
    const host = mount({ layers: [layer("one")] });
    await host.result.handleOverwrite();
    expect(api.holdOriginal).not.toHaveBeenCalled();
    expect(saveDocument).not.toHaveBeenCalled();
    expect(host.result.hasChanges).toBe(true);
    await host.result.handleOverwrite();
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(saveDocument).toHaveBeenCalledTimes(1);
  });

  it("does nothing when the editor closed or went to another photo while it asked", async () => {
    for (const next of [null, { ...photo, asset_id: "b", image_path: "/photos/b.jpg" }]) {
      let answer;
      confirm.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
      const host = mount({ layers: [layer("one")] });
      const pressed = host.result.handleOverwrite();
      host.render({ item: next });
      answer(true);
      await pressed;
      expect(api.holdOriginal).not.toHaveBeenCalled();
      expect(saveDocument).not.toHaveBeenCalled();
    }
  });

  it("writes the edit as it was when it was agreed to", async () => {
    let made;
    api.holdOriginal.mockReturnValueOnce(new Promise((resolve) => { made = resolve; }));
    const host = mount({ layers: [layer("one")] });
    const pressed = host.result.handleOverwrite();
    await settled();
    host.render({ layers: [layer("two")] }); // while the copy is made
    made({ id: "1", path: "/held/1/a.jpg" });
    await pressed;
    expect(saveOf(0).layers).toEqual([layer("one")]);
    expect(host.result.hasChanges).toBe(true);
  });

  it("writes the edit as it is when it is agreed to, not as it was when it was asked about", async () => {
    let answer;
    confirm.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    const host = mount({ layers: [layer("one")] });
    const pressed = host.result.handleOverwrite();
    host.render({ layers: [layer("two")] });
    answer(true);
    await pressed;
    expect(saveOf(0).layers).toEqual([layer("two")]);
    expect(host.result.hasChanges).toBe(false);
  });

  // Finding F21.
  it("goes by the edit there is, not by what is rendered of it", async () => {
    const edit = { layers: [] };
    const host = mount({ edit });
    edit.layers = [layer("one")];
    expect(host.result.hasChanges).toBe(false); // what is shown
    await host.result.handleSave();
    expect(saveOf(0).layers).toEqual([layer("one")]);
    host.render({ layers: [layer("one")] });
    expect(host.result.hasChanges).toBe(false);
    edit.layers = [layer("two")];
    api.pickSavePath.mockResolvedValueOnce(photo.image_path);
    await host.result.handleSaveAs();
    expect(saveOf(1)).toMatchObject({ overwrite: { id: "1" }, layers: [layer("two")] });
    // Taken back in the same tick: there is nothing to write.
    host.render({ layers: [layer("three")] });
    expect(host.result.hasChanges).toBe(true);
    await host.result.handleSave();
    expect(saveDocument).toHaveBeenCalledTimes(2);
  });

  it("that is refused says why in words, and leaves the edit to be saved", async () => {
    for (const reason of ["changed", "format", "animated", "depth", "cmyk"]) {
      pushToast.mockClear();
      saveDocument.mockRejectedValueOnce(new OverwriteRefused(reason));
      const host = mount({ layers: [layer("one")] });
      await host.result.handleOverwrite();
      expect(pushToast).toHaveBeenCalledWith(expect.objectContaining({
        title: "overlay.saveFailed", message: `overlay.overwriteRefused.${reason}`,
      }));
      expect(host.result.hasChanges).toBe(true);
    }
    expect(onSaveComplete).not.toHaveBeenCalled();
  });

  // A text or a sticker too large to draw (render/layerCut.js): said in words, nothing
  // written over the photo, the edit left to be saved. Over the photo, at its own size, the
  // layer is to be made smaller; a Save As may be saved smaller too.
  it("of a layer too large to draw says so in words, and leaves the edit to be saved", async () => {
    saveDocument.mockRejectedValueOnce(new LayerTooLarge({ width: 30000, height: 30000 }));
    const host = mount({ layers: [layer("one")] });
    await host.result.handleOverwrite();
    expect(pushToast.mock.calls.map(([toast]) => [toast.title, toast.message])).toEqual([["overlay.saveFailed", "overlay.layerTooLargeFullSize"]]);
    expect(timesReplaced(photo.image_path)).toBe(0);
    expect(host.result.hasChanges).toBe(true);
    saveDocument.mockRejectedValueOnce(new LayerTooLarge({ width: 30000, height: 30000 }));
    await host.result.executeSaveRef.current("/out/copy.jpg");
    expect(pushToast.mock.calls.map(([toast]) => toast.message)).toEqual(["overlay.layerTooLargeFullSize", "overlay.layerTooLarge"]);
    expect(onSaveComplete).not.toHaveBeenCalled();
  });

  it("the library could not take in is saved, and said not to show yet", async () => {
    saveDocument.mockResolvedValueOnce({ assetId: null, catalog: null });
    const host = mount({ layers: [layer("one")] });
    await host.result.handleOverwrite();
    expect(pushToast).toHaveBeenCalledWith(expect.objectContaining({
      title: "overlay.overwriteNotInLibrary", message: "overlay.overwriteNotInLibraryMsg",
    }));
    expect(onSaveComplete.mock.calls).toEqual([[]]); // the library is refreshed, and not told of a save
    expect(pushToast).toHaveBeenCalledTimes(1);
    expect(timesReplaced(photo.image_path)).toBe(1);
    expect(host.result.hasChanges).toBe(false);
    // A photo the library doesn't have has nothing to show: just saved.
    saveDocument.mockResolvedValueOnce({ assetId: null, catalog: { status: "not_in_catalog", asset_id: null } });
    host.render({ layers: [layer("two")] });
    await host.result.handleOverwrite();
    expect(pushToast).toHaveBeenCalledTimes(1);
    expect(onSaveComplete).toHaveBeenLastCalledWith(photo.image_path, null);
  });

  it("without a sticker that could not be drawn says so, in one message with the library's", async () => {
    const host = mount({ layers: [layer("one")] });
    saveDocument.mockResolvedValueOnce({ assetId: "a", catalog: {}, missing: 1 });
    await host.result.handleOverwrite();
    expect(onSaveComplete.mock.calls).toEqual([[photo.image_path, { title: "overlay.savedMissing" }]]);
    expect(pushToast).not.toHaveBeenCalled();
    saveDocument.mockResolvedValueOnce({ assetId: null, catalog: null, missing: 1 });
    host.render({ layers: [layer("two")] });
    await host.result.handleOverwrite();
    expect(pushToast.mock.calls.map(([{ title, message }]) => [title, message])).toEqual([["overlay.savedMissing", "overlay.overwriteNotInLibraryMsg"]]);
  });

  it("is one at a time, the question included", async () => {
    let answer, finish;
    confirm.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    saveDocument.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    const host = mount({ layers: [layer("one")] });
    const pressed = host.result.handleOverwrite();
    await host.result.handleOverwrite();
    await host.result.handleSaveAs();
    answer(true);
    await settled();
    expect(host.result.saving).toBe("overwrite");
    await host.result.handleSave();
    await host.result.handleSaveAs();
    finish({ assetId: "a" });
    await pressed;
    expect(host.result.saving).toBe(null);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(saveDocument).toHaveBeenCalledTimes(1);
    expect(api.pickSavePath).not.toHaveBeenCalled();
  });

  it("waits for a picture to save", async () => {
    const host = mount({ layers: [layer("one")], ready: false });
    await host.result.handleSave();
    await host.result.handleSaveAs();
    expect(confirm).not.toHaveBeenCalled();
    expect(api.pickSavePath).not.toHaveBeenCalled();
  });

  it("that fails says so, and leaves the edit to be saved", async () => {
    saveDocument.mockRejectedValueOnce(new Error("locked"));
    const host = mount({ layers: [layer("one")] });
    await host.result.handleOverwrite();
    expect(pushToast).toHaveBeenCalledWith(expect.objectContaining({ title: "overlay.saveFailed", message: "locked" }));
    expect(onSaveComplete).not.toHaveBeenCalled();
    expect(timesReplaced(photo.image_path)).toBe(0);
    expect(host.result).toMatchObject({ saving: null, hasChanges: true });
    await host.result.handleOverwrite();
    expect(confirm).toHaveBeenCalledTimes(2); // nothing was overwritten yet
    expect(onSaveComplete).toHaveBeenCalledTimes(1);
  });

  it("has the photo and its previews loaded anew, before the library is refreshed", async () => {
    const seen = [];
    onSaveComplete.mockImplementation(() => {
      seen.push(...[photo.image_path, photo.preview_path, `/previews/hd${files}.webp`].map(timesReplaced));
    });
    const host = mount({ layers: [layer("one")] });
    await host.result.handleOverwrite();
    expect(seen).toEqual([1, 1, 1]);
    // A photo the catalog doesn't have, or can't say more about.
    saveDocument.mockResolvedValueOnce({ assetId: null });
    host.render({ layers: [layer("two")] });
    await host.result.handleOverwrite();
    expect(timesReplaced(photo.image_path)).toBe(2);
    api.getAssetDetailById.mockRejectedValueOnce(new Error("busy"));
    host.render({ layers: [layer("three")] });
    await host.result.handleOverwrite();
    expect(timesReplaced(photo.image_path)).toBe(3);
    expect(pushToast).not.toHaveBeenCalled();
  });
});

describe("Save As", () => {
  it("writes a copy next to the photo, whatever was overwritten", async () => {
    const host = mount({ layers: [layer("one")] });
    await host.result.handleOverwrite();
    await host.result.handleSaveAs();
    expect(api.pickSavePath.mock.calls[0][0].defaultPath).toBe(`/photos/a${files}_edited.jpg`);
    expect(saveOf(1)).toMatchObject({ savePath: "/out/copy.jpg", pixelPath: "/held/1/a.jpg", originPath: photo.image_path });
    expect(saveOf(1).overwrite).toBeNull();
    expect(joinFolder).toHaveBeenCalledWith(["a"]);
    expect(onSaveComplete).toHaveBeenLastCalledWith("/out/copy.jpg", null);
  });

  it("drawn smaller than the photo says how large it is", async () => {
    saveDocument.mockResolvedValueOnce({ assetId: "a", smaller: { w: 1224, h: 816 } });
    const host = mount({ layers: [layer("one")] });
    await host.result.handleSaveAs();
    expect(pushToast.mock.calls.map(([toast]) => [toast.title, toast.message, toast.ttl]))
      .toEqual([["overlay.savedSmaller 1224 × 816", "overlay.savedSmallerMsg", 20_000]]);
    expect(onSaveComplete).toHaveBeenCalledWith("/out/copy.jpg", null);
    // At the photo's size: no word of it but the caller's.
    pushToast.mockClear();
    await host.result.handleSaveAs();
    expect(pushToast).not.toHaveBeenCalled();
    expect(onSaveComplete).toHaveBeenCalledTimes(2);
  });

  // The file it was named after is not the photo it is an edit of.
  it("has a recipe of the photo that is edited, and over a photo there is none", async () => {
    const source = { ...photo, asset_id: "raw", asset_type: "raw", image_path: "/photos/a.cr3" };
    const host = mount({ source, layers: [layer("one")], sourcePath: "/renders/a.jpg" });
    await host.result.handleSaveAs();
    await host.result.writeSlices(host.result.buildSave(), { savePaths: ["/out/1.jpg"] });
    const recipe = {
      sources: { [SID]: { assetId: "raw", path: "/photos/a.cr3", rendition: "raw-hd", version: "of its file", pixelPath: "/renders/a.jpg" } },
      provenance: { via: "editor" },
    };
    expect(saveDocument.mock.calls.map(([, , target]) => target.recipe)).toEqual([recipe, recipe]);
    await mount({ layers: [layer("one")] }).result.handleOverwrite();
    expect(saveDocument.mock.calls[2][2].recipe).toBe(null);
  });

  it("says the one thing there is to say of it, the picture before the library before the recipe", async () => {
    const host = mount({ layers: [layer("one")] });
    const recipe = { stored: false, reason: "too_large" };
    for (const [saved, notice] of [
      [{ missing: 2, unregistered: true, recipe }, { title: "overlay.savedMissing" }],
      [{ unregistered: true, recipe }, { title: "overlay.savedNotInLibrary" }],
      [{ recipe }, { title: "overlay.savedWithoutRecipe", message: "overlay.notStored.too_large" }],
      [{ recipe: { stored: false, reason: null } }, { title: "overlay.savedWithoutRecipe" }],
      [{ recipe: { stored: true } }, null],
    ]) {
      saveDocument.mockResolvedValueOnce({ assetId: null, ...saved });
      await host.result.handleSaveAs();
      expect(onSaveComplete).toHaveBeenLastCalledWith("/out/copy.jpg", notice);
    }
    expect(pushToast).not.toHaveBeenCalled(); // the caller says it, with where the file is
  });

  // So that a file another program wrote meanwhile isn't taken for it.
  it("says which version of the photo is on screen, while it reads the photo's own file", async () => {
    const host = mount({ layers: [layer("one")] });
    await host.result.handleSaveAs();
    expect(saveOf(0)).toMatchObject({ pixelPath: photo.image_path, version: "as loaded" });
    await host.result.handleOverwrite();
    await host.result.handleSaveAs();
    expect(saveOf(2)).toMatchObject({ pixelPath: "/held/1/a.jpg", version: null });
    // A RAW, edited as a render of it.
    const raw = mount({ item: { ...photo, asset_type: "raw", image_path: "/photos/a.cr3" }, sourcePath: "/renders/a.jpg" });
    await raw.result.handleSaveAs();
    expect(saveOf(3)).toMatchObject({ pixelPath: "/renders/a.jpg", version: null, originPath: "/photos/a.cr3" });
  });

  // The render may be gone by the save (an agent's batch prunes the app's renders): the
  // camera's make, date and place are the RAW's all the same.
  it("of a RAW has the RAW's EXIF, not that of the picture it is edited as", async () => {
    const raw = mount({ item: { ...photo, asset_type: "raw", image_path: "/photos/a.cr3" }, layers: [layer("one")], sourcePath: "/renders/a.jpg" });
    await raw.result.handleSaveAs();
    expect(saveOf(0)).toMatchObject({ pixelPath: "/renders/a.jpg", metadataPath: "/photos/a.cr3", originPath: "/photos/a.cr3" });
    // A photo's own file, and the copy of it Overwrite holds, are their own EXIF's.
    const host = mount({ layers: [layer("one")] });
    await host.result.handleSaveAs();
    expect(saveOf(1)).toMatchObject({ pixelPath: photo.image_path, metadataPath: undefined });
    await host.result.handleOverwrite();
    expect(saveOf(2)).toMatchObject({ pixelPath: "/held/1/a.jpg", metadataPath: undefined });
    await host.result.handleSaveAs();
    expect(saveOf(3)).toMatchObject({ pixelPath: "/held/1/a.jpg", metadataPath: undefined });
  });

  it("does not need an edit, and is not one to Overwrite", async () => {
    const host = mount();
    await host.result.handleSaveAs();
    expect(saveDocument).toHaveBeenCalledTimes(1);
    expect(host.render({ layers: [layer("one")] }).hasChanges).toBe(true);
    await host.result.handleSaveAs();
    expect(host.result.hasChanges).toBe(true);
  });

  it("is what the Save key does where the photo can't be overwritten", async () => {
    const host = mount({ item: { ...photo, image_path: "/photos/a.heic" }, layers: [layer("one")] });
    await host.result.handleOverwrite();
    expect(saveDocument).not.toHaveBeenCalled();
    await host.result.handleSave();
    expect(api.pickSavePath.mock.calls[0][0].defaultPath).toBe("/photos/a_edited.jpg");
    expect(saveOf(0).savePath).toBe("/out/copy.jpg");
    expect(confirm).not.toHaveBeenCalled();
  });

  // U2: an edit saved smaller than the photo (an export size) would make the photo smaller.
  it("is what the Save key does where the edit is saved smaller than the photo", async () => {
    const host = mount({ layers: [layer("one")], exportNative: false });
    expect([host.result.canOverwrite, host.result.overwriteReason]).toEqual([false, "size"]);
    await host.result.handleOverwrite();
    expect(saveDocument).not.toHaveBeenCalled();
    await host.result.handleSave();
    expect(saveOf(0).savePath).toBe("/out/copy.jpg");
    expect(confirm).not.toHaveBeenCalled();
    expect(host.render({ exportNative: true })).toMatchObject({ canOverwrite: true, overwriteReason: null });
  });

  it("over the photo itself is refused where the edit is saved smaller than it, and says why", async () => {
    const host = mount({ layers: [layer("one")], exportNative: false });
    api.pickSavePath.mockResolvedValueOnce(photo.image_path);
    await host.result.handleSaveAs();
    expect(pushToast.mock.calls.map(([toast]) => [toast.title, toast.message])).toEqual([["overlay.saveFailed", "overlay.overwriteRefused.size"]]);
    expect(saveDocument).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
  });

  it("of a photo that can't be overwritten says so first, whatever size it is saved at", () => {
    const host = mount({ item: { ...photo, image_path: "/photos/a.heic" }, layers: [layer("one")], exportNative: false });
    expect([host.result.canOverwrite, host.result.overwriteReason]).toEqual([false, null]);
  });

  it("cancelled saves nothing", async () => {
    api.pickSavePath.mockResolvedValueOnce(null);
    const host = mount({ layers: [layer("one")] });
    await host.result.handleSaveAs();
    expect(saveDocument).not.toHaveBeenCalled();
  });

  it("over the photo itself is an overwrite, and asks like one", async () => {
    const name = "/photos/Zoë.jpg";
    const host = mount({ item: { ...photo, image_path: name.normalize("NFC") }, layers: [layer("one")] });
    api.pickSavePath.mockResolvedValue(name.normalize("NFD"));
    confirm.mockResolvedValueOnce(false);
    await host.result.handleSaveAs();
    expect(saveDocument).not.toHaveBeenCalled();
    await host.result.handleSaveAs();
    expect(saveOf(0)).toMatchObject({ savePath: name.normalize("NFC"), overwrite: { id: "1" } });
    await host.result.handleSaveAs(); // nothing new
    expect(saveDocument).toHaveBeenCalledTimes(1);
  });

  // A link to it, or another case of its name on a disk that doesn't tell.
  it("over the photo under another name of it is an overwrite too", async () => {
    const host = mount({ layers: [layer("one")] });
    api.pickSavePath.mockResolvedValue("/PHOTOS/A.JPG");
    api.isSameFile.mockResolvedValue(true);
    await host.result.handleSaveAs();
    expect(api.isSameFile).toHaveBeenCalledWith("/PHOTOS/A.JPG", photo.image_path);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(saveOf(0)).toMatchObject({ savePath: photo.image_path, overwrite: { id: "1" } });
  });

  it("over a photo that can't be overwritten is refused, under any name of it", async () => {
    const tiff = { ...photo, image_path: "/photos/a.tif" };
    const host = mount({ item: tiff, layers: [layer("one")] });
    api.pickSavePath.mockResolvedValueOnce("/photos/a.tif");
    await host.result.handleSaveAs();
    api.pickSavePath.mockResolvedValueOnce("/photos/A.TIF");
    api.isSameFile.mockResolvedValueOnce(true);
    await host.result.handleSaveAs();
    expect(pushToast.mock.calls.map(([toast]) => [toast.title, toast.message])).toEqual([
      ["overlay.saveFailed", "overlay.overwriteUnsupported"], ["overlay.saveFailed", "overlay.overwriteUnsupported"],
    ]);
    expect(saveDocument).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    await host.result.handleSaveAs(); // a copy
    expect(saveDocument).toHaveBeenCalledTimes(1);
  });

  it("on the web, where a name is no file, is a save", async () => {
    api.has.mockReturnValue(false);
    const host = mount({ layers: [layer("one")] });
    api.pickSavePath.mockResolvedValueOnce(photo.image_path);
    await host.result.handleSaveAs();
    expect(api.isSameFile).not.toHaveBeenCalled();
    expect(saveDocument).toHaveBeenCalledTimes(1);
  });

  it("keeps the copy it reads while the editor closes", async () => {
    const host = mount({ layers: [layer("one")] });
    await host.result.handleOverwrite();
    let finish;
    saveDocument.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    const pressed = host.result.handleSaveAs();
    await settled();
    host.render({ item: null });
    await settled();
    expect(api.releaseOriginal).not.toHaveBeenCalled();
    finish({ assetId: "a" });
    await pressed;
    await settled();
    expect(api.releaseOriginal.mock.calls).toEqual([["1"]]);
  });

  it("over the photo itself is nothing once another photo is open", async () => {
    const host = mount({ layers: [layer("one")] });
    await host.result.handleOverwrite();
    host.render({ layers: [layer("two")] });
    let pick;
    api.pickSavePath.mockReturnValueOnce(new Promise((resolve) => { pick = resolve; }));
    const pressed = host.result.handleSaveAs();
    host.render({ item: { ...photo, asset_id: "b", image_path: "/photos/b.jpg" } });
    pick(photo.image_path);
    await pressed;
    expect(saveDocument).toHaveBeenCalledTimes(1);
  });
});

// What the edit is drawn with (a logo, a font, the EXIF) comes, or fails, before anything
// is written or told new (useLayoutEnv.settle).
describe("a save waits for what the edit is drawn with", () => {
  let waits; // what settle() was asked, and how each ends
  const settle = vi.fn(({ limit, isWanted }) => new Promise((resolve) => {
    waits.push({ limit, end: (done = true) => resolve(done && isWanted()) });
  }));
  const end = async (done) => {
    await settled();
    waits.shift().end(done);
    await settled();
  };
  beforeEach(() => {
    waits = [];
    settle.mockClear();
  });

  it("and writes the edit as it is once that has come, for ten seconds at most", async () => {
    const edit = { layers: [] };
    const host = mount({ edit, settle });
    const pressed = host.result.handleSaveAs();
    edit.layers = [layer("logo")]; // what came
    await end();
    await pressed;
    expect(waits).toEqual([]);
    expect(settle.mock.calls[0][0].limit).toBe(10_000);
    expect(savesOf().map(({ layers }) => layers)).toEqual([[layer("logo")]]);
  });

  it("before it tells whether the photo has anything new, and again once Overwrite is agreed to", async () => {
    const edit = { layers: [layer("one")] };
    const host = mount({ edit, layers: edit.layers, settle });
    let pressed = host.result.handleOverwrite();
    await end();
    edit.layers = [layer("two")]; // while it asks
    await end();
    await pressed;
    expect(savesOf().map(({ layers }) => layers)).toEqual([[layer("two")]]);
    // A logo on its way is no change: once it is there, there is nothing to write.
    edit.layers = [];
    pressed = host.result.handleOverwrite();
    edit.layers = [layer("two")];
    await end();
    await pressed;
    expect([saveDocument.mock.calls.length, confirm.mock.calls.length, waits]).toEqual([1, 1, []]);
  });

  it.each([["Save As", "handleSaveAs"], ["Overwrite", "handleOverwrite"]])("%s writes nothing, and says so, when it takes too long", async (_what, press) => {
    const host = mount({ layers: [layer("one")], settle });
    const pressed = host.result[press]();
    await end(false);
    await pressed;
    expect([saveDocument.mock.calls, confirm.mock.calls, api.holdOriginal.mock.calls]).toEqual([[], [], []]);
    expect(pushToast.mock.calls.map(([toast]) => toast.title)).toEqual(["overlay.saveNotReady"]);
    expect(host.result).toMatchObject({ saving: null, hasChanges: true });
  });

  it.each([["Save As", "handleSaveAs"], ["Overwrite", "handleOverwrite"]])("%s writes nothing, and says nothing, once another photo is open", async (_what, press) => {
    const host = mount({ layers: [layer("one")], settle });
    const pressed = host.result[press]();
    host.render({ item: { ...photo, asset_id: "b", image_path: "/photos/b.jpg" } });
    await end();
    await pressed;
    expect([saveDocument.mock.calls, confirm.mock.calls, pushToast.mock.calls]).toEqual([[], [], []]);
  });

  it("shows Overwrite saving while it waits, before it asks and after", async () => {
    const host = mount({ layers: [layer("one")], settle });
    const pressed = host.result.handleOverwrite();
    await settled();
    expect([host.result.saving, confirm.mock.calls.length]).toEqual(["overwrite", 0]);
    await end();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(host.result.saving).toBe("overwrite"); // the wait after the question
    await end();
    await pressed;
    expect([host.result.saving, saveDocument.mock.calls.length]).toEqual([null, 1]);
  });

  // Not once what it waits for comes, which may be long after.
  it.each([["Save As", "handleSaveAs"], ["Overwrite", "handleOverwrite"]])("%s on one photo lets go once another is open: a save there is made", async (_what, press) => {
    const host = mount({ layers: [layer("one")], settle });
    const first = host.result[press]();
    await settled();
    host.render({ item: { ...photo, asset_id: "b", image_path: "/photos/b.jpg" }, layers: [layer("b")] });
    await new Promise((resolve) => { setTimeout(resolve, 150); });
    await first;
    expect(host.result.saving).toBe(null);
    const second = host.result[press]();
    await settled();
    expect(waits).toHaveLength(2);
    for (const wait of waits.splice(1)) wait.end();
    await settled();
    // Overwrite asks, and waits again once agreed to.
    for (const wait of waits.splice(1)) wait.end();
    await second;
    expect(savesOf().map(({ savePath }) => savePath)).toEqual([press === "handleSaveAs" ? "/out/copy.jpg" : "/photos/b.jpg"]);
    waits.shift().end();
  });

  it("writes what there is where something failed to come: settled is settled", async () => {
    const host = mount({ layers: [layer("without its logo")], settle: async () => true });
    await host.result.handleOverwrite();
    expect(savesOf().map(({ layers }) => layers)).toEqual([[layer("without its logo")]]);
  });
});

// An output edited again from its original (RC1): each is asked for what is its own.
describe("a save of an output that is edited from another file", () => {
  const RAW = { asset_id: "s", asset_type: "raw", image_path: "/raws/s.cr3", preview_path: "/previews/s.webp" };
  const edited = (patch = {}) => mount({ source: RAW, sourcePath: "/renders/s.jpg", layers: [layer("one")], ...patch });

  it("is a version of the source, read as the source, and a copy is named by the output", async () => {
    await edited().result.handleSaveAs();
    expect(api.pickSavePath.mock.calls[0][0].defaultPath).toBe(`/photos/a${files}_edited.jpg`);
    expect(saveOf(0)).toMatchObject({
      savePath: "/out/copy.jpg", pixelPath: "/renders/s.jpg", version: null, originPath: "/raws/s.cr3", metadataPath: "/raws/s.cr3",
    });
    // Of a photo read from its own file, the version is that file's.
    await edited({ source: { ...photo, asset_id: "s", image_path: "/photos/s.jpg" }, sourcePath: null }).result.handleSaveAs();
    expect(saveOf(1)).toMatchObject({ pixelPath: "/photos/s.jpg", version: "as loaded", originPath: "/photos/s.jpg", metadataPath: undefined });
    // Of a RAW whose file nothing says, there is only its picture to go by.
    await edited({ source: { ...RAW, image_path: null } }).result.handleSaveAs();
    expect(saveOf(2)).toMatchObject({ pixelPath: "/renders/s.jpg", version: "as loaded", originPath: "/renders/s.jpg", metadataPath: undefined });
  });

  it("goes beside the output with a preset that saves next to the photo", async () => {
    await edited({ preset: { format: "jpeg", quality: 90, destination: "source", subfolder: "" } }).result.handleSaveAs();
    expect(saveOf(0)).toMatchObject({ savePath: `/photos/a${files}_edited.jpg`, originPath: "/raws/s.cr3" });
  });

  it("goes over the output where that is of a format to, whatever the source is", () => {
    expect(edited().result.canOverwrite).toBe(true);
    expect(edited({ item: { ...photo, image_path: "/photos/a.tif" }, source: photo }).result.canOverwrite).toBe(false);
  });

  it("asks about the output, writes it as it was opened, and has it loaded anew", async () => {
    const host = edited();
    await host.result.handleOverwrite();
    expect(confirm.mock.calls[0][0].title).toBe(`overlay.overwriteConfirmTitle a${files}.jpg`);
    expect(api.holdOriginal.mock.calls).toEqual([[photo.image_path, "as opened"]]);
    expect(saveOf(0)).toMatchObject({ savePath: photo.image_path, originPath: "/raws/s.cr3" });
    expect([photo.image_path, photo.preview_path, RAW.image_path, RAW.preview_path].map(timesReplaced)).toEqual([1, 1, 0, 0]);
    expect(onSaveComplete.mock.calls).toEqual([[photo.image_path, null]]);
  });

  it("is an overwrite where the output is picked, under any name of it", async () => {
    const host = edited();
    api.pickSavePath.mockResolvedValueOnce("/PHOTOS/A.JPG");
    api.isSameFile.mockResolvedValueOnce(true);
    await host.result.handleSaveAs();
    expect(api.isSameFile).toHaveBeenCalledWith("/PHOTOS/A.JPG", photo.image_path);
    expect(saveOf(0)).toMatchObject({ savePath: photo.image_path, overwrite: { id: "1" } });
  });
});

// A file that was saved, with the edit it was saved with on the photo it is of (RC1).
describe("a save of an edit that is opened again", () => {
  const S = "/photos/s.jpg";
  const AGAIN = { version: OF_ITS_FILE, quality: 0.9, overwriteReason: null };
  // As it is open, once it is known that the file holds `layers`.
  function reopen({ holds = [layer("one")], ...patch } = {}, strict = false) {
    const host = mount({ source: { ...photo, asset_id: "s", image_path: S }, layers: [layer("one")], again: AGAIN, ...patch }, strict);
    host.result.original.holds(host.result.original.stay, holds && outputOf({ layers: holds }));
    return host;
  }
  const said = () => pushToast.mock.calls.map(([toast]) => [toast.title, toast.message]);

  it("has something to overwrite with once the picture is another, and not before it is known", async () => {
    const host = mount({ source: { ...photo, image_path: S }, layers: [layer("two")], again: AGAIN });
    expect(host.result.hasChanges).toBe(false);
    await host.result.handleOverwrite();
    expect(confirm).not.toHaveBeenCalled();
    host.result.original.holds(host.result.original.stay, outputOf({ layers: [layer("one")] }));
    expect(host.render({}).hasChanges).toBe(true);
    expect(host.render({ layers: [layer("one")] }).hasChanges).toBe(false);
    // What the file has is another picture than the edit makes by now: a LUT's file replaced.
    expect(reopen({ holds: null }).result.hasChanges).toBe(true);
  });

  it.each([["", false], [" in StrictMode", true]])("writes over the file what Save As writes in a new one%s", async (_, strict) => {
    const host = reopen({ layers: [layer("two")] }, strict);
    await host.result.executeSaveRef.current("/out/copy.jpg", { quality: 0.9 });
    await host.result.handleOverwrite();
    const [[doc, env, copy], [overDoc, overEnv, over]] = saveDocument.mock.calls;
    expect([overDoc, overEnv]).toEqual([doc, env]);
    expect(env.sources[SID]).toMatchObject({ pixelPath: S, version: "as loaded" });
    expect(over).toEqual({ ...copy, savePath: photo.image_path, overwrite: { id: "1", from: { version: OF_ITS_FILE } } });
    expect(copy).toMatchObject({ originPath: S, quality: 0.9, recipe: { sources: { [SID]: { assetId: "s", path: S } } } });
    expect(api.holdOriginal).toHaveBeenCalledWith(photo.image_path, "as opened");
    expect(host.result.hasChanges).toBe(false);
  });

  it("of a RAW has its EXIF, over the file too", async () => {
    const host = reopen({ source: { asset_id: "s", asset_type: "raw", image_path: "/raws/s.cr3" }, sourcePath: "/renders/s.jpg", layers: [layer("two")] });
    await host.result.handleOverwrite();
    expect(saveOf(0)).toMatchObject({ savePath: photo.image_path, pixelPath: "/renders/s.jpg", version: null, metadataPath: "/raws/s.cr3" });
  });

  it("with everything undone is an edit like another: the file is never put back", async () => {
    const host = reopen({ layers: [] });
    await host.result.handleOverwrite();
    expect(saveOf(0).overwrite).toEqual({ id: "1", from: { version: OF_ITS_FILE } });
  });

  // Its recipe was looked up by the photo as it is on the disk: a picture of another version of
  // it is another photo, and the file would be written with that one.
  it("does not go over the file with another picture of the photo than its recipe is held to", async () => {
    for (const version of ["of the file before", null]) {
      const host = reopen({ layers: [layer("two")], version });
      await host.result.handleOverwrite();
      expect(host.result.hasChanges).toBe(true);
    }
    expect(said()).toEqual([1, 2].map(() => ["overlay.saveFailed", "overlay.overwriteRefused.changed"]));
    expect([saveDocument.mock.calls, api.holdOriginal.mock.calls]).toEqual([[], []]);
  });

  it("asks once, in its own words", async () => {
    const host = reopen({ layers: [layer("two")] });
    await host.result.handleOverwrite();
    expect(confirm.mock.calls.map(([asked]) => asked.message)).toEqual(["overlay.reeditConfirmMessage"]);
    host.render({ layers: [layer("three")] });
    await host.result.handleOverwrite();
    expect([saveDocument.mock.calls.length, confirm.mock.calls.length]).toEqual([2, 1]);
  });

  it("goes over a file saved smaller than its photo, and says when it is drawn smaller yet", async () => {
    saveDocument.mockResolvedValueOnce({ assetId: "a", smaller: { w: 1224, h: 816 } });
    const host = reopen({ layers: [layer("two")], exportNative: false });
    expect(host.result).toMatchObject({ canOverwrite: true, overwriteReason: null });
    await host.result.handleOverwrite();
    expect(said()).toEqual([["overlay.savedSmaller 1224 × 816", "overlay.savedSmallerMsg"]]);
  });

  it("does not go over it for the reason its opening gives, and picked, it says to take another name", async () => {
    const host = reopen({ layers: [layer("two")], again: { ...AGAIN, overwriteReason: "sourceChanged" } });
    expect(host.result).toMatchObject({ canOverwrite: false, overwriteReason: "sourceChanged" });
    api.pickSavePath.mockResolvedValueOnce(photo.image_path);
    await host.result.handleSave(); // the Save key is Save As
    expect(said()).toEqual([["overlay.saveFailed", "overlay.pickedOutput"]]);
    expect(saveDocument).not.toHaveBeenCalled();
  });

  it("never goes over the photo it is made of, under any name of it", async () => {
    const host = reopen();
    api.pickSavePath.mockResolvedValueOnce(S);
    await host.result.handleSaveAs();
    api.pickSavePath.mockResolvedValueOnce("/PHOTOS/S.JPG");
    api.isSameFile.mockImplementation(async (picked, file) => picked === "/PHOTOS/S.JPG" && file === S);
    await host.result.handleSaveAs();
    expect(said()).toEqual([["overlay.saveFailed", "overlay.pickedOriginal"], ["overlay.saveFailed", "overlay.pickedOriginal"]]);
    expect([saveDocument.mock.calls, confirm.mock.calls]).toEqual([[], []]);
  });

  it("offers a name no file has, by what it is told a copy is named after", async () => {
    api.exportSetTargets.mockImplementation(async ({ dir, names, keepBoth }) => (
      { existing: names, paths: names.map((name) => `${dir}${keepBoth ? name.replace(".", " 2.") : name}`) }
    ));
    await reopen().result.handleSaveAs();
    await reopen({ copyOf: "/photos/s.png" }).result.handleSaveAs(); // a panel's: by the photo
    expect(api.pickSavePath.mock.calls.map(([asked]) => asked.defaultPath)).toEqual([`/photos/a${files}_edited 2.jpg`, "/photos/s_edited 2.png"]);
  });

  it("is kept back for as long as something of it is missing, which is said and saves nothing", async () => {
    let why = "the LUT is missing";
    const host = reopen({ layers: [layer("two")], keptBack: () => why });
    for (const press of ["handleSaveAs", "handleOverwrite"]) await host.result[press]();
    expect(await host.result.ready()).toBe(false); // the split tool's
    expect(said()).toEqual([1, 2, 3].map(() => ["overlay.saveFailed", "the LUT is missing"]));
    // One card of it, however often, which is the opening's too (useReopenedEdit).
    expect(pushToast.mock.calls.map(([{ key }]) => key)).toEqual([1, 2, 3].map(() => OPENING_TOASTS.keptBack));
    expect([saveDocument.mock.calls, confirm.mock.calls, api.pickSavePath.mock.calls]).toEqual([[], [], []]);
    why = null;
    await host.result.handleOverwrite();
    expect(saveDocument).toHaveBeenCalledTimes(1);
  });

  it("is kept back too by what turns out as it waits", async () => {
    let why = null;
    const host = reopen({ keptBack: () => why, settle: async () => { why = "no depth"; return true; } });
    await host.result.executeSaveRef.current("/out/copy.jpg");
    expect([said(), saveDocument.mock.calls]).toEqual([[["overlay.saveFailed", "no depth"]], []]);
  });
});

// The split tool's export (useSplitExport) waits and writes through the same two.
describe("the split tool's", () => {
  const SLICES = { savePaths: ["/out/a_01.jpg", "/out/a_02.jpg"], onProgress: () => {} };

  it("slices are written as Save As writes the edit: the same pixels, version and EXIF", async () => {
    const raw = mount({ item: { ...photo, asset_type: "raw", image_path: "/photos/a.cr3" }, layers: [layer("one")], sourcePath: "/renders/a.jpg" });
    await raw.result.handleSaveAs();
    const save = { doc: { layers: [layer("one")] }, env: { layout: "laid out" }, photo: { sid: SID, picture: "picture", pixelPath: "/renders/a.jpg" } };
    await raw.result.writeSlices(save, SLICES);
    const [asSaved, sliced] = [saveOf(0), saveOf(1)];
    expect(sliced).toEqual({ ...asSaved, savePath: null });
    expect(saveDocument.mock.calls[1][2].slices).toBe(SLICES);
    const host = mount({ layers: [layer("one")] });
    await host.result.handleSaveAs();
    await host.result.writeSlices({ ...save, photo: { ...save.photo, pixelPath: photo.image_path } }, SLICES);
    expect(saveOf(3)).toEqual({ ...saveOf(2), savePath: null });
    expect(saveOf(3)).toMatchObject({ pixelPath: photo.image_path, version: "as loaded", metadataPath: undefined });
  });

  describe("wait", () => {
    let waits;
    const settle = vi.fn(({ isWanted }) => new Promise((resolve) => {
      waits.push((done = true) => resolve(done && isWanted()));
    }));
    beforeEach(() => {
      waits = [];
    });

    it("says what its caller says where it takes too long", async () => {
      const host = mount({ settle });
      const waiting = host.result.ready(undefined, "split.notReady");
      await settled();
      waits.shift()(false);
      expect(await waiting).toBe(false);
      expect(pushToast.mock.calls.map(([toast]) => toast.title)).toEqual(["split.notReady"]);
    });

    it("is true once it has come, and false, unsaid, once that photo is not open", async () => {
      const host = mount({ settle });
      const waiting = host.result.ready();
      await settled();
      waits.shift()();
      expect(await waiting).toBe(true);
      const on = host.result.original.stay;
      const left = host.result.ready(on, "split.notReady");
      host.render({ item: { ...photo, asset_id: "b", image_path: "/photos/b.jpg" } });
      await settled();
      waits.shift()();
      expect(await left).toBe(false);
      expect(pushToast).not.toHaveBeenCalled();
    });
  });
});
