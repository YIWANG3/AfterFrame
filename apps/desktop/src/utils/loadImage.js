import { fileName } from "./format";

/**
 * A picture read into an <img> of its own, once it is there; an error, `message`, where it
 * cannot be read. What it is drawn on can be read back: media:// answers a request that says
 * it is of another origin, and without that the canvas is tainted (Electron 43).
 * What is read in a way of its own: the editor's photo (editor/state/loadPicture.js), its
 * stickers (render/stickerPictures.js), the cameras (editor/mockups.js) and the originals a
 * collage is saved from (collage/collageExportSources.js).
 */
export function loadImage(src, message = `The picture could not be read: ${fileName(src)}`) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(message));
    image.src = src;
  });
}
