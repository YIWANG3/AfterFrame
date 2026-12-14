// The editor benchmark's photos, made from a bundled sample photo: a 24 MP and
// a 45 MP JPEG with grain added (so they decode like camera files, 6 MB and
// 11 MB, not like smooth upscales), and a 12 MP HEIC encoded by sips. BIG=1
// adds a 100 MP one (p100.jpg, 12288 × 8192), made in this one process; delete
// it when the measuring is done. They say which camera and lens they are from, as
// a camera's files do: the frame templates' words are of them.
// node scripts/bench-editor/make-photos.js
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { DESKTOP, PHOTOS } = require("./lib");

const sharp = require(path.join(DESKTOP, "node_modules/sharp"));
const SOURCE = path.join(DESKTOP, "sample-photos/sample-01.jpg");
const CAMERA = {
  IFD0: { Make: "Canon", Model: "Canon EOS R5" },
  IFD2: { FNumber: "28/10", ExposureTime: "1/250", ISOSpeedRatings: "400", LensModel: "RF24-70mm F2.8 L IS USM" },
};

async function grainy(width, height, name) {
  const { data, info } = await sharp(SOURCE).resize(width, height, { kernel: "lanczos3" }).raw().toBuffer({ resolveWithObject: true });
  let seed = 12345;
  for (let i = 0; i < data.length; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const v = data[i] + ((seed >> 16) % 25) - 12;
    data[i] = v < 0 ? 0 : v > 255 ? 255 : v;
  }
  await sharp(data, { raw: info }).withExif(CAMERA).jpeg({ quality: 92 }).toFile(path.join(PHOTOS, name));
}

(async () => {
  fs.mkdirSync(PHOTOS, { recursive: true });
  await grainy(6000, 3985, "p24.jpg");
  await grainy(8192, 5440, "p45.jpg");
  if (process.env.BIG === "1") await grainy(12288, 8192, "p100.jpg");
  const heic = path.join(PHOTOS, "p12.heic");
  fs.rmSync(heic, { force: true });
  execFileSync("sips", ["-s", "format", "heic", "-s", "formatOptions", "80", path.join(PHOTOS, "p24.jpg"), "--resampleWidth", "4032", "--out", heic], { stdio: "ignore" });
  console.log("photos in", PHOTOS, fs.readdirSync(PHOTOS));
})().catch((e) => { console.error(e); process.exit(1); });
