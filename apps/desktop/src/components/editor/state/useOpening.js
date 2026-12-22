// One opening of the editor, from the photo opened until it is closed or another is opened:
// which it is, the files it is about, and when its edit begins. That is once, whatever
// pictures of the photo come after the first: a RAW is edited from one made of it, which can
// come late (an HD preview that failed at first) or be put in place of another (the LUT
// tool's own render). The edit goes on over that one (useCarriedCrop); beginning anew for
// each was how it was lost (review N27).

import { useEffect, useState } from "react";

const keyOf = (item) => item?.asset_id ?? item?.image_path ?? null;

/** Which opening it is: of which output, and whether from the original it was made of or
 *  from its own file, which are two edits. */
export function openingOf({ output, source }) {
  const [of, from] = [keyOf(output), keyOf(source)];
  return from === of ? of : `${of}|${from}`;
}

/**
 * The files an opening is about.
 * @param {object} opened
 *   output, source: their rows (EditorOverlay's)
 *   sourcePath: the picture of the source that is shown, itself or one made of it
 *   copyPath: the copy held of the output as it was before it was overwritten, or null
 * @returns {{ originPath, outputPath, pixelPath }}
 *   originPath: the source itself: whose EXIF it is, and what a save is a version of
 *   outputPath: what Overwrite writes, and what a copy is named by
 *   pixelPath: what the photo's pixels are read from. The copy is of the output, so that is
 *     it only where the output is the photo itself
 */
export function filesOf({ output, source, sourcePath, copyPath }) {
  const originPath = source?.image_path || sourcePath;
  const outputPath = output?.image_path || sourcePath;
  return { originPath, outputPath, pixelPath: (outputPath === originPath && copyPath) || sourcePath };
}

/**
 * @param {object} options
 *   open: whether the editor is; opening: openingOf's
 *   sourcePath: the picture of the photo that is shown, null until there is one
 *   begin(): run once for each opening, when it has a picture
 * @returns {boolean} whether this opening has begun. Until it has (a RAW waits seconds for
 *   its picture) the edit there is, and the picture, can be the last one's
 */
export function useOpening({ open, opening, sourcePath, begin }) {
  const [begun, setBegun] = useState();
  useEffect(() => {
    if (open && begun === opening) return;
    const begins = open && !!sourcePath;
    // Closed, or on another that has no picture yet, the last one is over all the same:
    // shown again, it begins anew.
    setBegun(begins ? opening : undefined);
    if (begins) begin();
  }, [open, opening, sourcePath]); // eslint-disable-line react-hooks/exhaustive-deps
  return open && begun === opening;
}
