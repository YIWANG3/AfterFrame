const test = require("node:test");
const assert = require("node:assert/strict");
const { importableRoots } = require("./importRoots");

const stat = async (p) => {
  if (p.endsWith("/missing")) throw new Error("ENOENT");
  return { isDirectory: () => !p.includes(".") };
};

test("folders and importable files become roots; other files don't", async () => {
  const roots = await importableRoots(
    ["/photos/trip", "/photos/IMG_0001.JPG", "/photos/DSC_0002.NEF", "/photos/clip.mov", "/photos/notes.docx", "/photos/edits.xmp", "/photos/layered.psb"],
    { stat },
  );
  assert.deepEqual(roots, ["/photos/trip", "/photos/IMG_0001.JPG", "/photos/DSC_0002.NEF", "/photos/clip.mov"]);
});

test("a folder whose name has a dot is still a folder", async () => {
  assert.deepEqual(await importableRoots(["/photos/2024.10"], { stat: async () => ({ isDirectory: () => true }) }), ["/photos/2024.10"]);
});

test("a path that can't be read is left to the sidecar", async () => {
  assert.deepEqual(await importableRoots(["/photos/missing"], { stat }), ["/photos/missing"]);
});
