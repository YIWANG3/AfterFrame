// The photo as it was, while the editor overwrites it. After the first
// overwrite the file holds the edit, and the editor stays open with its layers
// and its undo, so from then on the photo's pixels are read from a copy the
// main process put aside just before (electron/heldOriginals.js). What names
// the photo stays the file: its path, its record, the names of what is made of
// it. The picture on screen is in memory already and is not loaded again.

import api from "../../../api";
import { useEffect, useRef, useState } from "react";
import { exportFormatOf } from "../../../../shared/formats.mjs";

/** The file Overwrite writes: the photo itself, in a format an edit is saved
 *  in. Null for a RAW, a HEIC and the rest, and without an original. */
export function overwriteTarget(item) {
  if (!item?.image_path || item.asset_type === "raw" || item.asset_type === "video") return null;
  return exportFormatOf(item.image_path) ? item.image_path : null;
}

// One stay on a photo: `owner` is which, null with the editor closed.
//   held      { id, path }, the copy, once there is one
//   written   what the file holds of the edit (savedOutput.js), once overwritten
//   writing   the overwrite going on
const newStay = (owner) => ({ owner, held: null, written: null, writing: null });

// The copy goes with the photo, but not from under a write that was confirmed
// before the editor closed.
async function letGo(stay) {
  await stay.writing?.catch(() => {});
  if (stay.held) await api.releaseOriginal(stay.held.id);
}

export function useHeldOriginal(owner) {
  const [stay, setStay] = useState(() => newStay(owner));
  if (stay.owner !== owner) setStay(newStay(owner));
  const latest = useRef(stay);
  latest.current = stay;
  const [, setHolds] = useState(0);

  useEffect(() => () => {
    letGo(stay).catch((err) => console.warn("[overwrite] the copy was not released:", err?.message || err));
  }, [stay]);

  return {
    stay,
    copyPath: stay.held?.path ?? null,
    /** Is this photo still the one open? */
    isOpen: (about) => latest.current === about,
    /** Runs write(held) with the copy of `file`, making it first if this stay
     *  has none yet. */
    overwrite(about, file, write) {
      const run = async () => {
        if (!about.held) {
          about.held = await api.holdOriginal(file);
          setHolds((n) => n + 1);
        }
        return await write(about.held);
      };
      about.writing = run().finally(() => { about.writing = null; });
      return about.writing;
    },
  };
}
