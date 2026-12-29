// The number pad's + / - / 0 with ⌘ (Ctrl): View ▸ Zoom In / Zoom Out / Actual
// Size. A menu item carries one accelerator, so the menu has the main row's keys
// and these are caught before the page gets them (main.js, before-input-event).

const ACTIONS = { NumpadAdd: "view:zoom-in", NumpadSubtract: "view:zoom-out", Numpad0: "view:actual-size" };

function handleNumpadZoom(event, input, sendMenuAction, platform = process.platform) {
  if (input.type !== "keyDown") return;
  const mod = platform === "darwin" ? input.meta : input.control;
  if (!mod || input.alt || input.shift) return;
  const action = ACTIONS[input.code];
  if (!action) return;
  event.preventDefault();
  sendMenuAction(action);
}

module.exports = { handleNumpadZoom };
