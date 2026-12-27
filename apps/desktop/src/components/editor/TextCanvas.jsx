// The layers' hit boxes, handles and snap lines on the stage, and the editor a text is
// typed in. What the layers look like is drawn on the stage's layer canvas (R5's C4:
// PlanCanvas's LayerCanvas), under this: a text's box holds its words laid out, and
// transparent (the canvas's lines are laid out the same way, R5's 甲1); a sticker's box is
// its picture's shape, a shape's what its outline is in. Nothing here draws a layer: no
// picture, canvas, filter or mask. The words typed in a text are drawn by the canvas too (its
// draft, R5's C5 and 定2): the editor is transparent, there for the caret, the selection, the
// IME and assistive technology.

import { useRef, useCallback, useState, useEffect, useLayoutEffect } from "react";
import { isLine, isShape, isWash } from "../../../shared/editDocument.mjs";
import { fontWeightOf, measureTextWidthDOM, getDisplayText } from "./textState";
import { clamp } from "../../utils/math";
import SelectionBox from "./components/SelectionBox";
import SelectionHandles, { EndHandles } from "./components/SelectionHandles";
import { naturalSize } from "./doc/bindings";
import { boxAbout } from "./doc/boxes";
import { pictureShapeOf } from "./doc/layout";
import { boundsOf, boxDrag, boxScale, commonLimit, endDrag, snapAngle, resizeRatio, snapAxis } from "./selectionMath";
import { shapeSize } from "./shapes";
import { textFill } from "./render/layerRaster";
import { CLEAR_FILL_MOST, fillNearlyClear } from "./render/editedLook";
import { hexToRgba } from "./render/canvasHelpers";
import { attachTypingUndo } from "./typingUndo";

// A sticker's shape { w, h }: its picture's, decoded (an <img> or null), and until it is
// the size it was put there with (pictureShapeOf), as the save and the layout have it.
function stickerShape(layer, picture) {
  return pictureShapeOf({ source: picture, natural: layer.natural }, { pictureSize: naturalSize });
}
const heightOver = ({ w, h }) => (w > 0 && h > 0 ? h / w : 1);

// What each kind of layer is as large as: a line is as high as its stroke is wide.
const SIZES = { image: ["scale"], text: ["fontSize"], shape: ["width", "height", "strokeWidth"] };

// A layer where it is drawn (R5 plan 丙4): its place and angle, and a text's size, a
// sticker's or a shape's, those of `at` (the plan's layer of it, drawablesOf's); the rest its
// own. As it is without `at`.
export function shownLayer(layer, at) {
  if (!at) return layer;
  const size = Object.fromEntries(SIZES[layer.type].map((field) => [field, at[field] ?? layer[field]]));
  return { ...layer, x: at.x, y: at.y, rotation: at.rotation ?? layer.rotation, ...size };
}

// Half-width / half-height of a layer as fractions of the image rect — for
// element-to-element alignment snapping. Text is measured via the DOM (see
// measureTextWidthDOM) so the snap edges match what's actually drawn even before
// the web font loads; stickers use scale, and their picture's shape (stickerPicture).
function layerHalfFrac(layer, imageRect, stickerPicture) {
  if (!imageRect?.width) return { hw: 0, hh: 0 };
  if (isWash(layer)) return { hw: 0, hh: 0 };
  const s = imageRect.width / 1920; // same display scale TextCanvas renders at
  if (layer.type === "shape") {
    const { w, h } = shapeSize(layer);
    return { hw: (w * s) / 2 / imageRect.width, hh: (h * s) / 2 / imageRect.height };
  }
  if (layer.type === "image") {
    const aspect = heightOver(stickerShape(layer, stickerPicture?.(layer.src) ?? null));
    const wPx = (layer.scale || 0.4) * imageRect.width;
    return { hw: (wPx / 2) / imageRect.width, hh: (wPx * aspect / 2) / imageRect.height };
  }
  const fontPx = (layer.fontSize || 0) * s;
  const weight = fontWeightOf(layer);
  const displayText = getDisplayText(layer) || " ";
  const wPx = measureTextWidthDOM(displayText, { fontPx, weight, italic: layer.italic, family: layer.fontFamily, tracking: layer.tracking });
  const lineCount = displayText.split("\n").length;
  const lineH = fontPx * (layer.lineHeight ?? 1.2);
  return { hw: (wPx / 2) / imageRect.width, hh: (lineH * lineCount / 2) / imageRect.height };
}

// The corners of a layer's box as it is drawn, turned, on the stage (px).
function drawnQuad(layer, imageRect, stickerPicture) {
  const { hw, hh } = layerHalfFrac(layer, imageRect, stickerPicture);
  const { x, y, width, height } = imageRect;
  return boxAbout({ x: x + layer.x * width, y: y + layer.y * height }, { w: 2 * hw * width, h: 2 * hh * height }, layer.rotation).quad;
}

const BLOCKS = new Set(["DIV", "P"]);
const BREAK = {};
/**
 * The words in a text's editor as they are typed, the lines the page shows them on: what
 * innerText gives (text, a line break for each <br>, one between blocks), without the case
 * text-transform shows them in (innerText's are transformed), and without a last line break,
 * which makes no line of its own in a `pre` box (one the editor puts there for the caret to
 * go to a new line, or <br> after one). As a text's lines are drawn, a line for each \n.
 */
export function typedText(el) {
  const parts = [];
  (function walk(node) {
    for (const child of node.childNodes ?? []) {
      if (child.nodeType === 3) parts.push(child.data);
      else if (child.nodeName === "BR") parts.push("\n");
      else if (child.nodeType === 1) {
        const block = BLOCKS.has(child.nodeName);
        if (block) parts.push(BREAK);
        walk(child);
        if (block) parts.push(BREAK);
      }
    }
  })(el);
  // A block's line breaks: none at either end, one where several meet (innerText's).
  let out = "";
  let pending = false;
  for (const part of parts) {
    if (part === BREAK) pending = out.length > 0;
    else if (part) {
      out += (pending ? "\n" : "") + part;
      pending = false;
    }
  }
  return out.replace(/\n$/, "");
}

