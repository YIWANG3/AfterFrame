import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  platform: "darwin", has: vi.fn(), pickSavePath: vi.fn(), getAssetDetailById: vi.fn(),
  holdOriginal: vi.fn(), releaseOriginal: vi.fn(), isSameFile: vi.fn(), prepareExportDirectory: vi.fn(), exportSetTargets: vi.fn(),
  fileVersion: vi.fn(), getAssetDetail: vi.fn(async (file) => ({ asset_id: file })), listEditOutputs: vi.fn(async () => []),
}));
const { saveDocument } = vi.hoisted(() => ({ saveDocument: vi.fn() }));
const { confirm } = vi.hoisted(() => ({ confirm: vi.fn() }));
vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/effectHost")).hooks }));
vi.mock("../../../api", () => ({ default: api }));
vi.mock("../render/saveDocument", () => ({ saveDocument }));
vi.mock("../../confirm", () => ({ confirm }));

import { effectHost } from "../../../testing/effectHost";
import { GraphicsLost } from "../../../graphicsLoss";
import { timesReplaced } from "../../../utils/replacedFiles";
import { boardOf, patchBoard, photoOf, setNodeFields } from "../doc/commands";
import { PHOTO_ID } from "../../../../shared/editRecipe.mjs";
import { flattenedPart } from "../doc/flattened";
import { deleteNodes } from "../doc/layerCommands";
import { newText } from "../doc/newNodes";
import { sourceIdOf } from "../doc/photoSources";
import { initialSlices } from "../doc/slices";
import { margins, opened, put } from "../doc/testing/edit";
import { EXIF, envOf, stubbedDocument } from "../doc/testing/todaysFrame";
import { OverwriteRefused } from "../overwriteRefused";
import { LogoNotDrawn } from "../render/frameLogos";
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
  api.fileVersion.mockReset().mockImplementation(async (file) => `${file} now`);
  saveDocument.mockReset().mockImplementation(async (_doc, _env, { slices }) => (
    slices ? { files: slices.savePaths.map((path) => ({ path, assetId: "a" })) } : { assetId: "a" }));
  confirm.mockReset().mockResolvedValue(true);
});

// The version of the photo's own file its picture is of.
const OF_ITS_FILE = "as loaded";

