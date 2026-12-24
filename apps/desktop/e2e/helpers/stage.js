// The editor's stage on the page, for specs that point at the photo or beside it: right
// of the layers panel while that is open, so a spec run with it open does not press on it.

/**
 * The stage as it was drawn last, in px of the page: { x, y, width, height }, the box the
 * photo is fitted into (imageMath.getStageBounds), about the middle the photo is fitted
 * at, and `clear`, the viewport right of the layers panel (all of it while the panel is
 * collapsed), which the panel on the right still lies over.
 * @param {import('playwright').Page} window
 */
async function stageBox(window) {
  const at = await window.locator("[data-editor-viewport='true']").boundingBox();
  const { stageBounds, placement } = await window.evaluate(() => window.__afterframeTest.getState());
  if (!placement) throw new Error("stageBox: no photo is on the stage yet");
  return {
    x: at.x + placement.centerX - stageBounds.width / 2,
    y: at.y + placement.centerY - stageBounds.height / 2,
    width: stageBounds.width,
    height: stageBounds.height,
    clear: { x: at.x + stageBounds.left, y: at.y, width: at.width - stageBounds.left, height: at.height },
  };
}

module.exports = { stageBox };
