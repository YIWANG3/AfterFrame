import { describe, expect, it } from "vitest";
import { attachTypingUndo, createTypingRuns, deletesByWordOrLine, endsStepInPlace, goesOnWithRun, historyKey } from "./typingUndo";

describe("goesOnWithRun (the narrow rule)", () => {
  const open = { open: true, caret: 5, lastType: "insertText", moved: false, afterCommit: false };
  const at = (inputType, start = 5, end = start) => ({ inputType, sel: { start, end } });
  const after = (lastType) => ({ ...open, lastType });
  it("typing at the caret the last change left goes on, a line break, a composition and a yank too", () => {
    expect(goesOnWithRun(open, at("insertText"))).toBe(true);
    expect(goesOnWithRun(open, at("insertLineBreak"))).toBe(true);
    expect(goesOnWithRun(open, at("insertCompositionText"))).toBe(true);
    expect(goesOnWithRun(open, at("insertFromYank")), "a Mac's Ctrl+Y, typed in as an insertText").toBe(true);
    expect(goesOnWithRun(after("deleteContentBackward"), at("insertText")), "typing after a delete").toBe(true);
    expect(goesOnWithRun(after("deleteWordBackward"), at("insertText")), "typing after a word delete").toBe(true);
  });
  it("deletes as Chromium groups them (TypingCommand): a forward Delete goes on with any typing, a Backspace after a backward delete, a word or line delete never", () => {
    // Measured on main: Home, "x", Delete, "y" is one step (B1); a Backspace then a Delete (B2);
    // ⌥⌫ then ⌫ (B3); two ⌥⌫, two ⌥⌦, two ⌘⌫ are two steps each (B11 to B13).
    expect(goesOnWithRun(open, at("deleteContentForward")), "a Delete after typing").toBe(true);
    expect(goesOnWithRun(after("deleteContentBackward"), at("deleteContentForward")), "a Delete after a Backspace").toBe(true);
    expect(goesOnWithRun(after("deleteContentForward"), at("deleteContentForward")), "a Delete after a Delete").toBe(true);
    expect(goesOnWithRun(after("deleteContentBackward"), at("deleteContentBackward")), "a Backspace after a Backspace").toBe(true);
    expect(goesOnWithRun(after("deleteWordBackward"), at("deleteContentBackward")), "a Backspace after a word delete").toBe(true);
    expect(goesOnWithRun(after("deleteSoftLineBackward"), at("deleteContentBackward")), "a Backspace after a line delete").toBe(true);
    expect(goesOnWithRun(open, at("deleteContentBackward")), "a Backspace after typing").toBe(false);
    expect(goesOnWithRun(after("deleteContentForward"), at("deleteContentBackward")), "a Backspace after a Delete").toBe(false);
    expect(goesOnWithRun(after("deleteWordForward"), at("deleteContentBackward")), "a Backspace after a forward word delete").toBe(false);
    for (const type of ["deleteWordBackward", "deleteWordForward", "deleteSoftLineBackward", "deleteSoftLineForward", "deleteHardLineBackward", "deleteHardLineForward"]) {
      expect(goesOnWithRun(open, at(type)), `${type} after typing`).toBe(false);
      expect(goesOnWithRun(after(type), at(type)), `${type} after another`).toBe(false);
      expect(goesOnWithRun(after("deleteContentBackward"), at(type)), `${type} after a Backspace`).toBe(false);
    }
    expect(goesOnWithRun({ ...open, afterCommit: true }, at("deleteContentForward")), "a Delete after an IME's commit").toBe(false);
  });
  it("Chromium's own boundaries stay", () => {
    expect(goesOnWithRun({ ...open, open: false }, at("insertText")), "after a paste, an undo, on entry").toBe(false);
    expect(goesOnWithRun(open, at("insertText", 3)), "the caret elsewhere").toBe(false);
    expect(goesOnWithRun(open, at("insertText", 2, 5)), "over a selection").toBe(false);
    expect(goesOnWithRun({ ...open, moved: true }, at("insertText")), "the caret moved, even back").toBe(false);
    expect(goesOnWithRun({ ...open, moved: true }, at("deleteContentForward")), "a Delete after a move").toBe(false);
    expect(goesOnWithRun({ ...open, afterCommit: true }, at("insertText")), "typing after an IME's commit").toBe(false);
    // Two IME words in a row are two of Chromium's steps (main: "ab你好世界" took two presses).
    expect(goesOnWithRun({ ...open, afterCommit: true }, at("insertCompositionText")), "a composition after one").toBe(false);
    for (const type of ["insertFromPaste", "insertFromDrop", "insertReplacementText", "insertTranspose", "deleteByCut", "deleteByDrag", "historyUndo"]) {
      expect(goesOnWithRun(open, at(type)), type).toBe(false);
    }
    // ⌥⌫ over a selection: a DeleteSelectionCommand, no typing step open after it (begin closes
    // the run), though it says deleteContentBackward (the fifth review's R8, W1, W3, W4, W8).
    const afterSelectionDeleted = { ...open, open: false, lastType: "deleteContentBackward" };
    expect(goesOnWithRun(afterSelectionDeleted, at("deleteContentBackward")), "a Backspace after a word delete over a selection").toBe(false);
    expect(goesOnWithRun(afterSelectionDeleted, at("insertText")), "a letter after one").toBe(false);
    expect(goesOnWithRun({ ...afterSelectionDeleted, lastType: "deleteContentForward" }, at("insertText")), "a letter after ⌥⌦ over one").toBe(false);
  });
  it("an IME's word, and an insertText no key made, go on at the selection the IME set, the caret not moved: Chromium's step goes on over it (TypingCommand::InsertText)", () => {
    // The fourth review's 982: "l", Delete, then a composition replacing "lo" (3 to 5): one step
    // of Chromium's, its undo back to "Hello" with 3 to 5 selected.
    expect(goesOnWithRun(after("deleteContentForward"), at("insertCompositionText", 3, 5)), "a composition over a range").toBe(true);
    expect(goesOnWithRun(open, at("insertCompositionText", 2)), "a composition at another caret").toBe(true);
    expect(goesOnWithRun(open, { ...at("insertText", 3, 5), byKey: false }), "an IME's commit over a range").toBe(true);
    expect(goesOnWithRun(open, { ...at("insertText", 3, 5), byKey: true }), "a key over a selection").toBe(false);
    expect(goesOnWithRun({ ...open, moved: true }, at("insertCompositionText", 3, 5)), "a composition after a caret move").toBe(false);
    expect(goesOnWithRun({ ...open, afterCommit: true }, { ...at("insertText", 3, 5), byKey: false }), "after a commit").toBe(false);
    expect(goesOnWithRun({ ...open, open: false }, at("insertCompositionText", 3, 5)), "no run open").toBe(false);
  });
  it("a drag-move's drop goes on with its delete (Editor::AppliedEditing makes the two one step), and nothing else does", () => {
    const dragged = { ...open, open: false, caret: 6, lastType: "deleteByDrag" };
    expect(goesOnWithRun(dragged, at("insertFromDrop", 0))).toBe(true);
    expect(goesOnWithRun(dragged, at("insertText", 6)), "typed after a drag's delete").toBe(false);
    expect(goesOnWithRun(open, at("insertFromDrop")), "a drop after typing").toBe(false);
    expect(goesOnWithRun({ ...open, lastType: "insertFromDrop", open: false }, at("insertText")), "typed after a drop").toBe(false);
  });
});

describe("historyKey", () => {
  // keyCode as Chromium gives it for a letter key: the letter's capital (windowsKeyCode).
  const key = (k, mods = {}) => ({ key: k, keyCode: k.length === 1 ? k.toUpperCase().charCodeAt(0) : 0, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false, ...mods });
  it("a Mac's ⌘Z and ⇧⌘Z, nothing else", () => {
    expect(historyKey(key("z", { metaKey: true }), true)).toBe("undo");
    expect(historyKey(key("Z", { metaKey: true, shiftKey: true }), true)).toBe("redo");
    expect(historyKey(key("z", { ctrlKey: true }), true), "Ctrl+Z").toBe(null);
    expect(historyKey(key("z", { metaKey: true, ctrlKey: true }), true)).toBe(null);
    expect(historyKey(key("z", { metaKey: true, altKey: true }), true)).toBe(null);
    expect(historyKey(key("y", { metaKey: true }), true)).toBe(null);
    expect(historyKey(key("z", { metaKey: true, isComposing: true }), true), "an IME's").toBe(null);
    expect(historyKey(key("z"), true)).toBe(null);
  });
  it("elsewhere Ctrl+Z, and Ctrl+Y or Ctrl+Shift+Z: Chromium's own bindings", () => {
    expect(historyKey(key("z", { ctrlKey: true }), false)).toBe("undo");
    expect(historyKey(key("y", { ctrlKey: true }), false)).toBe("redo");
    expect(historyKey(key("Z", { ctrlKey: true, shiftKey: true }), false)).toBe("redo");
    expect(historyKey(key("Y", { ctrlKey: true, shiftKey: true }), false)).toBe(null);
    expect(historyKey(key("z", { ctrlKey: true, altKey: true }), false), "AltGr's").toBe(null);
    expect(historyKey(key("z", { metaKey: true }), false), "the Windows key").toBe(null);
    expect(historyKey(key("z", { ctrlKey: true, isComposing: true }), false)).toBe(null);
  });
  it("elsewhere by the key's code, as Chromium binds them: a layout whose Z and Y keys type other letters too", () => {
    // A Russian layout: the Z key types "я" and the Y key "н", their codes still 'Z' and 'Y'.
    expect(historyKey(key("я", { ctrlKey: true, keyCode: 90 }), false)).toBe("undo");
    expect(historyKey(key("Я", { ctrlKey: true, shiftKey: true, keyCode: 90 }), false)).toBe("redo");
    expect(historyKey(key("н", { ctrlKey: true, keyCode: 89 }), false)).toBe("redo");
    expect(historyKey(key("z", { ctrlKey: true, keyCode: 89 }), false), "a \"z\" on another key: Chromium's redo").toBe("redo");
    expect(historyKey(key("я", { ctrlKey: true, keyCode: 81 }), false), "another key's code").toBe(null);
  });
});