// The editor around the hook: what is edited are its layers, `edit.layers` those
// that nothing has rendered yet. The document a save is given stands for them, and so
// does what goes into the file of it. `source`: the photo that is edited, where `item` is
// an output made of it. `edit.sid`: which picture of the photo it is drawn from, and where
// that is one that was made of it, `edit.made`, what the editor has of that; `edit.versions`,
// how those were made.
function mount(patch = {}, strict = false) {
  return effectHost(({ item, source = item, layers, edit = { layers }, ready, sourcePath, settle, exportNative, preset, copyOf, again, keptBack, version = OF_ITS_FILE, pictures }) => {
    const original = useHeldOriginal(item?.asset_id ?? null, { reopens: !!again });
    const { originPath, outputPath, pixelPath } = filesOf({
      output: item, source, sourcePath: sourcePath || source?.image_path || null, copyPath: original.copyPath,
    });
    const sidNow = () => edit.sid ?? (edit.doc ? sourceIdOf(edit.doc) : SID);
    const renditionOf = (sid) => (sid === SID ? null : sid); // savedOutput's
    const buildSave = () => ({
      doc: edit.doc ?? {
        layers: edit.layers, sources: edit.sources ?? { s1: { path: originPath } },
        artboards: [{ children: [{ id: PHOTO_ID, sourceVersions: edit.versions ?? [] }] }],
      },
      env: { layout: "laid out" },
      photo: { sid: sidNow(), picture: "picture", pixelPath, rendition: "raw-hd", version, ...(sidNow() !== SID && edit.made) },
    });
    return {
      original,
      buildSave,
      ...useEditorSave({
        output: item, outputPath, outputVersion: source === item ? "as loaded" : "as opened",
        source, originPath,
        original, onSaveComplete, pushToast, joinFolder,
        shownEdit: { leaves: layers, rendition: renditionOf(sidNow()) }, shownSid: sidNow(),
        buildSave,
        savedEdit: () => ({ leaves: edit.layers, rendition: renditionOf(sidNow()) }),
        canSave: () => ready,
        t: (key, values) => (values?.name ? `${key} ${values.name}` : values?.w ? `${key} ${values.w} × ${values.h}` : key),
        settle,
        exportNative,
        preset,
        copyOf,
        again,
        keptBack,
        pathOf: (sid, doc) => doc.sources[sid].path, using: () => {}, knownSources: () => ({}), sourceFiles: () => [],
        ...pictures,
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
    layers: doc.layers, layout: env.layout, ...Object.values(env.sources)[0], savePath: target.savePath, originPath: target.originPath,
    metadataPath: target.metadataPath, register: target.register, overwrite: target.overwrite, tooLargeLabel: target.tooLargeLabel,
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
      overwrite: { id: "1", restore: false }, tooLargeLabel: "overlay.overwriteTooLarge",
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

  // What becomes of one with a logo that is lost is not changed by what Save As says of it.
  it("with a logo that could not be read is written, and with one that could not be drawn it is not", async () => {
    let failed = new Error("unread");
    const settle = async ({ isLet = () => true }) => isLet(failed);
    const host = mount({ layers: [layer("one")], settle });
    await host.result.handleOverwrite();
    expect(saveDocument).toHaveBeenCalledTimes(1);
    expect(onSaveComplete.mock.calls).toEqual([[photo.image_path, null]]);
    failed = new LogoNotDrawn("undrawn");
    host.render({ layers: [layer("two")] });
    await host.result.handleOverwrite();
    expect(saveDocument).toHaveBeenCalledTimes(1);
    expect(pushToast.mock.calls.map(([{ title }]) => title)).toEqual(["overlay.saveNotReady"]);
    // A new file is, all the same.
    await host.result.handleSaveAs();
    expect(saveDocument).toHaveBeenCalledTimes(2);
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
    await host.result.writeSlices(host.result.takeEdit(), { savePaths: ["/out/1.jpg"] });
    const recipe = {
      sources: { [SID]: { assetId: "raw", path: "/photos/a.cr3", rendition: "raw-hd", version: OF_ITS_FILE, pixelPath: "/renders/a.jpg" } },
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
    await settled();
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
  const AGAIN = { versions: { [SID]: OF_ITS_FILE }, quality: 0.9, overwriteReason: null };
  // As it is open, once it is known that the file holds `layers`.
  function reopen({ holds = [layer("one")], ...patch } = {}, strict = false) {
    const host = mount({ source: { ...photo, asset_id: "s", image_path: S }, layers: [layer("one")], again: AGAIN, ...patch }, strict);
    host.result.original.holds(host.result.original.stay, holds && outputOf({ leaves: holds }));
    return host;
  }
  const said = () => pushToast.mock.calls.map(([toast]) => [toast.title, toast.message]);

  it("has something to overwrite with once the picture is another, and not before it is known", async () => {
    const host = mount({ source: { ...photo, image_path: S }, layers: [layer("two")], again: AGAIN });
    expect(host.result.hasChanges).toBe(false);
    await host.result.handleOverwrite();
    expect(confirm).not.toHaveBeenCalled();
    host.result.original.holds(host.result.original.stay, outputOf({ leaves: [layer("one")] }));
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

// The photo drawn from a picture that was made of it: a repaint, or a new version it is
// edited on. The original's bytes are safe from it, whatever is pressed and comes when.
describe("a save of an edit on a repaint", () => {
  const REPAINT = "/photos/repaint.png";
  const SAVED = "/photos/saved.jpg";
  const said = () => pushToast.mock.calls.map(([toast]) => [toast.title, toast.message]);
  let edit;
  let pictures;
  beforeEach(() => {
    edit = {
      layers: [layer("one")], sid: "s2", sources: { s1: { path: photo.image_path }, s2: { path: REPAINT } },
      made: { picture: "the repaint", pixelPath: REPAINT, rendition: "original", version: "of the repaint" },
    };
    pictures = {
      using: vi.fn(),
      knownSources: () => ({ s1: { version: "of the photo", rendition: "original", w: 9, h: 6 }, s2: { version: "of the repaint", rendition: "original", w: 9, h: 6 } }),
      sourceFiles: () => Object.values(edit.sources).map(({ path }) => path),
    };
  });
  const open = (patch = {}) => mount({ edit, layers: edit.layers, pictures, ...patch });
  // As it is known what the opened file holds: another edit.
  function reopen(patch = {}) {
    const again = { versions: { s1: OF_ITS_FILE, s2: "of the repaint" }, quality: 90, overwriteReason: null, ...patch.again };
    const host = open({ item: { ...photo, image_path: SAVED }, source: photo, ...patch, again });
    host.result.original.holds(host.result.original.stay, null);
    return host;
  }

  it("is not one to go over the photo: Overwrite says why, and the Save key is Save As", async () => {
    const host = open();
    expect(host.result).toMatchObject({ canOverwrite: false, overwriteReason: "version", hasChanges: true });
    await host.result.handleOverwrite();
    expect(saveDocument).not.toHaveBeenCalled();
    api.pickSavePath.mockResolvedValueOnce(photo.image_path); // by its name
    await host.result.handleSave();
    api.pickSavePath.mockResolvedValueOnce("/PHOTOS/A.JPG"); // and by another
    api.isSameFile.mockImplementationOnce(async (_picked, file) => file === photo.image_path);
    await host.result.handleSave();
    expect(said()).toEqual([1, 2].map(() => ["overlay.saveFailed", "overlay.overwriteRefused.version"]));
    expect([saveDocument.mock.calls, api.holdOriginal.mock.calls, confirm.mock.calls]).toEqual([[], [], []]);
    edit.sid = "s1";
    expect(host.render({}).canOverwrite).toBe(true);
  });

  it("is a new file of the repaint's pixels, with the photo's EXIF, and a version of the photo", async () => {
    await open().result.handleSaveAs();
    expect(saveOf(0)).toMatchObject({
      picture: "the repaint", pixelPath: REPAINT, version: "of the repaint", metadataPath: photo.image_path, originPath: photo.image_path, savePath: "/out/copy.jpg",
    });
    expect(pushToast).not.toHaveBeenCalled();
  });

  // Overwrite asks, a dialog is open, what the edit is drawn with is waited for: a repaint may
  // be back at any of these, and the photo be drawn from it by the time that is over.
  it.each(["the first wait", "the question", "the wait after it", "the copy"])("that came in %s is not written over the photo", async (when) => {
    edit.sid = "s1";
    const arrives = () => { edit.sid = "s2"; };
    let waits = 0;
    const settle = async () => {
      waits += 1;
      if (when === (waits === 1 ? "the first wait" : "the wait after it")) arrives();
      return true;
    };
    confirm.mockImplementationOnce(async () => {
      if (when === "the question") arrives();
      return true;
    });
    api.holdOriginal.mockImplementationOnce(async () => {
      if (when === "the copy") arrives();
      return { id: "1", path: "/held/1/a.jpg" };
    });
    const host = open({ settle });
    await host.result.handleOverwrite();
    // Once the copy is being made the edit was taken already, of the photo's own pixels.
    if (when === "the copy") expect(saveOf(0)).toMatchObject({ picture: "picture", pixelPath: "/held/1/a.jpg", overwrite: { id: "1" } });
    else expect([said(), saveDocument.mock.calls]).toEqual([[["overlay.saveFailed", "overlay.overwriteRefused.version"]], []]);
  });

  it("that came while a name was picked is not written over the photo", async () => {
    edit.sid = "s1";
    api.pickSavePath.mockImplementationOnce(async () => {
      edit.sid = "s2";
      return photo.image_path;
    });
    await open().result.handleSaveAs();
    expect([said(), saveDocument.mock.calls]).toEqual([[["overlay.saveFailed", "overlay.overwriteRefused.version"]], []]);
  });

  it("waits: a save is going on from the press to its end, with its question and its dialog", async () => {
    edit.sid = "s1";
    const busy = [];
    const look = (what) => { busy.push([what, host.result.isBusy()]); };
    const settle = async () => { look("waits"); return true; };
    confirm.mockImplementation(async () => { look("asks"); return true; });
    api.pickSavePath.mockImplementation(async () => { look("picks"); return "/out/copy.jpg"; });
    saveDocument.mockImplementation(async () => { look("writes"); return { assetId: "a" }; });
    const host = open({ settle });
    look("before");
    await host.result.handleOverwrite();
    look("between");
    await host.result.handleSaveAs();
    await host.result.executeSaveRef.current("/out/copy.jpg"); // the e2e backdoor's
    look("after");
    expect(busy).toEqual([
      ["before", false], ["waits", true], ["asks", true], ["waits", true], ["writes", true], ["between", false],
      ["picks", true], ["waits", true], ["writes", true], ["waits", true], ["writes", true], ["after", false],
    ]);
  });

  it("goes over no file the photo is or was drawn from, under any name of it", async () => {
    edit.sid = "s1"; // undone: the repaint is a step away
    const host = open();
    api.pickSavePath.mockResolvedValueOnce(REPAINT);
    await host.result.handleSaveAs();
    api.pickSavePath.mockResolvedValueOnce("/photos/link.png");
    api.isSameFile.mockImplementation(async (picked, file) => picked === "/photos/link.png" && file === REPAINT);
    await host.result.handleSaveAs();
    const opened = reopen();
    api.pickSavePath.mockResolvedValueOnce(REPAINT);
    await opened.result.handleSaveAs();
    api.pickSavePath.mockResolvedValueOnce(photo.image_path);
    await opened.result.handleSaveAs();
    expect(said()).toEqual([1, 2, 3].map(() => ["overlay.saveFailed", "overlay.pickedVersion"]).concat([["overlay.saveFailed", "overlay.pickedOriginal"]]));
    expect(saveDocument).not.toHaveBeenCalled();
    expect(await Promise.all([REPAINT, photo.image_path, "/out/b.jpg"].map((file) => opened.result.whyNotTo(file, [REPAINT])))).toEqual(["overlay.pickedVersion", "overlay.pickedOriginal", null]);
  });

  it("offers the name of the photo's copy as ever, there or not, and no file saved edits are on", async () => {
    api.exportSetTargets.mockImplementation(async ({ dir, names, keepBoth }) => (
      { existing: names, paths: names.map((name) => `${dir}${keepBoth ? name.replace(".", " 2.") : name}`) }
    ));
    await open().result.handleSaveAs();
    api.listEditOutputs.mockResolvedValueOnce([{ asset_id: "of another day" }]);
    await open().result.handleSaveAs();
    expect(api.pickSavePath.mock.calls.map(([asked]) => asked.defaultPath)).toEqual([`/photos/a${files}_edited.jpg`, `/photos/a${files}_edited 2.jpg`]);
  });

  // Saved on the fifth picture of the photo, the first let go of long ago.
  it("says in the recipe of every picture which version of its file it was read from", async () => {
    const of = (version, more) => ({ version, rendition: "original", w: 9, h: 6, ...more });
    const known = { s1: of("the RAW's", { rendition: "raw-hd" }), s2: of("2"), s3: of("3"), s4: of(null), s5: of("before it was read again"), s6: of("6") };
    const sids = Object.keys(known).slice(0, 5); // s6 was undone, and is none of this edit's
    edit.sources = Object.fromEntries(sids.map((sid) => [sid, { path: `/photos/${sid}.png` }]));
    edit.sid = "s5";
    edit.made = { picture: "s5", pixelPath: "/photos/s5.png", rendition: "original", version: "5" };
    pictures.knownSources = () => known;
    // The library has one of them elsewhere by now, and the RAW's pixels are of a render of it.
    pictures.pathOf = (sid) => ({ s1: "/renders/a.jpg", s3: "/moved/s3.png" })[sid] ?? `/photos/${sid}.png`;
    await open().result.handleSaveAs();
    const madeOf = (path, version) => ({ path, pixelPath: path, version });
    // toStrictEqual: a key with nothing in it would be put over what the document has.
    expect(saveDocument.mock.calls[0][2].recipe.sources).toStrictEqual({
      s1: { assetId: "a", path: photo.image_path, rendition: "raw-hd", version: "the RAW's", pixelPath: "/renders/a.jpg" },
      s2: madeOf("/photos/s2.png", "2"), s3: madeOf("/moved/s3.png", "3"), s5: madeOf("/photos/s5.png", "5"), // of s4 nobody knows
    });
  });

  it.each([["s2", REPAINT], ["s1", null]])("keeps the picture it is on, %s, in memory until the file is written", async (sid, file) => {
    let finish;
    saveDocument.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    edit.sid = sid;
    const pressed = open().result.handleSaveAs();
    await settled();
    const [[path, work]] = pictures.using.mock.calls;
    let isOver = false;
    void work.then(() => { isOver = true; });
    await settled();
    expect([path, isOver]).toEqual([file ?? photo.image_path, false]);
    finish({ assetId: "b" });
    await pressed;
    expect(isOver).toBe(true);
  });

  it("keeps it from when it is agreed to go over the file: the copy of that is made first", async () => {
    let copied;
    api.holdOriginal.mockReturnValueOnce(new Promise((resolve) => { copied = resolve; }));
    const pressed = reopen().result.handleOverwrite();
    await settled();
    expect([pictures.using.mock.calls.map(([path]) => path), saveDocument.mock.calls]).toEqual([[REPAINT], []]);
    copied({ id: "1", path: "/held/1/a.jpg" });
    await pressed;
    expect(saveDocument).toHaveBeenCalledTimes(1);
  });

  it("writes nothing while the picture is not there: a step back to one that is read again", async () => {
    Object.assign(edit.made, { picture: null, version: null });
    await open().result.handleSaveAs();
    await reopen().result.handleOverwrite();
    await expect(open().result.writeSlices(open().result.takeEdit(), {})).rejects.toThrow("overlay.saveNotReady");
    expect(said()).toEqual([1, 2].map(() => ["overlay.saveFailed", "overlay.saveNotReady"]));
    expect(saveDocument).not.toHaveBeenCalled();
  });

  describe("that was opened again", () => {
    it("goes over the file that was saved, each of its files held to its own version", async () => {
      const host = reopen();
      expect(host.result).toMatchObject({ canOverwrite: true, overwriteReason: null });
      await host.result.handleOverwrite();
      expect(saveOf(0)).toMatchObject({ picture: "the repaint", pixelPath: REPAINT, savePath: SAVED, originPath: photo.image_path, metadataPath: photo.image_path });
      expect(saveOf(0).overwrite).toEqual({ id: "1", from: { version: "of the repaint", metadataVersion: `${photo.image_path} now` } });
      expect(saveDocument.mock.calls[0][2]).toMatchObject({ quality: 90, recipe: { sources: { s1: { version: "of the photo" }, s2: { version: "of the repaint" } } } });
    });

    it("does not with another picture than the recipe is held to, and does with one that was made since", async () => {
      const versions = { s1: OF_ITS_FILE, s2: "of the repaint before" };
      await reopen({ again: { versions } }).result.handleOverwrite();
      expect([said(), saveDocument.mock.calls]).toEqual([[["overlay.saveFailed", "overlay.overwriteRefused.changed"]], []]);
      await reopen({ again: { versions: { s1: OF_ITS_FILE } } }).result.handleOverwrite();
      expect(saveOf(0).overwrite.from.version).toBe("of the repaint");
    });

    it("of a RAW holds the RAW to its version, and asks of its render only that it is there", async () => {
      edit.sid = "s1";
      const raw = { ...photo, asset_type: "raw", image_path: "/photos/a.cr3" };
      await reopen({ source: raw, sourcePath: "/renders/a.jpg" }).result.handleOverwrite();
      expect(saveOf(0)).toMatchObject({ pixelPath: "/renders/a.jpg", metadataPath: "/photos/a.cr3" });
      expect(saveOf(0).overwrite.from).toEqual({ version: null, metadataVersion: OF_ITS_FILE });
    });

    // A repaint that a save went over by its name is in the photo's history yet.
    it("does not go over the file it is read from itself", async () => {
      pictures.sourceFiles = () => [REPAINT, SAVED];
      const host = reopen();
      await host.result.handleOverwrite();
      api.pickSavePath.mockResolvedValueOnce(SAVED);
      await host.result.handleSaveAs();
      expect([said(), saveDocument.mock.calls]).toEqual([[1, 2].map(() => ["overlay.saveFailed", "overlay.pickedVersion"]), []]);
    });

    // Nothing of the edit is written then, whatever is answered.
    it("says nothing of the files of another photo that was opened while it asked", async () => {
      let files; // the history's, which goes on with the next photo
      pictures.sourceFiles = () => files;
      const answered = (host, answer) => async () => {
        files = [SAVED];
        host.render({ item: { ...photo, asset_id: "b" } });
        return answer;
      };
      files = [REPAINT];
      const reopened = reopen();
      confirm.mockImplementationOnce(answered(reopened, true));
      await reopened.result.handleOverwrite();
      files = [REPAINT];
      const host = open();
      api.pickSavePath.mockImplementationOnce(answered(host, SAVED));
      await host.result.handleSaveAs();
      expect([confirm.mock.calls.length, api.pickSavePath.mock.calls.length]).toEqual([1, 1]);
      expect([said(), saveDocument.mock.calls]).toEqual([[], []]);
    });

    it("is refused for what came of it while it asked", async () => {
      const host = reopen();
      confirm.mockImplementationOnce(async () => {
        host.render({ again: { versions: {}, quality: 90, overwriteReason: "sourceChanged" } });
        return true;
      });
      await host.result.handleOverwrite();
      expect([said(), saveDocument.mock.calls]).toEqual([[["overlay.saveFailed", "overlay.overwriteRefused.sourceChanged"]], []]);
    });
  });

  describe("whose photo's file is gone", () => {
    const LOST = ["overlay.savedWithoutCameraData", "overlay.savedWithoutCameraDataMsg"];
    const without = (...gone) => api.fileVersion.mockImplementation(async (file) => (gone.includes(file) ? null : `${file} now`));

    it("has the camera's data of the file that was saved, over that file by its copy", async () => {
      without(photo.image_path);
      const host = reopen();
      await host.result.handleSaveAs();
      expect(saveOf(0)).toMatchObject({ metadataPath: SAVED, originPath: photo.image_path });
      await host.result.handleOverwrite();
      expect(saveOf(1)).toMatchObject({ metadataPath: "/held/1/a.jpg", overwrite: { from: { metadataVersion: "/held/1/a.jpg now" } } });
      expect(pushToast).not.toHaveBeenCalled();
    });

    it("has those of its own file where that is a new version, which was saved with them", async () => {
      without(photo.image_path, SAVED);
      edit.versions = [{ source: { kind: "source", sid: "s2" }, via: "flatten" }];
      await reopen().result.handleSaveAs();
      await reopen().result.handleOverwrite();
      expect(savesOf().map(({ metadataPath }) => metadataPath)).toEqual([REPAINT, "/held/1/a.jpg"]);
      expect(pushToast).not.toHaveBeenCalled();
    });

    it("is saved without where there is none, and says so", async () => {
      without(photo.image_path, SAVED);
      await reopen().result.handleSaveAs();
      await open().result.handleSaveAs();
      expect(savesOf().map(({ metadataPath, pixelPath }) => [metadataPath, pixelPath])).toEqual([[undefined, REPAINT], [undefined, REPAINT]]);
      expect(said()).toEqual([LOST, LOST]);
      saveDocument.mockRejectedValueOnce(new Error("no room"));
      await open().result.handleSaveAs(); // not of what was not saved
      expect(said().slice(2)).toEqual([["overlay.saveFailed", "no room"]]);
    });
  });

  it("is written in slices the same, also once another photo is open", async () => {
    let known = pictures.knownSources();
    pictures.knownSources = () => known;
    const host = open();
    await host.result.handleSaveAs();
    const taken = host.result.takeEdit();
    known = { s1: { version: "of another photo", rendition: "original" } };
    await host.result.writeSlices(taken, { savePaths: ["/out/1.jpg"] });
    expect(saveOf(1)).toEqual({ ...saveOf(0), savePath: null });
    const [asSaved, sliced] = saveDocument.mock.calls.map(([, , target]) => target.recipe);
    expect(sliced).toEqual(asSaved);
  });
});

// The photo with what is on it as a new file, and the edit gone on with over that. What the
// file is saved of and what the edit is after are flattened.js's, here as the history has them.
describe("Save as New Version", () => {
  const NEW = () => `/photos/a${files}_version.jpg`;
  const said = () => pushToast.mock.calls.map(([toast]) => [toast.title, toast.message]);
  const GOES_ON = () => `overlay.savedNotUsed a${files}_version.jpg`;
  const stored = { assetId: "new", recipe: { stored: true } };
  const AT = "2026-12-23T09:00:00.000Z";
  // A text in the middle of the photo.
  const words = (id, more) => newText({ text: "Hi", anchor: { u: 0.5, v: 0.5 }, ...more }, { id });
  let history;
  let pictures;
  beforeAll(() => vi.stubGlobal("document", stubbedDocument()));
  afterAll(() => vi.unstubAllGlobals());
  beforeEach(() => {
    history = opened({ env: envOf(EXIF["Canon R5"]), source: { assetId: "a", path: photo.image_path }, slices: initialSlices(null) });
    put(history, [words("t1")]);
    pictures = {
      contextOf: history.contextOf,
      // usePhotoSources's, as far as a save goes by it.
      take: vi.fn(async ({ path, assetId, make }) => {
        const sid = history.newSid();
        history.changeSource((doc) => make(doc, { sid, source: { path, assetId, s1Aspect: 1.5 }, at: AT }));
        return onIt() === sid ? "taken" : "offered";
      }),
      sourceFiles: () => history.sourceFiles(),
    };
    saveDocument.mockReset().mockResolvedValue(stored);
  });
  const open = (patch = {}) => mount({ edit: { get doc() { return history.live.doc; } }, pictures, ...patch });
  const onIt = () => sourceIdOf(history.live.doc);
  const idsOf = (doc) => photoOf(doc).children.map(({ id }) => id);
  // What is done while the file is written.
  const meanwhile = (work) => saveDocument.mockImplementationOnce(async () => {
    work();
    return stored;
  });

  it("writes the photo with its layers beside it, asks nothing, and the edit is on that file", async () => {
    const host = open();
    const { live: { doc }, steps } = history;
    await host.result.handleNewVersion();
    const [[given, env, target]] = saveDocument.mock.calls;
    const part = flattenedPart(doc, history.contextOf);
    expect(given).toEqual(part.doc);
    expect(env).toMatchObject({ layout: part.layout, sources: { s1: { picture: "picture", pixelPath: photo.image_path } } });
    expect(target).toMatchObject({
      savePath: NEW(), originPath: photo.image_path, overwrite: null, quality: 100, unique: true, tooLargeLabel: "newVersion.tooLarge",
      recipe: { sources: { s1: { version: OF_ITS_FILE } } },
    });
    expect([confirm.mock.calls, api.pickSavePath.mock.calls, api.holdOriginal.mock.calls]).toEqual([[], [], []]);
    expect([onIt(), idsOf(history.live.doc), history.steps.length]).toEqual(["s2", [], steps.length + 1]);
    expect(history.live.doc.sources.s2).toMatchObject({ assetId: "new", path: NEW() });
    expect(joinFolder).toHaveBeenCalledWith(["new"]);
    expect(onSaveComplete.mock.calls).toEqual([[NEW(), null]]);
    expect(pushToast).not.toHaveBeenCalled();
  });

  describe("is named as the photo is", () => {
    beforeEach(() => {
      // The main process's: Finder's numbers. A file is there once it was written.
      api.exportSetTargets.mockImplementation(async ({ dir, names: [name], keepBoth }) => {
        const there = (file) => saveDocument.mock.calls.some(([, , { savePath }]) => savePath === file) && !deleted.includes(file);
        const numbered = (n) => `${dir}${name.replace(".", ` ${n}.`)}`;
        return { existing: there(`${dir}${name}`) ? [`${dir}${name}`] : [], paths: [keepBoth ? [2, 3, 4].map(numbered).find((file) => !there(file)) : `${dir}${name}`] };
      });
      deleted = [];
    });
    let deleted;
    const names = () => savesOf().map(({ savePath }) => savePath);

    it("by the next name no file has, as it was written", async () => {
      const host = open();
      await host.result.handleNewVersion();
      put(history, [words("t2")]);
      saveDocument.mockResolvedValueOnce({ ...stored, path: "/photos/another took that.jpg" });
      await host.result.handleNewVersion();
      expect(names()).toEqual([NEW(), `/photos/a${files}_version 2.jpg`]);
      expect(history.live.doc.sources.s3.path).toBe("/photos/another took that.jpg");
      expect(onSaveComplete).toHaveBeenLastCalledWith("/photos/another took that.jpg", null);
    });

    // It is a step away yet: by its name the library would take the new file for that one.
    it("and not as one of the edit's that was deleted since", async () => {
      const host = open();
      await host.result.handleNewVersion();
      history.undo();
      deleted = [NEW()];
      await host.result.handleNewVersion();
      expect([names(), said(), onIt()]).toEqual([[NEW(), `/photos/a${files}_version 2.jpg`], [], "s3"]);
    });
  });

  it("goes beside the file that was opened where the photo's folder is gone, under the photo's name", async () => {
    api.prepareExportDirectory.mockImplementation(async (dir) => (dir === "/photos/" ? null : dir));
    const host = open({ item: { ...photo, image_path: "/elsewhere/b_edited.jpg" }, source: photo, again: { versions: { s1: OF_ITS_FILE }, quality: 90, overwriteReason: null } });
    host.result.original.holds(host.result.original.stay, null);
    await host.result.handleNewVersion();
    expect(saveOf(0).savePath).toBe(`/elsewhere/a${files}_version.jpg`);
  });

  it("is of the edit as it is once what it is drawn with has come", async () => {
    const settle = async () => {
      history.command((doc) => deleteNodes(doc, ["t1"]));
      put(history, [words("t2", { text: "Later" })]);
      return true;
    };
    await open({ settle }).result.handleNewVersion();
    expect(idsOf(saveDocument.mock.calls[0][0])).toEqual(["t2"]);
  });

  it("goes on with what was done to the artboard while it was written", async () => {
    meanwhile(() => history.command((doc) => patchBoard(doc, { fill: { kind: "solid", color: "#123456" } })));
    await open().result.handleNewVersion();
    expect([onIt(), boardOf(history.live.doc).fill]).toEqual(["s2", { kind: "solid", color: "#123456" }]);
    expect(onSaveComplete.mock.calls).toEqual([[NEW(), null]]);
  });

  it("leaves the edit where it is once what is on the photo is another, and says so", async () => {
    let steps;
    meanwhile(() => {
      history.command((doc) => setNodeFields(doc, "t1", { text: "Bye" }));
      ({ steps } = history);
    });
    await open().result.handleNewVersion();
    expect([onIt(), photoOf(history.live.doc).children[0].text, Object.keys(history.live.doc.sources)]).toEqual(["s1", "Bye", ["s1"]]);
    expect(history.steps).toBe(steps); // nothing to undo either
    expect(onSaveComplete.mock.calls).toEqual([[NEW(), { title: GOES_ON() }]]);
  });

  it("leaves on the photo what reaches past it, onto the margins", async () => {
    margins(history, { top: 0.1, right: 0.1, bottom: 0.1, left: 0.1 });
    history.command((doc) => deleteNodes(doc, ["t1"]));
    put(history, [words("in"), words("over", { anchor: { u: 0.5, v: 1 } })]);
    await open().result.handleNewVersion();
    expect([idsOf(saveDocument.mock.calls[0][0]), idsOf(history.live.doc), onIt()]).toEqual([["in"], ["over"], "s2"]);
  });

  it.each([
    ["could not be put in the library", { assetId: null, unregistered: true }, "overlay.savedNotInLibrary"],
    ["has no recipe", { assetId: "new", recipe: { stored: false, reason: "too_large" } }, "overlay.savedWithoutRecipe overlay.notStored.too_large"],
    ["lacks a sticker", { ...stored, missing: 1 }, "overlay.savedMissing"],
    ["is in none, as none is open", { assetId: null }, undefined],
  ])("leaves the edit where it is where the file %s, and says why", async (_, saved, message) => {
    saveDocument.mockResolvedValue(saved);
    await open().result.handleNewVersion();
    expect([onIt(), pictures.take.mock.calls]).toEqual(["s1", []]);
    expect(onSaveComplete.mock.calls).toEqual([[NEW(), { title: GOES_ON(), ...(message && { message }) }]]);
  });

  it("says that it is saved, and no more, of a photo that was closed meanwhile", async () => {
    const [before] = history.steps.slice(-1);
    for (const [saved, item, notice] of [
      [stored, null, null], [stored, { ...photo, asset_id: "b" }, null], [{ ...stored, missing: 1 }, null, { title: "overlay.savedMissing" }],
    ]) {
      const host = open();
      saveDocument.mockImplementationOnce(async () => {
        host.render({ item });
        return saved;
      });
      await host.result.handleNewVersion();
      expect(onSaveComplete.mock.lastCall).toEqual([NEW(), notice]);
    }
    expect([pictures.take.mock.calls, history.steps.at(-1)]).toEqual([[], before]); // not of what is open now
    pictures.take.mockResolvedValue("left"); // while that waited
    await open().result.handleNewVersion();
    expect(onSaveComplete.mock.lastCall).toEqual([NEW(), null]);
    pictures.take.mockResolvedValue("unreadable");
    await open().result.handleNewVersion();
    expect(onSaveComplete.mock.lastCall).toEqual([NEW(), { title: GOES_ON() }]);
  });

  it("writes nothing where there is nothing to save, or a file would be too small", async () => {
    history.command((doc) => deleteNodes(doc, ["t1"]));
    await open().result.handleNewVersion();
    put(history, [words("t1")]);
    saveDocument.mockRejectedValueOnce(new Error("newVersion.tooLarge"));
    await open().result.handleNewVersion();
    saveDocument.mockRejectedValueOnce(new LayerTooLarge({ width: 20000, height: 20000 }));
    await open().result.handleNewVersion();
    expect(said()).toEqual(["newVersion.nothing", "newVersion.tooLarge", "overlay.layerTooLargeFullSize"].map((why) => ["overlay.saveFailed", why]));
    expect([saveDocument.mock.calls.length, onIt(), onSaveComplete.mock.calls, joinFolder.mock.calls]).toEqual([2, "s1", [], []]);
  });

  // It is the one save that asks for no place: another has to be named.
  it("sends to Save As where the photo's folder can't be written to, and says anything else as it is", async () => {
    const why = (code) => new Error(`Error invoking remote method 'workspace:save-image': Error: ${code}: no, open '/photos/.afterframe-1.tmp'`);
    for (const code of ["EACCES", "EPERM", "EROFS", "EIO"]) {
      saveDocument.mockRejectedValueOnce(why(code));
      await open().result.handleNewVersion();
    }
    saveDocument.mockRejectedValueOnce(why("EACCES"));
    await open().result.handleSaveAs();
    const as = (error) => ["overlay.saveFailed", error];
    expect(said()).toEqual([...Array(3).fill(as("newVersion.notWritable")), as(why("EIO").message), as(why("EACCES").message)]);
    expect([onIt(), onSaveComplete.mock.calls]).toEqual(["s1", []]);
  });

  describe("holds the other saves back until the edit is on it", () => {
    const stateOf = ({ result }) => [result.saving, result.isBusy(), result.isMakingVersion];
    // Every save there is but the split tool's (useSplitExport.test.js): pressed, and how many
    // files were written and names asked for by then.
    const pressed = async ({ result }) => {
      await Promise.all([result.handleNewVersion(), result.handleSaveAs(), result.handleSave(), result.handleOverwrite()]);
      return [saveDocument.mock.calls.length, api.pickSavePath.mock.calls.length, confirm.mock.calls.length];
    };
    // A take that is on its way until the test says what came of it.
    const heldTake = () => {
      const held = Promise.withResolvers();
      pictures.take.mockReturnValueOnce(held.promise);
      return held;
    };

    it("from the press on, and not from being used: that waits for the end of a save", async () => {
      const written = Promise.withResolvers();
      saveDocument.mockReturnValueOnce(written.promise);
      const taken = heldTake();
      const host = open();
      const making = host.result.handleNewVersion();
      await settled();
      expect(stateOf(host)).toEqual(["version", true, true]);
      expect(await pressed(host)).toEqual([1, 0, 0]);
      written.resolve(stored);
      await settled();
      // The file is there, and nothing of the edit says so yet: a save could go over it.
      expect(stateOf(host)).toEqual(["version", false, true]);
      expect(await pressed(host)).toEqual([1, 0, 0]);
      taken.resolve("taken");
      await making;
      expect(stateOf(host)).toEqual([null, false, false]);
      await host.result.handleSaveAs();
      expect(saveDocument).toHaveBeenCalledTimes(2);
    });

    it.each(["taken", "offered", "left", "unreadable", new Error("no")])("and no longer, where it comes to %s", async (end) => {
      pictures.take.mockImplementationOnce(async () => {
        if (end instanceof Error) throw end;
        return end;
      });
      const host = open();
      await host.result.handleNewVersion().catch(() => {});
      expect(stateOf(host)).toEqual([null, false, false]);
      await host.result.handleSaveAs();
      expect(saveDocument).toHaveBeenCalledTimes(2);
    });

    it("for a minute at most: then it is said that the edit is not on it, and it never is", async () => {
      vi.useFakeTimers();
      try {
        heldTake();
        const host = open();
        void host.result.handleNewVersion();
        await vi.advanceTimersByTimeAsync(59_000);
        expect([stateOf(host), onSaveComplete.mock.calls]).toEqual([["version", false, true], []]);
        const [[{ make }]] = pictures.take.mock.calls;
        const { doc } = history.live;
        const picture = { sid: "s2", source: { path: NEW(), assetId: "new", s1Aspect: 1.5 }, at: AT };
        expect(sourceIdOf(make(doc, picture))).toBe("s2");
        await vi.advanceTimersByTimeAsync(1_000);
        expect([stateOf(host), onSaveComplete.mock.calls]).toEqual([[null, false, false], [[NEW(), { title: GOES_ON() }]]]);
        expect(make(doc, picture)).toBe(doc); // it comes to it after all
        await host.result.handleSaveAs();
        expect(saveDocument).toHaveBeenCalledTimes(2);
      } finally {
        vi.useRealTimers();
      }
    });

    it("of the photo it is of, not of the next one", async () => {
      heldTake();
      const host = open();
      const making = host.result.handleNewVersion();
      await settled();
      host.render({ item: { ...photo, asset_id: "b" } });
      expect(stateOf(host)).toEqual([null, false, false]);
      await host.result.handleSaveAs();
      expect(saveDocument).toHaveBeenCalledTimes(2);
      // Which can have one of its own by the time the first is over.
      const taken = heldTake();
      const next = host.result.handleNewVersion();
      await making;
      expect(onSaveComplete.mock.calls).toContainEqual([NEW(), null]); // saved, which is all there is to say
      expect(stateOf(host)).toEqual(["version", false, true]);
      taken.resolve("taken");
      await next;
      expect(stateOf(host)).toEqual([null, false, false]);
    });
  });
});

// The split tool's export (useSplitExport) waits and writes through the same.
describe("the split tool's", () => {
  const SLICES = { savePaths: ["/out/a_01.jpg", "/out/a_02.jpg"], onProgress: () => {} };

  it("slices are written as Save As writes the edit: the same pixels, version and EXIF", async () => {
    const raw = mount({ item: { ...photo, asset_type: "raw", image_path: "/photos/a.cr3" }, layers: [layer("one")], sourcePath: "/renders/a.jpg" });
    await raw.result.handleSaveAs();
    await raw.result.writeSlices(raw.result.takeEdit(), SLICES);
    const [asSaved, sliced] = [saveOf(0), saveOf(1)];
    expect(sliced).toEqual({ ...asSaved, savePath: null });
    expect(saveDocument.mock.calls[1][2].slices.savePaths).toBe(SLICES.savePaths);
    const host = mount({ layers: [layer("one")] });
    await host.result.handleSaveAs();
    await host.result.writeSlices(host.result.takeEdit(), SLICES);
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

describe("what the history is told", () => {
  const saveNoter = (noted, copies = []) => () => ({
    noteSaved: (doc, options) => noted.push([doc && doc.layers.map(({ text }) => text), options?.over ?? false]), copies: () => copies,
  });

  it("is the edit that was written, whatever there is by then, and into which file", async () => {
    const noted = [];
    const edit = { layers: [layer("one")] };
    const host = mount({ layers: edit.layers, edit, pictures: { saveNoter: saveNoter(noted) } });
    let finish;
    saveDocument.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve({ assetId: "a" }); }));
    const saving = host.result.executeSaveRef.current("/photos/copy.jpg");
    await vi.waitFor(() => expect(saveDocument).toHaveBeenCalledTimes(1));
    edit.layers = [layer("two")];
    expect([noted, host.result.isBusy()]).toEqual([[], true]);
    finish();
    await saving;
    await host.result.handleOverwrite();
    expect(noted).toEqual([[["one"], false], [["two"], true]]);
  });

  // And what it had of that file before is not there any more.
  it.each([["missing", "missing"], ["missingLogos", "logosLeftOut"]])("is not the edit of a file without a picture of it: %s, %s", async (ofCopy, over) => {
    const noted = [];
    const copies = ["/photos/copy.jpg", "/photos/other.jpg"].map((path) => ({ path, forget: vi.fn() }));
    const host = mount({ layers: [layer("one")], pictures: { saveNoter: saveNoter(noted, copies) } });
    saveDocument.mockResolvedValueOnce({ assetId: "a", [ofCopy]: 1 }).mockResolvedValueOnce({ assetId: "a", [over]: 1 });
    await host.result.executeSaveRef.current("/photos/copy.jpg");
    expect([noted, copies.map(({ forget }) => forget.mock.calls.length > 0)]).toEqual([[], [true, false]]);
    await host.result.handleOverwrite();
    expect([noted, saveDocument.mock.calls.length]).toEqual([[[null, true]], 2]);
  });

  // Undone meanwhile, the photo would be as it was opened: what that file will not be.
  it.each(["being kept a copy of", "written over", "looked at once it was written"])("is no longer the photo as it was, where that is not waited for while it is %s", async (when) => {
    const noted = [];
    const copies = [{ path: "/photos/other.jpg", forget: vi.fn() }];
    const host = mount({ layers: [layer("one")], pictures: { saveNoter: saveNoter(noted, copies) } });
    let end;
    const held = when === "being kept a copy of" ? api.holdOriginal : when === "written over" ? saveDocument : api.isSameFile;
    const as = { [when]: { assetId: "a" }, "being kept a copy of": { id: "1", path: "/held/1/a.jpg" }, "looked at once it was written": false }[when];
    held.mockReturnValueOnce(new Promise((resolve) => { end = () => resolve(as); }));
    const saving = host.result.handleOverwrite();
    await vi.waitFor(() => expect(held).toHaveBeenCalledTimes(1));
    expect(noted).toEqual([]);
    host.result.letGoOfWrites();
    expect(noted).toEqual([[null, true]]);
    end();
    await saving;
    expect(noted).toEqual([[null, true], [["one"], true]]); // and that it is there, where it came to its end
  });

  it("is nothing of a save that failed, which is counted", async () => {
    const noted = [];
    const host = mount({ layers: [layer("one")], pictures: { saveNoter: saveNoter(noted) } });
    saveDocument.mockRejectedValueOnce(new Error("disk full"));
    await host.result.executeSaveRef.current("/photos/copy.jpg");
    expect([noted, host.result.failures()]).toEqual([[], 1]);
    confirm.mockResolvedValueOnce(false);
    await host.result.handleOverwrite();
    expect(host.result.failures()).toBe(1); // it was the user's
  });
});

describe("a file another photo's edit is of", () => {
  const usedElsewhere = () => ["/photos/other.jpg"];

  it("is not written over, neither as the output nor picked for a copy", async () => {
    const item = { ...photo, image_path: "/photos/other.jpg" };
    const host = mount({ item, layers: [layer("one")], pictures: { usedElsewhere } });
    expect([host.result.canOverwrite, host.result.overwriteReason]).toEqual([false, "inUse"]);
    expect(await mount({ layers: [], pictures: { usedElsewhere } }).result.whyNotTo("/photos/other.jpg", [])).toBe("overlay.pickedInUse");
    expect(await mount({ layers: [], pictures: { usedElsewhere } }).result.whyNotTo("/photos/new.jpg", [])).toBe(null);
  });

  it("nor by another name of it, which only the disk tells", async () => {
    api.isSameFile.mockImplementation(async (a, b) => a === photo.image_path && b === "/photos/other.jpg");
    const host = mount({ layers: [layer("one")], pictures: { usedElsewhere } });
    expect(host.result.canOverwrite).toBe(true);
    await host.result.handleOverwrite();
    expect([saveDocument.mock.calls.length, pushToast.mock.calls.length, host.result.failures()]).toEqual([0, 1, 1]);
  });
});

describe("a file another photo's edit was saved in last", () => {
  it("has it no more once it is written over, by any name of it", async () => {
    const copies = ["/out/copy.jpg", "/out/link.jpg", "/out/else.jpg"].map((path) => ({ path, forget: vi.fn() }));
    api.isSameFile.mockImplementation(async (_a, b) => b === "/out/link.jpg");
    const host = mount({ layers: [layer("one")], pictures: { copiesElsewhere: () => copies } });
    const forgotten = () => copies.map(({ forget }) => forget.mock.calls.length);
    saveDocument.mockRejectedValueOnce(new Error("disk full"));
    await host.result.handleSaveAs();
    expect(forgotten()).toEqual([0, 0, 0]);
    await host.result.handleSaveAs();
    expect(forgotten()).toEqual([1, 1, 0]);
    const savePaths = ["/out/1.jpg", "/out/else.jpg"];
    await host.result.writeSlices(host.result.takeEdit(), { savePaths });
    expect(copies[2].forget).toHaveBeenCalledTimes(1);
  });

  it("has it no more where the save is not waited for any more, whatever it has written by then", async () => {
    const copies = ["/out/copy.jpg", "/out/else.jpg"].map((path) => ({ path, forget: vi.fn() }));
    const host = mount({ layers: [layer("one")], pictures: { copiesElsewhere: () => copies } });
    const forgotten = () => copies.map(({ forget }) => forget.mock.calls.length);
    host.result.letGoOfWrites();
    let end;
    saveDocument.mockReturnValueOnce(new Promise((resolve) => { end = resolve; }));
    const saving = host.result.executeSaveRef.current("/out/copy.jpg");
    await settled();
    api.isSameFile.mockClear();
    host.result.letGoOfWrites();
    expect([forgotten(), api.isSameFile.mock.calls.length]).toEqual([[1, 0], 0]); // the disk may not answer
    end({ assetId: "a" });
    await saving;
    host.result.letGoOfWrites();
    expect(copies[1].forget).not.toHaveBeenCalled();
  });

  it("opens no dialog for a photo that was left while a name was looked for", async () => {
    const host = mount({ layers: [layer("one")] });
    const pressed = host.result.handleSaveAs();
    host.render({ item: { ...photo, asset_id: "b", image_path: "/photos/b.jpg" } });
    await pressed;
    expect([api.pickSavePath.mock.calls.length, host.result.isBusy()]).toEqual([0, false]);
  });

  it("has it no more either where the slices fail, as those before it may be written", async () => {
    const copies = ["/out/1.jpg", "/out/2.jpg"].map((path) => ({ path, forget: vi.fn() }));
    const host = mount({ layers: [layer("one")], pictures: { copiesElsewhere: () => copies } });
    saveDocument.mockRejectedValueOnce(new Error("disk full"));
    await expect(host.result.writeSlices(host.result.takeEdit(), { savePaths: ["/out/1.jpg", "/out/3.jpg"] })).rejects.toThrow("disk full");
    expect(copies.map(({ forget }) => forget.mock.calls.length)).toEqual([1, 0]);
  });
});

describe("the canvases lost while a save is drawn", () => {
  const said = () => pushToast.mock.calls.map(([toast]) => [toast.title, toast.message]);

  it("Save As draws it once more, to the same place, and says nothing", async () => {
    saveDocument.mockRejectedValueOnce(new GraphicsLost());
    const host = mount({ layers: [layer("one")] });
    await host.result.executeSaveRef.current("/out/copy.jpg", {});
    expect(savesOf().map(({ savePath, layers }) => [savePath, layers[0].text])).toEqual([["/out/copy.jpg", "one"], ["/out/copy.jpg", "one"]]);
    expect(onSaveComplete).toHaveBeenCalledOnce();
    expect(said()).toEqual([]);
  });

  it("lost again, or any other save: it says so, and that it can be saved again", async () => {
    saveDocument.mockRejectedValue(new GraphicsLost());
    const host = mount({ layers: [layer("one")] });
    await host.result.executeSaveRef.current("/out/copy.jpg", {});
    expect(saveDocument).toHaveBeenCalledTimes(2);
    await host.result.handleSave();
    expect(saveDocument).toHaveBeenCalledTimes(3);
    expect(said()).toEqual([1, 2].map(() => ["overlay.saveFailed", "overlay.graphicsLost"]));
    expect(onSaveComplete).not.toHaveBeenCalled();
  });

  it("any other failure is not tried again", async () => {
    saveDocument.mockRejectedValueOnce(new Error("no room"));
    const host = mount({ layers: [layer("one")] });
    await host.result.executeSaveRef.current("/out/copy.jpg", {});
    expect([saveDocument.mock.calls.length, said()]).toEqual([1, [["overlay.saveFailed", "no room"]]]);
  });
});
