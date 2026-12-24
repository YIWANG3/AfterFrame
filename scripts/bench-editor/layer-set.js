// The layers the bench puts on a photo, and the photo opened with them on it: for layers.js,
// and for what else is measured with layers there (right-card.js).
const path = require("node:path");
const { DESKTOP, pause, openRow } = require("./lib");
const { goTo } = require("./places");
const sharp = require(path.join(DESKTOP, "node_modules/sharp"));

// The frame the layered segments are on (a margin of the photo blurred); a plain one has none.
const FRAME = process.env.FRAME || "blur-card";

const api = (window, name, ...args) => window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = (window) => api(window, "getState");

const TEXT = {
  type: "text", fontFamily: "Plus Jakarta Sans", fontSize: 140, fontWeight: 700, bold: false, italic: false, underline: false,
  strikethrough: false, tracking: 0, lineHeight: 1.2, textCase: "none", align: "center", fillMode: "solid",
  fillColor: "#ffffff", fillOpacity: 100, gradientFrom: "#ffffff", gradientFromOpacity: 100, gradientTo: "#d2a05a",
  gradientToOpacity: 100, gradientAngle: 90, opacity: 100, rotation: 0, zPosition: 1, strokeEnabled: false,
  strokeColor: "#000000", strokeWidth: 0, bgMode: "none", bgColor: "#000000", bgOpacity: 80, bgPadTop: 15, bgPadRight: 25,
  bgPadBottom: 15, bgPadLeft: 25, shadow: false, shadowColor: "#000000", shadowOpacity: 90, shadowX: 0, shadowY: 4,
  shadowBlur: 8, glow: false, glowColor: "#ffd76a", glowOpacity: 80, glowBlur: 24, glowIntensity: 2,
};
const SHADOW = { shadow: true, shadowColor: "#000000", shadowOpacity: 90, shadowX: 6, shadowY: 10, shadowBlur: 14 };
const GLOW = { glow: true, glowColor: "#ffd76a", glowOpacity: 80, glowBlur: 24, glowIntensity: 2 };
const STROKE = { strokeEnabled: true, strokeColor: "#000000", strokeWidth: 6 };

async function stickerPicture() {
  const png = await sharp({ create: { width: 600, height: 600, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: Buffer.from('<svg width="600" height="600"><circle cx="300" cy="300" r="240" fill="#f0c020"/><rect x="200" y="200" width="200" height="200" fill="#3060d0"/></svg>') }])
    .png().toBuffer();
  return `data:image/png;base64,${png.toString("base64")}`;
}

// `n` layers spread over the photo (R5's plan, section 5): 3 in 5 texts, 2 in 5 stickers;
// half the texts with a shadow, a third with an outline, a fifth with a glow; the stickers
// an outline of 16 px, half with a shadow; with `depth`, two of them behind the subject
// (zPosition 0.5).
function layerSet(n, picture, { depth = true } = {}) {
  const cols = Math.ceil(Math.sqrt(n * 1.5));
  const rows = Math.ceil(n / cols);
  let texts = 0;
  let stickers = 0;
  let behind = 0;
  return Array.from({ length: n }, (_, i) => {
    const x = (0.5 + (i % cols)) / cols;
    const y = (0.5 + Math.floor(i / cols)) / rows;
    const z = depth && behind < 2 && i % 3 === 1 ? (behind++, 0.5) : 1;
    if (i % 5 < 3) {
      const t = texts++;
      return {
        ...TEXT, id: `bench-text-${i}`, text: `Layer ${i}`, x, y, fontSize: Math.round(600 / cols), zPosition: z,
        ...(t % 2 === 0 ? SHADOW : null), ...(t % 3 === 0 ? STROKE : null), ...(t % 5 === 0 ? GLOW : null),
      };
    }
    const s = stickers++;
    return {
      id: `bench-sticker-${i}`, type: "sticker", stickerPath: picture, naturalWidth: 600, naturalHeight: 600, scale: 0.4 / cols,
      x, y, rotation: 0, opacity: 100, zPosition: z, outlineWidth: 16, outlineColor: "#ffffff", outlineOpacity: 100,
      ...(s % 2 === 0 ? SHADOW : { shadow: false }), glow: false,
    };
  });
}

// The right half near (e2e/131's depth field).
async function nearOnTheRight() {
  const field = Buffer.alloc(64 * 64);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) field[y * 64 + x] = x >= 32 ? 255 : 0;
  return `data:image/png;base64,${(await sharp(field, { raw: { width: 64, height: 64, channels: 1 } }).toColourspace("srgb").png().toBuffer()).toString("base64")}`;
}

// The photo open where the layers are edited, with `layers` on it, on FRAME unless `plain`, with the
// depth field unless `plain`; none selected, drawn and its fonts in.
async function staged(window, row, layers, { plain = false, frame = FRAME, depth } = {}) {
  await openRow(window, row);
  if (!plain && frame) {
    await goTo(window, "frame");
    await pause(800);
    await api(window, "applyFramePreset", frame);
    await pause(1500);
  }
  await goTo(window, "layers");
  await pause(600);
  if (!plain && depth) await api(window, "loadTestDepth", depth);
  // The frame's own layers (a template's texts) stay: setTestLayers puts all of them.
  const framed = (await state(window)).layers.filter((l) => l.fromPreset);
  await api(window, "setTestLayers", [...framed, ...layers]);
  await api(window, "selectLayers", []);
  await window.evaluate(() => document.fonts.ready.then(() => undefined));
  await api(window, "waitForRender");
  await pause(1200);
}

module.exports = { FRAME, TEXT, SHADOW, GLOW, STROKE, api, state, stickerPicture, layerSet, nearOnTheRight, staged };
