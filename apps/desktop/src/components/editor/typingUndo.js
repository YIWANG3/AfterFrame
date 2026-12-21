// ⌘Z while a text is typed in (TextCanvas's EditableDiv): one press takes back one run of
// typing, and nothing outside the box but in the cases at the end of this comment.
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
// line breaks) and its stack stays the truth, so Edit › Redo keeps working. The box knows where
// Chromium's steps begin: at a run's start, and after a node taken out of the page (a
// MutationObserver), so each step is looked for where it should land, its words the check.
// After each step the box must have had an input of it and nothing else, and its words must be
// some it had since it got the focus. The loop never takes a step at the floor (where the box
// was as it got the focus), and a change no input made (a script's) becomes that floor. A run
// begins only where Chromium ends its step (goesOnWithRun, endsStepInPlace, deletesByWordOrLine):
// one that began inside a step of Chromium's could have the loop take a step past the run,
// another field's, where that step brings back words the box had at the run's start (locate).
// That step is seen and the loop stops, but it was taken.
// What starts one:
// - The keys, as they go down: ⌘Z and ⇧⌘Z on a Mac (the Edit menu's), Ctrl+Z, Ctrl+Y and
//   Ctrl+Shift+Z elsewhere (Chromium's own). Cancelled there, Chromium never runs its undo.
// - Edit › Undo / Redo, and a key any other way bound: Chromium's beforeinput historyUndo /
//   historyRedo, cancelled whatever field it is aimed at (it goes to the field its top step is
//   in). But Chromium sends none for a step whose ending has no editable root (one holding two
//   Backspaces in a row, measured on a Mac; on Windows it sends one for that step), and runs its
//   undo: the box then goes by what that did.
// Where a press can still reach another field: Edit › Undo / Redo of such a step of a field's
// (Chromium's own); a run start the box has where Chromium's step goes on, when that step brings
// back the words of the run's start (a caret a script moved, End or Home on a page that scrolls,
// a change with no beforeinput, a Mac's press-and-hold accent picked by its number key if that
// is a key's insertText over the range the input method set: none measured to do it); and a drop
// from another field, one step of Chromium's over both (not run). Only in Blink: Safari's and
// Firefox's undo were not checked.

const HISTORY = new Set(["historyUndo", "historyRedo"]);
// A yank (a Mac's Ctrl+Y) is typed in as an insertText is (Editor::InsertTextWithoutSendingTextEvent).
const TYPING = new Set(["insertText", "insertLineBreak", "insertParagraph", "insertCompositionText", "insertFromComposition", "insertFromYank"]);
const isDelete = (type) => type.startsWith("delete") && type !== "deleteByCut" && type !== "deleteByDrag";
const isTyping = (type) => TYPING.has(type) || isDelete(type);
// A delete by word or line (⌥⌫, ⌥⌦, ⌘⌫, Ctrl+K; Ctrl+Backspace off a Mac): always a step of
// Chromium's own (TypingCommand: only a delete by character is added to an open step).
const byWordOrLine = (type) => /^delete(Word|SoftLine|HardLine)(Backward|Forward)$/.test(type);
// A delete to a paragraph's end or start (a Mac's Ctrl+K): it says so over a selection too.
const byParagraph = (type) => /^deleteHardLine(Backward|Forward)$/.test(type);
const isBackwardDelete = (type) => /^delete\w*Backward$/.test(type || "");

// What the last change left, for the rule: a run is open (that change was typing), where it
// left the caret (an offset into the words, or null: a selection), its inputType, whether the
// caret was moved since (it read differently, even back at the same place, or a key that ends
// Chromium's step where the caret stays), and whether it was an IME's commit or an insertText
// no key made.
const CLOSED = Object.freeze({ open: false, caret: null, lastType: null, moved: false, afterCommit: false });

