// The LUT's part of the test api (editorTestApi.js), whose chunk it is in: loaded with
// the launchers' flag only. `h` is the editor's bag; `h.lutTool`, what useLutTool gives.

import { lutOf } from "../../../src/components/editor/doc/canvasCommands";
import { photoOf } from "../../../src/components/editor/doc/commands";
import { lutPoolInfo } from "./lut/lutPool";

const lutIn = ({ doc }) => lutOf(photoOf(doc).adjustments);

export const lutTestApi = {
  getLutState: ({ editRef, sourcePath, lutTool: { library, errors, grading, base, gradedTransformed, gradedId, gradedRevision, versionOf } }) => ({
    lut: lutIn(editRef.current),
    // Graded with the LUT chosen now, by its file as the library has it (a switch,
    // or another file in its place, shows the previous one until the new grade lands).
    gradedReady: !!gradedTransformed && gradedId === lutIn(editRef.current)?.id && gradedRevision === versionOf(gradedId),
    grading,
    base,
    sourcePath,
    library: library
      ? {
          ...library,
          luts: library.luts.map((l) => ({
            id: l.id, name: l.name, group: l.group, source: l.source, log: l.log, error: l.error,
          })),
        }
      : null,
    errors,
    pool: lutPoolInfo(),
  }),
  // How many LUTs' thumbnails there are, the list open or left (thumbStore.js).
  getLutThumbCount: ({ lutTool }) => lutTool.thumbs.size,
  refreshLuts: async ({ lutTool }) => {
    const next = await lutTool.refresh();
    return next?.luts?.length ?? 0;
  },
};