describe("deletesByWordOrLine", () => {
  const key = (k, mods = {}) => ({ key: k, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods });
  it("on a Mac, Backspace or Delete with ⌥ (Ctrl too) or with ⌘ and no Ctrl: AppKit's deleteWordBackward:, deleteWordForward: and deleteToBeginningOfLine: (measured over a selection: ⌥⌫, ⌃⌥⌫, ⌥⌦, ⌘⌫, ⇧ with each), not Ctrl+⌫", () => {
    // StandardKeyBinding.dict: "~^?" and "~^^?" (⌥⌫, ⌃⌥⌫) deleteWordBackward:, ⌥⌦ deleteWordForward:,
    // "@^?" (⌘⌫) deleteToBeginningOfLine:; Playwright's macEditingCommands the same, ⇧ with each
    // (the verify round's probe 970: K1, K2, K7, K10, K11, K19). ⌃⌥⌦, ⌥⌘⌫ and ⌘⌦ (⇧ or ⌥ too)
    // are bound to nothing and delete nothing (K3 to K6, K14): counted, they change nothing.
    for (const [k, mods] of [
      ["Backspace", { altKey: true }], ["Delete", { altKey: true }], ["Backspace", { metaKey: true }], ["Delete", { metaKey: true }],
      ["Backspace", { altKey: true, shiftKey: true }], ["Delete", { altKey: true, shiftKey: true }], ["Backspace", { metaKey: true, shiftKey: true }],
      ["Backspace", { ctrlKey: true, altKey: true }], ["Backspace", { ctrlKey: true, altKey: true, shiftKey: true }],
      ["Delete", { ctrlKey: true, altKey: true }], ["Backspace", { altKey: true, metaKey: true }],
    ]) {
      expect(deletesByWordOrLine(key(k, mods), true), `${JSON.stringify(mods)} ${k}`).toBe(true);
    }
    // Typing over a selection, as Chromium has it (the fifth review's R5, R7, W6; 970's K8, K13,
    // K15 to K18): a plain Backspace or Delete, Ctrl+H, Ctrl+D; and Ctrl+⌫ (⇧ too), a Mac's delete
    // by character. Ctrl+⌘⌫ and Ctrl+⌦ are bound to nothing. Ctrl+K is no key of these: its delete
    // says deleteHardLineForward, which `begin` takes as one over a selection by itself. ⌃⌥H is
    // deleteWordBackward: too ("~^H"), not counted: Playwright cannot send it (not measured).
    for (const [k, mods] of [
      ["Backspace"], ["Delete"], ["Backspace", { shiftKey: true }], ["h", { ctrlKey: true }], ["d", { ctrlKey: true }], ["k", { ctrlKey: true }],
      ["Backspace", { ctrlKey: true }], ["Backspace", { ctrlKey: true, shiftKey: true }], ["Backspace", { ctrlKey: true, metaKey: true }],
      ["Delete", { ctrlKey: true }], ["h", { ctrlKey: true, altKey: true }], ["a", { altKey: true }],
    ]) {
      expect(deletesByWordOrLine(key(k, mods), true), `${JSON.stringify(mods || {})} ${k}`).toBe(false);
    }
  });
  it("elsewhere Ctrl+Backspace and Ctrl+Delete, Chromium's own (not measured)", () => {
    expect(deletesByWordOrLine(key("Backspace", { ctrlKey: true }), false)).toBe(true);
    expect(deletesByWordOrLine(key("Delete", { ctrlKey: true }), false)).toBe(true);
    for (const [k, mods] of [["Backspace"], ["Delete"], ["Backspace", { altKey: true }], ["Backspace", { metaKey: true }], ["Backspace", { ctrlKey: true, altKey: true }], ["h", { ctrlKey: true }]]) {
      expect(deletesByWordOrLine(key(k, mods), false), `${JSON.stringify(mods || {})} ${k}`).toBe(false);
    }
  });
  it("a keydown with no key (autofill's) is none", () => {
    expect(deletesByWordOrLine({ ctrlKey: false, metaKey: false, altKey: true, shiftKey: false }, true)).toBe(false);
  });
});

describe("endsStepInPlace", () => {
  const key = (k, mods = {}) => ({ key: k, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods });
  it("on a Mac, the keys measured to end Chromium's typing step where the caret stays", () => {
    // Measured on main's renderer (the key probe): at the end of a one-line text, at its start
    // and at a line's start.
    const ends = [
      ["End"], ["End", { shiftKey: true }], ["e", { ctrlKey: true }], ["E", { ctrlKey: true, shiftKey: true }],
      ["ArrowRight", { metaKey: true }], ["ArrowRight", { ctrlKey: true }], ["ArrowDown", { metaKey: true }],
      ["ArrowDown", { altKey: true }], ["ArrowDown"], ["ArrowDown", { shiftKey: true }], ["n", { ctrlKey: true }],
      ["Home"], ["Home", { shiftKey: true }], ["a", { ctrlKey: true }], ["ArrowLeft", { metaKey: true }],
      ["ArrowLeft", { ctrlKey: true }], ["ArrowUp", { metaKey: true }], ["ArrowUp", { altKey: true }], ["ArrowUp"],
      ["ArrowUp", { shiftKey: true }], ["p", { ctrlKey: true }],
      // ⇧ with them (the third review's key probe): at the end, at the start, at a line's.
      ["ArrowRight", { metaKey: true, shiftKey: true }], ["ArrowDown", { metaKey: true, shiftKey: true }],
      ["ArrowDown", { altKey: true, shiftKey: true }], ["N", { ctrlKey: true, shiftKey: true }],
      ["ArrowRight", { ctrlKey: true, shiftKey: true }], ["ArrowLeft", { metaKey: true, shiftKey: true }],
      ["ArrowUp", { metaKey: true, shiftKey: true }], ["ArrowUp", { altKey: true, shiftKey: true }],
      ["A", { ctrlKey: true, shiftKey: true }], ["P", { ctrlKey: true, shiftKey: true }],
      ["ArrowLeft", { ctrlKey: true, shiftKey: true }],
    ];
    for (const [k, mods] of ends) expect(endsStepInPlace(key(k, mods), true), `${JSON.stringify(mods || {})} ${k}`).toBe(true);
  });
  it("not a key measured to go on where the caret stays, nor one that deletes, nor a letter", () => {
    const goesOn = [
      ["ArrowRight"], ["ArrowRight", { shiftKey: true }], ["ArrowLeft"], ["ArrowLeft", { shiftKey: true }],
      ["ArrowRight", { altKey: true }], ["PageDown"], ["PageDown", { shiftKey: true }], ["PageUp"],
      ["v", { ctrlKey: true }], ["ArrowDown", { ctrlKey: true }], ["ArrowUp", { ctrlKey: true }],
      ["ArrowRight", { altKey: true, shiftKey: true }], ["F", { ctrlKey: true, shiftKey: true }],
      ["B", { ctrlKey: true, shiftKey: true }], ["ArrowDown", { ctrlKey: true, shiftKey: true }],
      ["ArrowUp", { ctrlKey: true, shiftKey: true }], ["End", { metaKey: true }], ["End", { altKey: true }],
      ["Home", { metaKey: true }], ["Home", { altKey: true }], ["ArrowRight", { ctrlKey: true, altKey: true }],
      ["ArrowLeft", { ctrlKey: true, altKey: true }], ["ArrowRight", { ctrlKey: true, metaKey: true }],
      ["Shift", { shiftKey: true }], ["h", { ctrlKey: true }], ["l", { ctrlKey: true }],
    ];
    for (const [k, mods] of goesOn) expect(endsStepInPlace(key(k, mods), true), `${JSON.stringify(mods || {})} ${k}`).toBe(false);
    expect(endsStepInPlace(key("f", { ctrlKey: true }), true), "Ctrl+F").toBe(false);
    expect(endsStepInPlace(key("b", { ctrlKey: true }), true), "Ctrl+B").toBe(false);
    expect(endsStepInPlace(key("d", { ctrlKey: true }), true), "Ctrl+D deletes").toBe(false);
    expect(endsStepInPlace(key("k", { ctrlKey: true }), true), "Ctrl+K deletes").toBe(false);
    expect(endsStepInPlace(key("e", { ctrlKey: true, metaKey: true }), true)).toBe(false);
    expect(endsStepInPlace(key("e"), true), "a letter").toBe(false);
  });
  it("off a Mac, none (not measured: such a key's two steps are taken in one press, never more)", () => {
    for (const k of ["End", "Home", "ArrowDown", "ArrowUp", "PageDown"]) expect(endsStepInPlace(key(k), false), k).toBe(false);
    expect(endsStepInPlace(key("e", { ctrlKey: true }), false)).toBe(false);
  });
  it("a keydown with no key (autofill's) is none, and does not throw", () => {
    expect(endsStepInPlace({ metaKey: false, ctrlKey: false, altKey: false, shiftKey: false }, true)).toBe(false);
  });
});

