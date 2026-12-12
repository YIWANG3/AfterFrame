import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STICKER_DEADLINE_MS, loadStickers } from "./stickerPictures";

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
