const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { checkRenderer } = require("./renderer-build.cjs");

test("Playwright needs a current desktop build only when launching from source", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "af-renderer-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  checkRenderer(root, "/packaged/AfterFrame");
  assert.throws(() => checkRenderer(root), /Missing dist.*npm run build/);
  function write(file, time) {
    const destination = path.join(root, file);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, "");
    fs.utimesSync(destination, time, time);
  }
  const inputs = ["src/App.jsx", "shared/tools.js", "features/lut/renderer/locales/en.json",
    "index.html", "vite.config.js", "vite.maplibre-worker.cjs", "postcss.config.js", "tailwind.config.js"];
  for (const file of inputs) write(file, 100);
  write("dist/index.html", 200);
  write("src/App.test.jsx", 300);
  write("features/lut/electron/tool.js", 300);
  checkRenderer(root);
  for (const file of inputs) {
    write(file, 300);
    assert.throws(() => checkRenderer(root), /newer than dist.*npm run build/);
    write(file, 100);
  }
});
