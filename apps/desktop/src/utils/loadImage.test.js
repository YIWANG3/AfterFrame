import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadImage } from "./loadImage";

const asked = [];

beforeEach(() => {
  asked.length = 0;
  vi.stubGlobal("Image", class {
    set src(src) {
      asked.push({ src, crossOrigin: this.crossOrigin });
      queueMicrotask(() => (src.includes("gone") ? this.onerror(new Event("error")) : this.onload()));
    }
  });
});
afterEach(() => vi.unstubAllGlobals());

it("is the picture, once it is there, asked for as one whose pixels can be read", async () => {
  expect(await loadImage("media:///photos/a.png")).toBeInstanceOf(Image);
  expect(asked).toEqual([{ src: "media:///photos/a.png", crossOrigin: "anonymous" }]);
});

it("is an error that says what could not be read, in the words given", async () => {
  await expect(loadImage("media:///photos/gone.png")).rejects.toThrow("The picture could not be read: gone.png");
  await expect(loadImage("media:///photos/gone.png", "no such logo")).rejects.toThrow("no such logo");
});
