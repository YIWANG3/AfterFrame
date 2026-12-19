// ⌘Z while a text is typed in (TextCanvas's EditableDiv): one press takes back one run of
// typing, and never anything outside the box.
//
// Chromium keeps one undo stack for the page. It ends the typing step it is adding to
// whenever any node anywhere in the page is taken out (FrameSelection::NodeWillBeRemoved →
// TypingCommand::CloseTypingIfNeeded): a job's card or the toolbar's count of them going, a
// toast, the gallery behind the editor windowing its cards on an import or a resize. So ⌘Z
// took back only the keys typed since. And with nothing of the box's own left on that stack,
// ⌘Z, ⇧⌘Z and Edit › Undo / Redo undid or redid another field (the gallery's Search, the text
// panel's textarea), moved the focus there and closed the box.
//
// While a box has the focus, its undo and redo are its own: they run Chromium's own undo
// (document.execCommand), a step at a time, until the box's words are back where the run began;
// redo, to where the next run begins. Chromium still does every restore (the words, the caret,
// line breaks) and its stack stays the truth, so Edit › Redo keeps working. After each step the
// box must have had an input of it and nothing else, and its words must be some it had since it
// got the focus. The loop never takes a step at the words the box got the focus with, and a
// change no input made (a script's) becomes that floor.
// What starts one:
// - The keys, as they go down: ⌘Z and ⇧⌘Z on a Mac (the Edit menu's), Ctrl+Z, Ctrl+Y and
//   Ctrl+Shift+Z elsewhere (Chromium's own). Cancelled there, Chromium never runs its undo.
// - Edit › Undo / Redo, and a key any other way bound: Chromium's beforeinput historyUndo /
//   historyRedo, cancelled whatever field it is aimed at (it goes to the field its top step is
//   in). But Chromium sends none for a step whose ending has no editable root (one holding two
//   Backspaces in a row, measured), and runs its undo: the box then goes by what that did.

const HISTORY = new Set(["historyUndo", "historyRedo"]);
const TYPING = new Set(["insertText", "insertLineBreak", "insertParagraph", "insertCompositionText", "insertFromComposition"]);
const isDelete = (type) => type.startsWith("delete") && type !== "deleteByCut" && type !== "deleteByDrag";
const isTyping = (type) => TYPING.has(type) || isDelete(type);

// What the last change left, for the rule: a run is open (that change was typing), where it
// left the caret (an offset into the words, or null: a selection), its inputType, whether the
// caret was moved since (a caret key or a click, even back to the same place), and whether it
// was an IME's commit or an insertText no key made.
const CLOSED = Object.freeze({ open: false, caret: null, lastType: null, moved: false, afterCommit: false });

/**
 * Whether a change goes on with the run of typing before it, so one ⌘Z takes both back. The
 * narrow rule: Chromium's own boundaries are kept, and only the ones nothing the user did
 * makes (a node taken out of the page) are merged. A run goes on while the change is typing
 * (an insertText, a line break, an IME's composition, a delete) at the caret the last change
 * left, and none of these came between: the caret moved (even back), a delete after something
 * other than the same delete, typing (an IME's next word too) after an IME's commit or after an
 * insertText no key made. A paste, a drop, a cut or a replacement is a run of its own.
 * @param {typeof CLOSED} run what the last change left
 * @param {{ inputType: string, sel: { start: number, end: number } | null }} change the
 *   change about to be made, and the selection it is made at
 * @returns {boolean}
 */
export function goesOnWithRun(run, { inputType, sel }) {
  if (!run.open || !isTyping(inputType)) return false;
  if (!sel || sel.start !== sel.end || sel.start !== run.caret || run.moved) return false;
  if (isDelete(inputType)) return inputType === run.lastType;
  return !run.afterCommit;
}

const sameSel = (a, b) => !!a && !!b && a.start === b.start && a.end === b.end;

// Snapshots kept for one box while it has the focus, one a change: past these the oldest go
// and the floor moves up (Chromium keeps 1000 steps; a step is one or more changes).
export const SNAPSHOT_LIMIT = 1000;

/**
 * The runs of one box while it has the focus, and its undo and redo, kept apart from the page
 * so a test can drive them against a stack of its own.
 * @param {object} of
 *   read: () => { text, sel: { start, end } | null }, the box's words and selection now
 *   step: ("undo" | "redo") => boolean, one of Chromium's steps; true when it was the box's
 *     and nothing else's (an input of it at the box, none elsewhere)
 *   rule: goesOnWithRun's signature
 *   limit: how many snapshots are kept
 */