// A text's words as the page shows them in a `pre` box: a last line break makes no line of
// its own there, and one of the canvas's (a line for each \n), so one more puts it on the
// page (typedText takes it off): the editor's, and the box's while it is not typed in.
const onPage = (text) => (text.endsWith("\n") ? `${text}\n` : text);

// The page shapes again only the part of its words an edit changed, keeping how it had the
// rest shaped (Chromium's LayoutNG): where a letter's shape goes by its neighbours (Caveat's
// contextual alternates), words typed key by key are laid out otherwise than the same words
// put in whole, as the canvas draws them, and the caret was up to 2 css px off the glyphs
// drawn (R5's C5). A font feature that changes nothing (discretionary ligatures, off unless
// asked for, kept off), set and taken off by turns at each input, has the line shaped whole.
function shapeWhole(el) {
  el.style.fontFeatureSettings = el.style.fontFeatureSettings ? "" : '"dlig" 0';
}

// ── The words an IME composes, underlined ────────────────────────────────────
// Chromium underlines the words an IME composes itself: in the colour the IME gives its line,
// else in the editor's fill. Read in R5's C7d (loop 2) with marked text handed to the page's
// NSTextInputClient as AppKit hands an IME's: IMKit's own clause marks give a dark grey line,
// apart at each clause, the one chosen black and thick; a plain string gives it in the fill,
// and so do marks with no underline and CDP's imeSetComposition (no spans), with Chromium's
// yellow background over the words composed (on `main` too; here it hides the canvas's glyphs
// of them). The fill is clear from R5's C5, and a line in it with it. So while an IME
// composes, the editor's fill is that line's colour (composingLine) and a highlight is set
// over all its words (COMPOSING_HIGHLIGHT): Chromium's own line, where and as it draws it on
// `main` (at any zoom), and no glyph of the editor's. The highlight is what keeps the words
// clear: Chromium paints the words under it in the editor's `color`, not in its fill (read in
// C7d's loop 2 with index.css's rule for it taken out), as it paints a misspelt word, and that
// colour is clear (EDITOR_LOOK). index.css's ::highlight(af-composing), clear too, only says
// so again.

/** The highlight the editor's words are drawn clear by while an IME composes: one editor has
 *  the focus. */
export const COMPOSING_HIGHLIGHT = "af-composing";

/** The colour Chromium's line under the words an IME composes in `layer` is drawn in where the
 *  IME gives it none (the editor's fill while it composes): the text's fill, as `main` drew it,
 *  at the layer's opacity (`main`'s editor had that opacity in its style, fading its line:
 *  reasoned from it, not read); a gradient's first end that is not (nearly) clear; the accent
 *  where the fill is (fillNearlyClear: the Ghost preset's), where `main` drew none, not faded
 *  (the editor's own mark, as its caret). */
export function composingLine(layer) {
  if (fillNearlyClear(layer)) return ACCENT;
  const { stops } = textFill(layer);
  const stop = stops.find(({ opacity }) => opacity > CLEAR_FILL_MOST) ?? stops[0];
  const alpha = (stop.opacity / 100) * ((layer.opacity ?? 100) / 100);
  return hexToRgba(stop.color, Math.round(alpha * 1000) / 1000);
}

// While an IME composes in `el`: all its words under the highlight and its fill `line`. Set as
// it begins, and again at each composing input and each render while it composes (EditableDiv).
// Covering the words again is defensive: the words composed in a node of their own, past the
// range's end, were never seen (C7d's verify: with the range set as it begins alone, every flow
// driven was covered). A render sets the fill again: it follows a change of the text's fill or
// opacity (an agent's). Neither where the page has no highlights: its words would be drawn in
// the fill.
function composingIn(el, line) {
  const highlights = globalThis.CSS?.highlights;
  if (!highlights || typeof Highlight !== "function") return;
  const range = document.createRange();
  range.selectNodeContents(el);
  highlights.set(COMPOSING_HIGHLIGHT, new Highlight(range));
  el.style.WebkitTextFillColor = line;
}
// Done, or taken down while it composes: the highlight gone, the fill clear again (EDITOR_LOOK's).
function composedOut(el) {
  globalThis.CSS?.highlights?.delete(COMPOSING_HIGHLIGHT);
  if (el) el.style.WebkitTextFillColor = EDITOR_LOOK.WebkitTextFillColor;
}

/* The editor a text is typed in: a contentEditable React renders with its style (the text's
   layout, as it changes while it is typed: a size dragged, a font chosen, a zoom) and never
   its words. They are written in once, as it is put up (all of them selected), and read
   back from it (typedText): at each input, its draft (the layer canvas draws it), as the
   document's words change under it (its own still drawn), and as it loses the focus. Its
   handlers are the latest it is rendered with. While an IME composes, its fill is `line`
   (composingLine) and its words are drawn clear (composingIn). It is left by a press
   elsewhere, by ⌘Return, which writes the words as that does, and by Escape, which takes them
   back unless `escapeKeeps` them. `byKey` of what it is told as it is left: by one of those
   keys. */
