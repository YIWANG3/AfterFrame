/** A photo the main process will not write over (electron/heldOriginals.js).
 *  `reason` is what it calls it, and overlay.overwriteRefused has the words. */
export class OverwriteRefused extends Error {
  constructor(reason) {
    super(`The photo was not overwritten: ${reason}`);
    this.reason = reason;
  }
}
