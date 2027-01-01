import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/effectHost")).hooks }));

import { effectHost } from "../../../testing/effectHost";
import { useKeptEdits } from "./useKeptEdits";

const rowOf = (name) => ({ asset_id: name, image_path: `/p/${name}.jpg` });
const SIZES = { first: { w: 3, h: 2 }, last: { w: 3, h: 2 } };

// The history there is (useEditDocument's session): `steps` of it, whether a file has it, which
// pictures of the photo it knows, and the files they are in.
const historyOf = (name, { steps = 2, isUnsaved = true, rendition = "original", files = [] } = {}) => ({
  live: { doc: `${name}'s` }, steps: Array(steps).fill({}), isUnsaved, knownSources: () => ({ s1: { rendition } }), sourceFiles: () => files,
});

let now; // the history that is open, or null before it begins
let original;
let carriedCrop;
let depth;
let takeOut;
beforeEach(() => {
  now = null;
  original = { forget: vi.fn() };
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
    partsRef: { current: { originPath: owner && `/p/${owner}.jpg`, outputPath: owner && `/p/${owner}.jpg`, original, carriedCrop, depth } },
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
    const a = historyOf("a", { rendition: "raw-neutral" });
    open(host, "a", a);
    depth.cleared = true;
    host.render();
    expect([host.result.kept, host.result.keeps("a")]).toEqual([null, false]);
    open(host, "b");
    depth.cleared = false;
    host.render();
    expect([now, host.result.kept, host.result.keeps("a")]).toEqual([null, null, true]);
    open(host, "a");
    expect(host.result.kept).toMatchObject({ doc: "a's", rendition: "raw-neutral" });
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

  it("tells which are in no file, the one that is open at the end", () => {
    const host = mount(strict);
    const a = historyOf("a");
    open(host, "a", a);
    expect(unsaved(host)).toEqual([["a", "/p/a.jpg", true]]);
    open(host, "b", historyOf("b", { isUnsaved: false }));
    expect(unsaved(host)).toEqual([["a", "/p/a.jpg", false]]);
    open(host, "c", historyOf("c"));
    expect(unsaved(host)).toEqual([["a", "/p/a.jpg", false], ["c", "/p/c.jpg", true]]);
    a.isUnsaved = false; // its save came to its end meanwhile
    expect(unsaved(host)).toEqual([["c", "/p/c.jpg", true]]);
  });

  it("tells the files the other edits are of", () => {
    const host = mount(strict);
    open(host, "a", historyOf("a", { files: ["/p/repaint.png"] }));
    expect(host.result.usedElsewhere()).toEqual([]);
    open(host, "b", historyOf("b"));
    expect([...new Set(host.result.usedElsewhere())]).toEqual(["/p/a.jpg", "/p/repaint.png"]);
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
