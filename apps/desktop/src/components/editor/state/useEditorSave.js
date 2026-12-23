// The editor's saves: Save As writes the edit to a new file, Overwrite over
// the output, the file the editor was opened on, and Save as New Version the photo with
// what is on it to a new file that the edit goes on from. All save the document
// (render/saveDocument.js), and what they write is a version of the source, the photo
// whose pixels and EXIF are read: the output itself, unless that is edited again from
// its original.
//
// The caller passes `buildSave()`, which gives the document as it is at that moment and
// what it is drawn with ({ doc, env, photo }: photo { sid, picture, pixelPath, rendition,
// version }: which picture of the photo the document is on, and of the photo's own, whichever
// that is, the picture, null while there is none, the file it is the pixels of, which
// rendition it is and of which version of the photo's own file), and `savedEdit()`, what of
// the same edit goes into the file (render/saveArgs.js savedEdit, with the depth field),
// which Overwrite tells a change by (savedOutput.js). Both are read through refs, so
// `executeSave`/`executeSaveRef` always run against the latest render (the E2E backdoor
// calls executeSaveRef after transforms). `shownEdit` is what is rendered of it, for what
// is shown of the saves; they go by the edit itself.
// The photo may be drawn from a picture that was made of it, a repaint or a new version
// (doc/photoSources.js). A save reads the pixels from that one then (`heldOf`, which `using`
// keeps meanwhile), and the camera's data from the photo all the same; and never writes over
// the photo, whose only copy that would be, nor over any file the edit draws it from
// (`sourceFiles`). A repaint may come back while a save asks or writes: it waits for the end
// of it (`isBusy`), and what may be written over is asked once more after the question.
// `joinFolder` puts a saved copy in the folder the editor was opened from,
// when that box is ticked. `original` is useHeldOriginal's. `settle({ limit, isWanted })`
// (useLayoutEnv's) waits until what the edit is drawn with has come, or failed: a save
// writes nothing before, nor is it told whether there is anything new to write.
// `exportNative`: the edit is saved at the photo's own size (renderPlan.savedScaleOf); one
// saved smaller is not written over the photo, whose size it would take away, and the Save
// key is Save As for it.
// `again` is of an output that is edited again from its photo (openRecipe.js): Overwrite
// then writes over a file that was saved what Save As would write in a new one, read from
// the photo and with the recipe, so of any size and never put back as it was opened.
// `keptBack()` says why nothing of the edit may be saved for now (a LUT that is gone, a depth
// that can't be worked out), or null.
// The split tool's export (useSplitExport) waits and writes through the same:
// `ready(on, message)`, `whyNotTo(path)` and `writeSlices(save, { savePaths, onProgress })`.

import api from "../../../api";
import { exportOptions, saveTarget } from "../../../exports/presets";
import { useRef, useState } from "react";
import { confirm } from "../../confirm";
import { copyPathOf } from "../copyName";
import { photoOf } from "../doc/commands";
import { onFlattened } from "../doc/flattened";
import { ORIGINAL } from "../doc/photoSources";
import { replaceFileName } from "../render/canvasHelpers";
import { saveDocument } from "../render/saveDocument";
import { overwriteTarget } from "./useHeldOriginal";
import { OPENING_TOASTS } from "../openRecipe";
import { OverwriteRefused } from "../overwriteRefused";
import { LayerTooLarge } from "../render/layerCut";
import { saveNotice } from "./saveNotice";
import { UNEDITED, outputOf, sameOutput } from "./savedOutput";
import { fileName } from "../../../utils/format";
import { filesReplaced } from "../../../utils/replacedFiles";
import { saveFilters } from "../../../../shared/formats.mjs";

// JPEG, PNG and WebP: what the format registry says an edited photo is saved as.
const SAVE_FILTERS = saveFilters();

// The photo's previews are made again under their old names. A detail of it
// (asset-detail) has other names for them than the grid's item.
const previewsOf = (record) => [
  record?.preview_path, record?.preview_hd_path, record?.image_preview_path, record?.image_preview_hd_path,
];

