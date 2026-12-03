// The editor's two saves: Save As writes the edit to a new file, Overwrite over
// the photo itself. Both render with saveEditedImage.
//
// The caller passes `buildSaveArgs(savePath)`, a closure that assembles the
// full saveEditedImage argument object (saveArgs.js) from the edit as it is at
// that moment. It's read through a ref so `executeSave`/`executeSaveRef` always
// run against the latest render (the E2E backdoor calls executeSaveRef after
// transforms). `shownEdit` is what is rendered of it, for what is shown of the
// saves; they go by the edit itself.
// `joinFolder` puts a saved copy in the folder the editor was opened from,
// when that box is ticked. `original` is useHeldOriginal's, `sourceVersion`
// useEditorImage's.

import api from "../../../api";
import { useRef, useState } from "react";
import { confirm } from "../../confirm";
import { saveEditedImage } from "../render/saveImage";
import { deriveEditedFileName, replaceFileName } from "../render/canvasHelpers";
import { overwriteTarget } from "./useHeldOriginal";
import { OverwriteRefused } from "../overwriteRefused";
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

// The Mac's dialogs may answer in other code points than the name was read in.
const sameFile = (a, b) => a === b || (api.platform === "darwin" && a.normalize("NFC") === b.normalize("NFC"));

export function useEditorSave({
  item, saveBasePath, sourceVersion, original, shownEdit, buildSaveArgs, canSave,
  onSaveComplete, pushToast, t, joinFolder,
}) {
  const [saving, setSaving] = useState(null); // "saveAs" | "overwrite"
  // Latest-value refs so the async callbacks don't capture stale closures.
  const buildArgsRef = useRef(buildSaveArgs); buildArgsRef.current = buildSaveArgs;
  const canSaveRef = useRef(canSave); canSaveRef.current = canSave;
  const joinFolderRef = useRef(joinFolder); joinFolderRef.current = joinFolder;
  // From the press to the end of the save, its dialog included: Return on a
  // button left focused behind the confirmation presses it again.
  const busyRef = useRef(false);
  const executeSaveRef = useRef(null);

  const offersOverwrite = api.has("overwriteOriginal");
  const canOverwrite = offersOverwrite && overwriteTarget(item) !== null;
  const { stay } = original;
  // Does a save of this edit put anything in the file that it doesn't have?
  const isNew = (edit) => !sameOutput(outputOf(edit), stay.written ?? UNEDITED);
  const hasChanges = isNew(shownEdit);

  function say(title, message) {
    pushToast?.({ title, message, ttl: 20_000 });
  }

  async function save(kind, write) {
    setSaving(kind);
    try {
      await write();
    } catch (error) {
      const refused = error instanceof OverwriteRefused && t(`overlay.overwriteRefused.${error.reason}`);
      say(t("overlay.saveFailed"), refused || (error instanceof Error ? error.message : t("overlay.saveFailedMsg")));
    } finally {
      setSaving(null);
    }
  }

  async function oneAtATime(run) {
    if (busyRef.current || !canSaveRef.current()) return;
    busyRef.current = true;
    try {
      await run();
    } finally {
      busyRef.current = false;
    }
  }

  const executeSave = (savePath) => save("saveAs", async () => {
    const args = buildArgsRef.current(savePath);
    const saved = await original.using(saveEditedImage({
      ...args,
      // Not the copy, nor the picture a RAW is edited as: those are the app's
      // own, and a render of a RAW gets a new time whenever it is used.
      sourceVersion: args.sourcePath === saveBasePath ? sourceVersion : null,
    }));
    await joinFolderRef.current?.([saved?.assetId]);
    onSaveComplete?.(savePath);
  });
  executeSaveRef.current = executeSave;

  async function overwrite() {
    if (!isNew(buildArgsRef.current(saveBasePath))) return;
    if (!stay.written) {
      const agreed = await confirm({
        title: t("overlay.overwriteConfirmTitle", { name: fileName(saveBasePath) }),
        message: t("overlay.overwriteConfirmMessage"),
        confirmLabel: t("overlay.overwrite"),
        cancelLabel: t("actions.cancel", { ns: "common" }),
        danger: true,
      });
      if (!agreed) return;
    }
    // Closed while it asked, or on another photo: nothing of it goes over this one.
    if (!original.isOpen(stay)) return;
    const args = buildArgsRef.current(saveBasePath);
    const output = outputOf(args);
    await save("overwrite", async () => {
      const saved = await original.overwrite(stay, saveBasePath, sourceVersion, (held) => saveEditedImage({
        ...args, sourcePath: held.path, overwriteId: held.id, downsampledLabel: t("overlay.overwriteTooLarge"),
        // Every edit undone: the file as it was, not another encoding of it.
        restoreOriginal: sameOutput(output, UNEDITED),
      }));
      stay.written = output;
      // Before anything loads the photo again.
      const detail = saved.assetId ? await api.getAssetDetailById(saved.assetId).catch(() => null) : null;
      filesReplaced([saveBasePath, ...previewsOf(item), ...previewsOf(detail)]);
      if (saved.catalog === null) {
        say(t("overlay.overwriteNotInLibrary"), t("overlay.overwriteNotInLibraryMsg"));
        onSaveComplete?.(); // no path: no word of it being saved, that is said
      } else {
        onSaveComplete?.(saveBasePath);
      }
    });
  }

  // Also by another name: a link, or another case where the disk doesn't tell.
  async function isThePhoto(savePath) {
    if (!offersOverwrite || !saveBasePath) return false;
    return sameFile(savePath, saveBasePath) || await api.isSameFile(savePath, saveBasePath);
  }

  const handleSaveAs = () => oneAtATime(async () => {
    const defaultPath = replaceFileName(saveBasePath, deriveEditedFileName(saveBasePath));
    const savePath = await api.pickSavePath({ defaultPath, filters: SAVE_FILTERS });
    if (!savePath) return;
    // The photo itself was picked: an overwrite, and the system's question
    // about replacing a file does not say that the photo goes. One that can't
    // be overwritten would come out as a JPEG under a TIFF's name.
    if (!(await isThePhoto(savePath))) await executeSave(savePath);
    else if (!canOverwrite) say(t("overlay.saveFailed"), t("overlay.overwriteUnsupported"));
    else await overwrite();
  });

  const handleOverwrite = () => oneAtATime(async () => {
    if (canOverwrite) await overwrite();
  });

  return {
    saving, executeSaveRef, offersOverwrite, canOverwrite, hasChanges, handleSaveAs, handleOverwrite,
    // The Save key: where the photo can't be overwritten, Save As.
    handleSave: canOverwrite ? handleOverwrite : handleSaveAs,
  };
}