/**
 * Whether a change goes on with the run of typing before it, so one ⌘Z takes both back. A run
 * begins only where Chromium ends its typing step (TypingCommand, measured): the boundaries it
 * has are kept, and only the ones nothing the user did makes (a node taken out of the page) are
 * merged. Where it is not known, a change goes on: a run start Chromium does not have is the one
 * that can take a step past the run (another field's, when the words come back), a merge only
 * takes two of Chromium's steps in one press.
 * A change goes on while it is typing at the caret the last change left, with no caret move,
 * IME commit or insertText no key made since: an insertText, a line break, an IME's composition
 * or a forward Delete after any typing; a Backspace only after a backward delete (by character,
 * word or line). An IME's composition, and an insertText no key made (an IME's commit), go on at
 * whatever the selection is then, the caret not moved: the IME sets it (a range it replaces),
 * and Chromium's step goes on over that (TypingCommand::InsertText moves the step's selections
 * to it; measured, a composition's). A drag-move's drop goes on with its delete: Chromium makes
 * the two one step (Editor::AppliedEditing; read in its source, not run). A delete by word or
 * line never goes on, nor does a paste, another drop, a cut or a replacement (each a run of its
 * own). Nor does anything after a delete by word or line over a selection (⌥⌫, ⌃⌥⌫, ⌥⌦, ⌘⌫ or
 * Ctrl+K over one): Chromium makes it no typing step but a DeleteSelectionCommand, and leaves
 * none open, though its inputType says a delete by character (Ctrl+K's says deleteHardLineForward);
 * `begin` closes the run after it (deletesByWordOrLine, byParagraph). A plain Backspace or Delete
 * over one (Ctrl+H and Ctrl+D too) is typing, and goes on as any delete does (measured for
 * Backspace, Delete and Ctrl+H).
 * @param {typeof CLOSED} run what the last change left
 * @param {{ inputType: string, sel: { start: number, end: number } | null, byKey?: boolean }} change
 *   the change about to be made, the selection it is made at, and whether a key made it
 * @returns {boolean}
 */
export function goesOnWithRun(run, { inputType, sel, byKey = true }) {
  if (run.lastType === "deleteByDrag") return inputType === "insertFromDrop";
  if (!run.open || !isTyping(inputType) || run.afterCommit || run.moved) return false;
  const fromIme = inputType === "insertCompositionText" || (inputType === "insertText" && !byKey);
  if (!fromIme && (!sel || sel.start !== sel.end || sel.start !== run.caret)) return false;
  if (byWordOrLine(inputType)) return false;
  if (inputType === "deleteContentBackward") return isBackwardDelete(run.lastType);
  return true;
}

const sameSel = (a, b) => !!a && !!b && a.start === b.start && a.end === b.end;

// What one box keeps while it has the focus, a snapshot a change: its last RUN_LIMIT runs whole
// (Chromium keeps 1000 steps, and a run is one or more of them, so its undo never reaches further
// back), as long as their snapshots hold at most CHAR_LIMIT characters in all (each is the box's
// words: past that the oldest go one at a time, so a long text typed at length can't hold the
// page's memory). Past either, the floor moves up. One press takes at most STEP_LIMIT of
// Chromium's steps, its whole stack.
export const RUN_LIMIT = 1000;
export const CHAR_LIMIT = 4_000_000;
const STEP_LIMIT = 1000;

/**
 * The runs of one box while it has the focus, and its undo and redo, kept apart from the page
 * so a test can drive them against a stack of its own.
 * @param {object} of
 *   read: () => { text, sel: { start, end } | null }, the box's words and selection now
 *   step: ("undo" | "redo") => boolean, one of Chromium's steps; true when it was the box's
 *     and nothing else's (an input of it at the box, none elsewhere)
 *   rule: goesOnWithRun's signature
 *   runLimit, charLimit: how many runs are kept, and how many characters their snapshots hold
 */
