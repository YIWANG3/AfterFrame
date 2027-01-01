// The edits in the editor, as the rest of the app asks after them before it leaves them: to
// close the editor, open another library, close the window, quit, load the page again. The
// editor answers for as long as it is open (state/useLeaving.js). With none open there is
// nothing to ask.

let editor = null;

/** @param {{ mayLeave(): Promise<boolean>, close(): void, settled(isWanted): Promise<void>, isAtStake(): boolean,
 *    keeps(opening): boolean, whyNot(opening, path): Promise<string|null> }} answers
 *  @returns what takes them back */
export function answerForEdits(answers) {
  editor = answers;
  return () => { if (editor === answers) editor = null; };
}

/** Whether the editor is closed, with all that is open in it: what is being written is waited for,
 *  and the user is asked about what is in no file. One question, however many ask at once. It is
 *  closed by then, so that nothing more is done in it while another library is opened. */
export async function leaveEdits() {
  if (!editor) return true;
  const { mayLeave, close } = editor;
  if (!(await mayLeave())) return false;
  close();
  return true;
}

/** Once another photo can take the place of the one that is open: nothing of it is in hand or
 *  being written. Or once isWanted() is false. */
export const editsSettled = async (isWanted) => editor?.settled(isWanted);

/** Whether something would be lost, or is being written, if the editor closed now. */
export const areEditsAtStake = () => editor?.isAtStake() ?? false;

/** Whether the edit of an opening (useOpening.js, openingOf) goes on where it was left. */
export const isEditKept = (opening) => editor?.keeps(opening) ?? false;

/** Why that one can't go on, "missing" or "changed": its photo's file, `path`, is not there or is
 *  another by now. Null where it can. */
export const whyNotKept = async (opening, path) => (await editor?.whyNot(opening, path)) ?? null;

let onTheirWay = 0;

/** Runs `work`, by which another library takes the place of this one (after leaveEdits): until it
 *  is over no photo opens in the editor, as what was edited of it would be gone with this one. */
export async function withoutEditor(work) {
  onTheirWay += 1;
  try {
    return await work();
  } finally {
    onTheirWay -= 1;
  }
}

/** Whether that is going on. */
export const isLibraryOnItsWay = () => onTheirWay > 0;
