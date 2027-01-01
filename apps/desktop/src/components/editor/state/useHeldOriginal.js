// The output (the file the editor was opened on) as it was, while the editor
// overwrites it. After the first overwrite the file holds the edit, and the
// editor stays open with its layers and its undo, so where the output is the
// photo itself its pixels are read from then on from a copy the main process
// put aside just before (electron/heldOriginals.js; useOpening.js, filesOf).
// What names it stays the file: its path, its record, the names of what is made
// of it. The picture on screen is in memory already and is not loaded again.

import api from "../../../api";
import { useEffect, useRef, useState } from "react";
import { overwriting } from "../../../utils/replacedFiles";
import { OverwriteRefused } from "../overwriteRefused";
import { exportFormatOf } from "../../../../shared/formats.mjs";
import { UNEDITED } from "./savedOutput";

/** The file Overwrite writes: the output, in a format an edit is saved in. Null
 *  for a RAW, a HEIC and the rest, and where the output has no file. */
export function overwriteTarget(output) {
  if (!output?.image_path || output.asset_type === "raw" || output.asset_type === "video" || output.asset_type === "audio") return null;
  return exportFormatOf(output.image_path) ? output.image_path : null;
}

// One stay on a photo: `owner` is which opening, null with the editor closed. The photo can be
// left and come back to for as long as the editor is open: that is the same stay, with the copy
// that its edit goes on being drawn of. One whose edit is not kept ends as it is left (forget),
// all of them as the editor closes, and the copies go with them.
//   held      { id, path }, the copy, once there is one
//   version   which one of the file that is a copy of
//   written   what the file holds of the edit (savedOutput.js): nothing of it, until it is
//             overwritten. Of a saved edit opened again it is undefined until that is told
//             (holds), and null where it is not what the edit comes to by now
//   replaced  whether the file was overwritten, for which the user is asked once
//   writing   the overwrite going on
//   readers   what else is reading the copy: a Save As, a split export
const newStay = (owner, reopens) => ({
  owner, held: null, version: null, written: reopens ? undefined : UNEDITED, replaced: false, writing: null, readers: new Set(),
});

// The copy goes with the editor, but not from under what was asked for before
// it closed.
async function letGo(stay) {
  if (!stay.held && !stay.writing) return;
  await Promise.allSettled([stay.writing, ...stay.readers]);
  if (!stay.held) return;
  await api.releaseOriginal(stay.held.id).catch((err) => console.warn("[overwrite] the copy was not released:", err?.message || err));
}

/** `reopens`: the opening is of an edit that was saved, not of the photo itself. */
export function useHeldOriginal(owner, { reopens = false } = {}) {
  const [stays] = useState(() => new Map()); // owner → its stay, of those since the editor was opened
  const [stay, setStay] = useState(() => newStay(owner, reopens));
  if (stay.owner !== owner) setStay(stays.get(owner) ?? newStay(owner, reopens));
  const latest = useRef(stay);
  latest.current = stay;
  const [, setTold] = useState(0);
  const tell = () => setTold((n) => n + 1);

  const isOpen = owner !== null;
  useEffect(() => () => {
    for (const one of stays.values()) void letGo(one);
    stays.clear();
  }, [isOpen, stays]);
  useEffect(() => {
    if (stay.owner !== null) stays.set(stay.owner, stay);
  }, [stay, stays]);

  return {
    stay,
    copyPath: stay.held?.path ?? null,
    /** The copy by now, { path, version }, the version of the file it is a copy of; or null. */
    copyNow: () => stay.held && { path: stay.held.path, version: stay.version },
    /** The next stay of that opening is another one. */
    forget(of) {
      const one = stays.get(of);
      stays.delete(of);
      if (one) void letGo(one);
    },
    /** Is this photo still the one open? */
    isOpen: (about) => latest.current === about,
    /** What the file holds by now: `output`, savedOutput.js's, or null. */
    holds(about, output) {
      about.written = output;
      tell();
    },
    /** Keeps the copy while `work`, which reads it, is going on. */
    using(work) {
      const { readers } = latest.current;
      const over = () => readers.delete(work);
      readers.add(work);
      work.then(over, over);
      return work;
    },
    /** Runs write(held) with the copy of `file`, making it first if this stay
     *  has none yet. `version`: of the file as it was when the editor was
     *  opened on it. It is not copied when it is another by now. */
    overwrite(about, file, version, write) {
      const run = async () => {
        if (!about.held) {
          const held = await api.holdOriginal(file, version);
          if (held.refused) throw new OverwriteRefused(held.refused);
          Object.assign(about, { held, version });
          tell();
        }
        return await write(about.held);
      };
      about.writing = run().finally(() => { about.writing = null; });
      overwriting(file, about.writing);
      return about.writing;
    },
  };
}