export function createTypingRuns({ read, step, rule = goesOnWithRun, runLimit = RUN_LIMIT, charLimit = CHAR_LIMIT }) {
  let hist; // what the box held at each change since it got the focus; hist[0] is the floor
  let held; // the characters hist's snapshots hold
  let pos; // where in hist the box is
  let starts; // where in hist a run begins: the change from hist[s] to hist[s + 1] began one
  // Where in hist a step of Chromium's begins, as the box saw it: at each run's start, and at a
  // change made after a node was taken out of the page (Chromium ended its step there).
  let cuts;
  // A node Chromium took out as it made the last change, which went on with its step: that
  // ended the step, so the next change begins one (an emptied box's <br>, measured).
  let closed;
  // The cap moved the floor up, perhaps inside one of Chromium's steps.
  let trimmed;
  let run; // what the last change left (CLOSED, goesOnWithRun's)
  // The change in flight, its snapshot not taken yet: what the box held as it began (before),
  // whether it begins a run (start), whether it begins a step of Chromium's (cut: a node taken
  // out since the change before), whether it is an IME's commit or an insertText no key made
  // (commit), whether it is an IME's composition (composition), whether an update of that is
  // among the snapshots already (heard), and the run as it was before it (prev).
  let pending;
  // Where in hist the last IME's composition began, and whether another change came since: null.
  let composedFrom;

  // What the box holds now becomes the floor: as it gets the focus, and once what it holds is
  // nothing the snapshots know.
  const reset = () => {
    hist = [read()];
    held = hist[0].text.length;
    pos = 0;
    starts = [];
    cuts = [];
    closed = false;
    trimmed = false;
    run = CLOSED;
    pending = null;
    composedFrom = null;
  };

  // The change in flight is in: what it took the box from, where it began a run, and what the
  // box holds now. Only now does what was undone go (a change after an undo), so a key that
  // changes nothing keeps the redo, as Chromium does.
  const record = (change) => {
    pending = null;
    for (let j = pos + 1; j < hist.length; j += 1) held -= hist[j].text.length;
    hist.length = pos + 1;
    if (change.before) {
      held += change.before.text.length - hist[pos].text.length;
      hist[pos] = change.before;
    }
    starts = starts.filter((s) => s < pos);
    cuts = cuts.filter((c) => c < pos);
    if (change.start) starts.push(pos);
    if (!change.composition) composedFrom = null;
    else if (!change.heard) composedFrom = pos;
    if (change.start || change.cut) cuts.push(pos);
    // Taken out while a change that began a step was made, a node ends nothing: that step is not
    // Chromium's last one yet (Editor::AppliedEditing makes it so after).
    closed = !!change.takenOut && !change.start && !change.cut;
    pos += 1;
    hist[pos] = read();
    held += hist[pos].text.length;
    const { sel } = hist[pos];
    run = { ...run, caret: sel && sel.start === sel.end ? sel.end : null, afterCommit: !!change.commit };
    // Past runLimit runs, the oldest go whole; past charLimit characters, the oldest snapshots
    // one at a time, never the one the box is at. The first one left is the floor.
    let drop = starts.length > runLimit ? starts[starts.length - runLimit] : 0;
    let left = held;
    for (let j = 0; j < drop; j += 1) left -= hist[j].text.length;
    while (left > charLimit && drop < pos) {
      left -= hist[drop].text.length;
      drop += 1;
    }
    if (drop) {
      hist = hist.slice(drop);
      held = left;
      pos -= drop;
      starts = starts.map((s) => s - drop).filter((s) => s >= 0);
      cuts = cuts.map((c) => c - drop).filter((c) => c >= 0);
      if (composedFrom !== null) composedFrom = composedFrom < drop ? null : composedFrom - drop;
      trimmed = true;
    }
  };

  // The change in flight is done: its input came (recorded then), an IME's commit a task on,
  // or the next change begins or the caret is looked at first (a key going down or up, the
  // selection changing: a change's input comes in its beforeinput's task, an IME's words are
  // in by its compositionend). An IME's composition is over here: its last words are recorded,
  // where no update left them (composed). Any other whose input never came changed nothing
  // (Backspace with nothing before the caret, Delete at the end): Chromium made no step for it
  // and kept its typing step open over it (measured), so it leaves no snapshot (one a step would
  // be taken for, another field's) and the run is as it was, a caret move since kept, and a node
  // taken out before it too. Then what the box holds must be what was last seen, or a script
  // wrote into it: that becomes the floor, never undone past.
  const settle = () => {
    if (pending?.heard && read().text === hist[pos].text) {
      // An IME's composition over, its last update's words in: they are in the snapshots already
      // (composed), the caret where the commit left it.
      closed = pending.cut;
      pending = null;
      hist[pos] = read();
      const { sel } = hist[pos];
      run = { ...run, caret: sel && sel.start === sel.end ? sel.end : null };
    } else if (pending?.composition) record(pending);
    else if (pending) {
      run = { ...pending.prev, moved: pending.prev.moved || run.moved };
      closed = pending.cut;
      pending = null;
    }
    if (read().text !== hist[pos].text) reset();
  };

  // Where an undo (dir -1) or a redo (+1) toward `target` landed. Chromium takes whole steps
  // and its steps never cross a run's start the rule keeps.
  // - On the way to the floor, back at its words: the floor, whatever else had them. Chromium
  //   may be there (an IME's word moves where its step began), and a step more would be another
  //   field's. The same for a redo to the last change.
  // - Where the box saw Chromium's step begin (an undo) or end (a redo): the cut next to pos.
  // - Else, by the words: short of that cut (a node taken out the box did not see, one in a
  //   field's own inner tree) or, once a step spans a start the box has and Chromium has not,
  //   past `target`. Words can repeat inside a run ("o", Backspace, "o"): of those, the one
  //   nearest `target`, so the loop never takes a step more than it must. Past `target`, the
  //   nearest. pos itself: a step that changed nothing seen. -1: none. A step past `target` to
  //   words the box also had at or after it lands on those, not past: then the next step is past
  //   the run (why a run begins only where Chromium's step ends).
  const locate = (dir, target) => {
    const now = read();
    const same = (j) => hist[j].text === now.text;
    const exact = (j) => same(j) && sameSel(hist[j].sel, now.sel);
    const edge = dir < 0 ? 0 : hist.length - 1;
    if (target === edge && same(edge)) return edge;
    const next = dir < 0
      ? cuts.reduce((t, c) => (c < pos && c > t ? c : t), 0)
      : cuts.reduce((t, c) => (c > pos && c < t ? c : t), hist.length - 1);
    if (same(next)) return next;
    // The first j from `from` on, by `by`, short of `end`, that `test` passes (looked at only as
    // far as it must: the snapshots can be many).
    const scan = (from, end, by, test) => {
      for (let j = from; by > 0 ? j < end : j > end; j += by) if (test(j)) return j;
      return undefined;
    };
    // From target toward pos (pos not included); past target, away from pos.
    const within = (test) => scan(target, pos, -dir, test);
    const beyond = (test) => (dir < 0 ? scan(target - 1, -1, -1, test) : scan(target + 1, hist.length, 1, test));
    return within(exact) ?? within(same)
      // Not at the floor (or the last change, for a redo): there it would step past.
      ?? (same(pos) && !same(edge) ? pos : undefined)
      ?? beyond(exact) ?? beyond(same) ?? -1;
  };

  // An undo of the box's that landed on words it has no snapshot of. Under a floor the cap moved
  // up, Chromium's step began below it: what the box holds is the floor now, the snapshots above
  // kept, so the redo puts that step back. Otherwise what it holds becomes the floor.
  const lost = (dir) => {
    if (dir > 0 || !trimmed) {
      reset();
      return;
    }
    const now = read();
    hist.unshift(now);
    held += now.text.length;
    pos = 0;
    starts = starts.map((s) => s + 1);
    cuts = [0, ...cuts.map((c) => c + 1)];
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
    while ((dir < 0 ? pos > target : pos < target) && taken < STEP_LIMIT) {
      if (!step(dir < 0 ? "undo" : "redo")) { reset(); break; }
      taken += 1;
      const j = locate(dir, target);
      if (j < 0) { lost(dir); break; }
      pos = j;
    }
    run = CLOSED; // a new run starts after an undo or a redo
    closed = false;
    return taken;
  };

  reset();
  return {
    reset,
    // A change about to be made (its beforeinput, or an IME's compositionstart), whether a key
    // made it, whether a node was taken out of the page since the change before, and whether a
    // key that deletes by word or line made it (deletesByWordOrLine).
    begin(inputType, byKey, takenOut = false, byWordKey = false) {
      settle();
      // After an undo or a redo the run is closed (walk, followed), so the rule begins one.
      const before = read();
      // A delete of a selection that is no typing step of Chromium's (a DeleteSelectionCommand:
      // none is open after it). Chromium runs a typing step over a selection only for a delete by
      // character (Editor::DeleteWithDirection, is_typing_action), so this is one that a word or
      // line delete key made, though it says a delete by character (measured: ⌥⌫, ⌃⌥⌫, ⌥⌦,
      // ⌘⌫), or one that says a delete to a paragraph's end or start (measured: Ctrl+K's
      // deleteHardLineForward). A deleteWord or deleteSoftLine report is left open: over a
      // selection those keys say deleteContent (measured), so Chromium saw a caret there, and
      // TypingCommand's step at a caret stays open (closing a run it goes on with could begin one
      // inside its step).
      const overRange = !!before.sel && before.sel.start !== before.sel.end;
      const selectionDeleted = overRange && (byParagraph(inputType)
        || (byWordKey && (inputType === "deleteContentBackward" || inputType === "deleteContentForward")));
      // A drag-move's drop is in its delete's step whatever was taken out between them.
      const dropped = run.lastType === "deleteByDrag" && inputType === "insertFromDrop";
      pending = {
        before,
        start: !rule(run, { inputType, sel: before.sel, byKey }),
        cut: (takenOut || closed) && !dropped,
        commit: inputType === "insertCompositionText" || (inputType === "insertText" && !byKey),
        composition: inputType === "insertCompositionText",
        prev: run,
      };
      closed = false;
      run = { ...CLOSED, open: isTyping(inputType) && !selectionDeleted, lastType: inputType };
    },
    // A change's input, and whether a node was taken out since it began: before Chromium made
    // it (another beforeinput listener's: Chromium's step ended before it) or as Chromium made
    // it. One that no beforeinput announced is a run of its own.
    changed({ before = false, during = false } = {}) {
      if (!pending) run = CLOSED;
      const change = pending ?? { start: true };
      record({ ...change, cut: change.cut || before, takenOut: during });
    },
    // An IME's composition goes on: an update of its is in, and whether Chromium took a node out as
    // it made it. Chromium can end its typing step inside a composition: it keeps the step open over
    // a node taken out while it has one (TypingCommand::CloseTypingIfNeeded), but has none while it
    // makes an update (InputMethodController clears it first), and an update can take nodes of the
    // box's own out: with a space in the words, where they are all of the box or of its line
    // (Pinyin's "ni h": the text node and the <br> put in its place), and the first letter in an
    // emptied box (its <br>). So the words each update leaves are kept too: no run begins at them
    // (one ⌘Z takes the word whole), but a step that lands on them is known and the loop goes on.
    composed(during) {
      if (!pending?.composition) return;
      const change = pending;
      record({ ...change, takenOut: during });
      pending = { ...change, before: null, start: false, cut: closed, heard: true, prev: run };
      closed = false;
    },
    // An IME's commit, a task after its compositionend, unless the next change came first.
    settle,
    // A key that ends Chromium's typing step where the caret stays (endsStepInPlace).
    moved() {
      run = { ...run, moved: true };
    },
    // The selection now: off the caret the last change left (a caret key, a click, even back
    // to the same place since), the caret was moved. One that reads the same is no move:
    // Chromium ends no step for → at the end, PageDown or a click at the caret (measured).
    caretAt(sel) {
      if (pending || !run.open) return;
      if (!sel || sel.start !== sel.end || sel.end !== run.caret) run = { ...run, moved: true };
    },
    undo: () => walk(-1),
    redo: () => walk(1),
    // The last change, an IME's composition over a selection, was cancelled (Escape): Chromium
    // leaves the words it took the place of out, as NSTextView does. Put back by an undo of its
    // steps, which then are nothing to redo (as a change that changed nothing). Only where that is
    // all it did, its run its own (a selection the user made ends the run before it:
    // goesOnWithRun). Returns the selection there was, for the caller to make again (Chromium's
    // undo leaves a caret, measured), or null where nothing was put back.
    cancelled() {
      settle();
      const from = composedFrom;
      if (from === null || pos === from || !starts.includes(from)) return null;
      const { sel, text } = hist[from];
      if (!sel || sel.start === sel.end) return null;
      // (A last line break stays, or one is put there for the caret: measured; or goes, a <br> in
      // its place: a composition over the line above an empty last one takes it, by its source.)
      const rest = text.slice(0, sel.start) + text.slice(sel.end);
      const now = read().text;
      if (now !== rest && now !== `${rest}\n` && `${now}\n` !== rest) return null;
      walk(-1);
      if (pos !== from || read().text !== text) return null;
      for (let j = pos + 1; j < hist.length; j += 1) held -= hist[j].text.length;
      hist.length = pos + 1;
      starts = starts.filter((s) => s < pos);
      cuts = cuts.filter((c) => c < pos);
      composedFrom = null;
      return sel;
    },
    // Chromium took one of the box's steps itself (dir -1 an undo, +1 a redo): where that left
    // the box, as the loop would have it. Off the snapshots (past the floor), as the loop does.
    followed(dir) {
      const j = locate(dir, targetOf(dir));
      if (j < 0) lost(dir);
      else pos = j;
      run = CLOSED;
      closed = false;
    },
  };
}