// A box and the page's one undo stack as Chromium keeps them, as far as the loop sees. Typing
// adds to the step open for it as TypingCommand does: an insertText or a forward Delete to any
// open step, a Backspace only to one whose last change was a backward delete, and a delete by
// word or line always makes a new step. Something closes it: a node taken out of the page (the
// box told of it, as its MutationObserver has it, unless the node was in a field's own inner
// tree), a caret move, an IME's commit, an undo. Another field's steps are under the box's (typed
// in before it got the focus). The box's selection is a caret, or a range an IME set.
function page(words, { fieldSteps = 1, ...limits } = {}) {
  const box = { text: words, caret: words.length, anchor: null };
  const field = { undone: 0, redone: 0 };
  const undos = Array.from({ length: fieldSteps }, () => ({ owner: "field" }));
  const redos = [];
  let open = null;
  let seen = false; // a node taken out the box was told of, since the change before
  const steps = [];
  const apply = (op) => { box.text = box.text.slice(0, op.at) + op.inserted + box.text.slice(op.at + op.removed.length); };
  const unapply = (op) => { box.text = box.text.slice(0, op.at) + op.removed + box.text.slice(op.at + op.inserted.length); };
  const selOf = () => ({ caret: box.caret, anchor: box.anchor });
  const putSel = (sel) => { box.caret = sel.caret; box.anchor = sel.anchor; };
  const told = () => { const was = seen; seen = false; return was; };
  // Chromium's undo or redo of its top step: whose it was, or null with none.
  const take = (command) => {
    open = null;
    const [from, to] = command === "undo" ? [undos, redos] : [redos, undos];
    const step = from.pop();
    if (!step) return null;
    to.push(step);
    if (step.owner === "field") {
      field[command === "undo" ? "undone" : "redone"] += 1;
      return "field";
    }
    if (command === "undo") {
      for (const op of [...step.ops].reverse()) unapply(op);
      putSel(step.selBefore);
    } else {
      for (const op of step.ops) apply(op);
      putSel(step.selAfter);
    }
    return "box";
  };
  const runs = createTypingRuns({
    read: () => ({ text: box.text, sel: box.anchor == null ? { start: box.caret, end: box.caret } : { start: Math.min(box.anchor, box.caret), end: Math.max(box.anchor, box.caret) } }),
    step(command) {
      steps.push(command);
      return take(command) === "box";
    },
    ...limits,
  });
  const newStep = () => {
    open = { owner: "box", ops: [], selBefore: selOf(), last: "insert" };
    undos.push(open);
    redos.length = 0;
  };
  // One change as the page makes it: its beforeinput, Chromium's step, its input. `takenOut`:
  // a node Chromium took out as it made it (an emptied box's <br>), which ends the step it went
  // on with, not one it began. `wordKey`: a key that deletes by word or line made it; over a
  // selection that is no typing action (a DeleteSelectionCommand: a step of its own, none open
  // after), though it says a delete by character. A delete to a paragraph's end (Ctrl+K) over a
  // selection is one too, and says so (deleteHardLineForward).
  const change = (inputType, op, { byKey = true, input = true, takenOut = false, wordKey = false } = {}) => {
    const overRange = box.anchor != null && box.anchor !== box.caret;
    const selectionDeleted = overRange && (wordKey || /^deleteHardLine/.test(inputType));
    runs.begin(inputType, byKey, told(), wordKey);
    const byWordOrLine = /^delete(Word|SoftLine|HardLine)/.test(inputType);
    const goesOn = open && !selectionDeleted && !byWordOrLine && (inputType !== "deleteContentBackward" || open.last === "backward");
    if (!goesOn) newStep();
    open.last = /^delete\w*Backward$/.test(inputType) ? "backward" : inputType.startsWith("delete") ? "forward" : "insert";
    apply(op);
    open.ops.push(op);
    box.caret = op.at + op.inserted.length;
    box.anchor = null;
    open.selAfter = selOf();
    const made = open;
    if ((takenOut && goesOn) || selectionDeleted) open = null;
    if (input) runs.changed({ during: takenOut });
    return made;
  };
  // Where ⌥⌫ goes back to: over spaces, then over the word.
  const wordStart = () => {
    let i = box.caret;
    while (i > 0 && box.text[i - 1] === " ") i -= 1;
    while (i > 0 && box.text[i - 1] !== " ") i -= 1;
    return i;
  };
  const p = {
    box, field, runs, steps,
    type(s, how) { for (const ch of s) change("insertText", { at: box.caret, removed: "", inserted: ch }, how); return p; },
    backspace(how) { change("deleteContentBackward", { at: box.caret - 1, removed: box.text[box.caret - 1], inserted: "" }, how); return p; },
    forwardDelete() { change("deleteContentForward", { at: box.caret, removed: box.text[box.caret], inserted: "" }); return p; },
    // ⌥⌫ at the caret: TypingCommand's, its step open after (the key a word delete's).
    wordBackspace() { const at = wordStart(); change("deleteWordBackward", { at, removed: box.text.slice(at, box.caret), inserted: "" }, { wordKey: true }); return p; },
    // A Mac's Ctrl+K at the caret: TypingCommand's too, to the paragraph's end.
    killToEnd() { change("deleteHardLineForward", { at: box.caret, removed: box.text.slice(box.caret), inserted: "" }); return p; },
    // A selection made by a key (⇧⌥← from the end: anchor the end): Chromium ends its typing step,
    // and the box sees the caret read differently.
    select(anchor, focus) {
      open = null;
      box.anchor = anchor;
      box.caret = focus;
      runs.settle();
      runs.caretAt({ start: Math.min(anchor, focus), end: Math.max(anchor, focus) });
      return p;
    },
    // The selection deleted by a key, which says deleteContentBackward or deleteContentForward
    // either way: a plain Backspace or Delete (Ctrl+H, Ctrl+D) is typing over it
    // (TypingCommand::DeleteKeyPressed: its step open after), a key that deletes by word or line
    // (⌥⌫, ⌃⌥⌫, ⌥⌦, ⌘⌫) is not. Ctrl+K's says deleteHardLineForward, and is not either.
    deleteSelection(inputType, { wordKey = false } = {}) {
      const from = Math.min(box.anchor, box.caret);
      const to = Math.max(box.anchor, box.caret);
      change(inputType, { at: from, removed: box.text.slice(from, to), inserted: "" }, { wordKey });
      return p;
    },
    // A caret key or a click: Chromium ends its typing step. The box sees the caret read
    // differently (as each key goes down and comes up, and as the selection changes); where it
    // stays, a key that ends the step there (End at the end) tells it (endsStepInPlace).
    move(at) {
      open = null;
      const stays = at === box.caret && box.anchor == null;
      box.caret = at;
      box.anchor = null;
      runs.settle();
      runs.caretAt({ start: at, end: at });
      if (stays) runs.moved();
      return p;
    },
    // Something else in the page taken out: Chromium ends its typing step, and the box is told
    // as its next change begins.
    removeANode() { open = null; seen = true; return p; },
    // One taken out of a field's own inner tree (an <input>'s): Chromium ends its step, the box
    // sees nothing.
    unseenRemoval() { open = null; return p; },
    // An IME's word: its compositionstart, its words in, its commit; the snapshot of it waits
    // for a task after compositionend, which the next key's beforeinput can run before. With
    // `over` [from, to], the IME first selects what the word replaces (no move the box sees):
    // Chromium's open step goes on over it, its starting selection moved there
    // (TypingCommand::InsertText).
    compose(s, { over = null } = {}) {
      if (over) { box.anchor = over[0]; box.caret = over[1]; }
      runs.begin("insertCompositionText", true, told());
      if (!open) newStep();
      else if (over) open.selBefore = selOf();
      const at = over ? over[0] : box.caret;
      const op = { at, removed: box.text.slice(at, over ? over[1] : at), inserted: s };
      apply(op);
      open.ops.push(op);
      box.caret = at + s.length;
      box.anchor = null;
      open.selAfter = selOf();
      open = null; // the next key begins a step of its own
      return p;
    },
    // A drag-move of [from, to] inside the box to `at` (an offset into the words without them):
    // its delete and its drop, one step of Chromium's (a DragAndDropCommand's), no typing step
    // open after.
    dragMove(from, to, at) {
      const moved = box.text.slice(from, to);
      box.anchor = from; box.caret = to;
      runs.begin("deleteByDrag", false, told());
      open = { owner: "box", ops: [], selBefore: selOf(), last: "drag" };
      undos.push(open);
      redos.length = 0;
      const del = { at: from, removed: moved, inserted: "" };
      apply(del);
      open.ops.push(del);
      box.caret = from; box.anchor = null;
      runs.changed();
      runs.begin("insertFromDrop", false, told());
      const ins = { at, removed: "", inserted: moved };
      apply(ins);
      open.ops.push(ins);
      box.anchor = at; box.caret = at + moved.length;
      open.selAfter = selOf();
      runs.changed();
      open = null;
      return p;
    },
    // A run start of the box's alone: told of a move Chromium never made (as a key the box took
    // for one that ends the step in place would, where it does not), its step going on.
    boxOnlyMove() { runs.moved(); return p; },
    // A key whose change never comes (Backspace with nothing before the caret, Delete with
    // nothing after it): its beforeinput, and no step of Chromium's, no input.
    noop(inputType) { runs.begin(inputType, true, told()); return p; },
    // A change whose input came with no beforeinput before it.
    unannounced(s) {
      const op = { at: box.caret, removed: "", inserted: s };
      if (!open) newStep();
      apply(op);
      open.ops.push(op);
      box.caret += s.length;
      open.selAfter = selOf();
      runs.changed({ before: told() });
      return p;
    },
    // A script writes into the box: no event, and Chromium's step stays open.
    write(s) { box.text += s; return p; },
    // Chromium drops the box's steps: the field's is on top.
    dropBoxSteps() { for (let i = undos.length - 1; i >= 0; i -= 1) if (undos[i].owner === "box") undos.splice(i, 1); open = null; return p; },
    // Chromium's own undo or redo of a step of the box's, no beforeinput to stop it (one it
    // sends none for): the box hears its input.
    chromium(command) {
      if (take(command) === "box") runs.followed(command === "undo" ? -1 : 1);
      return box.text;
    },
    undo() { steps.length = 0; runs.undo(); return box.text; },
    redo() { steps.length = 0; runs.redo(); return box.text; },
  };
  return p;
}