export function createTypingRuns({ read, step, rule = goesOnWithRun, limit = SNAPSHOT_LIMIT }) {
  let hist; // what the box held at each change since it got the focus; hist[0] is the floor
  let pos; // where in hist the box is
  let starts; // where in hist a run begins: the change from hist[s] to hist[s + 1] began one
  let run; // what the last change left (CLOSED, goesOnWithRun's)
  // The change in flight, its snapshot not taken yet: what the box held as it began (before),
  // whether it begins a run (start), whether it is an IME's commit or an insertText no key made
  // (commit), whether it is an IME's composition (composition: its inputs are not heard), and
  // the run as it was before it (prev).
  let pending;

  // What the box holds now becomes the floor: as it gets the focus, and once what it holds is
  // nothing the snapshots know.
  const reset = () => {
    hist = [read()];
    pos = 0;
    starts = [];
    run = CLOSED;
    pending = null;
  };

  // The change in flight is in: what it took the box from, where it began a run, and what the
  // box holds now. Only now does what was undone go (a change after an undo), so a key that
  // changes nothing keeps the redo, as Chromium does.
  const record = (change) => {
    pending = null;
    hist.length = pos + 1;
    if (change.before) hist[pos] = change.before;
    starts = starts.filter((s) => s < pos);
    if (change.start) starts.push(pos);
    pos += 1;
    hist[pos] = read();
    const { sel } = hist[pos];
    run = { ...run, caret: sel && sel.start === sel.end ? sel.end : null, afterCommit: !!change.commit };
    if (hist.length > limit) {
      const drop = hist.length - limit;
      hist = hist.slice(drop);
      pos -= drop;
      starts = starts.map((s) => s - drop).filter((s) => s >= 0);
    }
  };

  // The change in flight is done: its input came (recorded then), an IME's commit a task on,
  // or the next change begins first. An IME's composition is recorded here (its inputs are
  // not heard). Any other whose input never came changed nothing (Backspace with nothing
  // before the caret, Delete at the end): Chromium made no step for it and kept its typing
  // step open over it (measured), so it leaves no snapshot (one a step would be taken for,
  // another field's) and the run is as it was, a caret move since kept. Then what the box
  // holds must be what was last seen, or a script wrote into it: that becomes the floor, never
  // undone past.
  const settle = () => {
    if (pending?.composition) record(pending);
    else if (pending) {
      run = { ...pending.prev, moved: pending.prev.moved || run.moved };
      pending = null;
    }
    if (read().text !== hist[pos].text) reset();
  };

  // Where an undo (dir -1) or a redo (+1) toward `target` landed. Chromium takes whole steps
  // and its steps never cross a run's start the rule keeps, so it lands at or short of
  // `target` (a node taken out split the run) or, once a step spans a start the rule made
  // where Chromium has none, past it. Words can repeat inside a run ("o", Backspace, "o"): of
  // those, the one nearest `target`, so the loop never takes a step more than it must. Past
  // `target`, the nearest. pos itself: a step that changed nothing seen. -1: none.
  const locate = (dir, target) => {
    const now = read();
    const same = (j) => hist[j].text === now.text;
    const exact = (j) => same(j) && sameSel(hist[j].sel, now.sel);
    const within = [];
    const beyond = [];
    if (dir < 0) {
      for (let j = target; j < pos; j += 1) within.push(j);
      for (let j = target - 1; j >= 0; j -= 1) beyond.push(j);
    } else {
      for (let j = target; j > pos; j -= 1) within.push(j);
      for (let j = target + 1; j < hist.length; j += 1) beyond.push(j);
    }
    const edge = dir < 0 ? 0 : hist.length - 1;
    return within.find(exact) ?? within.find(same)
      // Not at the floor (or the last change, for a redo): there it would step past.
      ?? (same(pos) && !same(edge) ? pos : undefined)
      ?? beyond.find(exact) ?? beyond.find(same) ?? -1;
  };

  // Where an undo (dir -1) or a redo (+1) from pos goes: the start of the run, or of the next.
  const targetOf = (dir) => (dir < 0
    ? starts.reduce((t, s) => (s < pos && s > t ? s : t), 0)
    : starts.reduce((t, s) => (s > pos && s < t ? s : t), hist.length - 1));
  // Nothing to take: the loop would not run (it runs only while pos is past target, and no
  // target is below the floor or above the last change). Returned before `run` is closed, so a
  // press that takes nothing leaves the run as it was (Chromium never saw the key).
  const atEnd = (dir) => (dir < 0 ? pos === 0 : pos >= hist.length - 1);

  const walk = (dir) => {
    settle();
    if (atEnd(dir)) return 0;
    const target = targetOf(dir);
    let taken = 0;
    while ((dir < 0 ? pos > target : pos < target) && taken < limit) {
      if (!step(dir < 0 ? "undo" : "redo")) { reset(); break; }
      taken += 1;
      const j = locate(dir, target);
      if (j < 0) { reset(); break; }
      pos = j;
    }
    run = CLOSED; // a new run starts after an undo or a redo
    return taken;
  };

  reset();
  return {
    reset,
    // A change about to be made (its beforeinput, or an IME's compositionstart), and whether
    // a key made it.
    begin(inputType, byKey) {
      settle();
      // After an undo or a redo the run is closed (walk, followed), so the rule begins one.
      const before = read();
      pending = {
        before,
        start: !rule(run, { inputType, sel: before.sel }),
        commit: inputType === "insertCompositionText" || (inputType === "insertText" && !byKey),
        composition: inputType === "insertCompositionText",
        prev: run,
      };
      run = { ...CLOSED, open: isTyping(inputType), lastType: inputType };
    },
    // A change's input. One that no beforeinput announced is a run of its own.
    changed() {
      if (!pending) run = CLOSED;
      record(pending ?? { start: true });
    },
    // An IME's commit, a task after its compositionend, unless the next change came first.
    settle,
    // A caret key or a click in the box.
    moved() {
      run = { ...run, moved: true };
    },
    // The selection now: off the caret the last change left, the caret was moved.
    caretAt(sel) {
      if (pending || !run.open) return;
      if (!sel || sel.start !== sel.end || sel.end !== run.caret) run = { ...run, moved: true };
    },
    undo: () => walk(-1),
    redo: () => walk(1),
    // Chromium took one of the box's steps itself (dir -1 an undo, +1 a redo): where that left
    // the box, as the loop would have it. Off the snapshots (past the floor), what the box holds
    // becomes the floor.
    followed(dir) {
      const j = locate(dir, targetOf(dir));
      if (j < 0) reset();
      else pos = j;
      run = CLOSED;
    },
  };
}

