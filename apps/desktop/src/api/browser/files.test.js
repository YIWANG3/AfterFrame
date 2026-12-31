// What the web shell's import says when it ends (useImportPipeline turns that
// into toasts), for a drop and for the picker; what it takes is
// utils/webImport.test.js.

import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fileMethods, ingestFile } from "./files";
import { matchesFacetFilters } from "./query";
import { assets } from "./state";

// The real reader, given the bytes: Node has no FileReader for it to read a File with.
vi.mock("exifr", async (original) => {
  const { default: exifr } = await original();
  return { default: { parse: async (file, options) => exifr.parse(await file.arrayBuffer(), options) } };
});

const noReport = { desktop_only: 0, skipped_unsupported: { count: 0, by_extension: {} } };
const decodes = async () => ({ width: 64, height: 48, close() {} });
const cantDecode = () => { throw new DOMException("The source image could not be decoded.", "InvalidStateError"); };
const jpeg = (name) => new File(["jpeg"], name, { type: "image/jpeg" });

// A drop: each file's path, as App asks for it.
const drop = (files) => fileMethods.startImport({ imageDirs: files.map((one) => fileMethods.getPathForFile(one)) });
const ended = async (jobId) => {
  await vi.waitFor(async () => expect((await fileMethods.getImportStatus()).running).toBe(false));
  return (await fileMethods.getImportStatus(jobId)).phaseResults[0].result;
};

describe("the import's report", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("names the photos the browser couldn't decode; a dropped RAW file or metadata companion has no path", async () => {
    vi.stubGlobal("createImageBitmap", async (blob) => (blob.name === "broken.jpg" ? cantDecode() : decodes()));
    const raw = new File(["raw"], "IMG_0001.dng", { type: "image/x-adobe-dng" });
    // The drop counts and names the RAW file itself (App.jsx), and passes
    // over the companion without a word.
    expect(fileMethods.getPathForFile(raw)).toBeUndefined();
    expect(fileMethods.getPathForFile(jpeg("._photo.jpg"))).toBeUndefined();
    const job = await drop([jpeg("photo.jpg"), new File(["text"], "broken.jpg", { type: "image/jpeg" })]);
    expect(await ended(job.jobId)).toEqual({
      ...noReport, already_in_catalog: 0, newly_added: 1, undecodable: { count: 1, paths: ["broken.jpg"] },
    });
  });

  it("counts what the picker was given that the web shell doesn't take, and passes over metadata companions", async () => {
    vi.stubGlobal("createImageBitmap", decodes);
    const input = {};
    input.click = () => {
      input.files = [
        jpeg("photo.jpg"),
        new File(["raw"], "IMG_0001.dng", { type: "image/x-adobe-dng" }),
        new File(["<svg/>"], "logo.svg", { type: "image/svg+xml" }),
        jpeg("._photo.jpg"),
      ];
      input.onchange();
    };
    vi.stubGlobal("document", { createElement: () => input });
    const picked = await fileMethods.pickDirectories("image");
    // As on main: a phone opens its photo library for it.
    expect(input.accept).toBe("image/*");
    const job = await fileMethods.startImport({ imageDirs: picked });
    expect(await ended(job.jobId)).toEqual({
      already_in_catalog: 0, newly_added: 1,
      desktop_only: 1, skipped_unsupported: { count: 1, by_extension: { ".svg": 1 } },
      undecodable: { count: 0, paths: [] },
    });
  });

  it("is each import's own when the next one starts before the poller has seen the first end", async () => {
    let release;
    const slow = new Promise((resolve) => { release = resolve; });
    vi.stubGlobal("createImageBitmap", async (blob) => {
      if (blob.name === "broken.jpg") cantDecode();
      if (blob.name === "slow.jpg") await slow;
      return decodes();
    });
    const first = await drop([new File(["text"], "broken.jpg", { type: "image/jpeg" })]);
    await vi.waitFor(async () => expect((await fileMethods.getImportStatus()).running).toBe(false));
    const second = await drop([jpeg("slow.jpg")]);
    expect(second.jobId).not.toBe(first.jobId);
    expect(second.running).toBe(true);

    const firstEnded = await fileMethods.getImportStatus(first.jobId);
    expect(firstEnded.running).toBe(false);
    expect(firstEnded.phaseResults[0].result.undecodable).toEqual({ count: 1, paths: ["broken.jpg"] });
    // Asked again, it is not the second import's (which is running).
    const again = await fileMethods.getImportStatus(first.jobId);
    expect(again.jobId).toBe(first.jobId);
    expect(again.running).toBe(false);
    expect(again.phaseResults).toEqual([]);

    release();
    expect(await ended(second.jobId)).toEqual({
      ...noReport, already_in_catalog: 0, newly_added: 1, undecodable: { count: 0, paths: [] },
    });
  });
});