// The box's words and where its selection is in them (offsets into textContent; the box is
// white-space: pre, so its line breaks are "\n" in its text).
function readBox(el) {
  const doc = el.ownerDocument;
  // A page with no Selection (a test's): no selection, each change a run of its own.
  const selection = doc.getSelection?.() ?? null;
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

// The box's selection put at offsets into its words (readBox's).
function selectIn(el, { start, end }) {
  const doc = el.ownerDocument;
  const at = (offset) => {
    const walk = doc.createTreeWalker(el, 4 /* NodeFilter.SHOW_TEXT */);
    let left = offset;
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      if (left <= node.data.length) return [node, left];
      left -= node.data.length;
    }
    return [el, el.childNodes.length];
  };
  doc.getSelection()?.setBaseAndExtent(...at(start), ...at(end));
}

// The platform's undo and redo keys as one goes down: "undo", "redo" or null. ⌘Z and ⇧⌘Z on a
// Mac (the Edit menu's, by the letter). Elsewhere Ctrl+Z, and Ctrl+Y or Ctrl+Shift+Z for redo,
// by the key's code as Chromium binds them (EditingBehavior: its windowsKeyCode, 'Z' and 'Y'),
// so a layout whose Z key types another letter (a Russian one's "я") is taken too.
// Not while an IME composes: the key is the IME's.
export function historyKey(e, mac) {
  if (e.altKey || e.isComposing || (mac ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey)) return null;
  const z = mac ? e.key.toLowerCase() === "z" : e.keyCode === 90;
  if (z) return e.shiftKey ? "redo" : "undo";
  if (!mac && e.keyCode === 89 && !e.shiftKey) return "redo";
  return null;
}

