// The two ways to another picture of the photo, by what can come while one is on its way: on
// the editor's own history and its own store of pictures, each picture read when the test says.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const files = vi.hoisted(() => ({ loadPicture: vi.fn(), askRendition: vi.fn() }));
vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/effectHost")).hooks }));
vi.mock("./loadPicture", async (original) => ({ ...(await original()), ...files }));
vi.mock("../render/canvasHelpers", async (original) => ({ ...(await original()), buildTransformedCanvas: () => ({}), releaseCanvasImage: () => {} }));
vi.mock("../../../utils/nextTask", () => ({ nextTask: async () => {} }));

import { effectHost } from "../../../testing/effectHost";
import { FLIP_X } from "../../../../shared/editGeometry.mjs";
import { lutOf } from "../doc/canvasCommands";
import { photoOf, setOcclusion } from "../doc/commands";
import { newText } from "../doc/newNodes";
import { UPRIGHT } from "../doc/photoDoc";
import { sourceEntry, sourceIdOf, sourceRowsOf, takeSource } from "../doc/photoSources";
import { having, opened, put } from "../doc/testing/edit";
import { lookOf } from "./photoLook";
import { createPhotoPictures } from "./photoPictures";
import { rowStateOf, sourcePathOf, usePhotoSources } from "./usePhotoSources";

const PHOTO = "/photo.jpg";
const S1 = { w: 3000, h: 2000 };
const tick = () => vi.advanceTimersByTimeAsync(60);

let edits; // the history
let props; // what the hook is given besides
let host;
let reads; // path → { read(patch), fail(error) }: what is being read
let made; // what was prepared: ["lut", path, id] …
let waited; // of each picture put in place, whether the stage would wait for it yet
let pictures;
let said;

const ready = new Set();
const once = (key) => {
  if (ready.has(key)) return;
  ready.add(key);
  made.push(key);
};
const tools = {
  lutTool: {
    isReady: (preview, lut) => !lut?.strength || ready.has(`lut ${lut.id} of ${preview.path}`),
    prepare: async (preview, lut) => { if (lut?.strength) once(`lut ${lut.id} of ${preview.path}`); },
    gradeOf: (preview, lut) => (lut ? { id: lut.id } : null),
  },
  depth: { isReady: ({ sid }) => ready.has(`depth of ${sid}`), prepare: async ({ sid }) => once(`depth of ${sid}`) },
  plain: { isReady: ({ s1, grade }) => ready.has(`colours of ${s1.w}, ${grade?.id}`), prepare: async ({ s1, grade }) => once(`colours of ${s1.w}, ${grade?.id}`) },
};

function useSources(given) {
  const { doc } = edits.live;
  const path = sourcePathOf(doc, sourceIdOf(doc), { recipe: given.recipe, original: given.original.path });
  return usePhotoSources({
    ...given, doc, path, pictures,
    edits: {
      editRef: { get current() { return edits.live; } },
      historyRef: { get current() { return edits.steps; } },
      historyIndexRef: { get current() { return edits.index; } },
      ...Object.fromEntries(["newSid", "knownSources"].map((name) => [name, edits[name]])),
      ...Object.fromEntries(["changeSource", "knowSource"].map((name) => [name, (...args) => {
        edits[name](...args);
        if (name === "changeSource") waited.push(!pictures.stateOf(inUse())?.isDressed);
        host?.render();
      }])),
    },
  });
}

// Something is done to the edit, and rendered.
const does = (write) => {
  write(edits);
  host.render();
};
const record = (parts) => does(() => edits.record(having(parts)));
const geometryNow = () => photoOf(edits.live.doc).geometry;
const mirror = (flop = true) => ({ geometry: { orient: flop ? FLIP_X : UPRIGHT.orient } });
const isMirrored = () => geometryNow().orient.flop;
const lut = (id) => ({ lut: { id, name: id, strength: 0.5 } });
const PALETTE = { kind: "derived", mode: "palette", color: "#fff" };
const PAD = { top: 0.1, right: 0.1, bottom: 0.1, left: 0.1 };
const text = () => newText({ text: "t", fontSize: 40, anchor: { u: 0.5, v: 0.5 } }, { id: "t" });

