import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ has: () => true, fileVersion: vi.fn() }));
vi.mock("../../../api", () => ({ default: api }));
vi.mock("../doc/photoSources", () => ({ ORIGINAL: "s1", sourceIdOf: ({ sid }) => sid }));
vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/effectHost")).hooks }));

import { effectHost } from "../../../testing/effectHost";
import { useKeptEdits } from "./useKeptEdits";

const rowOf = (name) => ({ asset_id: name, image_path: `/p/${name}.jpg` });
const SIZES = { first: { w: 3, h: 2 }, last: { w: 3, h: 2 } };

// The history there is (useEditDocument's session): `steps` of it, whether a file has it, which
// picture of the photo it is on, the files of those made of it, and where its last copy is.
const historyOf = (name, { steps = 2, isUnsaved = true, sid = "s1", from = sid, redo = null, files = [], copyPaths = [] } = {}) => ({
  live: { doc: { name, sid } },
  steps: [...Array.from({ length: steps }, (_, i) => (i ? sid : from)), ...(redo ? [redo] : [])]
    .map((of) => ({ doc: { sid: of, sources: { s2: { path: `/p/repaint of ${name}.png` } } } })),
  isUnsaved, name, copyPaths, forgetCopy: vi.fn(),
  knownSources: () => ({ s1: { version: "v1" }, s2: { version: "v2" } }), sourceFiles: () => files,
});

let now; // the history that is open, or null before it begins
let original;
let carriedCrop;
let depth;
let isNeutral;
let takeOut;
beforeEach(() => {
  now = null;
  original = { forget: vi.fn(), copyNow: vi.fn(() => null) };
  isNeutral = false;
  api.fileVersion.mockReset().mockImplementation(async (path) => (path.includes("repaint") ? "v2" : "v1"));
  carriedCrop = { end: vi.fn(() => SIZES), resume: vi.fn() };
  depth = { cleared: false, clear: vi.fn() };
  takeOut = vi.fn((was) => { now = was; });
});

function mount(strict = false) {
  return effectHost(({ owner }) => useKeptEdits({
    owner, output: owner && rowOf(owner), takeOut,
    isUnsaved: () => now?.isUnsaved ?? false,
    putAway() {
      const was = now;
      now = null;
      return was;
    },
    partsRef: { current: {
      originPath: owner && `/p/${owner}.jpg`, outputPath: owner && `/p/${owner}.jpg`, sourcePath: `/p/repaint of ${owner}.png`,
      versionPaths: [`/library/${owner}.png`], isNeutral, original, carriedCrop, depth,
    } },
  }), { owner: null }, { strict });
}
const open = (host, owner, history) => {
  host.render({ owner });
  now = history ?? now;
  host.render();
};
const unsaved = (host) => host.result.unsaved().map(({ owner, output, isOpen }) => [owner, output.image_path, isOpen]);

