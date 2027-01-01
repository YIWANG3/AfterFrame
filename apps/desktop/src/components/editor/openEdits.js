// The edits in the editor, as the rest of the app asks after them before it leaves them: to
// close the editor, open another library, close the window, quit, load the page again. The
// editor answers for as long as it is open (state/useLeaving.js). With none open there is
// nothing to ask.

let editor = null;

/** @param {{ mayLeave(): Promise<boolean>, settled(): Promise<void>, isAtStake(): boolean, keeps(opening): boolean }} answers
 *  @returns what takes them back */
export function answerForEdits(answers) {
  editor = answers;
  return () => { if (editor === answers) editor = null; };
}

/** Whether the editor can go with all that is open in it: what is being written is waited for, and
 *  the user is asked about what is in no file. One question, however many ask at once. */
export const mayLeaveEdits = async () => (editor ? editor.mayLeave() : true);

/** Once another photo can take the place of the one that is open: nothing of it is in hand or
 *  being written. */
export const editsSettled = async () => editor?.settled();

/** Whether something would be lost, or is being written, if the editor closed now. */
export const areEditsAtStake = () => editor?.isAtStake() ?? false;

/** Whether the edit of an opening (useOpening.js, openingOf) goes on where it was left. */
export const isEditKept = (opening) => editor?.keeps(opening) ?? false;
