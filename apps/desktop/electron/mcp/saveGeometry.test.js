const test = require("node:test");
const assert = require("node:assert/strict");

const { saveGeometry } = require("./saveGeometry");

const EXIF = { IFD0: { Make: "Canon" } };

// A processAndSave that cannot read `unreadable` (sharp on a HEIC), and the
// calls it got.
function fakeSave(unreadable) {
  const calls = [];
  const processAndSave = async (options) => {
    calls.push(options);
    if (options.sourcePath === unreadable) throw new Error("heif: HEVC has not been built in");
    return { path: options.savePath, width: 4, height: 3 };
  };
  return { calls, processAndSave };
}

test("a source sharp reads is cut from itself, the transcoder never asked", async () => {
  const { calls, processAndSave } = fakeSave(null);
  let transcoded = 0;
  const result = await saveGeometry(
    { processAndSave, transcodeToJpeg: async () => { transcoded += 1; return "/cache/x.jpg"; }, readSourceExif: async () => EXIF },
    { sourcePath: "/photos/a.tif", savePath: "/derived/a.jpg", quarterTurns: 1 },
  );
  assert.deepEqual(result, { path: "/derived/a.jpg", width: 4, height: 3 });
  assert.equal(transcoded, 0);
  assert.deepEqual(calls, [{ sourcePath: "/photos/a.tif", savePath: "/derived/a.jpg", quarterTurns: 1 }]);
});

test("a HEIC sharp cannot decode is cut from its render, with the original's EXIF", async () => {
  const { calls, processAndSave } = fakeSave("/photos/IMG_1.HEIC");
  const asked = [];
  const result = await saveGeometry(
    {
      processAndSave,
      transcodeToJpeg: async (file) => { asked.push(["render", file]); return "/cache/abc.jpg"; },
      readSourceExif: async (file) => { asked.push(["exif", file]); return EXIF; },
    },
    { sourcePath: "/photos/IMG_1.HEIC", savePath: "/derived/IMG_1_edit.jpg", crop: { x: 0, y: 0, width: 0.5, height: 1 } },
  );
  assert.deepEqual(asked, [["render", "/photos/IMG_1.HEIC"], ["exif", "/photos/IMG_1.HEIC"]]);
  // crop_assets says what the result was cut from.
  assert.deepEqual(result, { path: "/derived/IMG_1_edit.jpg", width: 4, height: 3, source: "transcode" });
  assert.deepEqual(calls[1], {
    sourcePath: "/cache/abc.jpg",
    savePath: "/derived/IMG_1_edit.jpg",
    crop: { x: 0, y: 0, width: 0.5, height: 1 },
    exif: EXIF,
  });
});

test("the original's EXIF failing to read still saves, without it", async () => {
  const { calls, processAndSave } = fakeSave("/photos/layout.psd");
  await saveGeometry(
    { processAndSave, transcodeToJpeg: async () => "/cache/psd.jpg", readSourceExif: async () => { throw new Error("sidecar down"); } },
    { sourcePath: "/photos/layout.psd", savePath: "/derived/layout.jpg" },
  );
  assert.equal(calls[1].sourcePath, "/cache/psd.jpg");
  assert.equal(calls[1].exif, undefined);
});

test("sharp's error stands when there is no render to fall back on", async () => {
  // A format media:// doesn't render (a JPEG sharp failed on), and a render that failed.
  for (const [sourcePath, transcodeToJpeg] of [
    ["/photos/broken.jpg", async () => "/cache/never.jpg"],
    ["/photos/IMG_2.HEIC", async () => null],
  ]) {
    const { calls, processAndSave } = fakeSave(sourcePath);
    await assert.rejects(
      saveGeometry({ processAndSave, transcodeToJpeg, readSourceExif: async () => EXIF }, { sourcePath, savePath: "/derived/x.jpg" }),
      /HEVC has not been built in/,
    );
    assert.equal(calls.length, 1, sourcePath);
  }
});
