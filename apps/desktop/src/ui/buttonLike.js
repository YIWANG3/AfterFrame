// The controls a mouse click leaves no focus on (ui/pointerFocus.js) and that
// a bare Space or Return presses when the keyboard focused them
// (ui/layers.js keyPressesControl). Its own module, without pointerFocus's
// side effects, so code that only needs the list can import it anywhere.
export const BUTTON_LIKE = [
  "button",
  "a[href]",
  "summary",
  'input[type="checkbox"]',
  'input[type="radio"]',
  'input[type="range"]',
  'input[type="color"]',
  '[role="tab"]',
  '[role="switch"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[role="option"]',
  '[role="menuitem"]',
  '[role="menuitemcheckbox"]',
  '[role="menuitemradio"]',
  '[role="treeitem"]',
].join(", ");

// Set by ui/pointerFocus.js on an element the pointer focused, until it loses
// the focus.
export const POINTER_FOCUS_ATTR = "data-pointer-focus";
