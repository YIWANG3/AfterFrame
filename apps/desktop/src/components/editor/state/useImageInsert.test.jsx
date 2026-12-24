// A picture from a file: asked for on one photo and put on that photo or on none, once it is
// decoded and nothing of the edit is in the user's hand.

import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const picker = vi.hoisted(() => ({ answer: null, asked: 0 }));
vi.mock("../../../api", () => ({
  default: {
    pickLayerImage: () => {
      picker.asked += 1;
      return new Promise((resolve) => { picker.answer = resolve; });
    },
  },
}));

import { useImageInsert } from "./useImageInsert";

const PARIS = { path: "/a.afcatalog/edit-assets/9f/9f86.jpg", name: "Paris.v2.jpg" };
const URL_OF = "blob:https://app/1";

function stubDocument() {
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  const document = { ...on, nodeType: 9 };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return { ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document };
}

let root;
let insertImage; // what the hook returned last
let props;
let log; // what was done to the edit, in order
let decoding; // path → what ends its decode
let revoked;
let isIdle; // nothing in hand
function Host(hookProps) {
  insertImage = useImageInsert(hookProps);
  return null;
}
const show = (patch = {}) => {
  props = { ...props, ...patch };
  return act(async () => root.render(<StrictMode><Host {...props} /></StrictMode>));
};
const choose = (picked = PARIS) => act(async () => picker.answer(picked));
const image = (path) => ({ src: `media://${path}?r=1`, naturalWidth: 300, naturalHeight: 200 });
// What waits looks again every so often.
const letGo = () => {
  isIdle = true;
  return act(() => vi.advanceTimersByTimeAsync(60));
};
const decode = (path = PARIS.path, img = image(path)) => act(async () => decoding.get(path)(img));

beforeEach(async () => {
  Object.assign(picker, { answer: null, asked: 0 });
  log = [];
  decoding = new Map();
  revoked = [];
  isIdle = true;
  vi.useFakeTimers();
  root = createRoot(stubDocument());
  vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => revoked.push(url));
  props = {
    owner: "photo 1", isIdle: () => isIdle,
    stickerImageCache: { ready: (path) => new Promise((resolve) => { decoding.set(path, resolve); }) },
    beforePut: () => log.push("landed"),
    putPicture: ({ path, img, name }) => log.push({ path, img, name }),
    pushToast: ({ title, message, tone }) => log.push([title, message, tone]),
    t: (key) => key,
  };
  await show();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const put = (path = PARIS.path, name = "Paris.v2") => ["landed", { path, img: image(path), name }];

describe("a picture chosen", () => {
  it("is put once it is decoded, by its path and by its name without the extension", async () => {
    insertImage();
    await choose();
    expect(log).toEqual([]);
    await decode();
    expect(log).toEqual(put());
    await show();
    await letGo();
    expect(log).toHaveLength(2); // once
  });

  it("is none when the dialog is cancelled", async () => {
    insertImage();
    await choose(null);
    expect([log, decoding.size]).toEqual([[], 0]);
  });

  it("that can't be read is said, and not put: by the app, or by the window", async () => {
    const said = ["insert.imageFailed", PARIS.name, "error"];
    insertImage();
    await choose({ path: null, name: PARIS.name });
    expect([log, decoding.size]).toEqual([[said], 0]);
    insertImage();
    await choose();
    await decode(PARIS.path, null);
    expect(log).toEqual([said, said]);
  });

  it("that the library can't keep is said to be that", async () => {
    insertImage();
    await choose({ path: null, name: PARIS.name, reason: "not_kept" });
    expect(log).toEqual([["insert.imageNotKept", PARIS.name, "error"]]);
  });

  it("is asked for in one dialog at a time, and again after that", async () => {
    insertImage();
    await act(() => insertImage());
    expect(picker.asked).toBe(1);
    await choose(null);
    insertImage();
    expect(picker.asked).toBe(2);
  });

  it("is asked for anew on another photo, with the first one's dialog still out", async () => {
    insertImage();
    const answerFirst = picker.answer;
    await show({ owner: null });
    await show({ owner: "photo 2" });
    insertImage();
    expect(picker.asked).toBe(2);
    await act(async () => answerFirst({ ...PARIS, path: "/first.jpg" }));
    insertImage(); // the second one is still out
    expect([picker.asked, decoding.size]).toEqual([2, 0]);
    await choose();
    await decode();
    expect(log).toEqual(put());
  });

  it("is asked for again after a dialog that failed", async () => {
    const asking = insertImage();
    picker.answer(Promise.reject(new Error("no window")));
    await expect(asking).rejects.toThrow("no window");
    insertImage();
    expect(picker.asked).toBe(2);
  });
});

// A slider held, a word typed, a drag of the crop that goes on as the decode ends; Split.
describe("a picture decoded with something in hand", () => {
  it("waits until that is let go of, and is put then, in one go", async () => {
    insertImage();
    await choose();
    isIdle = false;
    await decode();
    await show();
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(log).toEqual([]);
    await letGo();
    expect(log).toEqual(put());
  });

  it("goes with the others that wait, in the order they were decoded", async () => {
    const rome = "/a.afcatalog/edit-assets/ab/ab01.png";
    isIdle = false;
    insertImage();
    await choose();
    insertImage();
    await choose({ path: rome, name: "Rome.png" });
    await decode(rome);
    await decode();
    await letGo();
    expect(log).toEqual([...put(rome, "Rome"), ...put()]);
  });

  it("is dropped with its photo", async () => {
    isIdle = false;
    insertImage();
    await choose();
    await decode();
    await show({ owner: "photo 2" });
    await letGo();
    expect(log).toEqual([]);
  });
});

describe("another photo opened", () => {
  // The same one opened again is another opening of it.
  const others = [["the next", ["photo 2"]], ["the same, closed in between", [null, "photo 1"]], ["none", [null]]];
  const leaveFor = async (owners) => {
    for (const owner of owners) await show({ owner });
  };

  it.each(others)("while the dialog is open: nothing is read or put (%s)", async (_what, owners) => {
    insertImage();
    await leaveFor(owners);
    await choose();
    expect([decoding.size, log]).toEqual([0, []]);
  });

  it.each(others)("while it decodes: nothing is put, or said (%s)", async (_what, owners) => {
    for (const img of [image(PARIS.path), null]) {
      await show({ owner: "photo 1" });
      insertImage();
      await choose();
      await leaveFor(owners);
      await decode(PARIS.path, img);
    }
    expect(log).toEqual([]);
  });
});

// The browser's picture is a URL of its bytes, which are kept for as long as it is not revoked.
describe("the browser's object URL", () => {
  const chosen = { path: URL_OF, name: "Paris.jpg" };

  it("is let go of when the editor is closed, not before: an undo brings its layer back", async () => {
    insertImage();
    await choose(chosen);
    await decode(URL_OF);
    await show({ owner: "photo 2" });
    expect(revoked).toEqual([]);
    await show({ owner: null });
    expect(revoked).toEqual([URL_OF]);
    await show({ owner: "photo 1" });
    await show({ owner: null });
    expect(revoked).toEqual([URL_OF]);
  });

  it("is let go of at once where it was chosen for a photo that was left", async () => {
    insertImage();
    await show({ owner: null });
    await choose(chosen);
    expect(revoked).toEqual([URL_OF]);
  });

  it("is what a file's path is not", async () => {
    insertImage();
    await choose();
    await decode();
    await show({ owner: null });
    expect(revoked).toEqual([]);
  });
});
