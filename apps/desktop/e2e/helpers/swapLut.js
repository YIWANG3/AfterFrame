// A LUT that swaps red and blue, exactly, so that whatever is on a photo, it is told under it
// from without it.

const fs = require("node:fs");
const path = require("node:path");
const { expect } = require("@playwright/test");

/** Adds it to the app, as a pack in the folder `dir`, under the name "Swap". → the adjustments
 *  of a photo that has it on */
async function addSwapLut(window, dir) {
  const pack = path.join(dir, "Swap pack");
  fs.mkdirSync(pack);
  const rows = [0, 1].flatMap((b) => [0, 1].flatMap((g) => [0, 1].map((r) => `${b} ${g} ${r}`)));
  fs.writeFileSync(path.join(pack, "Swap.cube"), `LUT_3D_SIZE 2\n${rows.join("\n")}\n`);
  const { imported } = await window.evaluate((folder) => window.mediaWorkspace.importLuts([folder]), pack);
  expect(imported).toHaveLength(1);
  const { id, name } = (await window.evaluate(() => window.mediaWorkspace.listLuts())).luts.find((lut) => lut.name === "Swap");
  return [{ id: "lut", kind: "lut", v: 1, enabled: true, mask: null, strength: 1, lut: { id, name, hash: null, input: "display" } }];
}

module.exports = { addSwapLut };
