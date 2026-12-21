const path = require("node:path");
const { expect } = require("@playwright/test");

// A backslash starts a CSS escape: a Windows path has its own doubled, as
// byImagePath() does.
const css = (value) => value.replace(/[\\"]/g, "\\$&");

// When the checkout and os.tmpdir() share an ancestor (e.g. /private),
// the tree initially shows that ancestor collapsed above the new photos.
// Open only the parents, leaving the import responsible for refreshing it.
async function revealDiskFolder(window, dir, timeout = 30_000) {
  const windows = process.platform === "win32";
  const key = (file) => windows ? file.toLowerCase() : file;
  const row = window.locator(`[data-disk-folder="${css(dir)}"${windows ? " i" : ""}]`);
  await expect(async () => {
    if (await row.isVisible()) return;
    const closed = await window.locator("[data-disk-folder-toggle][aria-expanded='false']")
      .evaluateAll((toggles) => toggles.map((toggle) => toggle.getAttribute("data-disk-folder-toggle")));
    const above = closed.find((folder) => key(dir).startsWith(key(path.join(folder, path.sep))));
    // Clicked as an event, as in 95-disk-folders: the dev build's Design
    // System button can sit over a chevron.
    if (above) await window.locator(`[data-disk-folder-toggle="${css(above)}"]`).dispatchEvent("click", {}, { timeout: 1_000 });
    throw new Error(`no row in Folders for ${dir} yet`);
  }).toPass({ timeout, intervals: [100] });
  return row;
}

module.exports = { revealDiskFolder };
