// A picture from a file into the edit: chosen in the system's dialog, decoded, and put on
// the artboard (useFramePlacement's putPicture) as soon as the edit can take it.

import { useEffect, useRef, useState } from "react";
import api from "../../../api";

const isObjectUrl = (path) => path.startsWith("blob:");
const withoutExtension = (name) => name.replace(/\.[^.]+$/, "") || null;

/**
 * @param {object} options
 *   owner: what tells this opening of a photo from the next, null while the editor is
 *     closed. A picture belongs to the opening it was asked for in, and is put on no other
 *   stickerImageCache: useStickerImageCache's
 *   canPut: the edit can take a picture now. One that is decoded before then waits
 *   beforePut(): what is on its way is landed, and the crop left, in the same event
 *   putPicture({ path, img, name }): useFramePlacement's
 *   pictureLoaded(path): the layer compositor's. A file chosen again may be another by now,
 *     and what was drawn of it is made again
 * @returns {() => Promise<void>} insertImage: opens the dialog. Done once the picture is
 *   decoded, or there is none
 */
export function useImageInsert({ owner, stickerImageCache, canPut, beforePut, putPicture, pictureLoaded, pushToast, t }) {
  // The same photo opened again is another opening.
  const openingRef = useRef({ owner });
  if (openingRef.current.owner !== owner) openingRef.current = { owner };
  const askingRef = useRef(false);
  const [decoded, setDecoded] = useState([]); // { opening, path, img, name }: those that wait

  // Not in turn with the frame's changes, which an undo or another page drops: a picture that
  // was chosen is not to vanish.
  useEffect(() => {
    const [next] = decoded;
    if (!next) return;
    const isWanted = next.opening === openingRef.current;
    if (isWanted && !canPut) return;
    setDecoded((all) => all.filter((one) => one !== next));
    if (!isWanted) return;
    beforePut?.();
    putPicture(next);
  }, [decoded, canPut, owner]); // eslint-disable-line react-hooks/exhaustive-deps

  // The web's object URLs are let go of with the editor, not with their layers: an undo
  // brings a layer back.
  const objectUrlsRef = useRef([]);
  const isOpen = owner !== null;
  useEffect(() => (isOpen ? () => {
    for (const url of objectUrlsRef.current.splice(0)) URL.revokeObjectURL(url);
  } : undefined), [isOpen]);

  return async function insertImage() {
    if (askingRef.current) return; // a Mac's dialog leaves the window free to press the button again
    const opening = openingRef.current;
    const isWanted = () => openingRef.current === opening;
    askingRef.current = true;
    let picked;
    try {
      picked = await api.pickLayerImage();
    } finally {
      askingRef.current = false;
    }
    if (!picked) return;
    const { path } = picked;
    if (isObjectUrl(path)) {
      if (isWanted()) objectUrlsRef.current.push(path);
      else URL.revokeObjectURL(path);
    }
    if (!isWanted()) return;
    const img = await stickerImageCache.fresh(path);
    if (!isWanted()) return;
    if (!img) {
      pushToast?.({ title: t("insert.imageFailed"), message: picked.name, tone: "error", ttl: 6000 });
      return;
    }
    pictureLoaded?.(path);
    setDecoded((all) => [...all, { opening, path, img, name: withoutExtension(picked.name) }]);
  };
}