describe("createTypingRuns: the loop against Chromium's stack", () => {
  it("a run a node taken out split: one undo takes it back (two steps), one redo puts it back", () => {
    const p = page("Hello").type(" wor").removeANode().type("ld");
    expect(p.undo()).toBe("Hello");
    expect(p.steps).toEqual(["undo", "undo"]);
    expect(p.redo()).toBe("Hello world");
    expect(p.steps).toEqual(["redo", "redo"]);
    expect(p.redo(), "nothing more to redo").toBe("Hello world");
    expect(p.steps).toEqual([]);
    expect(p.field).toEqual({ undone: 0, redone: 0 });
  });

  it("a forward Delete after typing and a Backspace after a word delete go on with Chromium's step: no run start inside it, so the field under it is kept where the floor's words come back (C1, C2)", () => {
    // C1: Home, "H", Delete, "!": one step of Chromium's, its undo back to "Hello", the floor's
    // words. A run start before the Delete had the box take one more step: the field's.
    const p = page("Hello").move(0).type("H").forwardDelete().type("!");
    expect(p.box.text).toBe("H!ello");
    expect(p.undo()).toBe("Hello");
    expect(p.steps).toEqual(["undo"]);
    expect(p.undo()).toBe("Hello");
    expect(p.steps).toEqual([]);
    expect(p.field.undone).toBe(0);
    expect(p.redo()).toBe("H!ello");
    // C2: " world", the caret away and back, ⌥⌫, ⌫, " world!": [" world"], [⌥⌫ ⌫ " world!"].
    const q = page("Hello").type(" world").move(10).move(11).wordBackspace().backspace().type(" world!");
    expect(q.box.text).toBe("Hello world!");
    expect(q.undo()).toBe("Hello world");
    expect(q.steps).toEqual(["undo"]);
    expect(q.undo()).toBe("Hello");
    expect(q.undo()).toBe("Hello");
    expect(q.steps).toEqual([]);
    expect(q.field.undone).toBe(0);
    expect(q.redo()).toBe("Hello world");
    expect(q.redo()).toBe("Hello world!");
  });

  it("two word deletes in a row are two runs, as they are two of Chromium's steps: one press each, undo and redo (B11)", () => {
    const p = page("Hello").type(" big world").move(14).move(15).wordBackspace().wordBackspace();
    expect(p.box.text).toBe("Hello ");
    expect(p.undo()).toBe("Hello big ");
    expect(p.steps).toEqual(["undo"]);
    expect(p.undo()).toBe("Hello big world");
    expect(p.steps).toEqual(["undo"]);
    expect(p.undo()).toBe("Hello");
    expect(p.redo()).toBe("Hello big world");
    expect(p.redo()).toBe("Hello big ");
    expect(p.steps).toEqual(["redo"]);
    expect(p.redo()).toBe("Hello ");
    expect(p.field).toEqual({ undone: 0, redone: 0 });
  });

  it("a delete by word or line over a selection is a step of Chromium's own with none open after: the Backspace or the letter after it is a run of its own, one ⌘Z each (the fifth review's R8, W1, W3, W4)", () => {
    // R8: " big world", ⇧⌥← ("world", 15 to 10), ⌥⌫, ⌫: Chromium's [" big world"] [⌥⌫] [⌫].
    const p = page("Hello").type(" big world").select(15, 10).deleteSelection("deleteContentBackward", { wordKey: true }).backspace();
    expect(p.box.text).toBe("Hello big");
    expect(p.undo()).toBe("Hello big ");
    expect(p.steps).toEqual(["undo"]);
    expect(p.undo()).toBe("Hello big world");
    expect(p.steps).toEqual(["undo"]);
    expect(p.undo()).toBe("Hello");
    expect(p.undo()).toBe("Hello");
    expect(p.steps).toEqual([]);
    expect(p.redo()).toBe("Hello big world");
    expect(p.redo()).toBe("Hello big ");
    expect(p.redo()).toBe("Hello big");
    expect(p.field).toEqual({ undone: 0, redone: 0 });
    // W3: ⌥⌦ over it (deleteContentForward), then "x"; W1: ⌥⌫, then "x".
    for (const type of ["deleteContentForward", "deleteContentBackward"]) {
      const q = page("Hello").type(" big world").select(15, 10).deleteSelection(type, { wordKey: true }).type("x");
      expect(q.box.text, type).toBe("Hello big x");
      expect(q.undo(), type).toBe("Hello big ");
      expect(q.steps, type).toEqual(["undo"]);
      expect(q.undo(), type).toBe("Hello big world");
      expect(q.undo(), type).toBe("Hello");
      expect(q.field, type).toEqual({ undone: 0, redone: 0 });
    }
    // W8: ⌥⌫, a Delete that changes nothing, ⌫: the run stays closed over it.
    const r = page("Hello").type(" big world").select(15, 10).deleteSelection("deleteContentBackward", { wordKey: true })
      .noop("deleteContentForward").backspace();
    expect(r.undo()).toBe("Hello big ");
    expect(r.undo()).toBe("Hello big world");
    expect(r.field.undone).toBe(0);
  });

  it("a delete to a paragraph's end over a selection (a Mac's Ctrl+K, deleteHardLineForward) is one too: the letter after it, or the word typed back, is a run of its own (the verify round's K12, K20)", () => {
    // K12: " big world", ⇧⌥← ("world"), Ctrl+K, "x": Chromium's [" big world"] [Ctrl+K] [x].
    const p = page("Hello").type(" big world").select(15, 10).deleteSelection("deleteHardLineForward").type("x");
    expect(p.box.text).toBe("Hello big x");
    expect(p.undo()).toBe("Hello big ");
    expect(p.steps).toEqual(["undo"]);
    expect(p.undo()).toBe("Hello big world");
    expect(p.steps).toEqual(["undo"]);
    expect(p.undo()).toBe("Hello");
    expect(p.undo()).toBe("Hello");
    expect(p.steps).toEqual([]);
    expect(p.redo()).toBe("Hello big world");
    expect(p.redo()).toBe("Hello big ");
    expect(p.redo()).toBe("Hello big x");
    expect(p.field).toEqual({ undone: 0, redone: 0 });
    // K20: the word typed back, the words from before the delete again: one press each.
    const q = page("Hello").type(" big world").select(15, 10).deleteSelection("deleteHardLineForward").type("world");
    expect(q.box.text).toBe("Hello big world");
    expect(q.undo()).toBe("Hello big ");
    expect(q.steps).toEqual(["undo"]);
    expect(q.undo()).toBe("Hello big world");
    expect(q.undo()).toBe("Hello");
    expect(q.undo()).toBe("Hello");
    expect(q.field).toEqual({ undone: 0, redone: 0 });
    // At a caret it is TypingCommand's, a step of its own open after: the letter goes on with it.
    const r = page("Hello").type(" big world").move(10).killToEnd().type("x");
    expect(r.box.text).toBe("Hello big x");
    expect(r.undo()).toBe("Hello big world");
    expect(r.steps).toEqual(["undo"]);
    expect(r.undo()).toBe("Hello");
    expect(r.undo()).toBe("Hello");
    expect(r.field).toEqual({ undone: 0, redone: 0 });
  });

  it("a plain Backspace or Delete over a selection is typing: the Backspace after a Backspace, and the letter after a Delete, go on with it as Chromium's step does, so no run begins inside it (the fifth review's R5, R7, W6)", () => {
    // R5 and W6 (Ctrl+H): "abc", ⇧← ×3, ⌫, ⌫, "oabc": [abc] [⌫ ⌫ oabc], the run's start's words
    // back at its end.
    const p = page("Hello").type("abc").select(8, 5).deleteSelection("deleteContentBackward").backspace().type("oabc");
    expect(p.box.text).toBe("Helloabc");
    expect(p.undo()).toBe("Helloabc");
    expect(p.steps, "Chromium's one step").toEqual(["undo"]);
    expect(p.undo()).toBe("Hello");
    expect(p.undo()).toBe("Hello");
    expect(p.steps).toEqual([]);
    expect(p.field.undone).toBe(0);
    expect(p.redo()).toBe("Helloabc");
    expect(p.redo()).toBe("Helloabc");
    expect(p.steps).toEqual(["redo"]);
    // R7: "abc", ⇧← ×3, Delete, "x", ⌫: [abc] [Delete x] [⌫].
    const q = page("Hello").type("abc").select(8, 5).deleteSelection("deleteContentForward").type("x").backspace();
    expect(q.undo()).toBe("Hellox");
    expect(q.undo()).toBe("Helloabc");
    expect(q.steps).toEqual(["undo"]);
    expect(q.undo()).toBe("Hello");
    expect(q.field.undone).toBe(0);
  });

  it("a key that ends Chromium's step where the caret stays (End at the end) ends the run there", () => {
    const p = page("Hello").type("ab").move(7).type("cd");
    expect(p.undo()).toBe("Helloab");
    expect(p.undo()).toBe("Hello");
    expect(p.field.undone).toBe(0);
  });

  it("keeps Chromium's own boundaries: a delete after typing; typing after an IME's commit", () => {
    const p = page("Hello").type(" wor").removeANode().type("ldd").backspace().type("!");
    expect(p.undo()).toBe("Hello worldd");
    expect(p.undo()).toBe("Hello");
    const q = page("Hello").type(" ab").compose("你好").type("cd");
    expect(q.undo()).toBe("Hello ab你好");
    expect(q.steps).toEqual(["undo"]);
    expect(q.undo()).toBe("Hello");
    expect(q.redo()).toBe("Hello ab你好");
    expect(q.redo()).toBe("Hello ab你好cd");
    // Two IME words in a row: Chromium's two steps, two presses.
    const r = page("Hello").type(" ab").compose("你好").compose("世界").type("cd");
    expect(r.undo()).toBe("Hello ab你好世界");
    expect(r.undo()).toBe("Hello ab你好");
    expect(r.steps).toEqual(["undo"]);
    expect(r.undo()).toBe("Hello");
    expect(r.redo()).toBe("Hello ab你好");
    expect(r.redo()).toBe("Hello ab你好世界");
  });

  it("a change whose input never came (Backspace with nothing before the caret, Delete at the end) leaves no snapshot: no step, the field kept, the redo kept", () => {
    const p = page("Hello").noop("deleteContentBackward");
    expect(p.undo()).toBe("Hello");
    expect(p.steps, "no step of the box's is on Chromium's stack").toEqual([]);
    p.noop("deleteContentForward");
    p.runs.settle(); // an IME's commit's timer, run after it
    expect(p.undo()).toBe("Hello");
    expect(p.steps).toEqual([]);
    expect(p.field.undone).toBe(0);
    // Typed, undone, then one: Chromium's redo is still there, and the box's.
    const q = page("Hello").type(" world");
    expect(q.undo()).toBe("Hello");
    q.noop("deleteContentBackward");
    expect(q.undo()).toBe("Hello");
    expect(q.steps).toEqual([]);
    q.noop("deleteContentBackward");
    expect(q.redo()).toBe("Hello world");
    expect(q.steps).toEqual(["redo"]);
    expect(q.field).toEqual({ undone: 0, redone: 0 });
    // Between keys: Chromium's step goes on over it, and one undo takes both.
    const r = page("Hello").type("ab").noop("deleteContentForward").type("c");
    expect(r.undo()).toBe("Hello");
    expect(r.steps).toEqual(["undo"]);
    expect(r.redo()).toBe("Helloabc");
    expect(r.field.undone).toBe(0);
    // A node taken out before it: the run goes on over it all the same.
    const s = page("Hello").type("ab").removeANode().noop("deleteContentForward").type("c");
    expect(s.undo()).toBe("Hello");
    expect(s.steps).toEqual(["undo", "undo"]);
    // A caret move while it was in flight is kept: the run ends there.
    const t = page("Hello").type("ab").removeANode().noop("deleteContentForward").boxOnlyMove().type("c");
    expect(t.undo()).toBe("Helloab");
  });

  it("with nothing of the box's own, and past its typing, takes no step: the field under it is never undone", () => {
    const p = page("Hello", { fieldSteps: 2 });
    expect(p.undo()).toBe("Hello");
    expect(p.steps, "none at the words it got the focus with").toEqual([]);
    p.type(" world");
    expect(p.undo()).toBe("Hello");
    expect(p.undo()).toBe("Hello");
    expect(p.steps).toEqual([]);
    expect(p.field.undone).toBe(0);
  });

  it("a step that spans a run's start lands past it and stops there; the next undo takes nothing", () => {
    const p = page("Hello").type(" wor").boxOnlyMove().type("ld");
    expect(p.undo(), "Chromium's one step").toBe("Hello");
    expect(p.steps).toEqual(["undo"]);
    expect(p.undo()).toBe("Hello");
    expect(p.steps).toEqual([]);
    expect(p.field.undone).toBe(0);
    // Landed past the start, not off the snapshots: the redo puts Chromium's step back whole.
    expect(p.redo()).toBe("Hello world");
    expect(p.steps).toEqual(["redo"]);
  });

  it("a step that ends at the floor's words inside a run (Backspaces, then typed back): lands on the floor, the field kept", () => {
    // The run's start is past the floor, and none of the run's words are the floor's: the
    // step that changed the words back to them is taken to have reached it.
    const p = page("Hello").backspace().boxOnlyMove().backspace().type("lo");
    expect(p.box.text).toBe("Hello");
    expect(p.undo()).toBe("Hello");
    expect(p.steps, "Chromium's one step").toEqual(["undo"]);
    expect(p.undo()).toBe("Hello");
    expect(p.steps).toEqual([]);
    expect(p.field.undone).toBe(0);
  });

  it("a press with nothing to take leaves the run as it was: ⇧⌘Z mid-run, then the run goes on", () => {
    const p = page("Hello").type(" wor").removeANode();
    expect(p.redo()).toBe("Hello wor");
    expect(p.steps).toEqual([]);
    p.type("ld");
    expect(p.undo()).toBe("Hello");
    expect(p.steps).toEqual(["undo", "undo"]);
  });

  it("typed after an undo of two runs: their starts go, and one undo takes the new run back", () => {
    const p = page("Hello").type(" wor").boxOnlyMove().removeANode().type("ld");
    expect(p.undo()).toBe("Hello wor");
    expect(p.undo()).toBe("Hello");
    p.type("abc").removeANode().type("def");
    expect(p.undo()).toBe("Hello");
    expect(p.steps).toEqual(["undo", "undo"]);
    expect(p.field.undone).toBe(0);
  });

  it("words that repeat in a run (\"o\", Backspace, \"o\") take the run back to its start, not a step past", () => {
    // The floor's words come back inside the one step: the nearest snapshot of them would be
    // past the floor's, and a second step would undo the field under it.
    const p = page("Hello wo").backspace().type("o").type("r");
    expect(p.undo()).toBe("Hello wo");
    expect(p.steps).toEqual(["undo"]);
    expect(p.undo()).toBe("Hello wo");
    expect(p.steps).toEqual([]);
    expect(p.field.undone).toBe(0);
    // The same with a node taken out after them: two steps, landing on words that repeat.
    const q = page("Hi").type(" x").removeANode().backspace().type("x").removeANode().type("y");
    expect(q.undo(), "the delete's run").toBe("Hi x");
    expect(q.undo()).toBe("Hi");
    expect(q.field.undone).toBe(0);
  });

  it("a script's write becomes the floor: never undone past", () => {
    const p = page("Hello").type(" wor").removeANode().type("ld").write("Z");
    expect(p.undo()).toBe("Hello worldZ");
    expect(p.steps, "nothing at the write").toEqual([]);
    // Typed after it, Chromium's step that was open before it takes "ld!" back together, to
    // words no snapshot has: they become the floor.
    p.type("!");
    expect(p.box.text).toBe("Hello world!Z");
    expect(p.undo()).toBe("Hello worZ");
    expect(p.steps).toEqual(["undo"]);
    expect(p.undo()).toBe("Hello worZ");
    expect(p.steps).toEqual([]);
    expect(p.field.undone).toBe(0);
  });

  it("a step that is not the box's stops the loop at once, and the floor moves: no other is taken", () => {
    const p = page("Hello", { fieldSteps: 2 }).type(" wor").removeANode().type("ld").dropBoxSteps();
    expect(p.undo()).toBe("Hello world");
    expect(p.steps, "one, the field's (in the page, the beforeinput aimed at it is not acted on)").toEqual(["undo"]);
    expect(p.field.undone).toBe(1);
    expect(p.undo()).toBe("Hello world");
    expect(p.steps).toEqual([]);
    expect(p.field.undone).toBe(1);
  });

  it("typing after an undo takes what was undone off the redo side", () => {
    const p = page("Hello").type(" world");
    expect(p.undo()).toBe("Hello");
    p.type("!");
    expect(p.redo()).toBe("Hello!");
    expect(p.steps).toEqual([]);
    expect(p.undo()).toBe("Hello");
  });

  it("a change no beforeinput announced is a run of its own", () => {
    const p = page("Hello").type(" wor").removeANode().unannounced("!").removeANode().type("ld");
    expect(p.undo()).toBe("Hello wor!");
    expect(p.undo()).toBe("Hello wor");
    expect(p.undo()).toBe("Hello");
    expect(p.undo()).toBe("Hello");
    expect(p.field.undone).toBe(0);
  });

  it("Chromium's own undo of a step of the box's (no beforeinput): the box goes on from where it left it", () => {
    const p = page("Hello").type(" wor").removeANode().type("ld");
    expect(p.chromium("undo")).toBe("Hello wor");
    expect(p.undo(), "the rest of the run").toBe("Hello");
    expect(p.steps).toEqual(["undo"]);
    expect(p.undo()).toBe("Hello");
    expect(p.steps).toEqual([]);
    expect(p.redo(), "both steps").toBe("Hello world");
    expect(p.steps).toEqual(["redo", "redo"]);
    expect(p.chromium("undo")).toBe("Hello wor");
    expect(p.chromium("redo")).toBe("Hello world");
    expect(p.undo()).toBe("Hello");
    expect(p.field).toEqual({ undone: 0, redone: 0 });
  });

  it("Chromium's own undo past the floor (a step from before the box got the focus): what it holds becomes the floor", () => {
    const p = page("Hello").type(" world");
    p.runs.reset(); // the focus back: "Hello world" is the floor
    expect(p.chromium("undo")).toBe("Hello");
    expect(p.undo()).toBe("Hello");
    expect(p.redo()).toBe("Hello");
    expect(p.steps).toEqual([]);
    expect(p.field.undone).toBe(0);
  });

  it("keeps its last `runLimit` runs whole, however many changes they hold: the oldest go, the floor moves up", () => {
    // Four runs, each of Chromium's steps one change (a node taken out after each).
    const p = page("", { runLimit: 3 });
    for (const s of ["ab", "cd", "ef", "gh"]) {
      for (const ch of s) p.type(ch).removeANode();
      p.move(p.box.caret);
    }
    expect(p.undo()).toBe("abcdef");
    expect(p.steps).toEqual(["undo", "undo"]);
    expect(p.undo()).toBe("abcd");
    expect(p.undo()).toBe("ab");
    expect(p.undo(), "the first run gone").toBe("ab");
    expect(p.steps).toEqual([]);
    expect(p.field.undone).toBe(0);
    expect(p.redo()).toBe("abcd");
  });

  it("a long session as deep as Chromium's stack: 110 runs of ten letters and a Backspace (1210 changes, 111 of Chromium's steps) all taken back", () => {
    // The third review's 992: with the snapshots capped at 1000 changes, ⌘Z stopped 19 runs short.
    const p = page("Hello");
    for (let i = 0; i < 110; i += 1) p.type("abcdefghij").backspace();
    expect(p.box.text).toBe(`Hello${"abcdefghi".repeat(110)}`);
    for (let i = 0; i < 110; i += 1) p.undo();
    expect(p.box.text).toBe("Helloabcdefghij");
    expect(p.undo()).toBe("Hello");
    expect(p.undo(), "nothing more").toBe("Hello");
    expect(p.steps).toEqual([]);
    expect(p.field.undone).toBe(0);
    expect(p.redo()).toBe("Helloabcdefghij");
  });

  it("keeps at most `charLimit` characters of snapshots: past them the oldest go one at a time, even inside a run", () => {
    // Snapshots "", "a", …, "abcdef": 21 characters. With 12 kept, "abcde" and "abcdef" are left.
    const p = page("", { charLimit: 12 });
    for (const ch of "abcdef") p.type(ch).removeANode();
    expect(p.undo()).toBe("abcde");
    expect(p.steps).toEqual(["undo"]);
    expect(p.undo()).toBe("abcde");
    expect(p.steps).toEqual([]);
    expect(p.field.undone).toBe(0);
    expect(p.redo()).toBe("abcdef");
  });
  it("one step of Chromium's that began under a floor the cap moved up: ⌘Z takes it back, and ⇧⌘Z puts it back (the fourth review's 982: the redo was lost)", () => {
    // One step, "a" to "abcdef": snapshots "", "a", …, "abcdef" are 21 characters, 12 kept.
    const p = page("", { charLimit: 12 }).type("abcdef");
    expect(p.undo()).toBe("");
    expect(p.steps).toEqual(["undo"]);
    expect(p.undo(), "nothing more").toBe("");
    expect(p.steps).toEqual([]);
    expect(p.redo()).toBe("abcdef");
    expect(p.steps).toEqual(["redo"]);
    expect(p.undo()).toBe("");
    expect(p.redo()).toBe("abcdef");
    expect(p.field).toEqual({ undone: 0, redone: 0 });
  });

  it("an IME's word over a range it selected goes on with Chromium's step, which begins where the run did: one ⌘Z to the floor's words, the field kept, ⇧⌘Z back (the fourth review's 982)", () => {
    // "Hel|lo": "l", Delete ("Hello" again, the caret at 4), then "LO" composed over "lo".
    const p = page("Hello").move(3).type("l").forwardDelete().compose("LO", { over: [3, 5] });
    expect(p.box.text).toBe("HelLO");
    expect(p.undo()).toBe("Hello");
    expect(p.steps, "Chromium's one step").toEqual(["undo"]);
    expect(p.box.anchor, "its start's selection moved to the range").toBe(3);
    expect(p.undo()).toBe("Hello");
    expect(p.steps).toEqual([]);
    expect(p.field.undone).toBe(0);
    expect(p.redo()).toBe("HelLO");
    expect(p.redo()).toBe("HelLO");
    expect(p.field).toEqual({ undone: 0, redone: 0 });
  });

  it("words that repeat in a run and two nodes taken out inside it: each press lands where Chromium's steps begin, undo and redo (the fourth review's S1 and S3)", () => {
    // S1: " wo", ⌫, a node out, "o", a node out, "rld": Chromium's [" wo"] [⌫] ["o"] ["rld"].
    const p = page("Hello").type(" wo").backspace().removeANode().type("o").removeANode().type("rld");
    expect(p.undo()).toBe("Hello wo");
    expect(p.steps, "back to the run's start").toEqual(["undo", "undo", "undo"]);
    expect(p.undo()).toBe("Hello");
    expect(p.undo()).toBe("Hello");
    expect(p.steps).toEqual([]);
    expect(p.redo()).toBe("Hello wo");
    expect(p.redo()).toBe("Hello world");
    expect(p.steps).toEqual(["redo", "redo", "redo"]);
    expect(p.field).toEqual({ undone: 0, redone: 0 });
    // S3: " ok", ⌫, a node out, ⌫, a node out, "ok": [" ok"] [⌫] [⌫] ["ok"].
    const q = page("Hello").type(" ok").backspace().removeANode().backspace().removeANode().type("ok");
    expect(q.undo()).toBe("Hello ok");
    expect(q.steps).toEqual(["undo", "undo", "undo"]);
    expect(q.undo()).toBe("Hello");
    expect(q.redo()).toBe("Hello ok");
    expect(q.redo()).toBe("Hello ok");
    expect(q.steps).toEqual(["redo", "redo", "redo"]);
    expect(q.undo(), "the run again").toBe("Hello ok");
    expect(q.undo()).toBe("Hello");
    expect(q.field).toEqual({ undone: 0, redone: 0 });
  });

  it("a node Chromium takes out as it makes a change that goes on with its step ends that step there: the press takes both back to the run's start", () => {
    // " wo", ⌫, "o" (an emptied box's <br> goes as such a change is made), "rld": [" wo"] [⌫ o] ["rld"].
    const p = page("Hello").type(" wo").backspace().type("o", { takenOut: true }).type("rld");
    expect(p.undo()).toBe("Hello wo");
    expect(p.steps, "not stopped at the words of the step's end").toEqual(["undo", "undo"]);
    expect(p.undo()).toBe("Hello");
    expect(p.steps).toEqual(["undo"]);
    expect(p.redo()).toBe("Hello wo");
    expect(p.redo()).toBe("Hello world");
    expect(p.field).toEqual({ undone: 0, redone: 0 });
  });

  it("a node taken out that the box did not see (one in a field's own inner tree): the press still takes the run back by its words", () => {
    const p = page("Hello").type(" wor").unseenRemoval().type("ld");
    expect(p.undo()).toBe("Hello");
    expect(p.steps).toEqual(["undo", "undo"]);
    expect(p.redo()).toBe("Hello world");
    expect(p.steps).toEqual(["redo", "redo"]);
    expect(p.field).toEqual({ undone: 0, redone: 0 });
  });

  it("a drag-move is one run, as it is one step of Chromium's: dropped back where it was, ⌘Z takes back the drag and not the typing before it", () => {
    // The fourth review's simulation: the drop a run of its own had one ⌘Z go to "Hello".
    const p = page("Hello").type(" world").dragMove(6, 11, 6);
    expect(p.box.text).toBe("Hello world");
    expect(p.undo(), "the drag").toBe("Hello world");
    expect(p.steps).toEqual(["undo"]);
    expect(p.undo()).toBe("Hello");
    expect(p.redo()).toBe("Hello world");
    expect(p.redo()).toBe("Hello world");
    expect(p.steps).toEqual(["redo"]);
    const q = page("Hello").type(" world").dragMove(6, 11, 0);
    expect(q.box.text).toBe("worldHello ");
    expect(q.undo()).toBe("Hello world");
    expect(q.steps).toEqual(["undo"]);
    expect(q.undo()).toBe("Hello");
    expect(q.field).toEqual({ undone: 0, redone: 0 });
  });
});

