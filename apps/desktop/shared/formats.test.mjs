import test from "node:test";
import assert from "node:assert/strict";
import {
  EXPORT_FORMAT_NAMES,
  MEDIA_RE,
  browserDecodesOriginal,
  browserShowsOriginal,
  familyOf,
  filterExtensions,
  formatLabel,
  exportExtension,
  exportFormatForTarget,
  extensionOf,
  isImportable,
  kindOf,
  mimeForExport,
  needsBrowserTranscode,
  saveFilters,
  mediaMime,
  videoMime,
} from "./formats.mjs";

test("a file's kind comes from its extension, whatever its case or path style", () => {
  assert.equal(kindOf("/Volumes/CARD/DCIM/IMG_0001.JPG"), "image");
  assert.equal(kindOf("C:\\photos\\DSC_0001.NEF"), "raw");
  assert.equal(kindOf("clip.MOV"), "video");
  assert.equal(kindOf("notes.txt"), null);
  assert.equal(kindOf(".DS_Store"), null);
  assert.equal(extensionOf("archive.tar.gz"), ".gz");
});

test("the import, the watcher and the Dock agree on what is media", () => {
  for (const name of ["a.jpg", "a.heic", "a.HIF", "a.heif", "a.psd", "a.gif", "a.bmp", "a.jfif", "a.insp", "a.tif", "a.CR3", "a.3fr", "a.mp4", "a.mkv", "a.avi", "a.MTS", "a.m2ts", "a.3gp"]) {
    assert.ok(isImportable(name), name);
    assert.ok(MEDIA_RE.test(name), name);
  }
  for (const name of ["a.psb", "a.docx", "a.txt", "a.xmp", "a.thm", "a"]) {
    assert.equal(isImportable(name), false, name);
    assert.equal(MEDIA_RE.test(name), false, name);
  }
});

test("an <img> shows JPEG-like originals and a transcoded HEIF, PSD or TIFF, not a RAW", () => {
  assert.ok(browserShowsOriginal("/p/d.JPG"));
  assert.ok(browserShowsOriginal("/p/d.gif") && browserShowsOriginal("/p/d.bmp") && browserShowsOriginal("/p/d.insp"));
  assert.ok(browserShowsOriginal("/p/IMG_0002.HEIC"));
  assert.ok(needsBrowserTranscode("/p/IMG_0002.HEIC"));
  assert.ok(needsBrowserTranscode("/p/IMG_0003.HIF") && needsBrowserTranscode("/p/layered.psd"));
  assert.equal(needsBrowserTranscode("/p/d.jpg"), false);
  assert.equal(needsBrowserTranscode("/p/d.gif"), false);
  assert.ok(browserShowsOriginal("/p/scan.tif") && needsBrowserTranscode("/p/scan.TIFF"));
  assert.ok(browserDecodesOriginal("/p/d.JPG") && browserDecodesOriginal("/p/d.webp"));
  assert.equal(browserDecodesOriginal("/p/scan.tif"), false);
  assert.equal(browserDecodesOriginal("/p/IMG_0002.HEIC"), false);
  assert.equal(browserDecodesOriginal("/p/B0000333.3FR"), false);
  assert.equal(browserShowsOriginal("/p/B0000333.3FR"), false);
  assert.equal(browserShowsOriginal(""), false);
});

test("standalone audio is watched and streamed, never decoded as a photo", () => {
  for (const [ext, mime] of Object.entries({ MP3: "mpeg", wav: "wav", flac: "flac", m4a: "mp4", aac: "aac", ogg: "ogg", opus: "ogg" })) {
    const path = "track." + ext;
    assert.equal(kindOf(path), "audio");
    assert.ok(isImportable(path) && MEDIA_RE.test(path));
    assert.equal(browserShowsOriginal(path), false);
    assert.equal(mediaMime(path), "audio/" + mime);
  }
  assert.equal(mediaMime("clip.mov"), "video/quicktime");
});

test("video MIME types for the range server", () => {
  assert.equal(videoMime("a.mp4"), "video/mp4");
  assert.equal(videoMime("a.M4V"), "video/mp4");
  assert.equal(videoMime("a.mov"), "video/quicktime");
  assert.equal(videoMime("a.mkv"), "video/x-matroska");
  assert.equal(videoMime("00001.MTS"), "video/mp2t");
  assert.equal(videoMime("a.3gp"), "video/3gpp");
  assert.equal(videoMime("a.bin"), "application/octet-stream");
});

test("an edited copy keeps a JPEG, PNG or WebP extension and becomes a JPEG otherwise", () => {
  assert.equal(exportExtension("IMG.jpeg"), "jpeg");
  assert.equal(exportExtension("IMG.PNG"), "png");
  assert.equal(exportExtension("IMG.webp"), "webp");
  assert.equal(exportExtension("IMG.heic"), "jpg");
  assert.equal(exportExtension("IMG.jfif"), "jpg");
  assert.equal(exportExtension("IMG.psd"), "jpg");
  assert.equal(exportExtension("IMG.tif"), "jpg");
  assert.equal(exportExtension("IMG"), "jpg");
  assert.equal(exportFormatForTarget("out.png"), "png");
  assert.equal(exportFormatForTarget("out.HEIC"), "jpeg");
  assert.equal(mimeForExport("out.webp"), "image/webp");
  assert.equal(mimeForExport("out.jpg"), "image/jpeg");
});

test("the Format facet speaks in families: a label for each, and the extensions a value stands for", () => {
  assert.equal(familyOf("/p/IMG_0001.JPG"), "jpeg");
  assert.equal(familyOf("/p/IMG_0002.HIF"), "heif");
  assert.equal(familyOf("/p/B0000333.3FR"), "3fr");
  assert.equal(familyOf("/p/odd.xyz"), "xyz");
  assert.equal(familyOf(""), null);
  assert.equal(formatLabel("jpeg"), "JPEG");
  assert.equal(formatLabel("heif"), "HEIF");
  assert.equal(formatLabel("cr3"), "Canon CR3");
  assert.equal(formatLabel("jpg"), "JPG"); // an extension, as an agent's rule may say
  assert.equal(formatLabel(".XYZ"), "XYZ");
  assert.deepEqual(filterExtensions("jpeg"), ["jpg", "jpeg", "jfif", "jpe", "insp"]);
  assert.deepEqual(filterExtensions("HEIF"), ["heic", "heif", "hif"]);
  assert.deepEqual(filterExtensions("JPG"), ["jpg"]);
  assert.deepEqual(filterExtensions(".mov"), ["mov"]);
});

test("save-dialog filters list JPEG, PNG and WebP in that order, or a chosen subset", () => {
  assert.deepEqual(EXPORT_FORMAT_NAMES, ["jpeg", "png", "webp"]);
  assert.deepEqual(saveFilters(), [
    { name: "JPEG", extensions: ["jpg", "jpeg"] },
    { name: "PNG", extensions: ["png"] },
    { name: "WebP", extensions: ["webp"] },
  ]);
  assert.deepEqual(saveFilters(["jpeg", "png"]).map((f) => f.name), ["JPEG", "PNG"]);
});
