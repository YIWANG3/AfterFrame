// The editor's saves: Save As writes the edit to a new file, Overwrite over
// the output, the file the editor was opened on, and Save as New Version the photo with
// what is on it to a new file that the edit goes on from. All save the document
// (render/saveDocument.js), and what they write is a version of the source, the photo
// whose pixels and EXIF are read: the output itself, unless that is edited again from
// its original.
//
// The caller passes `buildSave()`, which gives the document as it is at that moment and
// what it is drawn with ({ doc, env, photo }), and `savedEdit()`, what of the same edit goes
// into the file (render/saveArgs.js savedEdit, with the depth field), which Overwrite tells a
// change by (savedOutput.js). Both are read through refs, so
// `executeSave`/`executeSaveRef` always run against the latest render (the E2E backdoor
// calls executeSaveRef after transforms). `shownEdit` is what is rendered of it, for what
// is shown of the saves; they go by the edit itself.
// `photo` is the picture the document has the photo drawn from: { sid, picture, pixelPath,
// rendition, version }, its name there, the picture itself (null while it is read), the file it
// is the pixels of, and which rendition of the photo it is and of which version of its file.
// That can be one that was made of the photo, a repaint or a new version (doc/photoSources.js):
// a save reads its pixels, and the camera's data from the photo all the same, and never writes
// over the photo, whose only copy that would be, nor over any file the edit draws it from
// (`sourceFiles`), nor over one that the edit of another photo, kept since the editor was
// opened, is of (`usedElsewhere`). A repaint may come back while a save asks or writes: it waits for the end
// of it (`isBusy`), and what may be written over is asked once more after the question. Those
// files are asked for at the press: another photo can be open by the answer.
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
// `ready(on, message)`, `whyNotTo(path, files)` and `writeSlices(save, { savePaths, onProgress })`,
// where `save` is takeEdit's.

import api from "../../../api";
import { exportOptions, saveTarget } from "../../../exports/presets";
import { useRef, useState } from "react";
import { GraphicsLost, graphicsBack } from "../../../graphicsLoss";
import { confirm } from "../../confirm";
import { copyPathOf } from "../copyName";
import { flattenedPart, onFlattened } from "../doc/flattened";
import { ORIGINAL } from "../doc/photoSources";
import { replaceFileName } from "../render/canvasHelpers";
import { LogoNotDrawn } from "../render/frameLogos";
import { saveDocument } from "../render/saveDocument";
import { overwriteTarget } from "./useHeldOriginal";
import { OPENING_TOASTS } from "../openRecipe";
import { isNotWritable } from "../notWritable";
import { OverwriteRefused } from "../overwriteRefused";
import { LayerTooLarge } from "../render/layerCut";
import { saveNotice } from "./saveNotice";
import { UNEDITED, outputOf, sameOutput } from "./savedOutput";
import { fileName } from "../../../utils/format";
import { filesReplaced } from "../../../utils/replacedFiles";
import { viaOf } from "../../../../shared/editRecipe.mjs";
import { saveFilters } from "../../../../shared/formats.mjs";

// JPEG, PNG and WebP: what the format registry says an edited photo is saved as.
const SAVE_FILTERS = saveFilters();

// Where nobody keeps what is saved of the edit (useEditDocument's saveNoter).
const NOTES_NOTHING = () => ({ noteSaved() {}, copies: () => [] });

// The photo's previews are made again under their old names. A detail of it
// (asset-detail) has other names for them than the grid's item.
const previewsOf = (record) => [
  record?.preview_path, record?.preview_hd_path, record?.image_preview_path, record?.image_preview_hd_path,
];

// How long a save waits for what the edit is drawn with: a logo, a font, the EXIF.
const SETTLE_LIMIT_MS = 10_000;
// How long the saves wait for a new version to be put under the photo. A large one takes a
// while to be read, and its depth to be worked out, and it waits for a hand to leave the edit.
const TAKE_LIMIT_MS = 60_000;
// How soon a save that waits lets go once another photo is open.
const LEFT_POLL_MS = 100;

// The Mac's dialogs may answer in other code points than the name was read in.
const sameFile = (a, b) => a === b || (api.platform === "darwin" && a.normalize("NFC") === b.normalize("NFC"));