// The box's words and where its selection is in them (offsets into textContent; the box is
// white-space: pre, so its line breaks are "\n" in its text).
function readBox(el) {
  const doc = el.ownerDocument;
  const selection = doc.getSelection();
  let sel = null;
  if (selection?.rangeCount && el.contains(selection.anchorNode) && el.contains(selection.focusNode)) {
    const at = (node, offset) => {
      const range = doc.createRange();
      range.selectNodeContents(el);
      range.setEnd(node, offset);
      return range.toString().length;
    };
    const a = at(selection.anchorNode, selection.anchorOffset);
    const f = at(selection.focusNode, selection.focusOffset);
    sel = { start: Math.min(a, f), end: Math.max(a, f) };
  }
  return { text: el.textContent, sel };
}

// The platform's undo and redo keys as one goes down: "undo", "redo" or null. ⌘Z and ⇧⌘Z on a
// Mac (the Edit menu's); Ctrl+Z, and Ctrl+Y or Ctrl+Shift+Z for redo, elsewhere (Chromium's own).
// Not while an IME composes: the key is the IME's.
export function historyKey(e, mac) {
  if (e.altKey || e.isComposing || (mac ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey)) return null;
  const key = e.key.toLowerCase();
  if (key === "z") return e.shiftKey ? "redo" : "undo";
  if (!mac && key === "y" && !e.shiftKey) return "redo";
  return null;
}

const CARET_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]);
// A Mac's caret keys with Ctrl (Cocoa's bindings): to the line's start and end, back, forward,
// down, up; with ⇧ they move the selection's end.
const MAC_CTRL_CARET_KEYS = new Set(["a", "e", "b", "f", "n", "p"]);

/**
 * Whether a key going down is a caret move, which ends Chromium's typing step even where the
 * caret stays (Ctrl+E at the end of a line): the arrows, Home, End and the page keys, and on a
 * Mac Ctrl+A, E, B, F, N and P. The caret is looked at as well (a move by any other way).
 * @param {{ key: string, ctrlKey: boolean, metaKey: boolean, altKey: boolean }} e
 * @param {boolean} mac
 * @returns {boolean}
 */
export function caretKey(e, mac) {
  if (CARET_KEYS.has(e.key)) return true;
  return mac && e.ctrlKey && !e.metaKey && !e.altKey && MAC_CTRL_CARET_KEYS.has(e.key.toLowerCase());
}

