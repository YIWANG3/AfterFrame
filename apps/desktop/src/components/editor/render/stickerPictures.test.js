import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STICKER_DEADLINE_MS, createStickerPictures, loadStickers } from "./stickerPictures";

// An image that has loaded, or that decode() waits for.
class Picture {
  complete = false;
  naturalWidth = 0;
  decode = vi.fn(() => new Promise((resolve, reject) => {
    this.arrive = () => {
      Object.assign(this, { complete: true, naturalWidth: 8 });
      resolve();
    };
    this.fail = () => {
      this.complete = true;
      reject(new Error("EncodingError"));
    };
  }));
}
const loaded = () => Object.assign(new Picture(), { complete: true, naturalWidth: 8 });
const sticker = (stickerPath) => ({ type: "sticker", stickerPath });
const settled = () => new Promise((resolve) => { setTimeout(resolve); });

// Whether the wait is over.
function waiting(layers, pictures) {
  const wait = { over: false };
  loadStickers(layers, pictures).then(() => { wait.over = true; });
  return wait;
}

beforeEach(() => vi.stubGlobal("Image", Picture));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the pictures of the stickers that are drawn", () => {
  it("are waited for while they load, and only they", async () => {
    const pictures = new Map([["data:a", new Picture()], ["data:b", loaded()], ["data:other", new Picture()]]);
    const wait = waiting([sticker("data:a"), sticker("data:b"), sticker("data:a"), { type: "text", text: "a" }, sticker(null)], pictures);
    await settled();
    expect(wait.over).toBe(false);
    expect([...pictures.values()].map(({ decode }) => decode.mock.calls.length)).toEqual([1, 0, 0]);
    pictures.get("data:a").arrive();
    await settled();
    expect(wait.over).toBe(true);
    expect(pictures.size).toBe(3);
  });

  it("are loaded where there are none, each once", async () => {
    const pictures = new Map();
    const wait = waiting([sticker("data:a"), sticker("/stickers/b.png"), sticker("data:a")], pictures);
    expect([...pictures.keys()]).toEqual(["data:a", "/stickers/b.png"]);
    const [a, b] = pictures.values();
    expect(a).toMatchObject({ src: "data:a", crossOrigin: "anonymous" });
    expect(b.src).toBe("media:///stickers/b.png");
    a.arrive();
    await settled();
    expect(wait.over).toBe(false);
    b.arrive();
    await settled();
    expect(wait.over).toBe(true);
  });

  it("that cannot be read hold nothing up", async () => {
    const pictures = new Map();
    const wait = waiting([sticker("data:a"), sticker("data:b")], pictures);
    const [a, b] = pictures.values();
    a.fail();
    await settled();
    expect(wait.over).toBe(false);
    b.arrive();
    await settled();
    expect(wait.over).toBe(true);
    // It is known not to be there by now, and not waited for again.
    expect(waiting([sticker("data:a")], pictures).over).toBe(false);
    expect(a.decode).toHaveBeenCalledTimes(1);
  });

  it("that never come are given up on, and it is said", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const wait = waiting([sticker("data:a")], new Map());
    await vi.advanceTimersByTimeAsync(STICKER_DEADLINE_MS - 1);
    expect(wait.over).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(wait.over).toBe(true);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^\[sticker\] the picture had not decoded/));
  });
});

