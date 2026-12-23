// The editor's two saves: Save As writes the edit to a new file, Overwrite over
// the output, the file the editor was opened on. Both save the document
// (render/saveDocument.js), and what they write is a version of the source, the photo
// whose pixels and EXIF are read: the output itself, unless that is edited again from
// its original.
//
// The caller passes `buildSave()`, which gives the document as it is at that moment and
// what it is drawn with ({ doc, env, photo }: photo { sid, picture, pixelPath, rendition,
// version }, the picture of the photo, the file it is the pixels of, which picture of the
// photo that is and of which version of the photo's own file), and `savedEdit()`, what of
// the same edit goes into the file (render/saveArgs.js savedEdit, with the depth field),
// which Overwrite tells a change by (savedOutput.js). Both are read through refs, so
// `executeSave`/`executeSaveRef` always run against the latest render (the E2E backdoor
// calls executeSaveRef after transforms). `shownEdit` is what is rendered of it, for what
// is shown of the saves; they go by the edit itself.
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
// The split tool's export (useSplitExport) waits and writes through the same two:
// `ready(on, message)` and `writeSlices(save, { savePaths, onProgress })`.

import api from "../../../api";
import { exportOptions, saveTarget } from "../../../exports/presets";
import { useRef, useState } from "react";
import { confirm } from "../../confirm";
import { copyPathOf } from "../copyName";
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
 *   sourceVersion: the version of the picture on screen (useEditorImage's)
 *   again: null, or { version, quality, overwriteReason }: the version of the source's own file
 *     (a RAW's: the RAW) it was opened on; the quality the output was saved at; a key of
 *     overlay.overwriteRefused where the output can't be overwritten, or null
 *   onSaveComplete(path, notice): notice is saveNotice's, for whoever says that it is saved
 */
export function useEditorSave({
  output, outputPath, outputVersion, copyOf = outputPath, source, originPath, sourceVersion, original, shownEdit, buildSave, savedEdit, canSave,
  onSaveComplete, pushToast, t, joinFolder, settle = null, exportNative = true, preset = null, again = null, keptBack = () => null,
}) {
  const [choosing, setChoosing] = useState(false);
  const [saving, setSaving] = useState(null); // "saveAs" | "overwrite"
  // Latest-value refs so the async callbacks don't capture stale closures.
  const buildSaveRef = useRef(buildSave); buildSaveRef.current = buildSave;
  const savedEditRef = useRef(savedEdit); savedEditRef.current = savedEdit;
  const canSaveRef = useRef(canSave); canSaveRef.current = canSave;
  const joinFolderRef = useRef(joinFolder); joinFolderRef.current = joinFolder;
  const settleRef = useRef(settle); settleRef.current = settle;
  const keptBackRef = useRef(keptBack); keptBackRef.current = keptBack;
  // From the press to the end of the save, its dialog included: Return on a
  // button left focused behind the confirmation presses it again.
  const busyRef = useRef(false);
  const executeSaveRef = useRef(null);

  const offersOverwrite = api.has("overwriteOriginal");
  const ofItsFormat = offersOverwrite && overwriteTarget(output) !== null;
  // Why a file of a format that can be overwritten can't be now, or null: a photo "size", one
  // that was saved what its opening says.
  const refusal = again ? again.overwriteReason : (exportNative ? null : "size");
  const canOverwrite = ofItsFormat && !refusal;
  const overwriteReason = ofItsFormat ? refusal : null;
  const whyNot = () => (overwriteReason ? t(`overlay.overwriteRefused.${overwriteReason}`) : t("overlay.overwriteUnsupported"));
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

  // The document of `save` (buildSave's) written to `savePath`, its photo's pixels read
  // from `pixelPath`, of the `version` the editor loaded where that is known. A version
  // of the photo (or of the RAW its pixels are a picture of).
  // A RAW's EXIF is read from the RAW, not from the picture it is edited as: that is
  // the app's own (its HD preview, or a render an agent's batch may have pruned since),
  // and a save that read it lost the camera's make, date and place unsaid.
  // `slices` ({ savePaths, onProgress }): the artboard's slices, not one file.
  // A new file's recipe is stored with it, and one that is edited again has the new one. Over
  // the photo itself there is none: the pixels it would be edited from again are gone.
  function writeDocument(save, savePath, { pixelPath, version, overwrite = null, slices = null, options }) {
    const { doc, env, photo } = save;
    const sources = { [photo.sid]: { picture: photo.picture, pixelPath, version } };
    const overPhoto = !!overwrite && !again;
    const ofTheRaw = !overPhoto && source?.asset_type === "raw" && pixelPath !== originPath;
    const { rendition, version: ofItsFile } = photo;
    const recipe = overPhoto ? null : {
      sources: { [photo.sid]: { assetId: source?.asset_id ?? null, path: originPath, rendition, version: ofItsFile, pixelPath } },
      provenance: { via: "editor" },
    };
    return saveDocument(doc, { ...env, sources }, {
      savePath, originPath, register: "best-effort", recipe, overwrite, ...(ofTheRaw ? { metadataPath: originPath } : null),
      ...options, ...(slices ? { slices } : null),
    });
  }

  // The file a Save As reads the photo's pixels from, and its version where that is the
  // photo's own: not the copy, nor the picture a RAW is edited as. Those are the app's
  // own, and a render of a RAW gets a new time whenever it is used.
  const readFrom = ({ photo: { pixelPath } }) => ({ pixelPath, version: pixelPath === originPath ? sourceVersion : null });

  async function save(kind, write) {
    setSaving(kind);
    try {
      await write();
    } catch (error) {
      // A text or a sticker whose part on the file is past what a canvas draws: nothing was
      // written (render/layerCut.js). Over the photo it is at the photo's own size, which
      // leaves the layer to be made smaller; a Save As may be saved smaller too.
      const said = error instanceof OverwriteRefused ? t(`overlay.overwriteRefused.${error.reason}`)
        : error instanceof LayerTooLarge ? t(kind === "overwrite" ? "overlay.layerTooLargeFullSize" : "overlay.layerTooLarge") : null;
      say(t("overlay.saveFailed"), said || (error instanceof Error ? error.message : t("overlay.saveFailedMsg")));
    } finally {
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
    const edit = buildSaveRef.current();
    const saved = await original.using(writeDocument(edit, savePath, { ...readFrom(edit), options }));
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
      // Closed while it asked, or on another photo: nothing of it goes over this one. What
      // was edited meanwhile is waited for too.
      if (!(await ready(pressed))) return;
      const edit = buildSaveRef.current();
      // The file is compared with the version its recipe was looked up by: the picture it is
      // drawn from has to be of that one too.
      if (again && edit.photo.version !== again.version) throw new OverwriteRefused("changed");
      const written = outputOf(savedEditRef.current());
      const saved = await original.overwrite(pressed, outputPath, outputVersion, (held) => writeDocument(edit, outputPath, again ? {
        ...readFrom(edit),
        overwrite: { id: held.id, from: { version: again.version } },
        options: { quality: again.quality },
      } : {
        pixelPath: held.path, // the output's pixels, which are the photo's while the two are one
        version: null,
        overwrite: {
          id: held.id,
          // Every edit undone: the file as it was, not another encoding of it.
          restore: sameOutput(written, UNEDITED),
          tooLargeLabel: t("overlay.overwriteTooLarge"),
        },
      }));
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

  const handleSaveAs = () => oneAtATime(async () => {
    let savePath;
    try {
      const defaultPath = await copyPathOf(copyOf, { free: !!again, preset });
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
    // Edited again from its photo: that is what the other versions of it are made of too.
    if (again && await isFile(savePath, originPath)) say(t("overlay.saveFailed"), t("overlay.pickedOriginal"));
    // The output itself was picked: an overwrite, and the system's question
    // about replacing a file does not say that the photo goes. One that can't
    // be overwritten would come out as a JPEG under a TIFF's name.
    else if (!(await isFile(savePath, outputPath))) await executeSave(savePath, options);
    else if (!canOverwrite) say(t("overlay.saveFailed"), again ? t("overlay.pickedOutput") : whyNot());
    else await overwrite();
  });

  const handleOverwrite = () => oneAtATime(async () => {
    if (canOverwrite) await overwrite();
  });

  return {
    saving, choosing, executeSaveRef, offersOverwrite, canOverwrite, overwriteReason, hasChanges, handleSaveAs, handleOverwrite,
    /** Until what the edit of the photo `on` (useHeldOriginal's, the one open by default)
     *  is drawn with has come: true; false when that photo is not open any more, or it
     *  took too long, which is said with `message`. */
    ready: (on = original.stay, message) => ready(on, message),
    /** The slices of `save` (buildSave's) written as Save As reads the photo
     *  (saveDocument's target.slices): its result. */
    writeSlices: (save, slices, options) => writeDocument(save, null, { ...readFrom(save), slices, options }),
    // The Save key: where the photo can't be overwritten, Save As.
    handleSave: canOverwrite ? handleOverwrite : handleSaveAs,
  };
}
