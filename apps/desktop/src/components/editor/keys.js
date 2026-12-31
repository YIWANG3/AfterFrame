// Whose a key is when a control has the focus. Three questions, each asked here alone.

/**
 * A control of any kind that takes keys of its own: also a slider, a list box and a checkbox.
 * For the arrows (a slider's, a number's), and for Delete.
 */
export function isField(element) {
  if (!(element instanceof HTMLElement)) return false;
  return element.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(element.tagName);
}

/**
 * A shortcut must not take its key from the field it is typed in. Range sliders (the crop zoom,
 * a LUT's strength) take no text, so they don't swallow shortcuts — otherwise Esc with a slider
 * focused never reaches the close handler and only leaves the slider showing its focus ring.
 */
export function shouldIgnoreKey({ target }) {
  return isField(target) && !(target.tagName === "INPUT" && target.type === "range");
}

const TEXT_INPUT_TYPES = new Set(["text", "search", "number", "email", "url", "tel", "password"]);

/**
 * What is typed in, which Esc in the collage leaves before it closes anything (docs/focus-design.md,
 * rule 3, will make it so everywhere). Not a slider, a checkbox or a list box: Esc there goes on
 * to close.
 */
export function isTextField(element) {
  if (!isField(element)) return false;
  if (element.isContentEditable || element.tagName === "TEXTAREA") return true;
  return element.tagName === "INPUT" && TEXT_INPUT_TYPES.has(element.type);
}

// What a bare Return does in a mode of the right card: Done in Crop, the panels in Split,
// nothing in Properties. Held down it is one press: what it opens is not exported by it.
export function enterAction(mode, event) {
  if (event.repeat) return null;
  if (mode === "crop") return "done";
  if (mode === "split") return "export";
  return null;
}
