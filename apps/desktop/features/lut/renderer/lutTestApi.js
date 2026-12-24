// The LUT tool's part of the test api (editorTestApi.js), whose chunk it is in: loaded with
// the launchers' flag only. `h` is the editor's bag; `h.lutTool`, what useLutTool gives.

import { lutPoolInfo } from "./lut/lutPool";

export const lutTestApi = {
  getLutState: ({ editorStateRef, sourcePath, lutTool: { library, errors, grading, base, gradedTransformed, gradedId, gradedRevision, versionOf } }) => ({
    lut: editorStateRef.current.lut,
    // Graded with the LUT chosen now, by its file as the library has it (a switch,
    // or another file in its place, shows the previous one until the new grade lands).
    gradedReady: !!gradedTransformed && gradedId === editorStateRef.current.lut?.id && gradedRevision === versionOf(gradedId),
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
