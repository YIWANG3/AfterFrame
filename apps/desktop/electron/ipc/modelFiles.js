// What a Core ML model on disk is made of, so a cache can tell when it was
// replaced: [path inside it, size, mtime] of each file, sorted by path. A
// model package is a folder, and its own mtime stays when a file deeper in it
// is rewritten.
//
// A package is told by its Manifest.json, as Core ML does whatever the folder
// is called, and a compiled model by .mlmodelc. Anything else is itself only,
// under "": a single-file .mlmodel, or a folder that is no model. A picker
// takes any folder, and a photo library picked by mistake must not be walked.

const fs = require("fs");
const path = require("path");

function modelFiles(modelPath) {
  const isPackage = fs.statSync(modelPath).isDirectory()
    && (/\.mlmodelc$/i.test(modelPath) || fs.existsSync(path.join(modelPath, "Manifest.json")));
  const list = (dir) => fs.readdirSync(path.join(modelPath, dir), { withFileTypes: true }).flatMap((entry) => {
    const relative = path.join(dir, entry.name);
    return entry.isDirectory() ? list(relative) : [relative];
  });
  return (isPackage ? list("").sort() : [""]).map((relative) => {
    const stat = fs.statSync(path.join(modelPath, relative));
    return [relative, stat.size, Math.floor(stat.mtimeMs)];
  });
}

module.exports = { modelFiles };
