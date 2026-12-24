// A picture from a file into the edit: chosen in the system's dialog, decoded, and put on
// the artboard (useFramePlacement's putPicture) as soon as nothing else is in hand.

import { useEffect, useRef } from "react";
import api from "../../../api";
import { until } from "./until";

const isObjectUrl = (path) => path.startsWith("blob:");
const withoutExtension = (name) => name.replace(/\.[^.]+$/, "") || null;

/**
 * @param {object} options
 *   owner: what tells this opening of a photo from the next, null while the editor is
 *     closed. A picture belongs to the opening it was asked for in, and is put on no other
 *   stickerImageCache: useStickerImageCache's
 *   isIdle(): whether the edit can take a picture now, and nothing of it is in the user's
 *     hand. One that is decoded before then waits: it takes the selection, and with that the
 *     panel and Crop
 *   beforePut(): what is on its way is landed, and the crop left, in the same turn
 *   putPicture({ path, img, name }): useFramePlacement's
 * @returns {() => Promise<void>} insertImage: opens the dialog. Done once the picture is put,
 *   or there is none
 */
export function useImageInsert({ owner, stickerImageCache, isIdle, beforePut, putPicture, pushToast, t }) {
  // The same photo opened again is another opening.
  const openingRef = useRef({ owner });
  if (openingRef.current.owner !== owner) openingRef.current = { owner };
  const askingRef = useRef(null); // the opening a dialog is out for
  const nowRef = useRef(null); // this render's
  nowRef.current = { isIdle, beforePut, putPicture };
  const lastRef = useRef(Promise.resolve()); // the last of those that wait, in the order they were decoded

  // The web's object URLs are let go of with the editor, not with their layers: an undo
  // brings a layer back.
  const objectUrlsRef = useRef([]);
  const isOpen = owner !== null;
  useEffect(() => (isOpen ? () => {
    for (const url of objectUrlsRef.current.splice(0)) URL.revokeObjectURL(url);
  } : undefined), [isOpen]);

  return async function insertImage() {
    const opening = openingRef.current;
    // A Mac's dialog leaves the window free: to press the button again, or to go to another
    // photo, which has a dialog of its own.
    if (askingRef.current === opening) return;
    const isWanted = () => openingRef.current === opening;
    askingRef.current = opening;
    let picked;
    try {
      picked = await api.pickLayerImage();
    } finally {
      if (askingRef.current === opening) askingRef.current = null;
    }
    if (!picked) return;
    const { path, name, reason } = picked; // no path: the file can't be read, or not be kept
    if (path && isObjectUrl(path)) {
      if (isWanted()) objectUrlsRef.current.push(path);
      else URL.revokeObjectURL(path);
    }
    if (!isWanted()) return;
    const img = path && (await stickerImageCache.ready(path));
    if (!isWanted()) return;
    if (!img) {
      pushToast?.({ title: t(reason === "not_kept" ? "insert.imageNotKept" : "insert.imageFailed"), message: name, tone: "error", ttl: 6000 });
      return;
    }
    // Not in turn with the frame's changes, which an undo or another page drops: a picture that
    // was chosen is not to vanish.
    const putIn = async () => {
      await until(() => !isWanted() || nowRef.current.isIdle());
      if (!isWanted()) return;
      nowRef.current.beforePut();
      nowRef.current.putPicture({ path, img, name: withoutExtension(name) });
    };
    lastRef.current = lastRef.current.then(putIn, putIn);
    await lastRef.current;
  };
}