// How long a save waits for what the edit is drawn with: a logo, a font, the EXIF.
const SETTLE_LIMIT_MS = 10_000;
// How soon a save that waits lets go once another photo is open.
const LEFT_POLL_MS = 100;

// The Mac's dialogs may answer in other code points than the name was read in.
const sameFile = (a, b) => a === b || (api.platform === "darwin" && a.normalize("NFC") === b.normalize("NFC"));

/**
 * @param {object} options  as above, and of the two files (useOpening.js, filesOf):
 *   output, outputPath: the output's row and its file: what is overwritten
 *   copyOf: the file a copy is named by and put next to, by default the output's
 *   outputVersion: the version of it the editor was opened on, which is what is overwritten
 *   source, originPath: the source's row and its file
 *   sourceVersion: the version of the photo's own picture (useEditorImage's)
 *   again: null, or { versions, quality, overwriteReason }: { [sid]: the version of each
 *     picture's own file (a RAW's: the RAW) it was opened on }; the quality the output was
 *     saved at; a key of overlay.overwriteRefused where the output can't be overwritten, or null
 *   And of the pictures the photo can be drawn from (usePhotoPictures, useEditDocument):
 *   pathOf(sid, doc): the file one's pixels are read from, wherever the library has it by now
 *   heldOf(path): what is in memory of one that was made of the photo, { image, version }, or
 *     null; using(path, promise): keeps it there while that is going on
 *   knownSources(): { [sid]: { version, rendition } }, what is known of each one's file
 *   sourceFiles(): the paths of all of them, those of a step back too
 *   flatten(): what a new version is saved of (flattened.flattenedPart's), of the edit as it is
 *     at that moment
 *   take({ path, assetId, make }): puts a file under the photo once nothing else is going on:
 *     make(doc, { sid, source, at }), which can be asked more than once, is the edit with it, or
 *     `doc` as it is. "taken"; "left" where the photo is not open any more; anything else where
 *     it is not drawn from that file
 *   onSaveComplete(path, notice): notice is saveNotice's, for whoever says that it is saved
 */
