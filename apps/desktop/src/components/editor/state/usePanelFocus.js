// The keys' focus in the right card, where a panel gives way to another (docs/focus-design.md,
// rule 1): it goes on to a control of what comes, not to the page. The pointer's is given up
// where it was (ui/pointerFocus.js).
//
// Two ways. What opens or closes a panel names the control the focus goes to (`hand`): a
// page's way back, and then the row the page was opened from. Whatever else takes the control
// the keys are on (Clear, Reset, an undo, Escape, a row picked) leaves it to the card's own
// rule: on to the template that is on if there is one, else to the first template, else to the
// first control. After the panels' own hand-offs (TemplateSection, TemplateHeader,
// LayerInspector), which run first. A focus the pointer gave, or one taken out of the card, is
// the user's where they put it; and so is one a control still there gave up on purpose (a
// field's Enter: rule 3), which is the page's.

import { useEffect, useLayoutEffect, useRef } from "react";
import { POINTER_FOCUS_ATTR } from "../../../ui/buttonLike";
import { keyboardFocused } from "../../../ui/layers";
import { shouldIgnoreKey } from "../keys";

const firstControlOf = (panel) => (
  panel?.querySelector('[data-frame-template] > button[aria-current="true"]')
  ?? panel?.querySelector("[data-frame-template] > button")
  ?? panel?.querySelector("button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)")
);

/**
 * @param {object} editor
 *   open: whether the editor is; owner: what tells one opening of a photo from the next
 *   cardRef: the right card, whose panel shown is its [data-editor-panel]
 *   rootRef: the editor
 * @returns {{ hand }} hand({ panel, testId }, { button, byKeys }): the focus goes to the
 *   control `testId` of the editor, or to the panel's first, once `panel` is shown (with none,
 *   with the next commit). Only of a press of the keys: on `button` where one was pressed, else
 *   where they are in the card, or as `byKeys` says. It is over with that commit, a press of
 *   the pointer, another opening
 */
export function usePanelFocus({ open, owner, cardRef, rootRef }) {
  const handedRef = useRef(null);
  const areKeysInRef = useRef(false);
  // The pointer pressed last, and no key since: a button that has the keys' focus, clicked,
  // keeps it (ui/pointerFocus.js), but that is no press of the keys.
  const isPointersRef = useRef(false);
  const lastRef = useRef(null); // the control of the card that had the focus last
  // One the panel shown has: what is hidden (the repaint page keeps its state so) is gone too.
  const shownPanel = () => cardRef.current?.querySelector("[data-editor-panel]") ?? null;
  const isShown = (control) => !!control && !!shownPanel()?.contains(control);

  useEffect(() => {
    const card = cardRef.current;
    if (!open || !card) return undefined;
    const into = ({ target }) => {
      areKeysInRef.current = !target.hasAttribute(POINTER_FOCUS_ATTR);
      lastRef.current = target;
    };
    const out = ({ target, relatedTarget }) => {
      if (relatedTarget) {
        if (!card.contains(relatedTarget)) areKeysInRef.current = false;
        return;
      }
      // Chromium blurs a control it removes while it is still connected: whether it went is
      // known once what removed it is done. One still there gave the focus up, and the page
      // has it, though nothing is drawn again before a later key takes a panel away.
      queueMicrotask(() => {
        if (lastRef.current === target && isShown(target)) areKeysInRef.current = false;
      });
    };
    const pressed = () => {
      isPointersRef.current = true;
      areKeysInRef.current = false;
      handedRef.current = null;
    };
    // Return held down is one press. Chromium clicks a button for each repeat, and a text takes
    // a line for each: a page opened by it would be closed by the way back it is handed to, and
    // the words of a new text written over. Only in the field it was pressed in does it go on.
    let field = null;
    const onKey = (event) => {
      isPointersRef.current = false;
      if (event.key !== "Enter") return;
      if (!event.repeat) field = shouldIgnoreKey(event) ? event.target : null;
      else if (event.target !== field) event.preventDefault();
    };
    card.addEventListener("focusin", into);
    card.addEventListener("focusout", out);
    document.addEventListener("pointerdown", pressed, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      // Nor is it where the user is once the editor is closed, or opened again.
      areKeysInRef.current = false;
      lastRef.current = null;
      card.removeEventListener("focusin", into);
      card.removeEventListener("focusout", out);
      document.removeEventListener("pointerdown", pressed, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => () => { handedRef.current = null; }, [owner]);

  useLayoutEffect(() => {
    const panel = shownPanel();
    const handed = handedRef.current;
    if (handed && (!handed.panel || handed.panel === panel?.dataset.editorPanel)) {
      handedRef.current = null;
      areKeysInRef.current = false; // the focus says so again where it goes into the card
      const named = handed.testId && rootRef.current?.querySelector(`[data-testid="${handed.testId}"]`);
      (named || firstControlOf(panel))?.focus();
      return;
    }
    if (!areKeysInRef.current) return;
    const focused = document.activeElement;
    // Hidden with its panel in this commit, a control has the focus still.
    if (focused && focused !== document.body && focused !== lastRef.current) return;
    if (isShown(lastRef.current)) {
      // It is there: it has the focus, or gave it up before the focusout's check says so.
      if (focused !== lastRef.current) areKeysInRef.current = false;
      return;
    }
    areKeysInRef.current = false;
    firstControlOf(panel)?.focus();
  });

  function hand({ panel = null, testId = null }, {
    button = null,
    byKeys = button ? keyboardFocused(button) && !isPointersRef.current : areKeysInRef.current,
  } = {}) {
    handedRef.current = byKeys ? { panel, testId } : null;
  }
  return { hand };
}
