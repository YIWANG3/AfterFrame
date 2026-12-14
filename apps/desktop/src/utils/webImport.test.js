// What the web shell takes from a drop or the picker, how it counts the files
// it doesn't take, and which of a drop's files are folders.

import { describe, expect, it } from "vitest";
import { countWebSkipped, droppedFolders, webImportKind } from "./webImport";

const file = (name, type = "", webkitRelativePath = "") => ({ name, type, webkitRelativePath });

describe("webImportKind", () => {
  it("takes the photo formats by their names", () => {
    expect(webImportKind(file("IMG_0001.JPG", "image/jpeg"))).toBe("image");
    expect(webImportKind(file("still.webp", "image/webp"))).toBe("image");
    // Some browsers decode these and some don't: the import says which failed.
    expect(webImportKind(file("IMG_0002.HEIC", "image/heic"))).toBe("image");
    expect(webImportKind(file("scan.tiff", ""))).toBe("image");
  });

  it("leaves RAW, video and audio to the desktop app, though Chrome types RAW image/x-*", () => {
    const desktop = [
      ["a.dng", "image/x-adobe-dng"], ["a.CR2", "image/x-canon-cr2"], ["a.cr3", "image/x-canon-cr3"],
      ["a.nef", "image/x-nikon-nef"], ["a.arw", "image/x-sony-arw"], ["a.raf", "image/x-fuji-raf"],
      ["a.orf", "image/x-olympus-orf"], ["a.rw2", "image/x-panasonic-rw2"],
      ["clip.mov", "video/quicktime"], ["clip.mp4", "video/mp4"], ["track.mp3", "audio/mpeg"], ["take.m4a", "audio/x-m4a"],
    ];
    for (const [name, type] of desktop) expect(webImportKind(file(name, type)), name).toBe("desktop");
  });

  it("takes a name with no extension by its type, if every browser decodes that type", () => {
    // Some phone pickers hand over "IMG_0001" typed image/jpeg.
    for (const type of ["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif", "image/bmp"]) {
      expect(webImportKind(file("IMG_0001", type)), type).toBe("image");
    }
    for (const type of ["image/heic", "image/x-adobe-dng", "image/svg+xml", "video/mp4", ""]) {
      expect(webImportKind(file("IMG_0001", type)), type || "no type").toBe("unsupported");
    }
  });

  it("calls a type the catalog doesn't import unsupported, an image type too", () => {
    expect(webImportKind(file("logo.svg", "image/svg+xml"))).toBe("unsupported");
    expect(webImportKind(file("favicon.ico", "image/x-icon"))).toBe("unsupported");
    expect(webImportKind(file("notes.pdf", "application/pdf"))).toBe("unsupported");
    // An extension the registry doesn't know is not overruled by the type.
    expect(webImportKind(file("photo.backup", "image/jpeg"))).toBe("unsupported");
  });

  it("passes over macOS metadata companions, as the desktop import does", () => {
    expect(webImportKind(file("._IMG_0001.jpg", "image/jpeg"))).toBe("ignore");
    expect(webImportKind(file("IMG_0001.jpg", "image/jpeg", "card/__MACOSX/IMG_0001.jpg"))).toBe("ignore");
  });
});

describe("countWebSkipped", () => {
  it("counts RAW, video and audio as the desktop app's, and every other type by extension", () => {
    expect(countWebSkipped([
      file("a.dng", "image/x-adobe-dng"), file("clip.mp4", "video/mp4"), file("track.mp3", "audio/mpeg"),
      file("logo.svg", "image/svg+xml"), file("b.SVG", "image/svg+xml"), file("notes.pdf"), file("README"),
      file("photo.jpg", "image/jpeg"), file("._photo.jpg", "image/jpeg"), file("IMG_0001", "image/jpeg"),
    ])).toEqual({ desktop: 3, unsupported: { count: 4, by_extension: { ".svg": 2, ".pdf": 1, "": 1 } } });
  });

  it("is nothing for nothing", () => {
    expect(countWebSkipped([])).toEqual({ desktop: 0, unsupported: { count: 0, by_extension: {} } });
  });
});

describe("droppedFolders", () => {
  const item = (kind, entry) => ({ kind, webkitGetAsEntry: () => entry });
  it("gives the folders' places among the dropped files", () => {
    expect(droppedFolders({
      items: [
        item("string", null),
        item("file", { isDirectory: false }),
        item("file", { isDirectory: true }),
        { kind: "file" },
        item("file", null),
        { kind: "file", webkitGetAsEntry: () => { throw new Error("gone"); } },
        item("file", { isDirectory: true }),
      ],
    })).toEqual(new Set([1, 5]));
  });

  it("is none without items", () => {
    expect(droppedFolders(undefined)).toEqual(new Set());
    expect(droppedFolders({ files: [] })).toEqual(new Set());
  });
});
