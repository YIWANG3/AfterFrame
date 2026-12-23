const test = require("node:test");
const assert = require("node:assert/strict");

const { cropRequest } = require("./cropGeometry");
const { saveGeometry } = require("./saveGeometry");

const EXIF = { IFD0: { Make: "Canon" } };

// A processAndSave that cannot read `unreadable` (sharp on a HEIC, whose header it
// does read), and the calls it got; and the size of every file.
function fakeSave(unreadable, sizeOf = async () => ({ w: 400, h: 300 })) {
  const calls = [];
  const processAndSave = async (options) => {
    calls.push(options);
    if (options.sourcePath === unreadable) throw new Error("heif: HEVC has not been built in");
    return { path: options.savePath, width: 4, height: 3 };
  };
  return { calls, processAndSave, sizeOf };
}

const UNTURNED = { quarterTurns: 0, freeAngle: 0, flipX: false, flipY: false };

test("a source sharp reads is cut from itself, the transcoder never asked", async () => {
  const { calls, ...save } = fakeSave(null);
  let transcoded = 0;
  const result = await saveGeometry(
    { ...save, transcodeToJpeg: async () => { transcoded += 1; return "/cache/x.jpg"; }, readSourceExif: async () => EXIF },
    { sourcePath: "/photos/a.tif", savePath: "/derived/a.jpg" },
    cropRequest({ quarter_turns: 1 }),
  );
  assert.deepEqual(result, { path: "/derived/a.jpg", width: 4, height: 3, cut: { options: calls[0], s1: { w: 400, h: 300 } } });
  assert.equal(transcoded, 0);
  assert.deepEqual(calls, [{ sourcePath: "/photos/a.tif", savePath: "/derived/a.jpg", ...UNTURNED, quarterTurns: 1, crop: null }]);
});

test("a HEIC sharp cannot decode is cut from its render, with the original's EXIF", async () => {
  const { calls, ...save } = fakeSave("/photos/IMG_1.HEIC");
  const asked = [];
  const result = await saveGeometry(
    {
      ...save,
      transcodeToJpeg: async (file) => { asked.push(["render", file]); return "/cache/abc.jpg"; },
      readSourceExif: async (file) => { asked.push(["exif", file]); return EXIF; },
    },
    { sourcePath: "/photos/IMG_1.HEIC", savePath: "/derived/IMG_1_edit.jpg" },
    cropRequest({ rect: { x: 0, y: 0, w: 0.5, h: 1 } }),
  );
  assert.deepEqual(asked, [["render", "/photos/IMG_1.HEIC"], ["exif", "/photos/IMG_1.HEIC"]]);
  // crop_assets says what the result was cut from.
  assert.equal(calls.length, 2);
  assert.deepEqual(result, {
    path: "/derived/IMG_1_edit.jpg", width: 4, height: 3, source: "transcode", cut: { options: calls[1], s1: { w: 400, h: 300 } },
  });
  assert.deepEqual(calls[1], {
    sourcePath: "/cache/abc.jpg",
    savePath: "/derived/IMG_1_edit.jpg",
    ...UNTURNED,
    crop: { x: 0, y: 0, width: 0.5, height: 1 },
    exif: EXIF,
  });
});

test("the box is of the file that is cut: a render of another shape has its own", async () => {
  // The header of the original on its side, as sharp may read one it cannot decode.
  const { calls, ...save } = fakeSave("/photos/IMG_1.HEIC", async (file) => (file.endsWith(".HEIC") ? { w: 400, h: 300 } : { w: 300, h: 400 }));
  await saveGeometry(
    { ...save, transcodeToJpeg: async () => "/cache/abc.jpg" },
    { sourcePath: "/photos/IMG_1.HEIC", savePath: "/derived/IMG_1_edit.jpg", quality: 95 },
    cropRequest({ ratio: "1:1" }),
  );
  assert.deepEqual(calls.map(({ crop }) => crop), [
    { x: 50 / 400, y: 0, width: 300 / 400, height: 1 },
    { x: 0, y: 50 / 400, width: 1, height: 300 / 400 },
  ]);
  assert.deepEqual(calls.map(({ quality }) => quality), [95, 95]);
});

// sharp's libvips opens no BMP, and media:// makes no render of one, as Chromium shows it.
test("a BMP is cut from a render made for the cut", async () => {
  const { calls, ...save } = fakeSave(null, async (file) => {
    if (file.endsWith(".bmp")) throw new Error("Input file contains unsupported image format");
    return { w: 400, h: 300 };
  });
  const result = await saveGeometry(
    { ...save, transcodeToJpeg: async () => "/cache/scan.jpg" },
    { sourcePath: "/photos/scan.bmp", savePath: "/derived/scan.jpg" },
    cropRequest({ ratio: "4:3" }),
  );
  assert.equal(result.source, "transcode");
  assert.deepEqual(calls.map(({ sourcePath }) => sourcePath), ["/cache/scan.jpg"]);
});

test("the original's EXIF failing to read still saves, without it", async () => {
  const { calls, ...save } = fakeSave("/photos/layout.psd");
  await saveGeometry(
    { ...save, transcodeToJpeg: async () => "/cache/psd.jpg", readSourceExif: async () => { throw new Error("sidecar down"); } },
    { sourcePath: "/photos/layout.psd", savePath: "/derived/layout.jpg" },
    cropRequest({ flip_x: true }),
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
    const { calls, ...save } = fakeSave(sourcePath);
    await assert.rejects(
      saveGeometry({ ...save, transcodeToJpeg, readSourceExif: async () => EXIF }, { sourcePath, savePath: "/derived/x.jpg" }, cropRequest({ flip_x: true })),
      /HEVC has not been built in/,
    );
    assert.equal(calls.length, 1, sourcePath);
  }
});

test("a rect outside the photo is refused before anything is cut or rendered", async () => {
  const { calls, ...save } = fakeSave(null);
  let transcoded = 0;
  await assert.rejects(saveGeometry(
    { ...save, transcodeToJpeg: async () => { transcoded += 1; return "/cache/x.jpg"; } },
    { sourcePath: "/photos/a.tif", savePath: "/derived/a.jpg" },
    cropRequest({ rect: { x: 1.2, y: 0, w: 0.5, h: 1 } }),
  ), /rect is outside the photo/);
  assert.deepEqual(calls, []);
  assert.equal(transcoded, 0);
});