// Keys that end Chromium's typing step even where the caret stays, on a Mac: those to a line's,
// a paragraph's or the text's end or start, and up or down, ⇧ with each (measured on main's
// renderer, with Cocoa's bindings as Playwright sends them: at the end and the start of a
// one-line text, and in a text of two lines at the end of the first line, the start of the
// second, the end of the last and the start of the first). A key that moves the caret ends it
// anywhere, and the box sees that as the caret reading differently. Where the caret stays, these
// go on (measured): ← and → (⇧ too), ⌥← and ⌥→ (⇧⌥→ too), Ctrl+B and Ctrl+F (⇧ too), PageUp and
// PageDown (⇧ too), Ctrl+V, Ctrl+↑ and Ctrl+↓ (⇧ too), Ctrl+D, Ctrl+H and Ctrl+L, ⌘ or ⌥ with
// End or Home, Ctrl+⌥← and Ctrl+⌥→, Ctrl+⌘→, ⇧ alone, and a click at the caret. Any other key is
// taken to go on: a key counted here that Chromium goes on over would be a run start it does not
// have, one left out only takes two of its steps in one press. Off a Mac none is counted (not
// measured).
const MAC_IN_PLACE = new Set([
  "End", "Shift+End", "Ctrl+e", "Ctrl+Shift+e", "Meta+ArrowRight", "Meta+Shift+ArrowRight", "Ctrl+ArrowRight",
  "Ctrl+Shift+ArrowRight", "Meta+ArrowDown", "Meta+Shift+ArrowDown", "Alt+ArrowDown", "Alt+Shift+ArrowDown",
  "ArrowDown", "Shift+ArrowDown", "Ctrl+n", "Ctrl+Shift+n",
  "Home", "Shift+Home", "Ctrl+a", "Ctrl+Shift+a", "Meta+ArrowLeft", "Meta+Shift+ArrowLeft", "Ctrl+ArrowLeft",
  "Ctrl+Shift+ArrowLeft", "Meta+ArrowUp", "Meta+Shift+ArrowUp", "Alt+ArrowUp", "Alt+Shift+ArrowUp",
  "ArrowUp", "Shift+ArrowUp", "Ctrl+p", "Ctrl+Shift+p",
]);

