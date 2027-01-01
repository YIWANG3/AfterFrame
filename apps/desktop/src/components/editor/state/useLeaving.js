// What is asked before the editor is left, with every edit there is in it (useKeptEdits): its
// Close and Escape, Back on a phone, another library, the window closed, the app quit or
// updated (electron/closing.js), the page loaded again. They all go by the same answer
// (openEdits.js).
//
//  - What is being written is waited for, behind a question that says so: nothing is changed
//    meanwhile. It can be cancelled, and the editor stays. So it does where a file could not be
//    written, which was said. Nor need it be waited for: a drive that is gone never ends one.
//  - Then the user is asked, once, about what is in no file. The one that is open can be saved
//    from there. Another is shown instead: it is saved as any is, with it on the stage.

import { useEffect, useRef } from "react";
import api from "../../../api";
import { fileName } from "../../../utils/format";
import { Spinner } from "../../../ui";
import { choose, isAsking } from "../../confirm";
import { answerForEdits, areEditsAtStake } from "../openEdits";
import { until } from "./until";

// A save that is over in a moment is waited for without a word.
const SAID_AFTER_MS = 250;
// How long the editor stays for a template that was picked and waits for a logo or a font.
const TURN_LIMIT_MS = 1000;

/**
 * @param {object} options
 *   open: whether the editor is
 *   unsaved(), keeps(owner), whyNot(owner, path): useKeptEdits's; close(): closes it
 *   writing: what writes files, each { isBusy(), failures() }; isChoosing: whether one of them
 *     has a system dialog open
 *   isIdle(): nothing is being dragged; settle(): what is on its way becomes a step;
 *   inTurn(task): useTurns's, whose end is waited for
 *   saveAs(): Promise, once that is over; isSaving: whether a file that was picked is being
 *     written; onShow(owners): another of the kept edits is opened, the
 *     first of these that can be
 */
export function useLeaving(options) {
  const latest = useRef(null);
  latest.current = options;
  const askingRef = useRef(null); // the question going on, a promise of its answer
  const toldRef = useRef(null); // whether there is something to lose, as main knows it
  const { open } = options;

  useEffect(() => {
    if (!open) return undefined;
    const mayLeave = () => {
      askingRef.current ??= ask(() => latest.current).finally(() => { askingRef.current = null; });
      return askingRef.current;
    };
    const takeBack = answerForEdits({
      mayLeave,
      close: () => latest.current.close(),
      async settled() {
        const isFree = () => !askingRef.current && !isWriting(latest.current) && latest.current.isIdle();
        do {
          await until(isFree);
          await latest.current.inTurn(() => {});
        } while (!isFree()); // something else was begun meanwhile
        latest.current.settle();
      },
      isAtStake: () => isAtStake(latest.current),
      keeps: (opening) => latest.current.keeps(opening),
      whyNot: (...of) => latest.current.whyNot(...of),
    });
    const stopListening = holdClosing(mayLeave);
    toldRef.current = null;
    return () => {
      takeBack();
      stopListening();
    };
  }, [open]);

  // After every render, as what is edited is drawn: Windows does not wait for an answer.
  useEffect(() => {
    if (!open || !api.has("holdClosing")) return;
    const is = isAtStake(latest.current);
    if (is === toldRef.current) return;
    toldRef.current = is;
    void api.holdClosing(true, is);
  });
}

const writingNow = ({ writing }) => writing.filter(({ isBusy }) => isBusy()).length;
const isWriting = (options) => writingNow(options) > 0;
const isAtStake = (options) => isWriting(options) || options.unsaved().length > 0;
const failuresOf = ({ writing }) => writing.reduce((sum, { failures }) => sum + failures(), 0);

// The window and the app ask first, for as long as the editor is open. In a browser the page can
// only say that there is something to lose: the question is the browser's.
function holdClosing(mayLeave) {
  if (!api.has("holdClosing")) {
    const keep = (event) => { if (areEditsAtStake()) event.preventDefault(); };
    window.addEventListener("beforeunload", keep);
    return () => window.removeEventListener("beforeunload", keep);
  }
  // Answered whatever happens: until then nobody is asked again.
  const answer = () => mayLeave().catch((error) => {
    console.error("[editor] could not ask before closing", error);
    return false;
  }).then((ok) => api.answerClosing(ok));
  const stop = api.onClosing(() => { void answer(); });
  return () => {
    stop();
    void api.holdClosing(false);
  };
}

async function ask(now) {
  // A question of its own is open, or the system's dialog for a save: that is to be answered
  // first, where there is anything to lose.
  if (isAsking() || now().isChoosing) return !isWriting(now()) && !now().unsaved().length;
  now().settle();
  await Promise.race([now().inTurn(() => {}), new Promise((resolve) => { setTimeout(resolve, TURN_LIMIT_MS); })]);
  const { t } = now();
  const cancelLabel = t("actions.cancel", { ns: "common" });
  if (isWriting(now())) {
    const failed = failuresOf(now());
    if (!(await written())) return false;
    if (failuresOf(now()) > failed) return false;
    now().settle(); // a save that waited let go of the edit meanwhile
  }
  return aboutUnsaved();

  async function aboutUnsaved() {
    const left = now().unsaved();
    if (!left.length) return true;
    const isThisOne = left.length === 1 && left[0].isOpen;
    const answer = await choose({
      title: left.length === 1 ? t("overlay.leave.one", { name: fileName(left[0].output?.image_path) }) : t("overlay.leave.many", { count: left.length }),
      message: t("overlay.leave.lost"),
      choices: [
        isThisOne ? { id: "save", label: t("overlay.saveAs") } : { id: "show", label: t("overlay.leave.show") },
        { id: "discard", label: t("overlay.leave.discard"), danger: true },
      ],
      cancelLabel,
    });
    if (answer === "discard") return true;
    if (answer === "show") now().onShow(left.filter(({ isOpen }) => !isOpen).map(({ owner }) => owner));
    if (answer !== "save") return false;
    const failed = failuresOf(now());
    let isDone = false;
    const saving = now().saveAs().finally(() => { isDone = true; });
    // Once the file is picked it is waited for as any is. An export can have been begun beside it.
    await Promise.race([saving, until(() => isDone || now().isSaving)]);
    if (isWriting(now()) && !(await written())) return false;
    if (failuresOf(now()) > failed) return false;
    return isWriting(now()) ? aboutUnsaved() : !now().unsaved().length;
  }

  // Whether to go on: it came to its end, or the user won't wait for that, and is asked about
  // what is in no file without it.
  async function written() {
    let isOver = false;
    const over = until(() => !isWriting(now())).then(() => { isOver = true; });
    await Promise.race([over, new Promise((resolve) => { setTimeout(resolve, SAID_AFTER_MS); })]);
    const picked = isOver ? null : await choose({
      icon: Spinner, title: t("overlay.leave.saving", { count: writingNow(now()) }),
      choices: [{ id: "go", label: t("overlay.leave.dontWait") }], cancelLabel, until: over,
    });
    return isOver || picked === "go";
  }
}