function EditableDiv({ initialText, style, line, escapeKeeps = false, onDraft, onDone, onCancel }) {
  const ref = useRef(null);
  const leftByKey = useRef(false);
  const enteredRef = useRef(null); // the text on entry
  const handlers = useRef(null);
  const composing = useRef(false); // an IME composes in it
  useLayoutEffect(() => {
    handlers.current = { onDraft, onDone, onCancel, line };
    // The text changed while it composes (its fill, its opacity: an agent's): the line's colour.
    if (composing.current && ref.current) composingIn(ref.current, line);
  });
  // Taken down while an IME composes (Crop opened, the text taken out by an agent): no
  // highlight left. A layout effect's cleanup, in the commit that takes the editor out: a
  // passive one left the highlight set for a frame after (C7d's verify).
  useLayoutEffect(() => () => composedOut(null), []);
  // The document's words changed under it while it is up (an agent's; a camera's words read
  // late): it keeps its own, as `main`'s editor did, and they are what is drawn (its draft,
  // let go of where they are the document's: R5's C7f). In the commit they change in. Not as
  // it is put up (its words are the document's then), nor before they are written in.
  const wordsGiven = useRef(initialText);
  useLayoutEffect(() => {
    if (wordsGiven.current === initialText) return;
    wordsGiven.current = initialText;
    if (ref.current && enteredRef.current !== null) handlers.current.onDraft?.(typedText(ref.current));
  }, [initialText]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    enteredRef.current = initialText;
    el.textContent = onPage(initialText);
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // mount only

  // ⌘Z, ⇧⌘Z and Edit › Undo / Redo while it has the focus: a run of typing a press, and not
  // another field's step but in the cases typingUndo.js names. Its listeners go with it.
  useEffect(() => attachTypingUndo(ref.current), []);

  return (
    <div
      ref={ref}
      // plaintext-only: Enter inserts a line break as plain text (no rich
      // markup on paste either).
      contentEditable="plaintext-only"
      suppressContentEditableWarning
      data-text-editor="true"
      style={style}
      // Typing, a paste, a delete, the editor's own undo and an IME's composing each fire it.
      // What an IME composes is shaped whole once it is done.
      onInput={(e) => {
        if (!e.nativeEvent?.isComposing) shapeWhole(e.currentTarget);
        else if (composing.current) composingIn(e.currentTarget, handlers.current.line);
        handlers.current.onDraft?.(typedText(e.currentTarget));
      }}
      onCompositionStart={(e) => {
        composing.current = true;
        composingIn(e.currentTarget, handlers.current.line);
      }}
      onCompositionEnd={(e) => {
        composing.current = false;
        composedOut(e.currentTarget);
        shapeWhole(e.currentTarget);
      }}
      onBlur={(e) => {
        const text = typedText(e.currentTarget);
        const byKey = leftByKey.current;
        // Left as it was entered: not an edit.
        if (text === enteredRef.current) handlers.current.onCancel({ byKey });
        else handlers.current.onDone(text, { byKey });
      }}
      onKeyDown={(e) => {
        // Escape while an IME composes is the IME's (it takes back what is composed).
        const isEscape = e.key === "Escape" && !e.nativeEvent?.isComposing;
        if ((e.key === "Enter" && (e.metaKey || e.ctrlKey)) || (isEscape && escapeKeeps)) {
          e.preventDefault();
          leftByKey.current = true;
          e.currentTarget.blur();
        } else if (isEscape) {
          e.preventDefault();
          handlers.current.onCancel({ byKey: true });
        }
      }}
    />
  );
}

const ACCENT = "rgb(210, 160, 90)";
// How the editor a text is typed in looks (R5's C5): its words not drawn (the layer canvas
// under it draws them), its caret in the accent, its selection a see-through accent
// (index.css). No stroke, shadow, glow, background, gradient or line: those are the canvas's.
// Never visibility: hidden or display: none: it has the focus, and the IME's candidate window
// goes by its caret. Its `color` clear too: Chromium's spellchecker paints a word it marks
// misspelt in `color`, and an opaque one drew that word's glyphs at the line's size over the
// canvas's (in the accent) and, at large sizes, cost the canvas its own glyphs at each key (14
// to 37 ms a key: C7b's probes, C7c's review's). The spellchecker's red marker is its own
// colour and stays. Its fill is the line's colour while an IME composes, a highlight keeping
// its words clear then (it paints them in this `color`): Chromium draws the line under the words
// composed in the fill where the IME gives it no colour of its own (composingIn).
const EDITOR_LOOK = Object.freeze({ color: "transparent", WebkitTextFillColor: "transparent", caretColor: ACCENT, outline: "none" });
// The case the editor shows its words in, by CSS (the text in it is as typed): the string
// applyTextCase gives the canvas (R5's C5, T1).
const TEXT_TRANSFORM = { upper: "uppercase", lower: "lowercase", title: "capitalize" };

// A layer the pointer is over, here or on its row in the layers panel, and one of several that
// are selected: a hint, not a control, so it takes no pointer.
const HOVER_OUTLINE = "1px solid rgba(210, 160, 90, 0.5)";
const SELECTED_OUTLINE = `1px solid ${ACCENT}`;

/**
 * Where a text's box is while it is edited: grown from the edge it is pinned to across, so
 * that edge stays where it is as the words get longer or shorter, and where the layout
 * puts the box once they are in (the layer canvas draws the draft there: EditorOverlay's,
 * by the layout's measure). One turned at an angle, or pinned to its middle, grows from its
 * middle.
 * @param {object} of
 *   px: the middle of the box
 *   rotation: its angle
 *   pinned: "left" | "right" | "center" | null, the edge
 *   edgePx: where that edge was as editing began (the box's own px, as px), or null
 * @returns {{ left: number, transform: string, transformOrigin?: string }} all three
 *   together: the translate alone would move the box by half its width
 */
export function editBoxPlace({ px, rotation = 0, pinned = null, edgePx = null }) {
  if ((pinned === "left" || pinned === "right") && !rotation && edgePx != null) {
    const fromLeft = pinned === "left";
    return {
      left: edgePx,
      transform: `translate(${fromLeft ? "0" : "-100%"}, -50%)`,
      transformOrigin: `${pinned} center`,
    };
  }
  return { left: px, transform: `translate(-50%, -50%) rotate(${rotation}deg)`, transformOrigin: undefined };
}

// The size a layer's handles change, and how small and how large they make it: no smaller, nor
// larger, than it is already, where that is past them (a crop with margins can show one so).
const sizeOf = (layer) => (layer.type === "image" ? { size: layer.scale, min: 0.02, max: 2 }
  : layer.type === "shape" ? { size: layer.width, min: 4, max: 8000 } : { size: layer.fontSize, min: 8, max: 2000 });

// How many times its own size that is. An agent's may have none, and no other to grow to.
const timesOf = (size, own) => (own > 0 ? size / own : 1);

// A shape's own handles: which side of its box each is on, across and down.
const SHAPE_HANDLES = [
  ["nw", "0%", "0%", "nwse"], ["n", "50%", "0%", "ns"], ["ne", "100%", "0%", "nesw"],
  ["w", "0%", "50%", "ew"], ["e", "100%", "50%", "ew"],
  ["sw", "0%", "100%", "nesw"], ["s", "50%", "100%", "ns"], ["se", "100%", "100%", "nwse"],
];
const sideOf = (name) => [name.endsWith("e") ? 1 : name.endsWith("w") ? -1 : 0, name.startsWith("s") ? 1 : name.startsWith("n") ? -1 : 0];
const LINE_ENDS = { start: -1, end: 1 };

// A box on the stage (px) as a layer's place and half its size are given: fractions of `imageRect`.
const middleOf = ({ x, y, width, height }, rect) => ({
  x: (x + width / 2 - rect.x) / rect.width, y: (y + height / 2 - rect.y) / rect.height,
  hw: width / 2 / rect.width, hh: height / 2 / rect.height,
});

// A box of the stage, the picture then at `from`, with it at `to`.
function movedWith(box, from, to) {
  const k = to.width / from.width;
  return { x: to.x + k * (box.x - from.x), y: to.y + k * (box.y - from.y), width: k * box.width, height: k * box.height };
}

const NONE = Object.freeze([]);

// A press here takes the focus from what has it and is not pressed itself, as any press on a page
// does; the ones below, which drag, prevent that. So what is being typed ends, a number in the
// right card, a layer's name in its row or the words of a text here: as it loses the focus it
// is written to what it was typed for, and drawn, before the press gets to what it is on and
// selects that or begins to move it. The keys are the canvas's from then on.
function takeFocus(e) {
  const focused = document.activeElement;
  if (focused && !focused.contains(e.target)) focused.blur();
}

export default function TextCanvas({
  layers,
  // How the stage shows what is selected (layers/stageSelection.js): { moved: { ids, leaves,
  // isOne }, hasHandles, outlined }.
  selection,
  imageRect,
  // A layer was pressed, with ⇧ (`toggle`) or ⌘, Ctrl on Windows (`deep`): (id, { toggle, deep })
  // → { drags, released, moved }. What is selected then is the editor's to say, and chosen by
  // the time it answers: whether that can be dragged from here, what is chosen (a Set for
  // onSelect) if it is let go of where it was, or null for no other, and what is dragged.
  onPick,
  onSelect,
  // A press beside every layer and the photo, on the frame's margin or past it: what it selects.
  onPressBeside,
  // A layer was double-clicked: (id) → whether its words are typed in now. What it chooses is
  // the editor's too.
  onOpen,
  // (id, text) the words typed in a text, once its editor is left: a step.
  onWords,
  // What is dragged, scaled or turned (state/useLayerGestures.js): `moved.ids`, once it moves;
  // how far all of it is by now since then, { dx, dy } | { k } | { turn }, dx and dy fractions
  // of `imageRect`, with `moving` where it is dragged, or { k, about } | { turn, about } for
  // several about one point ({ x, y }, fractions likewise); and let go of, moved or not.
  onGestureStart = null,
  onGesture = null,
  onGestureEnd = null,
  // Told the id of the text typed in, null once none is: the one whose editor is up (none
  // while that text is not among `layers`, taken out or hidden while it is typed in; its
  // editor is up again, with the document's words, once it is back, as on `main`).
  onEditingChange = null,
  // A text to be typed in as if it were double-clicked, by its id, once it is among `layers`
  // (just put there, say); null for none. onTypeInTaken: it is. Its words are its first ones,
  // and there are none to go back to: Escape keeps them, as ⌘Return does. onTypingEnded: they
  // are typed, { byKey } by one of those keys or not (a press elsewhere). Not told of a text
  // that was double-clicked.
  typeIn = null,
  onTypeInTaken,
  onTypingEnded,
  // (id, text) the words typed in that text, as they are typed (its draft: the layer canvas
  // draws them).
  onDraft = null,
  // A ref this puts the element the typed text's editor is placed by in (null once none is
  // typed in): the layer canvas moves it to where it draws the words (LayerCanvas's typedBox).
  editBoxRef = null,
  // Told the ids of the layers a handle resizes (a Set) as that begins, null once it ends:
  // meanwhile the layer canvas stretches a text with effects, and each text of several, and
  // makes it at its size once the pointer rests.
  onResizingChange = null,
  // The photo, where no layer is over it: what a press takes hold of the view by, and what one
  // that goes nowhere is (the main button's, with no modifier). Null for the latter: nothing.
  backgroundPanRect = null,
  onBackgroundPointerDown = null,
  onBackgroundClick = null,
  onBackgroundDoubleClick = null,
  // The edge a layer on the artboard is pinned to across, by id ("left", "right",
  // "center"); null for one on the photo. What its box grows from as it is edited.
  pinnedSide = null,
  // The ids of the layers that are locked (layerTree.lockedIds): the pointer goes through
  // them to what is under them.
  lockedIds = null,
  // The layers outlined for what the pointer is over, here or in the layers panel (stageSelection's
  // hoveredOf), and what reports the layer it is over here.
  hovered = NONE,
  onHover = null,
  // (path) → a sticker's picture, as the save draws it (an <img>, loading or not), or
  // null: the sticker's box is its shape.
  stickerPicture = null,
  // Where each layer is drawn, by id (R5 plan 丙4): the plan's layers as the stage and the
  // file draw them (EditorOverlay's, drawablesOf), in the same units as `layers`. A layer's
  // box is there, at its angle and size; one the plan does not draw (hidden, wholly off
  // the artboard) is where `layers` has it. A gesture is told as how far the pointer went from
  // where it began (onGesture), never as a place.
  placed = null,
}) {
  const dragRef = useRef(null);
  const containerRef = useRef(null);
  const [editingId, setEditingId] = useState(null);
  // The edge the edited box grows from, as editing began: { pinned, edge } (edge: a fraction
  // of imageRect's width, as a layer's x; null where it grows from its middle).
  const [editFrom, setEditFrom] = useState(null);
  // The text typed in where it was given (`typeIn`), not double-clicked.
  const [givenId, setGivenId] = useState(null);
  const [guides, setGuides] = useState({ x: null, y: null }); // alignment guide-line fractions, or null
  // The box about several, while they are dragged or a handle of it is held: { rect, box, turn },
  // as it was when they were pressed but for what has been done to it. (To work it out measures
  // each of them, which every move of the pointer would.) `rect`: the imageRect it is of, for
  // the view can be zoomed and panned meanwhile. Null: about what they are.
  const [heldBox, setHeldBox] = useState(null);
  // A layer where it is drawn: its place, angle and size the plan's (`placed`).
  const shownOf = useCallback((layer) => shownLayer(layer, placed?.get(layer.id)), [placed]);

  // The text typed in, in the commit it is: the layer canvas lets go of its draft once its
  // editor is taken down, and places the one put up again (R5's C7f: told only as editingId
  // changed, a text taken out while it was typed in and put back as it was came back drawn
  // with the words of the editor taken down, and its editor where the layout has it).
  const typedId = editingId !== null && layers.some((layer) => layer.id === editingId) ? editingId : null;
  useLayoutEffect(() => {
    onEditingChange?.(typedId);
  }, [typedId, onEditingChange]);
  useLayoutEffect(() => () => onEditingChange?.(null), [onEditingChange]);
  // In the commit it is there: its editor is up in the first frame it is drawn in.
  useLayoutEffect(() => {
    if (typeIn === null || !layers.some((layer) => layer.id === typeIn)) return;
    setEditFrom({ pinned: null, edge: null });
    setEditingId(typeIn);
    setGivenId(typeIn);
    onTypeInTaken();
  }, [typeIn, layers, onTypeInTaken]);
  // A drag still held as it is taken down moves nothing more, and a press is no click: the
  // layer of that id, and the photo, can be another document's by then.
  useEffect(() => () => {
    dragRef.current = null;
  }, []);

  const handleBgPointerDown = useCallback((e) => {
    if (e.target === e.currentTarget) {
      onPressBeside(e);
      setEditingId(null);
    }
  }, [onPressBeside]);

  // What is selected stays while the view is moved: it is let go of beside the photo.
  const handleBackgroundPanPointerDown = useCallback((e) => {
    setEditingId(null);
    onBackgroundPointerDown(e);
    if (e.button || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
    const press = {};
    dragRef.current = press;
    const end = () => {
      for (const [name, listener] of listeners) window.removeEventListener(name, listener);
    };
    const listeners = [
      ["pointermove", (me) => { if (me.clientX !== e.clientX || me.clientY !== e.clientY) end(); }],
      ["pointerup", () => {
        end();
        if (dragRef.current === press) onBackgroundClick?.();
      }],
      ["pointercancel", end],
    ];
    for (const [name, listener] of listeners) window.addEventListener(name, listener);
  }, [onBackgroundPointerDown, onBackgroundClick]);

  // The pointer followed from a press on until it is let go of: `go(e)` at each place it comes to
  // since, which moves `ids`, then `done(isClick)`, whether it was let go of where it was.
  const follow = useCallback((e, ids, go, done) => {
    e.stopPropagation();
    e.preventDefault();
    const drag = { moved: false };
    dragRef.current = drag;
    const onMove = (me) => {
      if (dragRef.current !== drag) return;
      // A press may come with a pointermove that goes nowhere: not a drag, so
      // it must not snap the layer or round its size.
      if (!drag.moved && me.clientX === e.clientX && me.clientY === e.clientY) return;
      if (!drag.moved) onGestureStart?.(ids);
      drag.moved = true;
      go(me);
    };
    const end = (isRelease) => {
      const isClick = isRelease && dragRef.current === drag && !drag.moved;
      dragRef.current = null;
      for (const [name, listener] of listeners) window.removeEventListener(name, listener);
      done(isClick);
      // Land the whole drag as a SINGLE history entry (onMove only applied live).
      // A no-op click dedups away in the history layer.
      onGestureEnd?.();
    };
    // Cancelled, the page has taken the pointer (a system gesture): what has gone stays where it
    // is by then.
    const listeners = [["pointermove", onMove], ["pointerup", () => end(true)], ["pointercancel", () => end(false)]];
    for (const [name, listener] of listeners) window.addEventListener(name, listener);
  }, [onGestureStart, onGestureEnd]);

  // The box about these layers as they are drawn, on the stage (px).
  const boxOf = useCallback((going) => boundsOf(going.flatMap((one) => drawnQuad(shownOf(one), imageRect, stickerPicture))), [shownOf, imageRect, stickerPicture]);

  // Dragged, `moved` all of it the same way, or by a handle of the one layer that has its own.
  // `released`: what is selected if it goes nowhere.
  const startDrag = useCallback((e, type, moved, released = null) => {
    const going = layers.filter(({ id }) => moved.leaves.includes(id));
    if (!going.length || !imageRect) return;
    const [layer] = going;

    // Alignment targets: the left/center/right of what does NOT go (+ canvas 0/0.5/1),
    // computed once at drag start (they don't move during the drag). Where they are drawn,
    // as what goes is (`placed`): the line is where the boxes meet on screen. Several, and a
    // group, meet them by the box about them all, not each by its own.
    const box = moved.isOne ? null : boxOf(going);
    const shown = box ? middleOf(box, imageRect) : shownOf(layer);
    const half = box ? shown : layerHalfFrac(shown, imageRect, stickerPicture);
    const targetsX = [0, 0.5, 1];
    const targetsY = [0, 0.5, 1];
    for (const l of layers) {
      if (going.includes(l) || isWash(l)) continue;
      const other = shownOf(l);
      const h = layerHalfFrac(other, imageRect, stickerPicture);
      targetsX.push(other.x - h.hw, other.x, other.x + h.hw);
      targetsY.push(other.y - h.hh, other.y, other.y + h.hh);
    }
    // About what it turns and grows: its middle on the page, as the pointer is, for the stage is
    // under the header.
    const stage = containerRef.current.getBoundingClientRect();
    const cx = stage.left + imageRect.x + shown.x * imageRect.width;
    const cy = stage.top + imageRect.y + shown.y * imageRect.height;

    const go = (me) => {
      if (type === "move") {
        // Where it is drawn, moved with the pointer, then snapped there: its left/center/right
        // edges snap to other layers' edges/centers (and the canvas's). What is given is how
        // far that is: the place of each layer that goes is moved as far.
        let nx = shown.x + (me.clientX - e.clientX) / imageRect.width;
        let ny = shown.y + (me.clientY - e.clientY) / imageRect.height;
        const sx = snapAxis(nx, half.hw, targetsX, 6 / imageRect.width);
        const sy = snapAxis(ny, half.hh, targetsY, 6 / imageRect.height);
        if (sx) nx = sx.center;
        if (sy) ny = sy.center;
        setGuides({ x: sx ? sx.line : null, y: sy ? sy.line : null });
        const [dx, dy] = [nx - shown.x, ny - shown.y];
        if (box) setHeldBox({ rect: imageRect, box: { ...box, x: box.x + dx * imageRect.width, y: box.y + dy * imageRect.height } });
        onGesture?.({ dx, dy }, { moving: true });
      } else if (type === "rotate") {
        const startAngle = Math.atan2(e.clientY - cy, e.clientX - cx);
        const curAngle = Math.atan2(me.clientY - cy, me.clientX - cx);
        const from = layer.rotation ?? 0;
        onGesture?.({ turn: snapAngle(from + ((curAngle - startAngle) * 180) / Math.PI) - from });
      } else if (type === "resize") {
        // Use distance from layer center: pulling pointer AWAY from center
        // grows the layer (regardless of which handle was grabbed); pushing
        // toward center shrinks it.
        const ratio = resizeRatio({ x: cx, y: cy }, { x: e.clientX, y: e.clientY }, { x: me.clientX, y: me.clientY });
        const { size, min, max } = sizeOf(layer);
        const grown = layer.type === "image" ? size * ratio : Math.round(size * ratio);
        onGesture?.({ k: timesOf(clamp(grown, Math.min(min, size), Math.max(max, size)), size) });
      }
    };

    if (type === "resize") onResizingChange?.(new Set(moved.leaves));
    follow(e, moved.ids, go, (isClick) => {
      if (type === "resize") onResizingChange?.(null);
      setGuides({ x: null, y: null });
      setHeldBox(null);
      if (released && isClick) onSelect(released);
    });
  }, [layers, shownOf, boxOf, imageRect, follow, onSelect, onGesture, onResizingChange, stickerPicture]);

  // By a handle of the one shape: a corner makes it as wide and as high as the pointer goes, or with
  // ⇧ keeps its shape, a side is moved by itself, and what is across stays, or with ⌥ the middle. A
  // line's end goes where the pointer does, with ⇧ to a whole 45°, and the other stays.
  const startShape = useCallback((e, name, moved) => {
    const layer = shownOf(layers.find(({ id }) => id === moved.leaves[0]));
    const { hw, hh } = layerHalfFrac(layer, imageRect);
    const box = { w: 2 * hw * imageRect.width, h: 2 * hh * imageRect.height, rotation: layer.rotation ?? 0 };
    // No shorter than two of its own units, whatever the zoom.
    const least = (2 * imageRect.width) / 1920;
    follow(e, moved.ids, (me) => {
      const by = [me.clientX - e.clientX, me.clientY - e.clientY];
      const { dx, dy, ...grown } = LINE_ENDS[name] ? endDrag(box, LINE_ENDS[name], by, { snaps: me.shiftKey, least })
        : boxDrag(box, sideOf(name), by, { keepsShape: me.shiftKey, aboutMiddle: me.altKey, least });
      onGesture?.({ ...grown, dx: dx / imageRect.width, dy: dy / imageRect.height });
    }, () => {});
  }, [layers, shownOf, imageRect, follow, onGesture]);

  // By a handle of the one box about all of it: a corner scales it, the one across staying where
  // it is, or with ⌥ the middle; the one above turns it about its middle.
  const startBox = useCallback((e, name, moved) => {
    const going = layers.filter(({ id }) => moved.leaves.includes(id));
    const box = boxOf(going);
    const middle = [box.x + box.width / 2, box.y + box.height / 2];
    const about = ([x, y]) => ({ x: (x - imageRect.x) / imageRect.width, y: (y - imageRect.y) / imageRect.height });

    if (name === "rotate") {
      // The stage is under the header: where the pointer is on it, not on the page.
      const { left, top } = containerRef.current.getBoundingClientRect();
      const angleOf = ({ clientX, clientY }) => (Math.atan2(clientY - top - middle[1], clientX - left - middle[0]) * 180) / Math.PI;
      const from = angleOf(e);
      follow(e, moved.ids, (me) => {
        const turn = snapAngle(((angleOf(me) - from + 540) % 360) - 180);
        setHeldBox({ rect: imageRect, box, turn });
        onGesture?.({ turn, about: about(middle) });
      }, () => setHeldBox(null));
      return;
    }

    const xs = [box.x, box.x + box.width];
    const ys = [box.y, box.y + box.height];
    if (name.endsWith("w")) xs.reverse();
    if (name.startsWith("n")) ys.reverse();
    const [across, corner] = [[xs[0], ys[0]], [xs[1], ys[1]]];
    const sizes = going.map(sizeOf);
    onResizingChange?.(new Set(moved.leaves));
    follow(e, moved.ids, (me) => {
      const fixed = me.altKey ? middle : across;
      const to = [corner[0] + me.clientX - e.clientX, corner[1] + me.clientY - e.clientY];
      const k = commonLimit(sizes, boxScale(to, corner, fixed));
      setHeldBox({ rect: imageRect, box: { x: fixed[0] + k * (box.x - fixed[0]), y: fixed[1] + k * (box.y - fixed[1]), width: k * box.width, height: k * box.height } });
      onGesture?.({ k, about: about(fixed) });
    }, () => {
      onResizingChange?.(null);
      setHeldBox(null);
    });
  }, [layers, boxOf, imageRect, follow, onGesture, onResizingChange]);

  const pressLayer = useCallback((e, layerId) => {
    e.stopPropagation();
    e.preventDefault();
    if (lockedIds?.has(layerId)) return;
    const { drags, released, moved } = onPick(layerId, { toggle: e.shiftKey, deep: e.metaKey || e.ctrlKey });
    // Another button than the main one lets go of nothing: several stay selected under it.
    if (drags) startDrag(e, "move", moved, e.button ? null : released);
  }, [lockedIds, onPick, startDrag]);

  // `width`: the box's, measured as it is double-clicked, before the words are in an
  // editor of their own: where its edge is, against where it is drawn (`placed`).
  const handleDoubleClick = useCallback((layerId, width = 0) => {
    if (!onOpen(layerId)) return;
    const pinned = pinnedSide?.(layerId) ?? null;
    const own = layers.find((l) => l.id === layerId);
    const half = own && imageRect?.width > 0 && width > 0 ? width / (2 * imageRect.width) : null;
    const x = own ? shownOf(own).x : 0;
    const edge = half === null ? null : pinned === "left" ? x - half : pinned === "right" ? x + half : null;
    setEditingId(layerId);
    setEditFrom({ pinned, edge });
    // One given is so still when a word of it is double-clicked as it is typed in, and no longer.
    setGivenId((was) => (was === layerId && editingId === layerId ? was : null));
  }, [onOpen, pinnedSide, layers, shownOf, imageRect, editingId]);

  const handleEditBlur = useCallback((layerId, newText, { byKey = false } = {}) => {
    setEditingId(null);
    setGivenId(null);
    if (newText !== undefined) onWords(layerId, newText);
    if (givenId === layerId) onTypingEnded({ byKey });
  }, [onWords, givenId, onTypingEnded]);

  if (!imageRect) return null;

  const scale = imageRect.width / 1920;
  const { moved, hasHandles, outlined } = selection;

  return (
    <div
      ref={containerRef}
      className="absolute inset-0"
      style={{ zIndex: 15 }}
      onPointerDownCapture={takeFocus}
      onPointerDown={handleBgPointerDown}
    >
      {backgroundPanRect && onBackgroundPointerDown ? (
        <div
          data-editor-photo-pan-hotspot="true"
          className="absolute"
          style={{
            left: `${backgroundPanRect.x}px`,
            top: `${backgroundPanRect.y}px`,
            width: `${backgroundPanRect.width}px`,
            height: `${backgroundPanRect.height}px`,
            cursor: "grab",
            zIndex: 0,
          }}
          onPointerDown={handleBackgroundPanPointerDown}
          onDoubleClick={onBackgroundDoubleClick || undefined}
        />
      ) : null}
      {layers.map((own) => {
        // A wash has no box: the photo under it is panned and double-clicked through it.
        if (isWash(own)) return null;
        const layer = shownOf(own);
        // Image-relative coords inside the per-layer wrapper
        const px = layer.x * imageRect.width;
        const py = layer.y * imageRect.height;
        const isSelected = hasHandles && moved.isOne && moved.leaves[0] === layer.id;
        const wrapperStyle = {
          position: "absolute",
          // Every layer owns an equal-level stacking context: DOM/array order is the only
          // order its box is hit in.
          zIndex: 1,
          left: `${imageRect.x}px`,
          top: `${imageRect.y}px`,
          width: `${imageRect.width}px`,
          height: `${imageRect.height}px`,
          overflow: "visible",
          // The wrapper covers the full image rect, and is transparent: without `none`,
          // the topmost wrapper would swallow clicks on text layers below it. Inner layer
          // els re-enable pointer events explicitly.
          pointerEvents: "none",
        };

        const locked = !!lockedIds?.has(layer.id);
        const outline = outlined.includes(layer.id) ? SELECTED_OUTLINE : hovered.includes(layer.id) ? HOVER_OUTLINE : undefined;
        const onHandle = (e, name) => (isShape(layer) && name !== "rotate" ? startShape : startDrag)(e, name, moved);
        const hover = onHover && {
          onPointerEnter: () => onHover(layer.id, true),
          onPointerLeave: () => onHover(layer.id, false),
        };

        return (
          <div
            key={layer.id}
            data-editor-layer-wrapper={layer.id}
            data-layer-locked={locked ? "true" : undefined}
            className={locked ? "[&_*]:!pointer-events-none" : undefined}
            style={wrapperStyle}
          >
            {layer.type === "image" ? (
              <StickerLayerEl
                layer={layer}
                px={px}
                py={py}
                imageWidth={imageRect.width}
                picture={stickerPicture?.(layer.src) ?? null}
                isSelected={isSelected}
                outline={outline}
                hover={hover}
                onPress={(e) => pressLayer(e, layer.id)}
                onHandle={onHandle}
                onDoubleClick={() => handleDoubleClick(layer.id)}
              />
            ) : layer.type === "shape" ? (
              <ShapeLayerEl
                layer={layer}
                px={px}
                py={py}
                scale={scale}
                isSelected={isSelected}
                outline={outline}
                hover={hover}
                onPress={(e) => pressLayer(e, layer.id)}
                onHandle={onHandle}
                onDoubleClick={() => handleDoubleClick(layer.id)}
              />
            ) : (
              <TextLayerEl
                layer={layer}
                fontSize={layer.fontSize * scale}
                imageWidth={imageRect.width}
                px={px}
                py={py}
                isSelected={isSelected}
                outline={outline}
                hover={hover}
                isEditing={editingId === layer.id}
                editFrom={editingId === layer.id ? editFrom : null}
                escapeKeeps={givenId === layer.id}
                editBoxRef={editBoxRef}
                onPress={(e) => pressLayer(e, layer.id)}
                onHandle={onHandle}
                onDoubleClick={(width) => handleDoubleClick(layer.id, width)}
                onDraft={(text) => onDraft?.(layer.id, text)}
                onEditBlur={(text, how) => handleEditBlur(layer.id, text, how)}
              />
            )}
          </div>
        );
      })}
      {hasHandles && !moved.isOne && (
        <SelectionBox turn={heldBox?.turn} box={heldBox ? movedWith(heldBox.box, heldBox.rect, imageRect) : boxOf(layers.filter(({ id }) => moved.leaves.includes(id)))} onHandle={(e, name) => startBox(e, name, moved)} />
      )}
      {/* Alignment guide lines — at the snapped fraction (element edge/center or canvas). */}
      {guides.x != null && (
        <div data-snap-guide="x" style={{ position: "absolute", zIndex: 2, left: imageRect.x + imageRect.width * guides.x, top: imageRect.y, width: 1, height: imageRect.height, backgroundColor: ACCENT, opacity: 0.7, pointerEvents: "none" }} />
      )}
      {guides.y != null && (
        <div data-snap-guide="y" style={{ position: "absolute", zIndex: 2, left: imageRect.x, top: imageRect.y + imageRect.height * guides.y, width: imageRect.width, height: 1, backgroundColor: ACCENT, opacity: 0.7, pointerEvents: "none" }} />
      )}
    </div>
  );
}

// A text's words laid out as the page lays them out: the box's size, the layer canvas's
// lines (R5's 甲1, B). Nothing of how they look.
function textLayout(layer, fontSize) {
  return {
    fontFamily: `"${layer.fontFamily}", sans-serif`,
    fontSize: `${fontSize}px`,
    fontStyle: layer.italic ? "italic" : "normal",
    fontWeight: fontWeightOf(layer),
    // pre: no wrapping, but \n renders as a line break (multi-line layers).
    whiteSpace: "pre",
    lineHeight: layer.lineHeight ?? 1.2,
    letterSpacing: `${(layer.tracking ?? 0) * fontSize}px`,
    textAlign: layer.align,
  };
}

function TextLayerEl({
  layer, fontSize, imageWidth, px, py, isSelected, outline, hover = null, isEditing, editFrom = null, escapeKeeps = false,
  editBoxRef = null, onPress, onHandle, onDoubleClick, onDraft, onEditBlur,
}) {
  const boxRef = useRef(null);
  const from = isEditing && editFrom ? { pinned: editFrom.pinned, edgePx: editFrom.edge === null ? null : editFrom.edge * imageWidth } : null;
  const place = editBoxPlace({ px, rotation: layer.rotation || 0, ...from });
  // While it is edited, the box the layer canvas moves to where it draws the words (its
  // `translate`, LayerCanvas's typedBox): back where the layout has it once it is not.
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!isEditing || !editBoxRef || !el) return undefined;
    editBoxRef.current = el;
    return () => {
      if (editBoxRef.current === el) editBoxRef.current = null;
      el.style.translate = "";
    };
  }, [isEditing, editBoxRef]);

  return (
    <div
      ref={boxRef}
      style={{
        position: "absolute",
        left: `${place.left}px`,
        top: `${py}px`,
        transform: place.transform,
        transformOrigin: place.transformOrigin,
        cursor: isEditing ? "text" : "move",
        userSelect: isEditing ? "text" : "none",
        zIndex: isSelected ? 2 : 1,
        outline,
        // Re-enable pointer events; the parent wrapper sets pointerEvents: none
        // so clicks pass through transparent areas to layers below.
        pointerEvents: "auto",
      }}
      {...hover}
      onPointerDown={(e) => {
        if (isEditing) { e.stopPropagation(); return; }
        onPress(e);
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        // To a part of a px (offsetWidth's is whole): where its edge is.
        onDoubleClick(boxRef.current?.getBoundingClientRect().width ?? 0);
      }}
    >
      {isEditing ? (
        <EditableDiv
          key={layer.id}
          initialText={layer.text || ""}
          style={{
            ...textLayout(layer, fontSize),
            textTransform: TEXT_TRANSFORM[layer.textCase] ?? "none",
            ...EDITOR_LOOK,
            minWidth: "1em",
            pointerEvents: "auto",
            position: "relative",
            zIndex: 1,
          }}
          line={composingLine(layer)}
          escapeKeeps={escapeKeeps}
          onDraft={onDraft}
          onDone={(text, how) => onEditBlur(text, how)}
          onCancel={(how) => onEditBlur(undefined, how)}
        />
      ) : (
        // The words, laid out and not drawn: the layer canvas draws them.
        <div style={{ ...textLayout(layer, fontSize), color: "transparent", pointerEvents: "none", position: "relative", zIndex: 1 }}>
          {onPage(getDisplayText(layer)) || " "}
        </div>
      )}

      {isSelected && !isEditing && (
        <SelectionHandles onHandle={onHandle} />
      )}
    </div>
  );
}

