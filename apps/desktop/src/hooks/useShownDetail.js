// The details beside a photo (workspace.detail, asset-detail) are of that photo, however long they
// take to be read, and where they can't be. Until then it has what the grid's row knows of it:
// beside the big picture at once; in the grid's own pane a blink later, as most are there by then
// and the pane would change twice.

import { useEffect, useMemo, useRef, useState } from "react";

const BLINK_MS = 150;
// What the user writes beside a photo, which its row has at once.
const WRITTEN = ["app_rating", "app_flag", "description", "description_source"];

function withRow(detail, row) {
  const written = WRITTEN.filter((name) => row?.[name] !== undefined && row[name] !== detail[name]);
  return written.length ? { ...detail, ...Object.fromEntries(written.map((name) => [name, row[name]])) } : detail;
}

/**
 * @param {object|null} detail  the last that was read, of whichever photo
 * @param {{ assetId: string|null, row?: object, isBesidePicture: boolean }} photo  the one shown
 * @returns {object|null}  its details, `partial` while they are only the row's
 */
export default function useShownDetail(detail, { assetId, row, isBesidePicture }) {
  const isRead = !!assetId && detail?.asset_id === assetId;
  const isAwaited = !!assetId && !isRead;
  const [isLate, setLate] = useState(false);
  // Not anew for each photo on the way: with an arrow key held none of them may be read in time.
  useEffect(() => {
    if (!isAwaited) return undefined;
    const timer = setTimeout(() => setLate(true), BLINK_MS);
    return () => {
      clearTimeout(timer);
      setLate(false);
    };
  }, [isAwaited]);

  const partial = useMemo(() => assetId && {
    ...row, asset_id: assetId, partial: true,
    image_preview_path: row?.preview_path, image_preview_hd_path: row?.preview_hd_path,
  }, [assetId, row]);
  const shownRef = useRef(null);
  if (!assetId) shownRef.current = null;
  else if (isRead) shownRef.current = detail;
  else if (shownRef.current?.asset_id === assetId) {
    // The lightbox stays at a photo until the one picked next is among the rows, and that one's
    // details may be there before.
    shownRef.current = shownRef.current.partial ? partial : withRow(shownRef.current, row);
  } else if (isBesidePicture || isLate) shownRef.current = partial;
  return shownRef.current;
}