/**
 * Has `el` (a contentEditable text box) take ⌘Z, ⇧⌘Z and Edit › Undo / Redo while it has the
 * focus, as this file's top says. Its listeners are on the document: Edit › Undo's
 * beforeinput is aimed at whatever field Chromium's top step is in, not at the focused box.
 * @param {HTMLElement | null} el
 * @returns {(() => void) | undefined} takes the listeners off
 */
export function attachTypingUndo(el) {
  if (!el) return undefined;
  const doc = el.ownerDocument;
  const mac = /Mac/i.test(doc.defaultView?.navigator?.platform || "");
  let stepping = false;
  // One of Chromium's steps, taken by the box: true when it fired an input of it at the box
  // and none at anything else. execCommand fires no beforeinput.
  const step = (command) => {
    const want = command === "undo" ? "historyUndo" : "historyRedo";
    let box = 0;
    let other = 0;
    const count = (e) => {
      if (e.inputType !== want) return;
      if (e.target === el) box += 1;
      else other += 1;
    };
    doc.addEventListener("input", count, true);
    stepping = true;
    try {
      doc.execCommand(command);
    } finally {
      stepping = false;
      doc.removeEventListener("input", count, true);
    }
    return box > 0 && other === 0;
  };
  const runs = createTypingRuns({ read: () => readBox(el), step });
  const focused = () => doc.activeElement === el;
  let composing = false;
  const caret = () => {
    if (!composing) runs.caretAt(readBox(el).sel);
  };
  // A key went down and has not come up or made its change yet: an insertText it makes is
  // typing, one without (an IME's commit, a tool's) is not. Cleared by that change or by the
  // key coming up, not by a timer: a key's input can come after a timer queued before it.
  let keyed = false;
  let commitTimer = null;

  const on = {
    focusin(e) {
      if (e.target !== el) return;
      composing = false;
      runs.reset();
    },
    pointerdown(e) {
      if (focused() && el.contains(e.target)) runs.moved();
    },
    // The caret is looked at as each key goes down and comes up, before the next can bring it
    // back (a Mac's Ctrl+B, Ctrl+F), and as the selection changes otherwise.
    keydown(e) {
      if (!focused()) return;
      const history = historyKey(e, mac);
      if (history) {
        e.preventDefault();
        if (history === "undo") runs.undo();
        else runs.redo();
        return;
      }
      caret();
      if (caretKey(e, mac)) runs.moved();
      // Not a shortcut (⌘, or Ctrl without Alt: Ctrl+Alt is AltGr's letters on Windows).
      keyed = !e.isComposing && !e.metaKey && !(e.ctrlKey && !e.altKey);
    },
    keyup() {
      keyed = false;
      if (focused()) caret();
    },
    selectionchange() {
      if (focused()) caret();
    },
    beforeinput(e) {
      if (!focused() || !e.isTrusted) return;
      if (HISTORY.has(e.inputType)) {
        // Not cancelable: Chromium's own goes ahead, and the box goes by what it did (input).
        if (!e.cancelable) return;
        e.preventDefault();
        // Aimed elsewhere: Chromium's top step is another field's, nothing of the box's. While
        // an IME composes: nothing, the composition and the typing kept (Chromium's own undo
        // took its open step back, the composition with it).
        if (composing || e.target !== el) return;
        if (e.inputType === "historyUndo") runs.undo();
        else runs.redo();
        return;
      }
      if (e.target !== el || composing || e.isComposing) return;
      runs.begin(e.inputType, keyed);
      keyed = false;
    },
    input(e) {
      if (!focused() || e.target !== el || stepping) return;
      // Chromium's own undo or redo of a step of the box's, with no beforeinput to stop it.
      if (HISTORY.has(e.inputType)) runs.followed(e.inputType === "historyUndo" ? -1 : 1);
      else if (!composing && !e.isComposing) runs.changed();
    },
    compositionstart(e) {
      if (!focused() || e.target !== el) return;
      // The last word's timer, if it has not run: this begin settles that word, and the timer
      // must not take this one's snapshot half composed (two words in a row, measured).
      clearTimeout(commitTimer);
      runs.begin("insertCompositionText", true);
      composing = true;
    },
    compositionend(e) {
      if (e.target !== el || !composing) return;
      composing = false;
      // Its words are in by now; the snapshot a task on, or as the next change begins if
      // that comes first (its beforeinput can run before this timer).
      clearTimeout(commitTimer);
      commitTimer = setTimeout(() => {
        if (!composing) runs.settle();
      }, 0);
    },
  };
  for (const [type, listener] of Object.entries(on)) doc.addEventListener(type, listener, true);
  return () => {
    for (const [type, listener] of Object.entries(on)) doc.removeEventListener(type, listener, true);
    clearTimeout(commitTimer);
  };
}