/**
 * @param {object} options  as above, and of the two files (useOpening.js, filesOf):
 *   output, outputPath: the output's row and its file: what is overwritten
 *   copyOf: the file a copy is named by and put next to, by default the output's
 *   outputVersion: the version of it the editor was opened on, which is what is overwritten
 *   source, originPath: the source's row and its file; catalogKey: the library they are in
 *   again: null, or { versions, quality, overwriteReason }: { [sid]: the version of each
 *     picture's own file (a RAW's: the RAW) it was opened on }; the quality the output was
 *     saved at; a key of overlay.overwriteRefused where the output can't be overwritten, or null
 *   And of the pictures the photo can be drawn from (usePhotoPictures, usePhotoSources,
 *   useEditDocument):
 *   shownSid: the one that is on the stage
 *   pathOf(sid, doc): the file one is read from, wherever the library has it by now
 *   using(path, work): keeps the one of that file in memory until `work`, a promise, is over
 *   knownSources(): { [sid]: { version, rendition } }, what is known of each one's file
 *   sourceFiles(): the paths of all of them, those of a step back too
 *   usedElsewhere(): the paths of those the kept edits of other photos are of; copiesElsewhere():
 *     the files of the last copy that was saved of each, { path, forget() } (useKeptEdits)
 *   contextOf(doc): the history's (editHistory.js), which a new version is worked out with
 *   saveNoter(): useEditDocument's, told of each edit a file has
 *   take({ path, assetId, make }): puts a file under the photo once nothing else is going on:
 *     make(doc, { sid, source, at }), which can be asked more than once, gives the edit with it,
 *     or `doc` itself where it is not to be. Resolves to "taken"; "left" where the photo is not
 *     open any more; anything else where it is not drawn from that file
 *   onSaveComplete(path, notice): notice is saveNotice's, for whoever says that it is saved
 */
