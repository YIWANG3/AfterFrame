// The tool the crop tool's Done comes back to: the last one used on this photo
// that is not Crop, null when there is none yet. Kept by what the tool is, not by
// the tool rail: a template, a logo and the photo's own start set it as well.
// `owner` is the photo the tool was picked on, null with the editor closed.

import { useEffect, useRef } from "react";

export function useLastTool(tool, owner) {
  const lastToolRef = useRef(null);
  useEffect(() => {
    lastToolRef.current = null;
  }, [owner]);
  useEffect(() => {
    if (tool !== "crop") lastToolRef.current = tool;
  }, [tool]);
  return lastToolRef;
}