describe.each([["", false], [" in StrictMode", true]])("useKeptEdits%s", (_, strict) => {
  it("has an edit that was left as it was, and gives it back with all that belongs to it", () => {
    const host = mount(strict);
    const a = historyOf("a");
    isNeutral = true; // the LUTs' render is still being made
    open(host, "a", a);
    depth.cleared = true;
    host.render();
    expect([host.result.kept, host.result.keeps("a")]).toEqual([null, false]);
    open(host, "b");
    depth.cleared = false;
    isNeutral = false;
    host.render();
    expect([now, host.result.kept, host.result.keeps("a")]).toEqual([null, null, true]);
    open(host, "a");
    expect(host.result.kept).toMatchObject({ doc: a.live.doc, isNeutral: true });
    host.result.resume("preview");
    expect(takeOut).toHaveBeenCalledWith(a);
    expect(carriedCrop.resume).toHaveBeenCalledWith(SIZES, "preview");
    expect(depth.clear).toHaveBeenCalledTimes(1);
    expect(original.forget).not.toHaveBeenCalledWith("a");
  });

  it("keeps what was left before it was back, when it is left again", () => {
    const host = mount(strict);
    const a = historyOf("a");
    open(host, "a", a);
    open(host, "b");
    open(host, "a"); // its picture is still being read
    open(host, "b");
    open(host, "a");
    host.result.resume(null);
    expect(takeOut).toHaveBeenCalledWith(a);
  });

  it("does not keep a photo that was only looked at, nor what is held of it", () => {
    const host = mount(strict);
    open(host, "a", historyOf("a", { steps: 1, isUnsaved: false }));
    open(host, "b", historyOf("b", { steps: 1, isUnsaved: true })); // on its way to a step
    expect([host.result.keeps("a"), original.forget.mock.calls.at(-1)]).toEqual([false, ["a"]]);
    open(host, "c");
    expect(host.result.keeps("b")).toBe(true);
  });

  it("keeps a depth that was cleared, which is no step", () => {
    const host = mount(strict);
    open(host, "a", historyOf("a", { steps: 1, isUnsaved: false }));
    depth.cleared = true;
    host.render();
    open(host, "b");
    expect(host.result.keeps("a")).toBe(true);
  });

  it("does not go on where the file it is drawn from is another by now, or is gone", async () => {
    const host = mount(strict);
    open(host, "a", historyOf("a"));
    open(host, "b", historyOf("b", { sid: "s2" }));
    original.copyNow.mockReturnValue({ id: "1" });
    open(host, "c", historyOf("c")); // written over here: it is drawn from the copy
    host.render();
    open(host, "d");
    const whyNot = () => Promise.all(["a", "b", "c", "never opened"].map((name) => host.result.whyNot(name, `/moved/${name}.jpg`)));
    expect(await whyNot()).toEqual([null, null, null, null]);
    expect(api.fileVersion.mock.calls).toEqual([["/moved/a.jpg"], ["/p/repaint of b.png"]]);
    api.fileVersion.mockResolvedValue("v3");
    expect(await whyNot()).toEqual(["changed", "changed", null, null]);
    api.fileVersion.mockResolvedValue(null);
    expect(await whyNot()).toEqual(["missing", "missing", null, null]);
    api.fileVersion.mockRejectedValue(new Error("busy"));
    expect(await whyNot()).toEqual([null, null, null, null]);
  });

  it("does not go on on a picture made of a photo that is another by now, where an undo goes back to that", async () => {
    const host = mount(strict);
    open(host, "a", historyOf("a", { sid: "s2", from: "s1" }));
    open(host, "b", historyOf("b", { sid: "s2" })); // none of it was made on the photo itself
    open(host, "c");
    const whyNot = () => Promise.all(["a", "b"].map((name) => host.result.whyNot(name, `/p/${name}.jpg`)));
    expect(await whyNot()).toEqual([null, null]);
    api.fileVersion.mockImplementation(async (path) => (path.includes("repaint") ? "v2" : "v3"));
    expect(await whyNot()).toEqual(["changed", null]);
    api.fileVersion.mockImplementation(async (path) => (path.includes("repaint") ? "v2" : null)); // its drive is away
    expect(await whyNot()).toEqual([null, null]);
  });

  it("nor on the photo itself where a redo goes to a picture of it that is another by now", async () => {
    const host = mount(strict);
    open(host, "a", historyOf("a", { redo: "s2" }));
    open(host, "b");
    const whyNot = () => host.result.whyNot("a", "/p/a.jpg");
    expect(await whyNot()).toBe(null);
    api.fileVersion.mockImplementation(async (path) => (path.includes("repaint") ? "v3" : "v1"));
    expect(await whyNot()).toBe("changed");
    api.fileVersion.mockImplementation(async (path) => (path.includes("repaint") ? null : "v1")); // said once it is redone
    expect(await whyNot()).toBe(null);
  });

  it("tells which are in no file, the one that is open at the end", () => {
    const host = mount(strict);
    const a = historyOf("a");
    open(host, "a", a);
    expect(unsaved(host)).toEqual([["a", "/p/a.jpg", true]]);
    open(host, "b", historyOf("b", { isUnsaved: false }));
    expect(unsaved(host)).toEqual([["a", "/p/a.jpg", false]]);
    open(host, "c", historyOf("c"));
    expect(unsaved(host)).toEqual([["a", "/p/a.jpg", false], ["c", "/p/c.jpg", true]]);
    open(host, "a"); // and its picture is still being read
    now = null;
    expect(unsaved(host)).toEqual([["c", "/p/c.jpg", false], ["a", "/p/a.jpg", true]]);
    open(host, "c");
    a.isUnsaved = false; // its save came to its end meanwhile
    expect(unsaved(host)).toEqual([["c", "/p/c.jpg", true]]);
  });

  it("tells the files the other edits are of", () => {
    const host = mount(strict);
    open(host, "a", historyOf("a", { files: ["/p/repaint.png"] }));
    expect(host.result.usedElsewhere()).toEqual([]);
    open(host, "b", historyOf("b"));
    expect([...new Set(host.result.usedElsewhere())]).toEqual(["/p/a.jpg", "/library/a.png", "/p/repaint.png"]);
  });

  it("tells where the last copy of each other is, or its panels, to be forgotten when it is written over", () => {
    const host = mount(strict);
    const a = historyOf("a", { copyPaths: ["/out/1.jpg", "/out/2.jpg"] });
    open(host, "a", a);
    expect(host.result.copiesElsewhere()).toEqual([]);
    open(host, "b", historyOf("b"));
    open(host, "c");
    const copies = host.result.copiesElsewhere();
    expect(copies.map(({ path }) => path)).toEqual(["/out/1.jpg", "/out/2.jpg"]);
    copies[0].forget();
    expect(a.forgetCopy).toHaveBeenCalledTimes(1);
  });

  it("has none once the editor was closed", () => {
    const host = mount(strict);
    open(host, "a", historyOf("a"));
    open(host, "b", historyOf("b"));
    host.render({ owner: null });
    expect(host.result.unsaved()).toEqual([]);
    open(host, "a");
    expect([host.result.kept, host.result.keeps("a"), host.result.keeps("b"), host.result.usedElsewhere()]).toEqual([null, false, false, []]);
  });
});