// The picture once it can be drawn, else null; rendered again when it can.
function useDecoded(picture) {
  const [, setDecoded] = useState(0);
  const ready = !!picture?.complete && picture.naturalWidth > 0;
  useEffect(() => {
    if (!picture || ready) return undefined;
    let live = true;
    picture.decode?.().then(() => { if (live) setDecoded((n) => n + 1); }, () => {});
    return () => { live = false; };
  }, [picture, ready]);
  return ready ? picture : null;
}

// A sticker's box: as wide as it is drawn, its picture's shape (the decoded picture's,
// until then the one it was put there with), turned. The layer canvas draws it, under; its
// handles and the hover outline are not faded or blurred with it (R5's 乙5).
function StickerLayerEl({ layer, px, py, imageWidth, picture = null, isSelected, outline, hover = null, onPress, onHandle, onDoubleClick }) {
  const decoded = useDecoded(picture);
  const widthPx = (layer.scale || 0.4) * imageWidth;
  const heightPx = widthPx * heightOver(stickerShape(layer, decoded));

  return (
    <div
      style={{
        position: "absolute",
        left: `${px}px`,
        top: `${py}px`,
        width: `${widthPx}px`,
        height: `${heightPx}px`,
        transform: `translate(-50%, -50%) rotate(${layer.rotation || 0}deg)`,
        cursor: "move",
        userSelect: "none",
        zIndex: isSelected ? 2 : 1,
        outline,
        pointerEvents: "auto",
      }}
      {...hover}
      onPointerDown={onPress}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onDoubleClick();
      }}
    >
      {isSelected && <SelectionHandles onHandle={onHandle} />}
    </div>
  );
}

// The least a line's box is high for the pointer, px.
const LINE_REACH = 14;

// A shape's box: what its outline is in, turned; a line's as high as can be pressed. The layer
// canvas draws it, under.
function ShapeLayerEl({ layer, px, py, scale, isSelected, outline, hover = null, onPress, onHandle, onDoubleClick }) {
  const { w, h } = shapeSize(layer);
  const line = isLine(layer);
  const height = h * scale;
  return (
    <div
      data-editor-shape={layer.shape}
      style={{
        position: "absolute",
        left: `${px}px`,
        top: `${py}px`,
        width: `${w * scale}px`,
        height: `${line ? Math.max(LINE_REACH, height) : height}px`,
        transform: `translate(-50%, -50%) rotate(${layer.rotation || 0}deg)`,
        cursor: "move",
        userSelect: "none",
        zIndex: isSelected ? 2 : 1,
        outline,
        pointerEvents: "auto",
      }}
      {...hover}
      onPointerDown={onPress}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onDoubleClick();
      }}
    >
      {isSelected && (line ? <EndHandles onHandle={onHandle} /> : <SelectionHandles places={SHAPE_HANDLES} onHandle={onHandle} />)}
    </div>
  );
}
