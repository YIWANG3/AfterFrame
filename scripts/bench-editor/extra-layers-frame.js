// EXTRA module for interaction.js: text layer drag, frame presets, padding.
const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");
const { leavesOf } = require("./backdoor");
const { goTo } = require("./places");

module.exports = async ({ window, record, wiggle, pause, state }) => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-perfout-"));
  const timeSave = async (name) => {
    const t0 = Date.now();
    await window.evaluate((p) => window.__afterframeTest.saveAs(p), path.join(outDir, name));
    return Date.now() - t0;
  };
  try {
    console.log("save-plain-ms", await timeSave("plain.jpg"));
    // Text layer
    await goTo(window, "layers");
    await pause(400);
    await record("text-add", async () => {
      await window.evaluate(() => window.__afterframeTest.addTextLayer("AfterFrame 2026"));
      await pause(800);
    });
    const layer = leavesOf(await state(window)).at(-1);
    if (layer) {
      const wb = await window.locator(`[data-editor-layer-wrapper='${layer.id}']`).boundingBox();
      if (wb) {
        await record("text-drag", () => wiggle(window, { x: wb.x + wb.width / 2, y: wb.y + wb.height / 2 }, 120, 60));
      }
    }
    console.log("save-text-ms", await timeSave("text.jpg"));
    // Frame presets
    await goTo(window, "frame");
    await pause(800);
    for (const id of ["bar-exif", "blur-card", "palette-card", "camera-screen-plain", "mag-cover"]) {
      await record(`frame-${id}`, async () => {
        await window.evaluate((tid) => window.__afterframeTest.applyFramePreset(tid), id);
        await pause(1500);
      });
      console.log(`save-frame-${id}-ms`, await timeSave(`frame-${id}.jpg`));
    }
    // Padding scrub through the backdoor: one change a frame for 2 s
    await window.evaluate(() => window.__afterframeTest.applyFramePreset("blur-card"));
    await pause(1500);
    await record("pad-scrub-blur-card", async () => {
      for (let i = 0; i < 120; i++) {
        const p = 0.02 + 0.08 * Math.abs(Math.sin(i / 20));
        await window.evaluate((v) => window.__afterframeTest.setPad({ top: v, right: v, bottom: v, left: v }), p);
        await pause(8);
      }
    });
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
};
