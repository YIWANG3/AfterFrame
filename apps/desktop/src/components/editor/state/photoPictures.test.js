import { beforeEach, describe, expect, it, vi } from "vitest";

const files = vi.hoisted(() => ({ loadPicture: vi.fn(), askRendition: vi.fn() }));
const canvases = vi.hoisted(() => ({ releaseCanvasImage: vi.fn(), buildTransformedCanvas: vi.fn((...given) => ({ given })), buildPreviewSource: vi.fn((image) => ({ drawnOf: image })) }));
vi.mock("./loadPicture", async (original) => ({ ...(await original()), ...files }));
vi.mock("../render/canvasHelpers", () => canvases);

import { NotWanted } from "./loadPicture";
import { createPhotoPictures, turnedPreview } from "./photoPictures";

const settled = () => new Promise((resolve) => { setTimeout(resolve); });

// Every file waits for the test: loads[path] = { read(patch), fail(error), isWanted }, the last one.
let loads;
let onLetGo;
beforeEach(() => {
  loads = {};
  onLetGo = vi.fn();
  canvases.releaseCanvasImage.mockClear();
  files.askRendition.mockReset().mockImplementation(async (path) => ({ renditionKey: `key of ${path}`, s1: null }));
  files.loadPicture.mockReset().mockImplementation((path, { isWanted }) => new Promise((resolve, reject) => {
    const picture = { path, image: { image: path }, preview: { preview: path }, size: { w: 3, h: 2 }, version: "1", downsampled: false };
    loads[path] = { read: (patch) => resolve({ ...picture, ...patch }), fail: reject, isWanted };
  }));
});

const store = (options) => createPhotoPictures({ describes: true, onLetGo, ...options });
async function holding(pictures, paths, known = paths) {
  for (const path of paths) {
    void pictures.hold(path);
    loads[path].read();
    pictures.trim({ needed: [path], known });
    await settled();
  }
}
const heldOf = (pictures, paths) => paths.filter((path) => pictures.heldOf(path));

describe("a picture that is held", () => {
  it("is read once, and is one object with what is known of its file", async () => {
    const pictures = store();
    const [first, second] = [pictures.hold("a"), pictures.hold("a")];
    expect(pictures.heldOf("a")).toBe(null);
    expect(pictures.stateOf("a").status).toBe("loading");
    loads.a.read();
    const picture = await first;
    expect(await second).toBe(picture);
    expect(pictures.heldOf("a")).toBe(picture);
    expect(picture).toMatchObject({ path: "a", size: { w: 3, h: 2 }, version: "1", rendition: { renditionKey: "key of a" } });
    expect(files.loadPicture).toHaveBeenCalledOnce();
  });

  it("is shown before its rendition is known, and asked for waits for it", async () => {
    let answer;
    files.askRendition.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const pictures = store();
    const told = vi.fn();
    pictures.subscribe(told);
    let whole = null;
    void pictures.hold("a").then((picture) => { whole = picture; });
    loads.a.read();
    await settled();
    expect(pictures.heldOf("a")).toMatchObject({ path: "a", rendition: null });
    expect([told.mock.calls.length, whole]).toEqual([1, null]);
    answer({ renditionKey: "k", s1: null });
    await settled();
    expect(whole).toBe(pictures.heldOf("a"));
    expect(whole.rendition.renditionKey).toBe("k");
    expect(told).toHaveBeenCalledTimes(2);
  });

  it("is not described where nobody asks what the file is", async () => {
    const pictures = store({ describes: false });
    const held = pictures.hold("a");
    loads.a.read();
    expect((await held).rendition).toBe(null);
    expect(files.askRendition).not.toHaveBeenCalled();
  });

  it("that could not be read says so, and is read again when it is asked for again", async () => {
    const pictures = store();
    const held = pictures.hold("a");
    loads.a.fail(new Error("no picture"));
    await expect(held).rejects.toThrow("no picture");
    expect(pictures.stateOf("a")).toMatchObject({ status: "failed", error: { message: "no picture" } });
    const again = pictures.hold("a");
    loads.a.read();
    expect((await again).path).toBe("a");
  });
});