beforeEach(async () => {
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  reads = {};
  made = [];
  waited = [];
  said = [];
  ready.clear();
  files.askRendition.mockReset().mockImplementation(async (path) => ({ renditionKey: path, s1: null }));
  files.loadPicture.mockReset().mockImplementation((path) => new Promise((resolve, reject) => {
    reads[path] = {
      read: (size = S1, patch = {}) => resolve({ path, image: {}, preview: { path, width: 30, height: 20 }, size, version: `v of ${path}`, downsampled: false, ...patch }),
      fail: (error) => reject(error),
    };
  }));
  pictures = createPhotoPictures({ describes: true, onLetGo: () => {} });
  edits = opened({ s1: S1, source: { assetId: "photo", path: PHOTO }, env: null });
  const stay = {};
  props = {
    stay, isOpen: (about) => about === host.props.stay, begun: true, loadState: "ready", recipe: null,
    original: { path: PHOTO, comparePath: PHOTO, isRaw: false, version: "v", rendition: "original", prepare: vi.fn(async () => ({ path: PHOTO, rendition: "original" })) },
    tools, lookFor: (doc, picture) => lookOf(doc, { picture, pixelPath: picture.path, wantsColors: false }),
    keepsOff: () => false, wantsRender: () => false, isLaidOut: () => true, isIdle: () => true, settle: () => {}, whenFramed: async () => {}, setOriginalSize: vi.fn(),
    onUnreadable: () => said.push("unreadable"), onChanged: (via) => said.push(`changed ${via}`),
  };
  host = null;
  void pictures.hold(PHOTO);
  reads[PHOTO].read();
  await tick();
  host = effectHost(useSources, props);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const doc = () => edits.live.doc;
const inUse = () => sourceEntry(doc()).path;
const at = () => [edits.index, edits.steps.length];
const rowOf = (sid) => host.result.rows.find((row) => row.sid === sid);
// What became of a promise by now.
function outcome(promise) {
  const box = { is: "waiting" };
  promise.then((is) => { box.is = is; }, (error) => { box.is = error; });
  return box;
}
const repaint = (name, more = {}) => ({
  path: `/${name}.png`, assetId: name,
  make: (now, picture) => takeSource(now, { ...picture, via: "repaint", job: name }),
  ...more,
});
// Taken, with its picture there: a step on it. → its sid
async function taken(name, size) {
  const answer = outcome(host.result.take(repaint(name)));
  reads[`/${name}.png`].read(size);
  await tick();
  expect(answer.is).toBe("taken");
  return sourceIdOf(doc());
}

describe("what is said of a picture", () => {
  const stored = (state, changed = null) => ({ stored: { state, changed } });
  it.each([
    ["on its way, whatever was known of it", { isAsked: true, ...stored("missing") }, "preparing", true],
    ["held, though its file has gone since", { isHeld: true, isGone: true }, "ready", true],
    ["made since the edit was opened", {}, "ready", true],
    ["where the library has it", stored("present", false), "ready", true],
    ["another file than it was", stored("present", true), "changed", true],
    ["looked for, and not there", { isGone: true, ...stored("present", false) }, "missing", false],
    ["not there as the edit was opened", stored("missing"), "missing", false],
    ["on a drive that is not connected", stored("offline"), "offline", false],
    ["on a drive that does not answer", stored("unknown"), "offline", false],
    ["no photo of the library any more", stored("notInLibrary"), "notInLibrary", false],
  ])("%s", (_, given, state, canUse) => {
    expect(rowStateOf({ isAsked: false, isGone: false, isHeld: false, stored: null, ...given })).toEqual({ state, canUse });
  });

  it("is of each there is, its size of the file, once the edit has begun", async () => {
    expect(host.result.rows).toEqual([
      { sid: "s1", via: null, number: 1, inUse: true, path: PHOTO, assetId: "photo", job: null, at: null, size: S1, state: "ready", canUse: true },
    ]);
    const sid = await taken("a", { w: 1500, h: 1000 });
    expect(rowOf(sid)).toMatchObject({ via: "repaint", inUse: true, path: "/a.png", size: { w: 1500, h: 1000 }, state: "ready" });
    expect(edits.knownSources()).toEqual({
      s1: { ...S1, version: "v", rendition: "original" }, [sid]: { w: 1500, h: 1000, version: "v of /a.png", rendition: "original" },
    });
    host.render({ begun: false }); // another photo is opening: the document is still this one's
    expect(host.result.rows).toEqual([]);
  });

  it("has the size its file is said to have where its picture was made smaller", async () => {
    files.askRendition.mockResolvedValue({ renditionKey: "k", s1: { w: 30_000, h: 20_000 } });
    void host.result.take(repaint("big"));
    reads["/big.png"].read({ w: 2200, h: 1467 }, { downsampled: true });
    await tick();
    expect(rowOf(sourceIdOf(doc())).size).toEqual({ w: 30_000, h: 20_000 });
  });

  it("of a RAW whose file is away is ready where there is the app's picture of it", () => {
    const recipe = { sources: { s1: { state: "offline", changed: null } } };
    host.render({ recipe, original: { ...props.original, path: null } });
    expect(rowOf("s1")).toMatchObject({ state: "offline", canUse: false });
    host.render({ original: { ...props.original, path: null, isRaw: true, comparePath: "/preview.jpg" } });
    expect(rowOf("s1")).toMatchObject({ state: "ready", canUse: true });
  });
});

describe("the photo itself, where what is on the edit can't go on it", () => {
  // A RAW that takes no LUT.
  const keepsOff = (now) => !!lutOf(photoOf(now).adjustments);

  it("is not gone back to until that is taken off, and says so in place of its size", async () => {
    const a = await taken("a");
    host.render({ keepsOff });
    expect(rowOf("s1")).toMatchObject({ state: "ready", canUse: true });
    record(lut("k"));
    expect([rowOf("s1"), rowOf(a)]).toMatchObject([{ state: "lut", canUse: false }, { state: "ready", canUse: true }]);
    const steps = at();
    const used = outcome(host.result.use("s1"));
    await tick();
    expect([used.is, inUse(), at()]).toEqual([false, "/a.png", steps]);

    does(() => edits.undo());
    expect(rowOf("s1")).toMatchObject({ state: "ready", canUse: true });
    const again = outcome(host.result.use("s1"));
    await tick();
    expect([again.is, inUse()]).toEqual([true, PHOTO]);
  });

  it("is not gone back to where that came while it was on its way, be it no step yet", async () => {
    await taken("a");
    const prepared = {};
    const prepare = () => new Promise((resolve) => { prepared.is = () => resolve({ path: PHOTO, rendition: "raw-hd" }); });
    host.render({ keepsOff, original: { ...props.original, isRaw: true, prepare } });
    const used = outcome(host.result.use("s1"));
    await tick();
    does(() => edits.apply(having(lut("k"))));
    prepared.is();
    await tick();
    expect([used.is, inUse()]).toEqual([false, "/a.png"]);
  });

  it("is what it is where its file is away, and no matter while it is in use", async () => {
    host.render({ keepsOff: () => true });
    expect(rowOf("s1")).toMatchObject({ state: "ready", canUse: true, inUse: true });
    await taken("a");
    host.render({ recipe: { sources: { s1: { state: "offline", changed: null } } } });
    pictures.trim({ needed: ["/a.png"], known: [] });
    host.render();
    expect(rowOf("s1")).toMatchObject({ state: "offline", canUse: false });
  });
});

describe("one the user picks", () => {
  let a;
  let b;
  beforeEach(async () => {
    a = await taken("a");
    b = await taken("b");
    pictures.trim({ needed: ["/b.png"], known: [] }); // the others are let go of
    delete reads["/a.png"];
    expect([inUse(), at()]).toEqual(["/b.png", [2, 3]]);
  });
  const read = async (path = "/a.png", size = S1) => {
    reads[path].read(size);
    await tick();
  };

  it("is put in place in one step once it is read, and is being prepared until then", async () => {
    const used = outcome(host.result.use(a));
    await tick();
    expect([rowOf(a).state, rowOf(b).state, inUse(), at(), used.is]).toEqual(["preparing", "ready", "/b.png", [2, 3], "waiting"]);
    await read();
    expect([rowOf(a).state, rowOf(a).inUse, inUse(), at(), used.is]).toEqual(["ready", true, "/a.png", [3, 4], true]);
    expect(waited.at(-1)).toBe(false); // all of its look is made: it is on the stage in that very step
    expect(host.result.rows.map(({ sid }) => sid)).toEqual(["s1", b, a]); // where they were
    does(() => edits.undo());
    expect(inUse()).toBe("/b.png");
  });

  it("is put in place in the turn it is asked for where all of it is there", async () => {
    void pictures.hold("/a.png");
    await read();
    await host.result.use(a); // no time goes by
    expect(inUse()).toBe("/a.png");
  });

  it("pressed again is the same", async () => {
    const first = host.result.use(a);
    expect(host.result.use(a)).toBe(first);
    await tick();
    await read();
    expect([await first, at()]).toEqual([true, [3, 4]]);
  });

  it("is dropped by a later one, and the last press wins whichever is there first", async () => {
    const first = outcome(host.result.use(a));
    await tick();
    const second = outcome(host.result.use("s1"));
    await tick();
    expect([rowOf(a).state, rowOf("s1").state]).toEqual(["ready", "preparing"]);
    await read();
    expect([first.is, inUse()]).toEqual([false, "/b.png"]);
    await read(PHOTO);
    expect([second.is, inUse(), at()]).toEqual([true, PHOTO, [3, 4]]);
  });

  it("is dropped by a press of the one in use, which is no step", async () => {
    const first = outcome(host.result.use(a));
    await tick();
    expect(await host.result.use(b)).toBe(true);
    expect(rowOf(a).state).toBe("ready");
    await read();
    expect([first.is, inUse(), at()]).toEqual([false, "/b.png", [2, 3]]);
  });

  it.each([
    ["an undo", () => { host.result.drop(); does(() => edits.undo()); }, "/a.png", [1, 3]],
    ["a step of the user's", () => record(mirror()), "/b.png", [3, 4]],
    ["another photo", () => host.render({ stay: {} }), "/b.png", [2, 3]],
  ])("is dropped by %s", async (_, event, path, steps) => {
    const used = outcome(host.result.use("s1"));
    await tick();
    event();
    await read(PHOTO);
    expect([used.is, inUse(), at(), said]).toEqual([false, path, steps, []]);
  });

  it("that a step came before can be picked again at once", async () => {
    const first = outcome(host.result.use(a));
    await tick();
    record(mirror());
    expect(rowOf(a).state).toBe("ready");
    const second = outcome(host.result.use(a));
    expect(rowOf(a).state).toBe("preparing");
    await tick();
    await read();
    expect([first.is, second.is, inUse(), at(), isMirrored()]).toEqual([false, true, "/a.png", [4, 5], true]);
  });

  // What was going on as it was pressed, and a template asked for just before that waits for its
  // logo: steps of their own before it.
  it("is not dropped by what is settled before it", async () => {
    let logoIsThere;
    host.render({
      settle: () => record(mirror()),
      whenFramed: () => new Promise((resolve) => { logoIsThere = resolve; }),
    });
    const used = outcome(host.result.use(a));
    await tick();
    expect(at()).toEqual([3, 4]);
    record({ pad: PAD });
    logoIsThere();
    await tick();
    await read();
    expect([used.is, inUse(), at(), isMirrored()]).toEqual([true, "/a.png", [5, 6], true]);
  });

  it("does nothing to another photo that is open by the time that is there", async () => {
    let logoIsThere;
    const { prepare } = props.original;
    const settle = vi.fn();
    host.render({ settle, whenFramed: () => new Promise((resolve) => { logoIsThere = resolve; }) });
    const used = outcome(host.result.use("s1"));
    host.render({ stay: {} });
    settle.mockClear();
    logoIsThere();
    await tick();
    expect([used.is, settle.mock.calls.length, prepare.mock.calls.length]).toEqual([false, 0, 0]);
  });

  // A RAW's own render in the place of the camera's JPEG writes every step anew.
  it("goes on where another rendition of the photo takes the place of one", async () => {
    void host.result.use("s1");
    await tick();
    await read(PHOTO);
    expect(inUse()).toBe(PHOTO);
    delete reads["/a.png"];
    pictures.trim({ needed: [PHOTO], known: [] });
    const used = outcome(host.result.use(a));
    await tick();
    void pictures.hold("/render.png");
    await read("/render.png");
    const head = edits.steps[edits.index];
    edits.mapHistory({ mapGeometry: (geometry) => ({ ...geometry, crop: { ...geometry.crop, w: 0.9 } }) });
    expect(edits.steps[edits.index]).not.toBe(head);
    host.render({ original: { ...props.original, path: "/render.png" } });
    await read();
    expect([used.is, inUse()]).toEqual([true, "/a.png"]);
  });

  it("waits for the hand that is on the edit, a save, a dialog", async () => {
    let isIdle = false;
    host.render({ isIdle: () => isIdle });
    const used = outcome(host.result.use(a));
    await tick();
    await read();
    await tick();
    expect([used.is, inUse()]).toEqual(["waiting", "/b.png"]);
    isIdle = true;
    await tick();
    expect([used.is, inUse()]).toEqual([true, "/a.png"]);
  });

  it("that can't be read changes nothing, and is said once", async () => {
    const used = outcome(host.result.use(a));
    await tick();
    reads["/a.png"].fail(new Error("no picture"));
    await tick();
    expect([used.is, inUse(), at(), said]).toEqual([false, "/b.png", [2, 3], ["unreadable"]]);
    expect(rowOf(a)).toMatchObject({ state: "ready", canUse: true }); // it can be tried again
  });

  it("whose file is not there any more says so from then on", async () => {
    const used = outcome(host.result.use(a));
    await tick();
    reads["/a.png"].fail(Object.assign(new Error("HTTP 404"), { isGone: true }));
    await tick();
    expect([used.is, said, rowOf(a)]).toMatchObject([false, ["unreadable"], { state: "missing", canUse: false }]);
    pictures = createPhotoPictures({ describes: true, onLetGo: () => {} }); // an opening knows nothing of the one before
    host.render({ stay: {} });
    expect(rowOf(a).state).toBe("ready");
  });

  it("is made for what the edit has of the picture before it is there: its LUT, its depth, its colours", async () => {
    record({ ...lut("warm"), fill: PALETTE, pad: PAD });
    does(() => put(edits, [text()]));
    does(() => edits.command((now) => setOcclusion(now, "t", 0.5)));
    host.result.use(a);
    await tick();
    await read();
    expect(made).toEqual(["lut warm of /a.png", `depth of ${a}`, "colours of 3000, warm"]);
    expect(inUse()).toBe("/a.png");
  });

  it("that is another file by now has the shape it is of, and is said once", async () => {
    host.render({ recipe: { sources: { [a]: { path: "/moved/a.png", state: "present", changed: true } } } });
    expect(rowOf(a)).toMatchObject({ state: "changed", canUse: true, path: "/moved/a.png" });
    host.result.use(a);
    await tick();
    reads["/moved/a.png"].read({ w: 1000, h: 1000 });
    await tick();
    expect([sourceIdOf(doc()), sourceEntry(doc()).s1Aspect, said]).toEqual([a, 1, ["changed repaint"]]);
    await host.result.use(b);
    await host.result.use(a);
    expect([sourceIdOf(doc()), said]).toEqual([a, ["changed repaint"]]);
  });

  describe("the photo itself", () => {
    const isKnown = () => edits.knownSources().s1;

    it("is asked for as the edit needs it: a RAW under a LUT by its own render", async () => {
      const prepare = vi.fn(async () => ({ path: "/neutral.jpg", rendition: "raw-neutral", version: "raw 1" }));
      host.render({ wantsRender: () => true, original: { ...props.original, isRaw: true, prepare } });
      const used = outcome(host.result.use("s1"));
      await tick();
      expect(prepare).toHaveBeenCalledWith({ graded: true, isWanted: expect.any(Function) });
      await read("/neutral.jpg");
      expect([used.is, sourceIdOf(doc())]).toEqual([true, "s1"]);
      expect(props.setOriginalSize).not.toHaveBeenCalled(); // its steps are on the size it was
    });

    describe("never shown yet", () => {
      const setPhoto = (s1, more) => edits.setPhoto({ s1, source: { assetId: "photo", path: PHOTO }, ...more });
      beforeEach(() => {
        setPhoto(S1, { slices: { rect: null } }); // forgets what it knew
        host.render({ original: { ...props.original, path: null, version: null, rendition: null } });
        expect(isKnown()).toBe(undefined);
      });

      it("gives the history its size once nothing is in hand, before the step", async () => {
        let isIdle = false;
        host.render({ isIdle: () => isIdle, setOriginalSize: (size) => said.push(["size", size, sourceIdOf(doc())]) });
        host.result.use("s1");
        await tick();
        await read(PHOTO);
        expect(said).toEqual([]);
        isIdle = true;
        await tick();
        expect(said).toEqual([["size", S1, b]]);
        expect(sourceIdOf(doc())).toBe("s1");
      });

      // Its file was replaced since the edit was saved.
      it("of another shape than it was has all of its look made for the crop it comes to", async () => {
        record({ geometry: { aspect: "1:1", crop: { cx: 0.5, cy: 0.5, w: 2 / 3, h: 1 } }, fill: PALETTE });
        const crops = [];
        vi.spyOn(tools.plain, "prepare").mockImplementation(async (_, { crop }) => { crops.push(crop); });
        vi.spyOn(tools.plain, "isReady").mockImplementation((_, { crop }) => crops.some(({ h }) => h === crop.h));
        host.render({ setOriginalSize: (size) => setPhoto(size) });
        const used = outcome(host.result.use("s1"));
        await tick();
        await read(PHOTO, { w: 2000, h: 3000 });
        expect([used.is, inUse(), at(), crops]).toEqual([true, PHOTO, [4, 5], [geometryNow().crop]]);
        expect(geometryNow().crop).toMatchObject({ w: 2 / 3, h: 4 / 9 });
      });

      // Before anything is rendered with it, and whether it comes to be shown or not.
      it.each([
        ["its own file", { rendition: "original" }, { rendition: "original", version: `v of ${PHOTO}` }],
        ["the render of a RAW", { rendition: "raw-neutral", version: "raw 1" }, { rendition: "raw-neutral", version: "raw 1" }],
        ["a picture of a RAW nobody has the version of", { rendition: "raw-hd", version: null }, { rendition: "raw-hd", version: null }],
      ])("is known as the picture that was read: %s", async (_, picture, known) => {
        host.render({ isIdle: () => false, original: { ...host.props.original, prepare: async () => ({ path: PHOTO, ...picture }) } });
        host.result.use("s1");
        await tick();
        await read(PHOTO);
        host.result.drop();
        expect(isKnown()).toEqual({ ...S1, ...known });
      });
    });

    it("of which there is no picture is said", async () => {
      host.render({ original: { ...props.original, prepare: async () => null } });
      expect([await host.result.use("s1"), said, inUse()]).toEqual([false, ["unreadable"], "/b.png"]);
    });
  });

  describe("that only the library has", () => {
    it("is one more of the edit's, and is dropped as any other", async () => {
      const first = outcome(host.result.use(repaint("old")));
      await tick();
      const second = outcome(host.result.use(repaint("older")));
      await tick();
      await read("/old.png");
      await read("/older.png");
      expect([first.is, second.is, inUse(), at()]).toEqual([false, true, "/older.png", [3, 4]]);
      expect(host.result.rows.map(({ assetId }) => assetId)).toEqual(["photo", "older", "b", "a"]);
    });

    it("is as old as the library says, and one that came by itself is of when it came", async () => {
      const old = "2001-12-20T08:00:00.000Z";
      void host.result.use(repaint("old", { at: old }));
      await tick();
      await read("/old.png");
      vi.setSystemTime(new Date("2101-12-23T12:00:00.500Z"));
      void host.result.take(repaint("new"));
      vi.setSystemTime(new Date("2101-12-23T13:00:00.000Z")); // it had to wait
      reads["/new.png"].read();
      await tick();
      expect(host.result.rows.map(({ assetId, number, at: when }) => [assetId, number, when])).toEqual([
        ["photo", 1, null], ["new", 4, "2101-12-23T12:00:00.500Z"], ["b", 2, expect.any(String)], ["a", 1, expect.any(String)], ["old", 3, old],
      ]);
    });

    it("that can't be read is said once, and is known for one of those in this opening", async () => {
      expect(host.result.unreadable).toEqual([]);
      const failures = { old: new Error("no picture"), older: Object.assign(new Error("HTTP 404"), { isGone: true }) };
      for (const [name, error] of Object.entries(failures)) {
        const used = outcome(host.result.use(repaint(name)));
        await tick();
        reads[`/${name}.png`].fail(error);
        await tick();
        expect(used.is).toBe(false);
      }
      expect([host.result.unreadable, said, inUse(), at()]).toEqual([["old", "older"], ["unreadable", "unreadable"], "/b.png", [2, 3]]);
      host.render({ stay: {} });
      expect(host.result.unreadable).toEqual([]);
    });

    // The photo itself may have none either: one that is not in the library.
    it("is no other's where the library has no name for it", async () => {
      does(() => edits.setPhoto({ s1: S1, source: { assetId: null, path: PHOTO } }));
      const used = outcome(host.result.use(repaint("x", { assetId: null })));
      await tick();
      await read("/x.png");
      expect([used.is, inUse()]).toEqual([true, "/x.png"]);
    });

    it("is the edit's own where it has it already", async () => {
      expect(await host.result.use(repaint("b"))).toBe(true);
      const used = outcome(host.result.use(repaint("a")));
      expect(rowOf(a).state).toBe("preparing");
      await tick();
      await read();
      expect([used.is, sourceIdOf(doc()), host.result.rows.length]).toEqual([true, a, 3]);
    });
  });
});

describe("one that comes by itself", () => {
  it("is put in place in one step, and nothing is seen of it before", async () => {
    const answer = outcome(host.result.take(repaint("a")));
    await tick();
    expect([inUse(), at(), rowOf("s2"), answer.is]).toEqual([PHOTO, [0, 1], undefined, "waiting"]);
    reads["/a.png"].read({ w: 1000, h: 1000 });
    await tick();
    expect([inUse(), at(), answer.is]).toEqual(["/a.png", [1, 2], "taken"]);
    expect(waited).toEqual([false]);
    expect(sourceEntry(doc())).toMatchObject({ assetId: "a", path: "/a.png", s1Aspect: 1 });
    expect(sourceRowsOf(doc())[1]).toMatchObject({ via: "repaint", job: "a" });
  });

  it("comes after an undo, on what that left", async () => {
    record(mirror());
    void host.result.take(repaint("a"));
    await tick();
    host.result.drop();
    does(() => edits.undo());
    reads["/a.png"].read();
    await tick();
    expect([inUse(), isMirrored(), at()]).toEqual(["/a.png", false, [1, 2]]);
  });

  it("has what was done to the edit while it was read", async () => {
    void host.result.take(repaint("a"));
    record(mirror());
    reads["/a.png"].read();
    await tick();
    expect([inUse(), isMirrored(), at()]).toEqual(["/a.png", true, [2, 3]]);
  });

  it("waits for a drag, a slider, a text that is typed, and has what they came to", async () => {
    let isIdle = false;
    host.render({ isIdle: () => isIdle });
    const answer = outcome(host.result.take(repaint("a")));
    reads["/a.png"].read();
    await tick();
    does(() => edits.apply(having(mirror()))); // on its way
    await tick();
    expect([answer.is, inUse()]).toEqual(["waiting", PHOTO]);
    does(() => edits.commitCurrent());
    isIdle = true;
    await tick();
    expect([answer.is, inUse(), at(), isMirrored()]).toEqual(["taken", "/a.png", [2, 3], true]);
  });

  // Each made for the picture that comes, though it was chosen on the one there is.
  it.each([
    ["a LUT", () => record(lut("warm")), ["lut warm of /a.png"]],
    ["a background of the photo's colours", () => record({ fill: PALETTE }), ["colours of 1000, undefined"]],
    ["the depth, for a text behind the subject", () => {
      does(() => put(edits, [text()]));
      does(() => edits.command((now) => setOcclusion(now, "t", 0.5)));
    }, ["depth of s2"]],
  ])("comes with %s that was chosen while it waited", async (_, choose, wanted) => {
    let isIdle = false;
    host.render({ isIdle: () => isIdle });
    void host.result.take(repaint("a"));
    reads["/a.png"].read({ w: 1000, h: 1000 });
    await tick();
    choose();
    expect(made).toEqual([]);
    isIdle = true;
    await tick();
    expect([made, inUse()]).toEqual([wanted, "/a.png"]);
  });

  it("looks again at the edit after what it needed was made", async () => {
    record(lut("warm"));
    const { prepare } = tools.lutTool;
    vi.spyOn(tools.lutTool, "prepare").mockImplementation(async (preview, chosen) => {
      await prepare(preview, chosen);
      if (chosen.id === "warm") record(lut("cold")); // meanwhile
    });
    void host.result.take(repaint("a"));
    reads["/a.png"].read();
    await tick();
    expect([made, inUse(), lutOf(photoOf(doc()).adjustments).id]).toEqual([["lut warm of /a.png", "lut cold of /a.png"], "/a.png", "cold"]);
  });

  it("waits until the artboard can be laid out with it", async () => {
    const isLaidOut = vi.fn((sid) => sid === "s1");
    host.render({ isLaidOut });
    void host.result.take(repaint("a"));
    reads["/a.png"].read();
    await tick();
    expect([inUse(), edits.knownSources().s2]).toMatchObject([PHOTO, S1]);
    isLaidOut.mockReturnValue(true);
    await tick();
    expect(inUse()).toBe("/a.png");
  });

  it("comes after the one before it, whichever is there first", async () => {
    const answers = ["a", "b"].map((name) => outcome(host.result.take(repaint(name))));
    reads["/b.png"].read();
    await tick();
    expect(inUse()).toBe(PHOTO);
    reads["/a.png"].read();
    await tick();
    expect([answers.map(({ is }) => is), inUse(), at()]).toEqual([["taken", "taken"], "/b.png", [2, 3]]);
    does(() => edits.undo());
    expect(inUse()).toBe("/a.png");
  });

  it("comes after a pick on its way, and does not drop it", async () => {
    const a = await taken("a");
    pictures.trim({ needed: ["/a.png"], known: [] });
    delete reads[PHOTO];
    const answer = outcome(host.result.take(repaint("b")));
    const used = outcome(host.result.use("s1"));
    reads["/b.png"].read();
    await tick();
    await tick();
    expect([sourceIdOf(doc()), answer.is, used.is]).toEqual([a, "waiting", "waiting"]);
    reads[PHOTO].read();
    await tick();
    await tick();
    expect([used.is, answer.is, inUse(), at()]).toEqual([true, "taken", "/b.png", [3, 4]]);
    does(() => edits.undo());
    expect(inUse()).toBe(PHOTO);
  });

  it("comes to nothing once the photo is closed, and its picture is let go of", async () => {
    const answer = outcome(host.result.take(repaint("a")));
    host.render({ stay: {} });
    reads["/a.png"].read();
    await tick();
    expect([answer.is, at(), said]).toEqual(["left", [0, 1], []]);
    pictures.trim({ needed: [], known: [] });
    expect(pictures.heldOf("/a.png")).toBe(null);
  });

  it("holds its picture for as long as it waits", async () => {
    host.render({ isIdle: () => false });
    void host.result.take(repaint("a"));
    reads["/a.png"].read();
    await tick();
    pictures.trim({ needed: [PHOTO], known: [] });
    expect(pictures.heldOf("/a.png")).toBeTruthy();
  });

  it("that can't be read changes nothing, and is said once", async () => {
    const answers = ["a", "b"].map((name) => outcome(host.result.take(repaint(name))));
    reads["/a.png"].fail(new Error("no picture"));
    reads["/b.png"].read();
    await tick();
    expect([answers[0].is, said]).toEqual(["unreadable", ["unreadable"]]);
    expect([answers[1].is, inUse(), at()]).toEqual(["taken", "/b.png", [1, 2]]); // the next one comes all the same
  });

  // The edit was made into a new file while the repaint was, say.
  it("changes nothing where it is not to be used by then: what was done last is undone, and what was undone is there to redo", async () => {
    record(mirror());
    record(mirror(false));
    does(() => edits.undo());
    const { steps } = edits;
    let isStill = true;
    const { make, ...a } = repaint("a");
    const answer = outcome(host.result.take({ ...a, make: (now, picture) => (isStill ? make(now, picture) : now) }));
    isStill = false;
    reads["/a.png"].read();
    await tick();
    expect(answer.is).toBe("offered");
    expect([edits.steps, at(), doc()]).toEqual([steps, [1, 3], steps[1].doc]);
    expect([host.result.rows.map(({ assetId }) => assetId), made]).toEqual([["photo"], []]);
    does(() => edits.redo());
    expect([isMirrored(), at()]).toEqual([false, [2, 3]]);
    does(() => edits.undo());
    does(() => edits.undo());
    expect([isMirrored(), at()]).toEqual([false, [0, 3]]);

    // It can be picked all the same, and is one more of the edit's then.
    expect(await host.result.use(repaint("a"))).toBe(true);
    expect([inUse(), at()]).toEqual(["/a.png", [1, 2]]);
  });

  it("that is not to be used by itself is taken where the user picked it meanwhile", async () => {
    let isIdle = false;
    host.render({ isIdle: () => isIdle });
    const used = outcome(host.result.use(repaint("a")));
    const answer = outcome(host.result.take({ ...repaint("a"), make: (now) => now }));
    reads["/a.png"].read();
    isIdle = true;
    await tick();
    await tick();
    expect([used.is, answer.is, inUse(), at()]).toEqual([true, "taken", "/a.png", [1, 2]]);
  });

  it("is the edit's own where it has it already: there is one row of each", async () => {
    const a = await taken("a");
    await host.result.use("s1");
    const answer = outcome(host.result.take(repaint("a")));
    await tick();
    expect([answer.is, sourceIdOf(doc()), host.result.rows.length]).toEqual(["taken", a, 2]);
  });

  it("waits until the edit has begun", async () => {
    host.render({ begun: false });
    const answer = outcome(host.result.take(repaint("a")));
    reads["/a.png"].read();
    await tick();
    expect(answer.is).toBe("waiting");
    host.render({ begun: true });
    await tick();
    expect(answer.is).toBe("taken");
  });

  it("does not reject, whatever its command does", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const answer = outcome(host.result.take(repaint("a", { make: () => { throw new Error("not so"); } })));
    reads["/a.png"].read();
    await tick();
    expect([answer.is, inUse(), console.error.mock.calls.length]).toEqual(["unreadable", PHOTO, 1]);
  });
});