/**
 * Whether a key going down ends Chromium's typing step even where the caret stays: on a Mac,
 * the keys MAC_IN_PLACE has (End, ⌘→, Ctrl+E, ↓, Home, ⌘←, Ctrl+A, ↑ and the like, ⇧ with each).
 * @param {{ key: string, ctrlKey: boolean, metaKey: boolean, altKey: boolean, shiftKey: boolean }} e
 * @param {boolean} mac
 * @returns {boolean}
 */
export function endsStepInPlace(e, mac) {
  if (!mac) return false;
  const key = e.key ?? "";
  const name = `${e.ctrlKey ? "Ctrl+" : ""}${e.altKey ? "Alt+" : ""}${e.metaKey ? "Meta+" : ""}${e.shiftKey ? "Shift+" : ""}${key.length === 1 ? key.toLowerCase() : key}`;
  return MAC_IN_PLACE.has(name);
}

/**
 * Whether a key going down deletes by word or line: on a Mac, Backspace or Delete with ⌥ (Ctrl
 * too) or with ⌘ and no Ctrl; elsewhere Ctrl+Backspace or Ctrl+Delete (Chromium's
 * DeleteWordBackward and DeleteWordForward). Over a selection Chromium deletes it as no typing
 * action (Editor::DeleteWithDirection, is_typing_action false: a DeleteSelectionCommand) and
 * leaves no typing step open, though its beforeinput says deleteContentBackward or
 * deleteContentForward (measured on a Mac; read in Chromium's source elsewhere).
 * On a Mac these are AppKit's bindings (StandardKeyBinding.dict; Playwright's macEditingCommands
 * has the same, ⇧ with each): ⌥⌫ and ⌃⌥⌫ deleteWordBackward:, ⌥⌦ deleteWordForward:, ⌘⌫
 * deleteToBeginningOfLine: (each measured over a selection, with ⇧ too). ⌃⌥⌦, ⌥⌘⌫ and ⌘⌦ (⇧ or
 * ⌥ with ⌘⌦ too) are bound to nothing and delete nothing (measured as Playwright sends them), so
 * counting them changes nothing. Not Ctrl+⌫ (⇧ too): deleteBackwardByDecomposingPreviousCharacter:,
 * a delete by character, typing over a selection (measured). Not ⌃⌥H either, deleteWordBackward:
 * too ("~^H"), which Playwright cannot send: over a selection its run goes on, two of Chromium's
 * steps in one press (not measured).
 * @param {{ key?: string, ctrlKey: boolean, metaKey: boolean, altKey: boolean }} e
 * @param {boolean} mac
 * @returns {boolean}
 */