export function useEditorSave({
  output, outputPath, outputVersion, copyOf = outputPath, source, originPath, sourceVersion, original, shownEdit, buildSave, savedEdit, canSave,
  onSaveComplete, pushToast, t, joinFolder, settle = null, exportNative = true, preset = null, again = null, keptBack = () => null,
  pathOf = (sid, doc) => doc.sources[sid].path, heldOf = () => null, using = () => {}, knownSources = () => ({}), sourceFiles = () => [],
  flatten = () => null, take = async () => "left",
}) {
  const [choosing, setChoosing] = useState(false);
  const [saving, setSaving] = useState(null); // "saveAs" | "overwrite" | "version"
  const [isMakingVersion, setMakingVersion] = useState(false);
  // Latest-value refs so the async callbacks don't capture stale closures.
  const buildSaveRef = useRef(buildSave); buildSaveRef.current = buildSave;
  const savedEditRef = useRef(savedEdit); savedEditRef.current = savedEdit;
  const canSaveRef = useRef(canSave); canSaveRef.current = canSave;
  const joinFolderRef = useRef(joinFolder); joinFolderRef.current = joinFolder;
  const settleRef = useRef(settle); settleRef.current = settle;
  const keptBackRef = useRef(keptBack); keptBackRef.current = keptBack;
  const flattenRef = useRef(flatten); flattenRef.current = flatten;
  // Why a file of a format that can be overwritten can't be with the edit on the picture `sid`,
  // or null: a photo "version" or "size", one that was saved what its opening says.
  const refusalOf = (sid) => (again ? again.overwriteReason : sid !== ORIGINAL ? "version" : exportNative ? null : "size");
  const refusalRef = useRef(refusalOf); refusalRef.current = refusalOf;
  // From the press to the end of the save, its dialog included: Return on a
  // button left focused behind the confirmation presses it again.
  const busyRef = useRef(false);
  const makingRef = useRef(false); // from the press of a new version until the edit is on it
  const executeSaveRef = useRef(null);

  const offersOverwrite = api.has("overwriteOriginal");
  const ofItsFormat = offersOverwrite && overwriteTarget(output) !== null;
  const refusal = refusalOf(shownEdit.source ?? ORIGINAL);
  const canOverwrite = ofItsFormat && !refusal;
  const overwriteReason = ofItsFormat ? refusal : null;
  const whyNot = () => (overwriteReason ? t(`overlay.overwriteRefused.${overwriteReason}`) : t("overlay.overwriteUnsupported"));
  const openedOn = again ? again.versions ?? { [ORIGINAL]: again.version } : {};
  const { stay } = original;
  // Does a save of this edit put anything in the file that it doesn't have? Not said until
  // it is known what the file has.
  const isNew = (edit, on = stay) => on.written === null || (on.written !== undefined && !sameOutput(outputOf(edit), on.written));
  const hasChanges = isNew(shownEdit);

  function say(title, message, key) {
    pushToast?.({ key, title, message, ttl: 20_000 });
  }

  // Until what the edit of the photo `on` is drawn with has come, or failed: then true.
  // False when another photo is open by then, or it took too long, which is said
  // (`message`, the save's by default). settle()
  // looks at isWanted only when something it waits for comes: another photo ends the wait
  // here at once, or a save on it would be dropped as one at a time with this one.
  async function ready(on, message = t("overlay.saveNotReady")) {
    const wait = settleRef.current;
    let poll;
    const left = new Promise((resolve) => {
      poll = setInterval(() => {
        if (!original.isOpen(on)) resolve(false);
      }, LEFT_POLL_MS);
    });
    let settled;
    try {
      settled = !wait || await Promise.race([wait({ limit: SETTLE_LIMIT_MS, isWanted: () => original.isOpen(on) }), left]);
    } finally {
      clearInterval(poll);
    }
    if (!original.isOpen(on)) return false;
    if (!settled) say(message);
    return settled && !sayKeptBack();
  }

  // Whether the edit may not be saved for now, which is said.
  function sayKeptBack() {
    const why = keptBackRef.current();
    if (why) say(t("overlay.saveFailed"), why, OPENING_TOASTS.keptBack);
    return !!why;
  }

  // Drawn smaller than the photo's own pixels: a canvas is not that large, or the
  // picture the editor has of it is smaller (saveDocument).
  function saySmaller(saved) {
    if (saved?.smaller) say(t("overlay.savedSmaller", saved.smaller), t("overlay.savedSmallerMsg"));
  }

  // The picture the edit is drawn from: the photo's own as the editor has it, one that was made
  // of it as its file is.
  function pictureOf({ doc, photo }) {
    const isMade = photo.sid !== ORIGINAL;
    const pixelPath = isMade ? pathOf(photo.sid, doc) : photo.pixelPath;
    const held = isMade ? heldOf(pixelPath) : photo.picture && { image: photo.picture, version: photo.version };
    // A step back to one that is being read: there is nothing to draw yet.
    if (!held) throw new Error(t("overlay.saveNotReady"));
    return { ...photo, picture: held.image, pixelPath, version: held.version };
  }

  // Every picture of the photo as a recipe has it (prepareEditRecipe's `sources`): of which
  // version of its file it was read, one that was let go of since too, or the recipe would say
  // for good that it is another. The rest of what the document has of one that was made is right.
  function sourcesOf(doc, photo) {
    const known = { ...knownSources(), [photo.sid]: photo };
    const sids = Object.keys(doc.sources).filter((sid) => sid === photo.sid || known[sid]?.version);
    return Object.fromEntries(sids.map((sid) => {
      const { version, rendition, pixelPath = pathOf(sid, doc) } = known[sid];
      return [sid, sid === ORIGINAL
        ? { assetId: source?.asset_id ?? null, path: originPath, rendition, version, pixelPath } : { path: pixelPath, version, pixelPath }];
    }));
  }

  // The file with the camera's data where the pixels' own has not: the photo's, or where that is
  // gone `savedFile`, the one that was saved of it before. { path, version }, null for neither.
  async function dataOf(savedFile) {
    if (!api.has("fileVersion")) return { path: originPath, version: null };
    for (const path of [originPath, savedFile]) {
      const version = path && await api.fileVersion(path).catch(() => null);
      if (version) return { path, version };
    }
    return null;
  }

  // The document of `save` (buildSave's) written to `savePath`: a version of the photo (or of
  // the RAW its pixels are a picture of).
  // A RAW's EXIF is read from the RAW, not from the picture it is edited as: that is
  // the app's own (its HD preview, or a render an agent's batch may have pruned since),
  // and a save that read it lost the camera's make, date and place unsaid. A picture that was
  // made of the photo has none, or what some program wrote in it: it is the photo's too.
  // `held`: the copy of the output that is written over (useHeldOriginal), `overwrite` how.
  // `slices` ({ savePaths, onProgress }): the artboard's slices, not one file.
  // A new file's recipe is stored with it, and one that is edited again has the new one. Over
  // the photo itself there is none: the pixels it would be edited from again are gone.
  async function writeDocument(save, savePath, { held = null, overwrite = {}, slices = null, options }) {
    const { doc, env } = save;
    const photo = pictureOf(save);
    const isMade = photo.sid !== ORIGINAL;
    const overPhoto = !!held && !again;
    // Over the photo its pixels are the copy's; else the version is told where it is the photo's
    // own file: not the copy, nor the picture a RAW is edited as. Those are the app's own, and a
    // render of a RAW gets a new time whenever it is used.
    const pixelPath = overPhoto ? held.path : photo.pixelPath;
    const version = isMade ? photo.version : !overPhoto && pixelPath === originPath ? sourceVersion : null;
    const ofTheRaw = !isMade && !overPhoto && source?.asset_type === "raw" && pixelPath !== originPath;

    const write = async () => {
      const data = isMade ? await dataOf(held?.path ?? outputPath) : ofTheRaw ? { path: originPath, version: photo.version } : null;
      const saved = await saveDocument(doc, { ...env, sources: { [photo.sid]: { picture: photo.picture, pixelPath, version } } }, {
        savePath, originPath, register: "best-effort",
        recipe: overPhoto ? null : { sources: sourcesOf(doc, photo), provenance: { via: "editor" } },
        overwrite: held && {
          id: held.id, ...overwrite, ...(again ? { from: { version: ofTheRaw ? null : photo.version, metadataVersion: data?.version } } : null),
        },
        ...(data ? { metadataPath: data.path } : null), ...options, ...(slices ? { slices } : null),
      });
      if (isMade && !data) say(t("overlay.savedWithoutCameraData"), t("overlay.savedWithoutCameraDataMsg"));
      return saved;
    };
    const writing = write();
    if (isMade) using(photo.pixelPath, writing);
    return writing;
  }

  async function save(kind, write) {
    busyRef.current = true; // by executeSaveRef it was not yet
    setSaving(kind);
    try {
      await write();
    } catch (error) {
      // A text or a sticker whose part on the file is past what a canvas draws: nothing was
      // written (render/layerCut.js). Over the photo it is at the photo's own size, which
      // leaves the layer to be made smaller; a Save As may be saved smaller too.
      const said = error instanceof OverwriteRefused ? t(`overlay.overwriteRefused.${error.reason}`)
        : error instanceof LayerTooLarge ? t(kind === "saveAs" ? "overlay.layerTooLarge" : "overlay.layerTooLargeFullSize") : null;
      say(t("overlay.saveFailed"), said || (error instanceof Error ? error.message : t("overlay.saveFailedMsg")));
    } finally {
      busyRef.current = false;
      setSaving(null);
    }
  }

  async function oneAtATime(run) {
    if (busyRef.current || !canSaveRef.current() || sayKeptBack()) return;
    busyRef.current = true;
    try {
      await run();
    } finally {
      busyRef.current = false;
    }
  }

  const executeSave = (savePath, options) => save("saveAs", async () => {
    // Of the edit as it is once that has come, not as it was pressed on.
    if (!(await ready(original.stay))) return;
    const saved = await original.using(writeDocument(buildSaveRef.current(), savePath, { options }));
    await joinFolderRef.current?.([saved?.assetId]);
    saySmaller(saved);
    onSaveComplete?.(saved?.path ?? savePath, saveNotice(saved, t));
  });
  executeSaveRef.current = executeSave;

  async function overwrite() {
    // The photo it was pressed on. Whether there is anything new to write is told once
    // what is drawn has come: a logo on its way is no change, nor its absence one. The
    // wait shows as the save it is for, as Save As's does.
    const pressed = original.stay;
    setSaving("overwrite");
    let worth;
    try {
      worth = (await ready(pressed)) && isNew(savedEditRef.current(), pressed);
    } finally {
      setSaving(null);
    }
    if (!worth) return;
    if (!pressed.replaced) {
      const agreed = await confirm({
        title: t("overlay.overwriteConfirmTitle", { name: fileName(outputPath) }),
        message: t(again ? "overlay.reeditConfirmMessage" : "overlay.overwriteConfirmMessage"),
        confirmLabel: t("overlay.overwrite"),
        cancelLabel: t("actions.cancel", { ns: "common" }),
        danger: true,
      });
      if (!agreed) return;
    }
    await save("overwrite", async () => {
      // A repaint a save went over by its name: the edit of that file can be on it too.
      const why = again && await whyNotTo(outputPath);
      if (why) throw new Error(why);
      // Closed while it asked, or on another photo: nothing of it goes over this one. What
      // was edited meanwhile is waited for too.
      if (!(await ready(pressed))) return;
      const edit = buildSaveRef.current();
      const { sid } = edit.photo;
      // The photo may be on another picture than when it was asked.
      const refused = refusalRef.current(sid);
      if (refused) throw new OverwriteRefused(refused);
      // The file is compared with the version its recipe was looked up by: the picture it is
      // drawn from has to be of that one too. One that was made since is in no recipe yet.
      if (sid in openedOn && pictureOf(edit).version !== openedOn[sid]) throw new OverwriteRefused("changed");
      const written = outputOf(savedEditRef.current());
      const saved = await original.overwrite(pressed, outputPath, outputVersion, (held) => writeDocument(edit, outputPath, again
        ? { held, options: { quality: again.quality } }
        // Every edit undone: the file as it was, not another encoding of it.
        : { held, overwrite: { restore: sameOutput(written, UNEDITED), tooLargeLabel: t("overlay.overwriteTooLarge") } }));
      pressed.written = written;
      pressed.replaced = true;
      saySmaller(saved);
      // Before anything loads the photo again.
      const detail = saved.assetId ? await api.getAssetDetailById(saved.assetId).catch(() => null) : null;
      filesReplaced([outputPath, ...previewsOf(output), ...previewsOf(detail)]);
      const notice = saveNotice(saved, t);
      if (saved.catalog === null) {
        say(notice?.title ?? t("overlay.overwriteNotInLibrary"), t("overlay.overwriteNotInLibraryMsg"));
        onSaveComplete?.(); // no path: no word of it being saved, that is said
      } else {
        onSaveComplete?.(outputPath, notice);
      }
    });
  }

  // Also by another name: a link, or another case where the disk doesn't tell.
  async function isFile(savePath, path) {
    if (!offersOverwrite || !path) return false;
    return sameFile(savePath, path) || await api.isSameFile(savePath, path);
  }

  // The words for why nothing is to be written to `savePath`, or null: the photo is there, or a
  // picture of it that the edit uses, or did a step back. The other versions of it are made of
  // them too.
  async function whyNotTo(savePath) {
    for (const path of new Set([originPath, ...sourceFiles()])) {
      if (await isFile(savePath, path)) return t(path === originPath ? "overlay.pickedOriginal" : "overlay.pickedVersion");
    }
    return null;
  }

  const handleSaveAs = () => oneAtATime(async () => {
    let savePath;
    try {
      // A copy is likely there already where there are other pictures of the photo.
      const hasMade = sourceFiles().some((path) => path !== originPath);
      const defaultPath = await copyPathOf(copyOf, { free: !!again || hasMade, preset });
      if (!preset || preset.destination === "ask") setChoosing(true);
      savePath = await saveTarget(preset, outputPath, { defaultPath, filters: SAVE_FILTERS }, t);
    } catch (error) {
      say(t("overlay.saveFailed"), error.message);
      return;
    } finally {
      setChoosing(false);
    }
    if (!savePath) return;
    const options = exportOptions(preset);
    if (options.unique) return executeSave(savePath, options);
    // The output itself was picked: an overwrite, and the system's question
    // about replacing a file does not say that the photo goes. One that can't
    // be overwritten would come out as a JPEG under a TIFF's name.
    if (await isFile(savePath, outputPath)) {
      if (canOverwrite) await overwrite();
      else say(t("overlay.saveFailed"), again ? t("overlay.pickedOutput") : whyNot());
      return;
    }
    const why = await whyNotTo(savePath);
    if (why) say(t("overlay.saveFailed"), why);
    else await executeSave(savePath, options);
  });

  const handleOverwrite = () => oneAtATime(async () => {
    if (canOverwrite) await overwrite();
  });

  // The photo with what is on it as a new file of it, under the next free name of a copy: no one
  // is asked for one. It is beside the photo, or beside the output where that folder is gone.
  async function writeVersion() {
    const folder = await api.prepareExportDirectory(replaceFileName(originPath, "")).catch(() => null);
    const savePath = await copyPathOf(folder ? originPath : outputPath, { free: true });
    // The name of one that was deleted from under the edit is free.
    const why = await whyNotTo(savePath);
    if (why) throw new Error(why);
    if (!(await ready(original.stay))) return null;
    const part = flattenRef.current();
    if (!part) throw new Error(t("newVersion.nothing"));
    const { env, photo } = buildSaveRef.current();
    const saved = await original.using(writeDocument({ doc: part.doc, env: { ...env, layout: part.layout }, photo }, savePath, {
      options: { quality: 100, unique: true, tooLargeLabel: t("newVersion.tooLarge") },
    }));
    await joinFolderRef.current?.([saved?.assetId]);
    return { part, saved, path: saved?.path ?? savePath };
  }

  // And the edit gone on with, over that file. Nothing of the edit is locked meanwhile: what is
  // done to the frame and the artboard stays, but a photo that is another by then is not that
  // file's. Nor is one gone on with that is not the edit (a sticker was left out), is not in the
  // library, or has no recipe to be edited again by. Then the file is there, and it is said.
  async function handleNewVersion() {
    if (makingRef.current) return;
    makingRef.current = true;
    setMakingVersion(true);
    try {
      let made = null;
      await oneAtATime(() => save("version", async () => { made = await writeVersion(); }));
      if (!made) return;
      const { part, saved, path } = made;
      const notice = saveNotice(saved, t);
      const became = notice ? null : await take({
        path, assetId: saved.assetId,
        make: (doc, picture) => (photoOf(doc) === part.photo ? onFlattened(doc, { ...picture, live: part.live, count: part.count }) : doc),
      });
      onSaveComplete?.(path, became === "taken" || became === "left" ? null : {
        title: t("overlay.savedNotUsed", { name: fileName(path) }), ...(notice && { message: [notice.title, notice.message].filter(Boolean).join(" ") }),
      });
    } finally {
      makingRef.current = false;
      setMakingVersion(false);
    }
  }

  return {
    saving, choosing, executeSaveRef, offersOverwrite, canOverwrite, overwriteReason, hasChanges, handleSaveAs, handleOverwrite, handleNewVersion,
    /** Whether a new version is being made, until the edit is on it: `saving` is over before. */
    isMakingVersion,
    /** Whether a save is going on, from the press to its end, its dialogs included. */
    isBusy: () => busyRef.current,
    whyNotTo,
    /** Until what the edit of the photo `on` (useHeldOriginal's, the one open by default)
     *  is drawn with has come: true; false when that photo is not open any more, or it
     *  took too long, which is said with `message`. */
    ready: (on = original.stay, message) => ready(on, message),
    /** The slices of `save` (buildSave's) written as Save As reads the photo
     *  (saveDocument's target.slices): its result. */
    writeSlices: (save, slices, options) => writeDocument(save, null, { slices, options }),
    // The Save key: where the photo can't be overwritten, Save As.
    handleSave: canOverwrite ? handleOverwrite : handleSaveAs,
  };
}