export function useEditorSave({
  output, outputPath, outputVersion, copyOf = outputPath, source, originPath, original, catalogKey = null, shownEdit, buildSave, savedEdit, canSave,
  onSaveComplete, pushToast, t, joinFolder, settle = null, exportNative = true, preset = null, again = null, keptBack = () => null,
  shownSid, pathOf, using, knownSources, sourceFiles, usedElsewhere = () => [], copiesElsewhere = () => [], contextOf, saveNoter = NOTES_NOTHING, take,
}) {
  const [choosing, setChoosing] = useState(false);
  const [saving, setSaving] = useState(null); // "saveAs" | "overwrite" | "version"
  const [making, setMaking] = useState(null); // makingRef's, for what is shown
  // Latest-value refs so the async callbacks don't capture stale closures.
  const buildSaveRef = useRef(buildSave); buildSaveRef.current = buildSave;
  const savedEditRef = useRef(savedEdit); savedEditRef.current = savedEdit;
  const canSaveRef = useRef(canSave); canSaveRef.current = canSave;
  const joinFolderRef = useRef(joinFolder); joinFolderRef.current = joinFolder;
  const settleRef = useRef(settle); settleRef.current = settle;
  const keptBackRef = useRef(keptBack); keptBackRef.current = keptBack;
  const copiesElsewhereRef = useRef(copiesElsewhere); copiesElsewhereRef.current = copiesElsewhere;
  // Why a file of a format that can be overwritten can't be with the edit on the picture `sid`,
  // or null: a photo "version" or "size", one that was saved what its opening says. "inUse":
  // another photo's edit, kept meanwhile, is of it.
  const isInUse = usedElsewhere().some((path) => sameFile(path, outputPath));
  const refusalOf = (sid) => (isInUse ? "inUse" : again ? again.overwriteReason : sid !== ORIGINAL ? "version" : exportNative ? null : "size");
  const refusalRef = useRef(refusalOf); refusalRef.current = refusalOf;
  // From the press to the end of the save, its dialog included: Return on a
  // button left focused behind the confirmation presses it again.
  const busyRef = useRef(false);
  const writesRef = useRef(new Set()); // whileWriting's that are not over, { edit, paths, over }
  const failuresRef = useRef(0); // how many were not written for what went wrong, which was said
  // The photo (useHeldOriginal's stay) a new version is being made of, from the press until the
  // edit is on it or that is said not to be. The file is there before: a save over it would be
  // lost to an edit that then goes on from it.
  const makingRef = useRef(null);
  const executeSaveRef = useRef(null);

  const offersOverwrite = api.has("overwriteOriginal");
  const ofItsFormat = offersOverwrite && overwriteTarget(output) !== null;
  const refusal = refusalOf(shownSid);
  const canOverwrite = ofItsFormat && !refusal;
  const overwriteReason = ofItsFormat ? refusal : null;
  const whyNot = () => (overwriteReason ? t(`overlay.overwriteRefused.${overwriteReason}`) : t("overlay.overwriteUnsupported"));
  const openedOn = again ? again.versions : {};
  const { stay } = original;
  const isMakingVersion = making === stay;
  // Does a save of this edit put anything in the file that it doesn't have? Not said until
  // it is known what the file has.
  const isNew = (edit, on = stay) => on.written === null || (on.written !== undefined && !sameOutput(outputOf(edit), on.written));
  const hasChanges = isNew(shownEdit);

  function say(title, message, key) {
    pushToast?.({ key, title, message, ttl: 20_000 });
  }

  // What `work` comes to; false once the photo `on` is not open any more, or `limit` is over.
  async function whileOpen(on, work, limit = null) {
    let poll;
    let timer;
    const over = new Promise((resolve) => {
      poll = setInterval(() => {
        if (!original.isOpen(on)) resolve(false);
      }, LEFT_POLL_MS);
      if (limit) timer = setTimeout(resolve, limit, false);
    });
    try {
      return await Promise.race([work, over]);
    } finally {
      clearInterval(poll);
      clearTimeout(timer);
    }
  }

  // Until what the edit of the photo `on` is drawn with has come, or failed: then true.
  // False when another photo is open by then, or it took too long, which is said
  // (`message`, the save's by default). settle()
  // looks at isWanted only when something it waits for comes: another photo ends the wait
  // here at once, or a save on it would be dropped as one at a time with this one.
  // `isLet`: settle()'s, whether it goes on without what failed so.
  async function ready(on, { message = t("overlay.saveNotReady"), isLet } = {}) {
    const wait = settleRef.current;
    const settled = !wait || await whileOpen(on, wait({ limit: SETTLE_LIMIT_MS, isWanted: () => original.isOpen(on), isLet }));
    if (!original.isOpen(on)) return false;
    if (!settled) say(message);
    const isReady = settled && !sayKeptBack();
    if (!isReady) failuresRef.current += 1;
    return isReady;
  }

  // The same before a file is written over, which is not done where a logo was read and can't be
  // drawn: that is said as of one that has not come. Without one that can't be read, it is done.
  const readyToOverwrite = (on) => ready(on, { isLet: (error) => !(error instanceof LogoNotDrawn) });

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

  // Every picture of the photo as a recipe has it (prepareEditRecipe's `sources`): of which
  // version of its file it was read, one that was let go of since too, or the recipe would say
  // for good that it is another. The rest of what the document has of one that was made is right.
  function sourcesOf({ doc, photo }) {
    const known = { ...knownSources(), [photo.sid]: photo };
    const sids = Object.keys(doc.sources).filter((sid) => sid === photo.sid || known[sid]?.version);
    return Object.fromEntries(sids.map((sid) => {
      const { version, rendition, pixelPath = pathOf(sid, doc) } = known[sid];
      return [sid, sid === ORIGINAL
        ? { assetId: source?.asset_id ?? null, path: originPath, rendition, version, pixelPath } : { path: pixelPath, version, pixelPath }];
    }));
  }

  /** The edit as it is now (buildSave's), what is known of the photo's pictures and all their
   *  `files`: all a save goes by that writes it later, when another photo can be open. Its
   *  `notes` are the history's (useEditDocument's saveNoter), by wrote(). */
  function takeEdit() {
    const edit = buildSaveRef.current();
    return { ...edit, sources: sourcesOf(edit), files: sourceFiles(), notes: saveNoter() };
  }

  /** Keeps the picture `edit` (takeEdit's) is drawn from until `work` is over, also where the
   *  editor is closed first; gives `work`. */
  function usingPicture({ doc, photo }, work) {
    using(pathOf(photo.sid, doc), work);
    return work;
  }

  // The file with the camera's data where the pixels' own has not: the photo's; where that is
  // gone `savedFile`, one that was saved of it before; and a new version was saved of it itself.
  // { path, version }, null where there is none.
  async function dataOf({ doc, photo }, savedFile) {
    if (!api.has("fileVersion")) return { path: originPath, version: null };
    for (const path of [originPath, savedFile, viaOf(doc, photo.sid) === "flatten" ? photo.pixelPath : null]) {
      const version = path && await api.fileVersion(path).catch(() => null);
      if (version) return { path, version };
    }
    return null;
  }

  // `edit` is in the files `paths`, as `saved` (saveDocument's) says: not where a picture of it was
  // left out, which is no less to lose for it.
  async function wrote(edit, paths, saved, { over = false } = {}) {
    await replaced(edit, paths);
    const isWhole = !saved?.missing && !saved?.missingLogos && !saved?.logosLeftOut;
    if (isWhole || over) edit.notes.noteSaved(isWhole ? edit.doc : null, { over, paths });
  }

  const copiesBeside = (edit) => [...edit.notes.copies(), ...saveNoter().copies(), ...copiesElsewhereRef.current()];

  // Something else is in the files `paths` by now: what had been saved there is not any more, of
  // the edit itself, of the one that is open or of any other.
  async function replaced(edit, paths) {
    for (const copy of copiesBeside(edit)) {
      for (const path of paths) if (await isFile(path, copy.path).catch(() => false)) copy.forget();
    }
  }

  /** `write` ({ edit, paths, over }): `edit` on its way to the files `paths`, `over` to the one the
   *  editor was opened on, until `work` is over, by which what is in them is noted too. Gives
   *  `work`'s end. */
  async function whileWriting(write, work) {
    writesRef.current.add(write);
    try {
      return await work();
    } finally {
      writesRef.current.delete(write);
    }
  }

  /** What is being written is not waited for any more: what it goes over is not counted on, be it a
   *  copy or the photo as it was. By name only, as the disk may be what does not answer. */
  function letGoOfWrites() {
    for (const { edit, paths, over } of writesRef.current) {
      for (const copy of copiesBeside(edit)) if (paths.some((path) => sameFile(path, copy.path))) copy.forget();
      if (over) edit.notes.noteSaved(null, { over });
    }
  }

  // `edit` (takeEdit's) written to `savePath`: a version of the photo (or of the RAW its pixels
  // are a picture of).
  // A RAW's EXIF is read from the RAW, not from the picture it is edited as: that is
  // the app's own (its HD preview, or a render an agent's batch may have pruned since),
  // and a save that read it lost the camera's make, date and place unsaid. A picture that was
  // made of the photo has none, or what some program wrote in it: it is the photo's too.
  // `held`: the copy of the output that is written over (useHeldOriginal), `overwrite` how.
  // `slices` ({ savePaths, onProgress }): the artboard's slices, not one file.
  // A new file's recipe is stored with it, and one that is edited again has the new one. Over
  // the photo itself there is none: the pixels it would be edited from again are gone.
  async function writeDocument(edit, savePath, { held = null, overwrite = {}, slices = null, options }) {
    const { doc, env, photo, sources } = edit;
    const { sid, picture } = photo;
    // A step back to one that is being read: there is nothing to draw yet.
    if (!picture) throw new Error(t("overlay.saveNotReady"));
    const isMade = sid !== ORIGINAL;
    const overPhoto = !!held && !again;
    // Over the photo its pixels are the copy's; else the version is told where the file is the
    // picture's own: not the copy, nor the picture a RAW is edited as. Those are the app's own,
    // and a render of a RAW gets a new time whenever it is used.
    const pixelPath = overPhoto ? held.path : photo.pixelPath;
    const version = isMade || pixelPath === originPath ? photo.version : null;
    const ofTheRaw = !isMade && !overPhoto && source?.asset_type === "raw" && pixelPath !== originPath;

    const data = isMade ? await dataOf(edit, held?.path ?? outputPath) : ofTheRaw ? { path: originPath, version: photo.version } : null;
    const saved = await saveDocument(doc, { ...env, sources: { [sid]: { picture, pixelPath, version } } }, {
      savePath, originPath, register: "best-effort", catalogPath: catalogKey,
      recipe: overPhoto ? null : { sources, provenance: { via: "editor" } },
      overwrite: held && {
        id: held.id, ...overwrite, ...(again ? { from: { version: ofTheRaw ? null : photo.version, metadataVersion: data?.version } } : null),
      },
      ...(data ? { metadataPath: data.path } : null), ...options, ...(slices ? { slices } : null),
    });
    if (isMade && !data) say(t("overlay.savedWithoutCameraData"), t("overlay.savedWithoutCameraDataMsg"));
    return saved;
  }

  async function save(kind, write) {
    busyRef.current = true; // by executeSaveRef it was not yet
    setSaving(kind);
    try {
      await write();
    } catch (error) {
      failuresRef.current += 1;
      // A text or a sticker whose part on the file is past what a canvas draws: nothing was
      // written (render/layerCut.js). Over the photo it is at the photo's own size, which
      // leaves the layer to be made smaller; a Save As may be saved smaller too.
      const said = error instanceof OverwriteRefused ? t(`overlay.overwriteRefused.${error.reason}`)
        : error instanceof LayerTooLarge ? t(kind === "saveAs" ? "overlay.layerTooLarge" : "overlay.layerTooLargeFullSize")
          // The one save that asks for no place to write to.
          : kind === "version" && isNotWritable(error) ? t("newVersion.notWritable")
            : error instanceof GraphicsLost ? t("overlay.graphicsLost") : null;
      say(t("overlay.saveFailed"), said || (error instanceof Error ? error.message : t("overlay.saveFailedMsg")));
    } finally {
      busyRef.current = false;
      setSaving(null);
    }
  }

  async function oneAtATime(run) {
    if (busyRef.current || original.isOpen(makingRef.current) || !canSaveRef.current() || sayKeptBack()) return;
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
    const written = async () => {
      const edit = takeEdit();
      return whileWriting({ edit, paths: [savePath] }, async () => {
        const made = await original.using(usingPicture(edit, writeDocument(edit, savePath, { options })));
        await wrote(edit, [made?.path ?? savePath], made);
        return made;
      });
    };
    // Once more where the canvases were lost while it was drawn (graphicsLoss.js): nothing was
    // written, and what it is drawn with is made again by then.
    const saved = await written().catch(async (error) => {
      if (!(error instanceof GraphicsLost)) throw error;
      await graphicsBack();
      if (!(await ready(original.stay))) throw error;
      return written();
    });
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
    const files = sourceFiles();
    setSaving("overwrite");
    let worth;
    try {
      worth = (await readyToOverwrite(pressed)) && isNew(savedEditRef.current(), pressed);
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
      if (await isInUseElsewhere(outputPath)) throw new OverwriteRefused("inUse");
      // A repaint a save went over by its name: the edit of that file can be on it too.
      const why = again && await whyNotTo(outputPath, files);
      if (why) throw new Error(why);
      // Closed while it asked, or on another photo: nothing of it goes over this one. What
      // was edited meanwhile is waited for too.
      if (!(await readyToOverwrite(pressed))) return;
      const edit = takeEdit();
      const { sid, picture, version } = edit.photo;
      // The photo may be on another picture than when it was asked.
      const refused = refusalRef.current(sid);
      if (refused) throw new OverwriteRefused(refused);
      // The file is compared with the version its recipe was looked up by: the picture it is
      // drawn from has to be of that one too. One that was made since is in no recipe yet.
      if (picture && sid in openedOn && version !== openedOn[sid]) throw new OverwriteRefused("changed");
      const written = outputOf(savedEditRef.current());
      const over = true;
      const saved = await whileWriting({ edit, paths: [outputPath], over }, async () => {
        const made = await usingPicture(edit, original.overwrite(pressed, outputPath, outputVersion, (held) => writeDocument(edit, outputPath, again
          ? { held, options: { quality: again.quality } }
          // Every edit undone: the file as it was, not another encoding of it.
          : { held, overwrite: { restore: sameOutput(written, UNEDITED) }, options: { tooLargeLabel: t("overlay.overwriteTooLarge") } })));
        pressed.written = written;
        pressed.replaced = true;
        await wrote(edit, [outputPath], made, { over });
        return made;
      });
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
  // picture of it that the edit uses, or did a step back (`files`, sourceFiles's of when it was
  // pressed). The other versions of it are made of them too. Or another photo's edit goes by it.
  async function whyNotTo(savePath, files) {
    for (const path of new Set([originPath, ...files])) {
      if (await isFile(savePath, path)) return t(path === originPath ? "overlay.pickedOriginal" : "overlay.pickedVersion");
    }
    return (await isInUseElsewhere(savePath)) ? t("overlay.pickedInUse") : null;
  }

  async function isInUseElsewhere(savePath) {
    for (const path of new Set(usedElsewhere())) {
      if (await isFile(savePath, path)) return true;
    }
    return false;
  }

  const handleSaveAs = () => oneAtATime(async () => {
    const used = sourceFiles();
    let savePath;
    try {
      const defaultPath = await copyPathOf(copyOf, { free: !!again, not: used, preset });
      if (!original.isOpen(original.stay)) return; // it was not waited for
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
    const why = await whyNotTo(savePath, used);
    if (why) say(t("overlay.saveFailed"), why);
    else await executeSave(savePath, options);
  });

  const handleOverwrite = () => oneAtATime(async () => {
    if (canOverwrite) await overwrite();
  });

  // The photo with what is on it as a new file of it, under the next free name of a version: no
  // one is asked for one. It is beside the photo, or beside the output where that folder is gone.
  async function writeVersion(on) {
    const folder = await api.prepareExportDirectory(replaceFileName(originPath, "")).catch(() => null);
    const beside = folder ? originPath : replaceFileName(outputPath, fileName(originPath));
    const savePath = await copyPathOf(beside, { as: "version", free: true, not: sourceFiles() });
    if (!(await ready(on))) return null;
    const edit = takeEdit();
    const part = flattenedPart(edit.doc, contextOf);
    if (!part) throw new Error(t("newVersion.nothing"));
    const saved = await original.using(usingPicture(edit, writeDocument({ ...edit, doc: part.doc, env: { ...edit.env, layout: part.layout } }, savePath, {
      options: { quality: 100, unique: true, tooLargeLabel: t("newVersion.tooLarge") },
    })));
    await joinFolderRef.current?.([saved?.assetId]);
    return { part, saved, path: saved?.path ?? savePath };
  }

  // And the edit gone on with, over that file. Nothing of the edit is locked meanwhile, only
  // the saves: onFlattened tells whether it can still be. It is not where the file is not the
  // edit (a sticker was left out), is not in the library, or has no recipe to be edited again
  // by. Then the file is there, and it is said.
  async function handleNewVersion() {
    if (original.isOpen(makingRef.current)) return;
    const on = original.stay;
    let made = null;
    try {
      await oneAtATime(async () => {
        makingRef.current = on;
        setMaking(on);
        await save("version", async () => { made = await writeVersion(on); });
      });
      if (!made) return;
      const { part, saved, path } = made;
      const notice = saveNotice(saved, t);
      const isKept = !notice && !!saved.assetId;
      // Once it is said that the edit is not on the file, it is not to be put on it either.
      let isOver = false;
      const became = isKept && original.isOpen(on) && await whileOpen(on, take({
        path, assetId: saved.assetId, make: (doc, picture) => (isOver ? doc : onFlattened(doc, { ...picture, ...part }, contextOf)),
      }), TAKE_LIMIT_MS);
      isOver = true;
      const isOn = became === "taken" || became === "left" || !original.isOpen(on); // or there is no edit any more
      onSaveComplete?.(path, isOn ? notice : {
        title: t("overlay.savedNotUsed", { name: fileName(path) }), ...(notice && { message: [notice.title, notice.message].filter(Boolean).join(" ") }),
      });
    } finally {
      // Where it is not the next photo's by now.
      if (makingRef.current === on) {
        makingRef.current = null;
        setMaking(null);
      }
    }
  }

  return {
    // Which save is going on, a new version until the edit is on it: none can be begun.
    saving: isMakingVersion ? "version" : saving,
    choosing, executeSaveRef, offersOverwrite, canOverwrite, overwriteReason, hasChanges, handleSaveAs, handleOverwrite, handleNewVersion,
    isMakingVersion,
    /** Whether a save is asking or writing, from the press to its end. A new version's file is
     *  written before the edit is on it, which waits for this. */
    isBusy: () => busyRef.current,
    /** How many saves were not written so far for what went wrong: that was said. Those the user
     *  let be are none. */
    failures: () => failuresRef.current,
    letGoOfWrites,
    whyNotTo,
    /** Until what the edit of the photo `on` (useHeldOriginal's, the one open by default)
     *  is drawn with has come: true; false when that photo is not open any more, or it
     *  took too long, which is said with `message`. */
    ready: (on = original.stay, message) => ready(on, { message }),
    takeEdit, usingPicture, whileWriting,
    /** The slices of `edit` (takeEdit's) written as Save As reads the photo
     *  (saveDocument's target.slices): its result. */
    writeSlices: (edit, slices, options) => whileWriting({ edit, paths: slices.savePaths }, async () => {
      const made = await usingPicture(edit, writeDocument(edit, null, { slices, options })).catch(async (error) => {
        await replaced(edit, slices.savePaths); // those before it may have been written
        throw error;
      });
      await wrote(edit, made.files.map(({ path }) => path), made);
      return made;
    }),
    // The Save key: where the photo can't be overwritten, Save As.
    handleSave: canOverwrite ? handleOverwrite : handleSaveAs,
  };
}