describe("a picture all of whose looks are made", () => {
  it("is so until it is let go of, and that is told once it is there", async () => {
    const pictures = store();
    const told = vi.fn();
    pictures.subscribe(told);
    pictures.dressed("a"); // nobody asked for it
    expect(pictures.stateOf("a")).toBe(null);
    for (const isBefore of [true, false]) {
      void pictures.hold("a");
      expect(pictures.stateOf("a").isDressed).toBe(false);
      if (isBefore) pictures.dressed("a");
      expect(told).not.toHaveBeenCalled();
      loads.a.read();
      await settled();
      expect(pictures.stateOf("a").isDressed).toBe(isBefore);
      told.mockClear();
      pictures.dressed("a");
      pictures.dressed("a");
      expect([pictures.stateOf("a").isDressed, told.mock.calls.length]).toEqual([true, isBefore ? 0 : 1]);
      told.mockClear();
      pictures.trim({ needed: [], known: [] });
    }
  });
});

describe("letting go", () => {
  const PATHS = ["a", "b", "c", "d", "e", "f"];

  it("leaves four, those shown last, and whatever is needed", async () => {
    const pictures = store();
    await holding(pictures, PATHS);
    expect(heldOf(pictures, PATHS)).toEqual(["c", "d", "e", "f"]);
    pictures.trim({ needed: ["c"], known: PATHS }); // an undo to it: it is the last by now
    await holding(pictures, ["a"], PATHS);
    expect(heldOf(pictures, PATHS)).toEqual(["a", "c", "e", "f"]);
    expect(onLetGo.mock.calls.map(([{ preview }]) => preview)).toEqual(["a", "b", "d"]);
  });

  it("takes at once what the edit can't come back to, and never what is needed", async () => {
    const pictures = store();
    await holding(pictures, ["a", "b"]);
    pictures.trim({ needed: ["b"], known: [] });
    expect(heldOf(pictures, PATHS)).toEqual(["b"]);
  });

  it("waits for who reads one, and more than four are held meanwhile", async () => {
    const pictures = store();
    await holding(pictures, ["a"]);
    let saved;
    const save = new Promise((resolve) => { saved = resolve; });
    expect(pictures.using("a", save)).toBe(save);
    await holding(pictures, ["b", "c", "d", "e"]);
    pictures.trim({ needed: ["e"], known: [] });
    expect(heldOf(pictures, PATHS)).toEqual(["a", "e"]);
    const told = vi.fn();
    pictures.subscribe(told);
    saved();
    await settled();
    expect(told).toHaveBeenCalledOnce(); // for the next trim
    pictures.trim({ needed: ["e"], known: [] });
    expect(heldOf(pictures, PATHS)).toEqual(["e"]);
  });

  it("holds one that is still being read for who waits with it", async () => {
    const pictures = store();
    const taken = pictures.using("a", pictures.hold("a"));
    pictures.trim({ needed: ["b"], known: [] });
    expect(loads.a.isWanted()).toBe(true);
    loads.a.read();
    expect((await taken).path).toBe("a");
  });

  it("of one that is still being read ends its read", async () => {
    const pictures = store();
    const held = pictures.hold("a");
    pictures.trim({ needed: [], known: [] });
    expect(loads.a.isWanted()).toBe(false);
    loads.a.read({ downsampled: true });
    await expect(held).rejects.toBeInstanceOf(NotWanted);
    expect(pictures.heldOf("a")).toBe(null);
    expect(canvases.releaseCanvasImage).toHaveBeenCalledOnce();
  });

  it("of one that could not be read is at once, but where it is shown", async () => {
    const pictures = store();
    pictures.hold("a").catch(() => {});
    loads.a.fail(new Error("no picture"));
    await settled();
    pictures.trim({ needed: ["a"], known: ["a"] });
    expect(pictures.stateOf("a").status).toBe("failed");
    pictures.trim({ needed: [], known: ["a"] });
    expect(pictures.stateOf("a")).toBe(null);
  });

  it("empties only a canvas of its own: the picture made smaller", async () => {
    const pictures = store();
    void pictures.hold("a");
    void pictures.hold("b");
    loads.a.read({ downsampled: true });
    loads.b.read();
    await settled();
    pictures.trim({ needed: [], known: [] });
    expect(canvases.releaseCanvasImage.mock.calls).toEqual([[{ image: "a" }]]);
  });

  it("of all of them, as the photo is closed, leaves one to who reads it until that is over", async () => {
    const pictures = store();
    await holding(pictures, ["a", "b"]);
    let saved;
    void pictures.using("a", new Promise((resolve) => { saved = resolve; }));
    pictures.clear();
    expect(heldOf(pictures, PATHS)).toEqual([]);
    expect(onLetGo.mock.calls).toEqual([[{ preview: "b" }]]);
    saved();
    await settled();
    expect(onLetGo.mock.calls.at(-1)).toEqual([{ preview: "a" }]);
  });
});

