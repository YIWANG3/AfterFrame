const fs = require("node:fs");
const path = require("node:path");

function checkRenderer(root, executable) {
  // The packaged-app specs load the renderer from the executable.
  if (executable) return;
  const built = fs.statSync(path.join(root, "dist/index.html"), { throwIfNoEntry: false });
  const rebuild = "Run npm run build in apps/desktop before running Playwright.";
  if (!built?.isFile()) throw new Error("Missing dist/index.html. " + rebuild);

  function check(file) {
    const stat = fs.statSync(path.join(root, file));
    if (stat.isDirectory()) {
      for (const child of fs.readdirSync(path.join(root, file))) {
        if (child.startsWith(".") || /\.test\.[cm]?jsx?$/.test(child)) continue;
        if (file.startsWith("features") && child === "electron") continue;
        check(path.join(file, child));
      }
    } else if (stat.mtimeMs > built.mtimeMs) {
      throw new Error(file + " is newer than dist/index.html. " + rebuild);
    }
  }
  for (const input of ["src", "shared", "features", "index.html", "vite.config.js",
    "vite.maplibre-worker.cjs", "postcss.config.js", "tailwind.config.js"]) check(input);
}

module.exports = { checkRenderer };
