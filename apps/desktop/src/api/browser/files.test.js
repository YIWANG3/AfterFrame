// What the web shell takes from a drop or the picker, and what its import
// says when it ends (useImportPipeline turns that into toasts).

import { afterEach, describe, expect, it, vi } from "vitest";
import { kindOf } from "../../../shared/formats.mjs";
import { WEB_IMPORT_ACCEPT, fileMethods, webImportKind } from "./files";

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

  it("calls a type the catalog doesn't import unsupported, an image type too", () => {
    expect(webImportKind(file("logo.svg", "image/svg+xml"))).toBe("unsupported");
    expect(webImportKind(file("notes.pdf", "application/pdf"))).toBe("unsupported");
    expect(webImportKind(file("IMG_0001", "image/jpeg"))).toBe("unsupported");
  });

  it("passes over macOS metadata companions, as the desktop import does", () => {
    expect(webImportKind(file("._IMG_0001.jpg", "image/jpeg"))).toBe("ignore");
    expect(webImportKind(file("IMG_0001.jpg", "image/jpeg", "card/__MACOSX/IMG_0001.jpg"))).toBe("ignore");
  });
});

describe("the picker's accept list", () => {
  it("is the photo formats' extensions: no RAW, and no image/* that would offer it", () => {
    const accept = WEB_IMPORT_ACCEPT.split(",");
    expect(accept).toEqual(expect.arrayContaining([".jpg", ".jpeg", ".png", ".webp", ".heic", ".tif"]));
    for (const entry of accept) expect(kindOf(`photo${entry}`), entry).toBe("image");
  });
});

describe("the import's report", () => {
  afterEach(() => vi.unstubAllGlobals());

  const finished = async () => {
    await vi.waitFor(async () => expect((await fileMethods.getImportStatus()).running).toBe(false));
    return (await fileMethods.getImportStatus()).phaseResults[0].result;
  };

  it("names the photos the browser couldn't decode; a dropped RAW file has no path", async () => {
    vi.stubGlobal("createImageBitmap", async (blob) => {
      if (blob.name === "broken.jpg") throw new DOMException("The source image could not be decoded.", "InvalidStateError");
      return { width: 64, height: 48, close() {} };
    });
    const photo = new File(["jpeg"], "photo.jpg", { type: "image/jpeg" });
    const broken = new File(["text"], "broken.jpg", { type: "image/jpeg" });
    const raw = new File(["raw"], "IMG_0001.dng", { type: "image/x-adobe-dng" });
    // The drop counts and names the RAW file itself (App.jsx).
    expect(fileMethods.getPathForFile(raw)).toBeUndefined();
    await fileMethods.startImport({ imageDirs: [photo, broken].map((one) => fileMethods.getPathForFile(one)) });
    expect(await finished()).toEqual({
      already_in_catalog: 0, newly_added: 1, web_unsupported: 0, undecodable: { count: 1, paths: ["broken.jpg"] },
    });
  });

  it("counts what the picker was given that the web shell can't take, and passes over metadata companions", async () => {
    vi.stubGlobal("createImageBitmap", async () => ({ width: 64, height: 48, close() {} }));
    const input = {};
    input.click = () => {
      input.files = [
        new File(["jpeg"], "photo.jpg", { type: "image/jpeg" }),
        new File(["raw"], "IMG_0001.dng", { type: "image/x-adobe-dng" }),
        new File(["meta"], "._photo.jpg", { type: "image/jpeg" }),
      ];
      input.onchange();
    };
    vi.stubGlobal("document", { createElement: () => input });
    const picked = await fileMethods.pickDirectories("image");
    expect(input.accept).toBe(WEB_IMPORT_ACCEPT);
    await fileMethods.startImport({ imageDirs: picked });
    expect(await finished()).toEqual({
      already_in_catalog: 0, newly_added: 1, web_unsupported: 1, undecodable: { count: 0, paths: [] },
    });
  });
});