describe("a picture chosen for the editor", () => {
  afterEach(() => vi.unstubAllGlobals());
  // The browser's picker, answered with these files; none: cancelled.
  const answered = (files) => {
    const input = {};
    input.click = () => {
      if (!files) return input.oncancel();
      input.files = files;
      return input.onchange();
    };
    vi.stubGlobal("document", { createElement: () => input });
    return input;
  };

  it("is one file, by a URL of its bytes and its name", async () => {
    const input = answered([jpeg("Paris.jpg")]);
    const picked = await fileMethods.pickLayerImage();
    expect([input.type, input.accept, input.multiple]).toEqual(["file", "image/*", false]);
    expect(picked).toEqual({ path: expect.stringMatching(/^blob:/), name: "Paris.jpg" });
    expect(await (await fetch(picked.path)).text()).toBe("jpeg");
    URL.revokeObjectURL(picked.path);
  });

  it("is none when the picker is cancelled", async () => {
    answered(null);
    expect(await fileMethods.pickLayerImage()).toBeNull();
  });
});

describe("the time a photo was shot", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    assets.length = 0;
  });

  const shot = async (exif) => {
    vi.stubGlobal("createImageBitmap", decodes);
    const bytes = await sharp({ create: { width: 64, height: 48, channels: 3, background: "#405568" } })
      .withExif({ IFD0: { Model: "Canon EOS R5" }, IFD2: exif }).jpeg().toBuffer();
    return ingestFile(new File([bytes], "shot.jpg", { type: "image/jpeg" }), "user");
  };
  const ZONES = ["Asia/Shanghai", "America/Los_Angeles", "Asia/Kolkata", "UTC"];

  it("is what the camera's clock said, wherever the photo is opened and whatever zone it names", async () => {
    const times = { morning: "2026:06:02 00:30:00", evening: "2026:06:02 23:30:00" };
    for (const zone of ZONES) {
      vi.stubEnv("TZ", zone);
      for (const offset of [null, "+09:00", "-07:00"]) {
        const named = offset ? { OffsetTimeOriginal: offset } : {};
        const morning = await shot({ DateTimeOriginal: times.morning, ...named });
        const evening = await shot({ DateTimeOriginal: times.evening, ...named });
        expect([morning, evening].map((photo) => photo.image_metadata.capture_time), `${zone} ${offset}`)
          .toEqual(["2026-06-02T00:30:00", "2026-06-02T23:30:00"]);
        const on = (day) => [morning, evening].filter((photo) => matchesFacetFilters(photo, { date_from: day, date_to: day })).length;
        expect(["2026-06-01", "2026-06-02", "2026-06-03"].map(on), `${zone} ${offset}`).toEqual([0, 2, 0]);
      }
    }
  });

  it("is still that in the hour the clocks skip here in spring", async () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    expect((await shot({ DateTimeOriginal: "2026:03:08 02:30:00" })).image_metadata.capture_time).toBe("2026-03-08T02:30:00");
  });

  it("is when it was digitized where it has no other, and none from a clock never set", async () => {
    const unset = "0000:00:00 00:00:00";
    const digitized = "2026:06:02 06:30:00";
    expect((await shot({ DateTimeDigitized: digitized })).image_metadata.capture_time).toBe("2026-06-02T06:30:00");
    expect((await shot({ DateTimeOriginal: unset, DateTimeDigitized: digitized })).image_metadata.capture_time).toBe("2026-06-02T06:30:00");
    const none = await shot({ DateTimeOriginal: unset });
    expect(none.image_metadata).toMatchObject({ capture_time: null, camera_model: "Canon EOS R5" });
  });
});