export function deletesByWordOrLine(e, mac) {
  if (e.key !== "Backspace" && e.key !== "Delete") return false;
  return mac ? e.altKey || (e.metaKey && !e.ctrlKey) : e.ctrlKey && !e.altKey && !e.metaKey;
}

// Blink's (Chrome, Edge, Electron): what this follows is Chromium's (its typing steps, its
// history inputs). Safari's and Firefox's were not checked (the web build), so a box there is
// left as it was. Chrome on iOS is WebKit, and says CriOS.
const isBlink = (win) => /\bChrome\/\d/.test(win?.navigator?.userAgent || "");

/**
 * Has `el` (a contentEditable text box) take ⌘Z, ⇧⌘Z and Edit › Undo / Redo while it has the
 * focus, as this file's top says, in Blink. Its listeners are on the document: Edit › Undo's
 * beforeinput is aimed at whatever field Chromium's top step is in, not at the focused box.
 * @param {HTMLElement | null} el
 * @returns {(() => void) | undefined} takes the listeners off
 */
export function attachTypingUndo(el) {
  if (!el) return undefined;
  const doc = el.ownerDocument;
  const win = doc.defaultView;
  if (!isBlink(win) || !win.MutationObserver) return undefined;
  const mac = /Mac/i.test(win.navigator.platform || "");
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
  // An IME composes in the box: from its compositionstart to its compositionend, or to the first
  // key that goes down with no composition (Chromium's keydown says so: isComposing). Chromium can
  // end one with no compositionend (CDP's IME: ⌥⌫, ⌃⌥⌫ or ⌘⌫ while "ni" is composed deletes it,
  // and the commit then comes as an insertText; measured. A Mac's own IME mostly takes those keys
  // itself while it has marked text: not known whether a user gets there).
  let composing = false;
  // While it composes: the composition's change is in flight (begun at its compositionstart, or
  // at its next update after a change of another kind).
  let composed = false;
  // A key of endsStepInPlace's, gone down: counted once it is through, unless it was cancelled
  // (Chromium then did nothing for it).
  let inPlace = null;
  // Where the caret is, looked at as each key goes down and comes up (before the next can bring
  // it back: a Mac's Ctrl+B, Ctrl+F), as a click comes up, as the selection changes and before
  // a change begins. A change whose input has not come by then made nothing (its input comes in
  // the task its beforeinput does), and an IME's commit is in: settled first, so the move is
  // seen.
  const caret = () => {
    if (composing) return;
    runs.settle();
    if (inPlace && !inPlace.defaultPrevented) runs.moved();
    inPlace = null;
    runs.caretAt(readBox(el).sel);
  };
  // A key went down and has not come up or made its change yet: an insertText it makes is
  // typing, one without (an IME's commit, a tool's) is not. Cleared by that change or by the
  // key coming up, not by a timer: a key's input can come after a timer queued before it.
  let keyed = false;
  // A key that deletes by word or line went down (deletesByWordOrLine), cleared as `keyed` is.
  // Kept apart from it: ⌘⌫ is one, and ⌘ clears `keyed`.
  let wordKey = false;
  let commitTimer = null;
  // The last key to go down while an IME composes was Escape: a composition that ends with
  // nothing then was cancelled. (⌫ on its last letter ends it with nothing too, and the words it
  // took the place of stay out, as in any field.) By its code: its key is "Process" on Windows.
  let escaped = false;
  // A node taken out of the page ends Chromium's typing step (FrameSelection::NodeWillBeRemoved),
  // but not while an IME composes (TypingCommand::CloseTypingIfNeeded keeps it then), and none
  // matters as Chromium undoes or redoes (a step begins after). `takenOut` holds those already
  // delivered; the rest are in the queue (takeRecords).
  let takenOut = false;
  const anyTakenOut = (records) => records.some((r) => r.removedNodes.length > 0);
  const observer = new win.MutationObserver((records) => {
    if (!composing && anyTakenOut(records)) takenOut = true;
  });
  observer.observe(doc, { childList: true, subtree: true });
  // Since the change before: delivered, or still queued.
  const takenOutSince = () => {
    const was = anyTakenOut(observer.takeRecords()) || takenOut;
    takenOut = false;
    return was;
  };
  const forget = () => {
    observer.takeRecords();
    takenOut = false;
  };

  const on = {
    focusin(e) {
      if (e.target !== el) return;
      composing = false;
      composed = false;
      runs.reset();
      forget();
    },
    // Only what the user does: Chromium does nothing for a script's events.
    keydown(e) {
      if (!focused() || !e.isTrusted) return;
      // No composition now: one Chromium ended with no compositionend is over (what it left was
      // heard, below), and the key is the box's again.
      if (composing && !e.isComposing) {
        composing = false;
        composed = false;
      }
      escaped = composing && e.code === "Escape";
      const history = historyKey(e, mac);
      if (history) {
        e.preventDefault();
        if (history === "undo") runs.undo();
        else runs.redo();
        forget();
        return;
      }
      caret();
      if (!e.isComposing && endsStepInPlace(e, mac)) inPlace = e;
      // Not a shortcut (⌘, or Ctrl without Alt: Ctrl+Alt is AltGr's letters on Windows).
      keyed = !e.isComposing && !e.metaKey && !(e.ctrlKey && !e.altKey);
      wordKey = !e.isComposing && deletesByWordOrLine(e, mac);
    },
    keyup() {
      keyed = false;
      wordKey = false;
      if (focused()) caret();
    },
    // A click: the caret as it comes up (a click away and back is two moves before the first
    // selectionchange can come).
    pointerup() {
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
        forget();
        return;
      }
      if (e.target !== el) return;
      if (composing && e.inputType === "insertCompositionText") {
        // The composition is one change, from its compositionstart to its compositionend; the
        // words each update leaves are kept at its input (composed). One that goes on after a
        // change of another kind (below) is a change again from here (CDP's IME: ⌫ while "ni" is
        // composed takes the "i", and the commit then replaces the "n"; measured).
        if (!composed) {
          runs.begin("insertCompositionText", true, takenOutSince());
          composed = true;
        } else forget(); // those taken out since its last update: Chromium's step goes on over them
        return;
      }
      if (e.isComposing) return;
      if (composing) {
        // A change of another kind while an IME composes (⌫, ⌥⌫ or ⌘⌫ there, CDP's; and the
        // commit after one that ended it): heard as any change, the composition's words, as they
        // are until now, recorded first. Chromium's step for it is its own (measured).
        runs.settle();
        composed = false;
        forget(); // those taken out while it composed
      } else caret();
      runs.begin(e.inputType, keyed, takenOutSince(), wordKey);
      keyed = false;
      wordKey = false;
    },
    input(e) {
      if (!focused() || e.target !== el || stepping || !e.isTrusted) return;
      // Chromium's own undo or redo of a step of the box's, with no beforeinput to stop it.
      if (HISTORY.has(e.inputType)) {
        runs.followed(e.inputType === "historyUndo" ? -1 : 1);
        forget();
      } else if (composing && composed && e.inputType === "insertCompositionText") {
        runs.composed(anyTakenOut(observer.takeRecords()));
      } else if (!e.isComposing && !(composing && e.inputType === "insertCompositionText")) {
        // Taken out since its beforeinput: delivered by now (another beforeinput listener's,
        // before Chromium made the change), or still queued (Chromium's, as it made it: this
        // listener is the first script after).
        const before = takenOut;
        const during = anyTakenOut(observer.takeRecords());
        takenOut = false;
        runs.changed({ before, during });
        // One with no beforeinput while an IME composes (none measured) is recorded with the
        // composition in flight, as an update of it.
        composed = false;
      }
    },
    compositionstart(e) {
      if (!focused() || e.target !== el || !e.isTrusted) return;
      // The last word's timer, if it has not run: this begin settles that word, and the timer
      // must not take this one's snapshot half composed (two words in a row, measured).
      clearTimeout(commitTimer);
      runs.begin("insertCompositionText", true, takenOutSince());
      composing = true;
      composed = true;
    },
    // Not looked at for isTrusted: Chromium's own, a commit's, is not (measured). So one a page
    // script dispatches while an IME composes is taken for the commit too: the words the IME
    // then puts in are none the snapshots know, and become the floor (measured; nothing in the
    // app dispatches one).
    compositionend(e) {
      if (e.target !== el || !composing) return;
      forget(); // those taken out while it composed
      composing = false;
      composed = false;
      const cancelled = escaped && e.data === "";
      escaped = false;
      // Its words are in by now; the snapshot a task on, or as the next change begins if
      // that comes first (its beforeinput can run before this timer).
      clearTimeout(commitTimer);
      commitTimer = setTimeout(() => {
        if (composing) return;
        runs.settle();
        // Chromium puts the caret where the composition was after this event: the selection there
        // was is made again past that.
        const sel = cancelled && focused() ? runs.cancelled() : null;
        if (!sel) return;
        selectIn(el, sel);
        forget();
      }, 0);
    },
  };
  for (const [type, listener] of Object.entries(on)) doc.addEventListener(type, listener, true);
  return () => {
    for (const [type, listener] of Object.entries(on)) doc.removeEventListener(type, listener, true);
    observer.disconnect();
    clearTimeout(commitTimer);
  };
}
