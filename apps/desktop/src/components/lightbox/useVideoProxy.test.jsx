// The copy of a clip that can't be played is that clip's, whatever is shown when it is done, and
// whichever of two is done first.
import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import api from "../../api";
import useVideoProxy from "./useVideoProxy";

vi.mock("../../api", () => ({ default: { videoProxy: vi.fn() } }));

const A = { asset_id: "a", image_path: "/clips/a.mov" };
const B = { asset_id: "b", image_path: "/clips/b.mov" };
const A_MOVED = { ...A, image_path: "/elsewhere/a.mov" };
const NONE = { proxySrc: null, proxyPending: false };
const MAKING = { proxySrc: null, proxyPending: true };
const made = (src) => ({ proxySrc: src, proxyPending: false });

let root;
let hook;
let asked; // one for each copy asked for: of which file, and how it ends
function Host({ item, failsAtOnce }) {
  hook = useVideoProxy(item);
  const { requestProxy } = hook;
  useLayoutEffect(() => { if (failsAtOnce) requestProxy(); }, [item]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
const show = (item, more) => act(async () => root.render(<Host item={item} {...more} />));
const cannotPlay = () => act(async () => hook.requestProxy());
const done = (n, src) => act(async () => asked[n].resolve(src));
const now = () => ({ proxySrc: hook.proxySrc, proxyPending: hook.proxyPending });

beforeEach(() => {
  const events = { addEventListener() {}, removeEventListener() {} };
  const document = { ...events, nodeType: 9 };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...events, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot({ ...events, nodeType: 1, nodeName: "DIV", tagName: "DIV", ownerDocument: document });
  asked = [];
  api.videoProxy.mockImplementation((file) => new Promise((resolve, reject) => { asked.push({ file, resolve, reject }); }));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it("doesn't take the next clip's place, and is there on the way back", async () => {
  await show(A);
  expect(now()).toEqual(NONE);
  await cannotPlay();
  expect(now()).toEqual(MAKING);
  await show(B);
  expect(now()).toEqual(NONE);
  await done(0, "/copies/a.mp4");
  expect(now()).toEqual(NONE);
  await show(A);
  expect(now()).toEqual(made("/copies/a.mp4"));
  expect(asked).toHaveLength(1);
});

it("is waited for from the moment its clip is back, without another", async () => {
  await show(A);
  await cannotPlay();
  await show(B);
  await show(A);
  expect(now()).toEqual(MAKING);
  await done(0, "/copies/a.mp4"); // before the player has tried the clip again
  expect(now()).toEqual(made("/copies/a.mp4"));
  await cannotPlay();
  expect(asked).toHaveLength(1);
});

it("is each clip's own when two are made at once", async () => {
  await show(A);
  await cannotPlay();
  await show(B);
  await cannotPlay();
  await done(0, "/copies/a.mp4");
  expect(now()).toEqual(MAKING);
  await done(1, "/copies/b.mp4");
  expect(now()).toEqual(made("/copies/b.mp4"));
});

it("is asked for again once it couldn't be made, also when that was while another clip was shown", async () => {
  await show(A);
  await cannotPlay();
  await done(0, null);
  expect(now()).toEqual(NONE);
  await cannotPlay();
  await show(B);
  await act(async () => asked[1].reject(new Error("no FFmpeg")));
  await show(A);
  expect(now()).toEqual(NONE);
  await cannotPlay();
  await done(2, "/copies/a.mp4");
  expect(now()).toEqual(made("/copies/a.mp4"));
});

// The library keeps a clip's id when its file is moved, and the copy of either file is the clip's.
it.each([
  ["the first can't be made, then the second is there", [[0, null, MAKING], [1, "/copies/2.mp4", made("/copies/2.mp4")]]],
  ["the second is there, then the first can't be made", [[1, "/copies/2.mp4", made("/copies/2.mp4")], [0, null, made("/copies/2.mp4")]]],
  ["the second can't be made, then the first is there", [[1, null, NONE], [0, "/copies/1.mp4", made("/copies/1.mp4")]]],
])("of a clip whose file was moved meanwhile, two are made: %s", async (_name, steps) => {
  await show(A);
  await cannotPlay();
  await show(A_MOVED);
  await cannotPlay();
  expect(asked.map(({ file }) => file)).toEqual([A.image_path, A_MOVED.image_path]);
  for (const [n, src, then] of steps) {
    await done(n, src);
    expect(now()).toEqual(then);
  }
});

it("that is there is asked for anew after stepping on, as the cache may have let it go", async () => {
  await show(A);
  await cannotPlay();
  await done(0, "/copies/a.mp4");
  await show(B);
  await show(A);
  expect(now()).toEqual(NONE);
  await cannotPlay();
  expect(asked).toHaveLength(2);
});

it("is kept when the clip asks for it in the moment it comes up", async () => {
  await show(A);
  await show(B, { failsAtOnce: true });
  expect(now()).toEqual(MAKING);
  await done(0, "/copies/b.mp4");
  expect(now()).toEqual(made("/copies/b.mp4"));
});
