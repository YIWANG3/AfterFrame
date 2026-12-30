// The frame round the photo put on, taken away, and the camera it plays back on changed. What
// one is drawn with (logos, fonts, a LUT's grade) comes first, and those that wait are made in
// the order they were asked for (useTurns).

import { FRAME_ID } from "../../../../shared/editRecipe.mjs";
import { sameOutputShape } from "../doc/canvasCommands";
import { componentFromBuiltin, componentFromUserTemplate } from "../doc/components";
import { applyTemplate as withTemplate, frameOf, setMockup as withMockup } from "../doc/frameCommands";
import { isUserTemplate } from "../frameUserTemplates";

/**
 * @param {object} options
 *   editRef, applyTemplate, removeFrame, setMockup: useEditDocument's
 *   turns: useTurns's
 *   prepare: useLayoutEnv's
 *   dropFrameChanges(): useBoardCommands'
 *   fit(): the view fitted to what is saved (useStageView)
 *   setSelectedIds: the editor's
 *   clearHover(): nothing is pointed at any more
 *   stickerImageCache: the pictures a save draws the logos from
 * @returns {object} letGoOfFrameElements, changeFrame, frameCommand, applyFramePreset,
 *   clearFramePreset, changeMockup, each described where it is
 */
export function useFrameCommands({
  editRef, applyTemplate, removeFrame, setMockup, turns, prepare, dropFrameChanges, fit, setSelectedIds, clearHover, stickerImageCache,
}) {
  // A template's elements have the same ids in every template, so one still selected
  // once another template is there would be that one's (a Delete would take its line away).
  function letGoOfFrameElements() {
    setSelectedIds((ids) => {
      const kept = [...ids].filter((id) => !id.startsWith(`${FRAME_ID}/`));
      return kept.length === ids.size ? ids : new Set(kept);
    });
  }

  // A command of the frame's, as one step: the view fitted again where the output has
  // another shape. `put`: a template put on or taken away, which fits the view whatever its
  // shape and lets go of the elements that were selected; the pointer's outline goes with the
  // panel it was over.
  function changeFrame(command, { put = false } = {}) {
    const { doc: before } = editRef.current;
    command();
    if (put || !sameOutputShape(before, editRef.current.doc)) fit();
    if (!put) return;
    letGoOfFrameElements();
    clearHover();
  }

  // A command of the frame's once what it makes of the edit there is then can be drawn
  // whole (useLayoutEnv.prepare), with the photo's EXIF as a frame has it. The logos'
  // pictures go where a save draws them from, those it asks for as it is made too. In turn
  // with the frame's other changes, and nothing once it is dropped.
  // `made(doc, exif)`: the document; `command(exif, env)`: the step that makes it, `env` what
  // that is laid out with.
  function frameCommand(made, command, options) {
    return turns.take(async (dropped) => {
      const ready = await prepare((exif) => made(editRef.current.doc, exif), { isWanted: () => !dropped() });
      if (!ready || dropped()) return;
      changeFrame(() => command(ready.exif, ready.env), options);
      for (const [src, picture] of ready.pictures) stickerImageCache.set(src, picture);
    });
  }

  // A template on, in place of the one there is: what the user put on the artboard stays.
  function applyFramePreset(tpl) {
    const component = isUserTemplate(tpl) ? componentFromUserTemplate(tpl) : componentFromBuiltin(tpl);
    return frameCommand(
      (doc, exif) => withTemplate(doc, component, { exif }),
      (exif) => applyTemplate(component, { exif }),
      { put: true },
    );
  }

  // The template taken away, with its margins and background, at once: what still waits
  // to change the frame is not wanted any more. What the user put on the artboard stays.
  function clearFramePreset() {
    dropFrameChanges();
    changeFrame(() => removeFrame(), { put: true });
  }

  // The camera. Its display's corners, its exposure and its reflection move nothing: a
  // slider shows them on its way (`live`), and is a step once it is let go of. Another
  // camera, or another way of holding it, is laid out again, as a template is.
  function changeMockup(patch, { live = false } = {}) {
    if (!frameOf(editRef.current.doc)?.params.mockup) return;
    if (Object.keys(patch).every((key) => key === "exposure" || key === "reflection" || key === "radius")) {
      setMockup(patch, { live });
      return;
    }
    frameCommand((doc, exif) => withMockup(doc, patch, { exif }), (exif) => setMockup(patch, { exif }));
  }

  return { letGoOfFrameElements, changeFrame, frameCommand, applyFramePreset, clearFramePreset, changeMockup };
}