describe("a preview turned", () => {
  it("is the same canvas for the same turn, for the last two of them", () => {
    const preview = { width: 30, height: 20 };
    const upright = { q: 0, flop: false };
    const turned = { q: 1, flop: false };
    const first = turnedPreview(preview, upright);
    expect(first.given).toEqual([preview, 30, 20, 0, false, false]);
    const second = turnedPreview(preview, turned);
    expect(second.given).toEqual([preview, 30, 20, 90, false, false]);
    expect(turnedPreview(preview, upright)).toBe(first);
    expect(turnedPreview(preview, turned)).toBe(second);
    const third = turnedPreview(preview, { q: 0, flop: true });
    expect(third.given).toEqual([preview, 30, 20, 0, true, false]);
    expect(turnedPreview(preview, turned)).toBe(second);
    expect(turnedPreview(preview, { q: 0, flop: true })).toBe(third);
    expect(turnedPreview(preview, upright)).not.toBe(first);
    expect(turnedPreview({ ...preview }, turned)).not.toBe(second);
  });
});

describe("once every canvas was lost", () => {
  it("a picture has a preview of its own again, drawn from the same image, for who asks and who waited", async () => {
    const pictures = store();
    await holding(pictures, ["a", "b"]);
    const [was, other] = [pictures.heldOf("a"), pictures.heldOf("b")];
    const told = vi.fn();
    pictures.subscribe(told);
    pictures.drawAgain();
    const now = pictures.heldOf("a");
    expect(now).toEqual({ ...was, preview: { drawnOf: was.image } });
    expect(now).not.toBe(was);
    expect(pictures.heldOf("b").preview).toEqual({ drawnOf: other.image });
    expect(onLetGo.mock.calls).toEqual([[was.preview], [other.preview]]);
    expect(told).toHaveBeenCalled();
    expect(await pictures.hold("a")).toBe(now);
    expect(files.loadPicture).toHaveBeenCalledTimes(2); // neither was read again
  });

  it("one that was on a canvas itself is read again, and keeps that it can be shown as it comes", async () => {
    const pictures = store();
    void pictures.hold("a");
    loads.a.read({ downsampled: true });
    await settled();
    pictures.dressed("a");
    const was = pictures.heldOf("a");
    pictures.drawAgain();
    expect(pictures.stateOf("a")).toMatchObject({ status: "loading", picture: null, isDressed: true });
    expect(canvases.releaseCanvasImage).toHaveBeenCalledWith(was.image);
    const again = pictures.hold("a");
    loads.a.read({ downsampled: true });
    expect(await again).toBe(pictures.heldOf("a"));
    expect(pictures.heldOf("a")).not.toBe(was);
  });

  it("one still on its way, or that could not be read, is left as it is", async () => {
    const pictures = store();
    void pictures.hold("a");
    pictures.hold("b").catch(() => {});
    loads.b.fail(new Error("unreadable"));
    await settled();
    pictures.drawAgain();
    expect(files.loadPicture).toHaveBeenCalledTimes(2);
    expect(pictures.stateOf("b").status).toBe("failed");
    loads.a.read();
    await settled();
    expect(pictures.heldOf("a").preview).toEqual({ preview: "a" });
  });
});
