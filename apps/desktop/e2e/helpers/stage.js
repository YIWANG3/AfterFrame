// The editor's stage on the page, for specs that point at the photo or beside it: right
// of the layers panel while that is open, so a spec run with it open does not press on it.

// imageMath.js's: how far into what the layers panel leaves of the viewport the stage
// begins.
const CANVAS_SIDE_PADDING = 48;

/**
 * The stage as it was drawn last, in px of the page: { x, y, width, height }, the box the
 * photo is fitted into (imageMath.getStageBounds, about the middle the photo is fitted
 * at), and `clear`, the viewport right of the layers panel (all of it while the panel is
 * collapsed), which the panel on the right still lies over.
 * @param {import('playwright').Page} window
 */
async function stageBox(window) {
  const at = await window.locator("[data-editor-viewport='true']").boundingBox();
  const { stageBounds, placement } = await window.evaluate(() => window.__afterframeTest.getState());
  // How far the layers panel pushes the stage over (getStageBounds); none before there
  // was one.
  const left = stageBounds.left ?? 0;
  const middle = placement ? placement.centerY : at.height / 2;
  return {
    x: at.x + left + CANVAS_SIDE_PADDING,
    y: at.y + middle - stageBounds.height / 2,
    width: stageBounds.width,
    height: stageBounds.height,
    clear: { x: at.x + left, y: at.y, width: at.width - left, height: at.height },
  };
}

module.exports = { stageBox };