describe("the pictures of an edit", () => {
  // What `ready` gives of a path, once it does.
  function asked(pictures, path) {
    const answer = {};
    pictures.ready(path).then((picture) => { answer.picture = picture; });
    return answer;
  }

  it("are one for what is drawn and what is laid out, and one wait for all who wait", async () => {
    const pictures = createStickerPictures();
    const first = asked(pictures, "data:a");
    const picture = pictures.get("data:a");
    expect(picture.src).toBe("data:a");
    // The stage, a save with a copy of its own (layerDrawer), and the layout again.
    const waits = [waiting([sticker("data:a")], pictures), waiting([sticker("data:a")], new Map(pictures))];
    const second = asked(pictures, "data:a");
    await settled();
    expect([first, second, ...waits]).toEqual([{}, {}, { over: false }, { over: false }]);
    expect(picture.decode).toHaveBeenCalledTimes(1);
    picture.arrive();
    await settled();
    expect(first.picture).toBe(picture);
    expect(second.picture).toBe(picture);
    expect(waits).toEqual([{ over: true }, { over: true }]);
    expect([...pictures]).toEqual([["data:a", picture]]);
  });

  it("are waited for as long by who asks late as by who asked first", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const pictures = createStickerPictures();
    const first = asked(pictures, "data:a");
    await vi.advanceTimersByTimeAsync(STICKER_DEADLINE_MS - 100);
    const save = waiting([sticker("data:a")], pictures);
    await vi.advanceTimersByTimeAsync(200);
    expect(first.picture).toBeNull();
    expect(save.over).toBe(false);
    pictures.get("data:a").arrive();
    await vi.advanceTimersByTimeAsync(0);
    expect(save.over).toBe(true);
    expect(pictures.get("data:a").decode).toHaveBeenCalledTimes(1);
  });

  it("are had at once where they are there, whoever put them there", async () => {
    const pictures = createStickerPictures();
    const logo = loaded();
    pictures.set("data:logo", logo);
    expect(await pictures.ready("data:logo")).toBe(logo);
    expect(logo.decode).not.toHaveBeenCalled();
  });

  it("are none where they can't be read, and are loaded again the next time they are asked for", async () => {
    const pictures = createStickerPictures();
    const first = asked(pictures, "/stickers/gone.png");
    const broken = pictures.get("/stickers/gone.png");
    broken.fail();
    await settled();
    expect(first.picture).toBeNull();
    const second = asked(pictures, "/stickers/gone.png");
    const again = pictures.get("/stickers/gone.png");
    expect(again).not.toBe(broken);
    again.arrive();
    await settled();
    expect(second.picture).toBe(again);
  });

  it("are none where they do not come in time, and are waited for anew by who asks after that", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const pictures = createStickerPictures();
    const first = asked(pictures, "data:a");
    await vi.advanceTimersByTimeAsync(STICKER_DEADLINE_MS);
    expect(first.picture).toBeNull();
    const second = asked(pictures, "data:a");
    const picture = pictures.get("data:a");
    expect(picture.decode).toHaveBeenCalledTimes(2);
    picture.arrive();
    await vi.advanceTimersByTimeAsync(0);
    expect(second.picture).toBe(picture);
  });
});

// A file may be changed on disk between two inserts of it.
describe("a picture asked for as its file is now", () => {
  const PATH = "/pictures/fresh.png";
  const shown = new Set();
  const store = () => createStickerPictures({ isShown: (path) => shown.has(path) });
  // The browser's: a picture given another URL is loading again.
  class Reloaded extends Picture {
    #src = "";
    get src() { return this.#src; }
    set src(url) {
      this.#src = url;
      Object.assign(this, { complete: false, naturalWidth: 0 });
    }
  }
  beforeEach(() => vi.stubGlobal("Image", Reloaded));
  afterEach(() => shown.clear());
  async function fresh(pictures) {
    const answer = {};
    pictures.fresh(PATH).then((picture) => { answer.picture = picture; });
    await settled();
    return answer;
  }

  it("is loaded where it was not, once", async () => {
    const pictures = store();
    const [first, second] = [await fresh(pictures), await fresh(pictures)];
    const picture = pictures.get(PATH);
    const { src } = picture;
    picture.arrive();
    await settled();
    expect([first.picture, second.picture]).toEqual([picture, picture]);
    expect(pictures.get(PATH).src).toBe(src); // one that is still loading is not begun again
  });

  it("is read again by a URL of its own where no layer shows it, for all who have it", async () => {
    const pictures = store();
    pictures.ready(PATH);
    const picture = pictures.get(PATH);
    const before = picture.src;
    picture.arrive();
    const again = await fresh(pictures);
    expect(picture.src).not.toBe(before);
    expect(again).toEqual({}); // not what it was before
    picture.arrive();
    await settled();
    expect(again.picture).toBe(picture);
    expect(pictures.get(PATH)).toBe(picture);
  });

  it("is the one there is where a layer shows it", async () => {
    const pictures = store();
    pictures.ready(PATH);
    const picture = pictures.get(PATH);
    const { src } = picture;
    picture.arrive();
    shown.add(PATH);
    expect((await fresh(pictures)).picture).toBe(picture);
    expect(picture.src).toBe(src);
  });

  it("is none where the file can't be read any more", async () => {
    const pictures = store();
    pictures.ready(PATH);
    pictures.get(PATH).arrive();
    const again = await fresh(pictures);
    pictures.get(PATH).fail();
    await settled();
    expect(again.picture).toBeNull();
  });
});
