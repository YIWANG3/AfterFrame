// A library of LUTs of the bench's own, made here and written into a launch's throwaway
// user data (closeApp removes it): `count` of them in one pack, 15 of 33³, 5 of 65³, the
// rest of 17³, each a little further from the photo's own colours than the one before.
const fs = require("node:fs");
const path = require("node:path");

function cubeText(n, f) {
  const rows = [];
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) rows.push(f(r / (n - 1), g / (n - 1), b / (n - 1)).map((v) => v.toFixed(6)).join(" "));
  return `TITLE "perf"\nLUT_3D_SIZE ${n}\n${rows.join("\n")}\n`;
}

// Once a launch. Read as the LUTs are first shown.
function writeLuts(userDataDir, count) {
  const lib = path.join(userDataDir, "afterframe", "luts", "Perf Pack");
  if (fs.existsSync(lib)) return;
  fs.mkdirSync(lib, { recursive: true });
  const sizes = [...Array(count - 20).fill(17), ...Array(15).fill(33), ...Array(5).fill(65)];
  sizes.forEach((n, i) => {
    const k = (i % 20) / 20;
    fs.writeFileSync(path.join(lib, `L${String(i).padStart(3, "0")}-${n}.cube`), cubeText(n, (r, g, b) => [Math.min(1, r * (1 - k) + g * k), g, Math.min(1, b * (0.8 + k * 0.2))]));
  });
}

module.exports = { writeLuts };
