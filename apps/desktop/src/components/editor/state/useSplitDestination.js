// Where Split's panels go: a folder (none: the original's own), and whether into a
// <stem>_split one of theirs in it. No part of the undo history: a destination, not an edit.
// Both are remembered for the next photo (utils/prefs.js); a remembered folder is used only
// once it has been seen on disk for this photo, so one that is gone (deleted, an unplugged
// drive) is not.

import { useEffect, useState } from "react";
import api from "../../../api";
import { usePref } from "../../../hooks/usePref";
import { bool, text } from "../../../utils/prefs";
import { resolveSplitOutputDir } from "./useSplitExport";

async function isThere(dir) {
  if (!api.has?.("statDirs")) return false;
  const found = await api.statDirs([dir]).catch(() => []);
  return !!found?.includes(dir);
}

/**
 * @param {object} options
 *   owner: what tells this opening of a photo from the next, null while the editor is closed
 *   originPath: the original's file
 * @returns {object}
 *   outputDir: the folder chosen, or null; subfolder, setSubfolder: the one of their own
 *   dir: where they go by both, or null without an original
 *   choose(): asks for the folder; forget: the original's again
 */
export function useSplitDestination({ owner, originPath }) {
  const [remembered, remember, forget] = usePref("split.outputDir", null, text(4096));
  const [subfolder, setSubfolder] = usePref("split.subfolder", true, bool);
  const [seen, setSeen] = useState(null);
  const outputDir = remembered && seen === remembered ? remembered : null;

  // Asked once for each opening.
  useEffect(() => {
    setSeen(null);
    if (!owner || !remembered) return undefined;
    let isWanted = true;
    void isThere(remembered).then((found) => { if (isWanted && found) setSeen(remembered); });
    return () => { isWanted = false; };
  }, [owner]); // eslint-disable-line react-hooks/exhaustive-deps

  async function choose() {
    const dir = await api.pickDirectory({ defaultPath: resolveSplitOutputDir(originPath, outputDir, false) || undefined });
    if (!dir) return;
    remember(dir);
    setSeen(dir);
  }

  return { outputDir, subfolder, setSubfolder, dir: resolveSplitOutputDir(originPath, outputDir, subfolder), choose, forget };
}