describe("attachTypingUndo", () => {
  // A box in a page of the given browser: the listeners it is given, and the observers made.
  const boxIn = (userAgent) => {
    const listening = new Set();
    const observers = [];
    const win = {
      navigator: { userAgent, platform: "MacIntel" },
      MutationObserver: class {
        constructor() { observers.push(this); this.on = false; }
        observe() { this.on = true; }
        disconnect() { this.on = false; }
        takeRecords() { return []; }
      },
    };
    const doc = {
      defaultView: win,
      addEventListener: (type) => listening.add(type),
      removeEventListener: (type) => listening.delete(type),
    };
    return { el: { ownerDocument: doc, textContent: "Hello", contains: () => false }, listening, observers };
  };
  it("takes a box over in Blink only: in Safari and Firefox (the web build's) it is left to the browser's own undo, untested there", () => {
    const off = [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
    ];
    for (const ua of off) {
      const { el, listening, observers } = boxIn(ua);
      expect(attachTypingUndo(el), ua).toBeUndefined();
      expect(listening.size, ua).toBe(0);
      expect(observers, ua).toEqual([]);
    }
    const on = [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) AfterFrame/0.5.30 Chrome/140.0.7339.41 Electron/43.0.0 Safari/537.36",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
    ];
    for (const ua of on) {
      const { el, listening, observers } = boxIn(ua);
      const detach = attachTypingUndo(el);
      expect(typeof detach, ua).toBe("function");
      expect([...listening], ua).toEqual(expect.arrayContaining(["keydown", "beforeinput", "input", "compositionstart", "compositionend"]));
      expect(observers.map((o) => o.on), ua).toEqual([true]);
      detach();
      expect(listening.size, ua).toBe(0);
      expect(observers.map((o) => o.on), ua).toEqual([false]);
    }
  });

  // A box in a Blink page on a Mac, its listeners called by hand with events as Chromium sends
  // them (`isTrusted`), and Chromium's undo stack as the box's words before each step: `step()`
  // begins one, `execCommand` takes one back or puts it back and fires its input at the box. Under
  // the box's steps, one of another field's (typed in first): its undo fires its input there. No
  // Selection API (each keyed change at a caret the box cannot see is a run of its own).
  const FIELD = Symbol("the field's step");
  const blinkBox = (words) => {
    const listeners = new Map();
    const el = { textContent: words, contains: () => false };
    const field = { undone: 0 };
    const undos = [FIELD];
    const redos = [];
    const fire = (type, props = {}) => {
      const e = {
        type, target: el, isTrusted: true, cancelable: true, isComposing: false, defaultPrevented: false,
        key: "", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false,
        preventDefault() { this.defaultPrevented = true; },
        ...props,
      };
      for (const fn of [...(listeners.get(type) ?? [])]) fn(e);
      return e;
    };
    const doc = {
      activeElement: el,
      addEventListener: (type, fn) => { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(fn); },
      removeEventListener: (type, fn) => listeners.get(type)?.delete(fn),
      execCommand(command) {
        const [from, to] = command === "undo" ? [undos, redos] : [redos, undos];
        if (!from.length) return false;
        const inputType = command === "undo" ? "historyUndo" : "historyRedo";
        const top = from.pop();
        if (top === FIELD) {
          to.push(FIELD);
          field.undone += command === "undo" ? 1 : -1;
          fire("input", { inputType, cancelable: false, target: {} });
          return true;
        }
        to.push(el.textContent);
        el.textContent = top;
        fire("input", { inputType, cancelable: false });
        return true;
      },
      defaultView: {
        navigator: { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36", platform: "MacIntel" },
        MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
      },
    };
    el.ownerDocument = doc;
    const b = {
      el, field, fire,
      step() { undos.push(el.textContent); redos.length = 0; return b; },
      // One change: its beforeinput (unless `announced` is false), the words, its input.
      change(inputType, to, { isComposing = false, announced = true } = {}) {
        if (announced) fire("beforeinput", { inputType, isComposing });
        el.textContent = to;
        fire("input", { inputType, isComposing, cancelable: false });
        return b;
      },
      key(key, mods = {}) { fire("keydown", { key, ...mods }); return b; },
      keyUp(key) { fire("keyup", { key }); return b; },
      // A letter typed: its keydown, a step of Chromium's of its own, its change, its keyup.
      letter(ch) { return b.key(ch).step().change("insertText", el.textContent + ch).keyUp(ch); },
      press(key, mods = {}) { b.key(key, mods); fire("keyup", { key }); return el.textContent; },
      undo() { return b.press("z", { metaKey: true }); },
      redo() { return b.press("z", { metaKey: true, shiftKey: true }); },
      // Edit › Undo: its beforeinput historyUndo, then Chromium's own undo unless that was cancelled.
      menuUndo() {
        if (!fire("beforeinput", { inputType: "historyUndo" }).defaultPrevented) doc.execCommand("undo");
        return el.textContent;
      },
    };
    return b;
  };

  it("an IME's composition that Chromium ends with no compositionend (⌥⌫ while it composes, CDP's IME): the box goes on hearing its changes, ⌘Z takes back each of Chromium's steps and ⇧⌘Z puts them back (the verify round's I1, E5)", () => {
    const b = blinkBox("Hello");
    const detach = attachTypingUndo(b.el);
    // "ni" composed: Chromium's step [" ni"].
    b.step();
    b.fire("compositionstart", { data: "" });
    b.change("insertCompositionText", "Hello n", { isComposing: true });
    b.change("insertCompositionText", "Hello ni", { isComposing: true });
    // ⌥⌫ while it composes: its keydown says so, its beforeinput and input do not, and no
    // compositionend comes. Then the commit, an insertText no key made, and "x": Chromium's
    // [⌥⌫ and "你"] ["x"].
    b.key("Backspace", { altKey: true, isComposing: true });
    b.step().change("deleteWordBackward", "Hello ");
    b.keyUp("Backspace");
    b.change("insertText", "Hello 你");
    // The next key goes down with no composition (isComposing false): it is over, and the
    // menu's undo is the box's again (while one composes it does nothing).
    b.letter("x");
    expect(b.menuUndo(), "Edit › Undo").toBe("Hello 你");
    expect(b.redo()).toBe("Hello 你x");
    expect(b.undo()).toBe("Hello 你");
    expect(b.undo(), "d60778d3 heard nothing after ⌥⌫: there its floor moved to \"Hello 你\"").toBe("Hello ni");
    expect(b.undo()).toBe("Hello");
    expect(b.undo(), "the floor").toBe("Hello");
    expect(b.redo()).toBe("Hello ni");
    expect(b.redo()).toBe("Hello 你");
    expect(b.redo()).toBe("Hello 你x");
    // E5: one ⌘Z, a letter typed, then three ⌘Z and two ⇧⌘Z.
    expect(b.undo()).toBe("Hello 你");
    b.letter("y");
    expect(b.undo()).toBe("Hello 你");
    expect(b.undo()).toBe("Hello ni");
    expect(b.undo()).toBe("Hello");
    expect(b.redo()).toBe("Hello ni");
    expect(b.redo()).toBe("Hello 你");
    expect(b.field.undone).toBe(0);
    detach();
  });

  it("a composition that ends as usual is as before: ⌘Z while it composes does nothing, and its words are heard at compositionend", () => {
    const b = blinkBox("Hello");
    const detach = attachTypingUndo(b.el);
    b.step();
    b.fire("compositionstart", { data: "" });
    b.change("insertCompositionText", "Hello ni", { isComposing: true });
    expect(b.press("z", { metaKey: true, isComposing: true }), "⌘Z while it composes").toBe("Hello ni");
    b.change("insertCompositionText", "Hello 你", { isComposing: true });
    b.fire("compositionend", { data: "你", isTrusted: false });
    b.letter("x");
    expect(b.undo()).toBe("Hello 你");
    expect(b.undo()).toBe("Hello");
    expect(b.undo()).toBe("Hello");
    expect(b.field.undone).toBe(0);
    detach();
  });

  it("a composition Chromium ends its step inside (Pinyin's \"ni hao\" over all the words: \"ni\" taken out as \"ni h\" is put in): one ⌘Z takes the word whole, not back to the pinyin, and ⇧⌘Z puts it back; the next word is a run of its own", () => {
    const b = blinkBox("Hello");
    const detach = attachTypingUndo(b.el);
    // Chromium's steps, measured: [n, ni, "ni h"] ["ni ha", "ni hao"] ["你好"], and "你好s", "你好世" one more.
    const compose = (updates) => {
      b.fire("compositionstart", { data: "" });
      for (const [to, begins] of updates) {
        if (begins) b.step();
        b.change("insertCompositionText", to, { isComposing: true });
      }
      b.fire("compositionend", { data: "", isTrusted: false });
    };
    compose([["n", true], ["ni"], ["ni h"], ["ni ha", true], ["ni hao"], ["你好", true]]);
    compose([["你好s", true], ["你好世"]]);
    expect(b.undo()).toBe("你好");
    expect(b.undo()).toBe("Hello");
    expect(b.undo()).toBe("Hello");
    expect(b.redo()).toBe("你好");
    expect(b.redo()).toBe("你好世");
    expect(b.redo()).toBe("你好世");
    expect(b.undo()).toBe("你好");
    expect(b.field.undone).toBe(0);
    detach();
  });

  // createTypingRuns over a box whose words and selection are set by hand, `steps` Chromium's
  // undo stack as the box was before each step: `compose` begins a composition over what is
  // selected and puts each update in; one with `true` after it begins a step of its own.
  const composedBox = (text, start, end) => {
    let box = { text, sel: { start, end } };
    const undos = [];
    const redos = [];
    const runs = createTypingRuns({
      read: () => box,
      step(which) {
        const [from, to] = which === "undo" ? [undos, redos] : [redos, undos];
        if (!from.length) return false;
        to.push(box.text);
        const words = from.pop();
        box = { text: words, sel: { start: words.length, end: words.length } }; // a caret, as Chromium leaves
        return true;
      },
    });
    const put = (words, begins) => {
      if (begins) { undos.push(box.text); redos.length = 0; }
      box = { text: words, sel: { start: words.length, end: words.length } };
    };
    return {
      runs,
      get text() { return box.text; },
      select(from, to) { box = { ...box, sel: { start: from, end: to } }; runs.caretAt(box.sel); return this; },
      type(words) { runs.begin("insertText", true); put(words, true); runs.changed(); return this; },
      compose(updates) {
        runs.begin("insertCompositionText", true);
        updates.forEach(([words, begins], i) => { put(words, begins || i === 0); runs.composed(false); });
        return this;
      },
    };
  };

  it("a composition over a selection that was cancelled: the words it took the place of are back, the selection given to make again, and nothing to undo or redo", () => {
    const all = composedBox("BASE", 0, 4).compose([["n"], ["ni"], ["ni h"], ["ni hao", true], [""]]);
    expect(all.runs.cancelled()).toEqual({ start: 0, end: 4 });
    expect(all.text).toBe("BASE");
    expect([all.runs.undo(), all.runs.redo()]).toEqual([0, 0]);
    expect(all.text).toBe("BASE");
    const part = composedBox("BASE", 1, 3).compose([["BnE"], ["BE"]]);
    expect(part.runs.cancelled()).toEqual({ start: 1, end: 3 });
    expect(part.text).toBe("BASE");
    // The line break Chromium keeps, or puts there for the caret.
    const line = composedBox("one\n", 0, 4).compose([["n"], ["\n"]]);
    expect(line.runs.cancelled()).toEqual({ start: 0, end: 4 });
    expect(line.text).toBe("one\n");
    // The empty last line's, which the composition over the line above it took in.
    for (const [text, from, left] of [["abc\n\n", 0, ""], ["abc\nde\n\n", 4, "abc\n"]]) {
      const last = composedBox(text, from, text.length - 1).compose([[`${left}n`], [left]]);
      expect(last.runs.cancelled(), text).toEqual({ start: from, end: text.length - 1 });
      expect(last.text).toBe(text);
    }
    // Composed again after it, the word put in is one ⌘Z.
    all.select(0, 4).compose([["n"], ["你好"]]);
    all.runs.settle();
    expect(all.runs.undo()).toBe(1);
    expect(all.text).toBe("BASE");
  });

  it("a cancelled composition that took the place of nothing, or whose letters stayed, puts nothing back; the typing before it is one ⌘Z as before", () => {
    const end = composedBox("BASE", 4, 4).compose([["BASEn"], ["BASE"]]);
    expect(end.runs.cancelled()).toBeNull();
    expect(end.text).toBe("BASE");
    const kept = composedBox("BASE", 0, 4).compose([["n"], ["ni"]]);
    expect(kept.runs.cancelled()).toBeNull();
    expect(kept.text).toBe("ni");
    const typed = composedBox("BASE", 4, 4).type("BASEs").select(0, 5).compose([["n"], [""]]);
    expect(typed.runs.cancelled()).toEqual({ start: 0, end: 5 });
    expect(typed.text).toBe("BASEs");
    expect(typed.runs.undo()).toBe(1);
    expect(typed.text).toBe("BASE");
    // Another change since.
    const since = composedBox("BASE", 0, 4).compose([["n"], [""]]);
    since.runs.settle();
    since.type("x");
    expect(since.runs.cancelled()).toBeNull();
    expect(since.text).toBe("x");
  });

  it("a ⌫ inside a composition that goes on (CDP's IME: it takes the \"i\" of \"ni\", the commit then replaces the \"n\"): heard as a change, the composition a change again after it, each of Chromium's steps a press (the loop's L6)", () => {
    const b = blinkBox("Hello");
    const detach = attachTypingUndo(b.el);
    b.step();
    b.fire("compositionstart", { data: "" });
    b.change("insertCompositionText", "Hello n", { isComposing: true });
    b.change("insertCompositionText", "Hello ni", { isComposing: true });
    // Chromium's [" ni"] [⌫ and the commit] ["x"]: its beforeinput and input say no composition,
    // and the composition goes on after it.
    b.key("Backspace", { isComposing: true });
    b.step().change("deleteContentBackward", "Hello n");
    b.keyUp("Backspace");
    b.change("insertCompositionText", "Hello 你", { isComposing: true });
    b.fire("compositionend", { data: "你", isTrusted: false });
    b.letter("x");
    expect(b.undo()).toBe("Hello 你");
    expect(b.undo(), "ending the composition at the ⌫ left its commit unheard: a floor there").toBe("Hello ni");
    expect(b.undo(), "d60778d3 never heard the ⌫: its floor moved to \"Hello ni\"").toBe("Hello");
    expect(b.undo(), "the floor").toBe("Hello");
    expect(b.redo()).toBe("Hello ni");
    expect(b.redo()).toBe("Hello 你");
    expect(b.redo()).toBe("Hello 你x");
    expect(b.field.undone).toBe(0);
    detach();
  });

  it("a change with no beforeinput that ends a composition is heard with it, and what comes after is heard", () => {
    const b = blinkBox("Hello");
    const detach = attachTypingUndo(b.el);
    b.step();
    b.fire("compositionstart", { data: "" });
    b.change("insertCompositionText", "Hello ni", { isComposing: true });
    b.step().change("deleteContentBackward", "Hello n", { announced: false });
    b.letter("x");
    expect(b.undo()).toBe("Hello n");
    // Chromium's next step lands on the composition's words, and the loop goes on to its start.
    expect(b.undo()).toBe("Hello");
    expect(b.undo()).toBe("Hello");
    expect(b.field.undone).toBe(0);
    detach();
  });
});
