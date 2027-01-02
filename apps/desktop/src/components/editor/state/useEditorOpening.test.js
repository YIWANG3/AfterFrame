import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ capabilities: null, has: vi.fn(), getEditRecipe: vi.fn(), getAssetDetailById: vi.fn() }));
vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/effectHost")).hooks }));
vi.mock("../../../api", () => ({ default: api }));
// The editor's answers (useLeaving.js): which openings' edits are kept, and when another may come.
const edits = vi.hoisted(() => ({ kept: new Set(), why: null, asked: [], settled: null }));
vi.mock("../openEdits", () => ({
  isEditKept: (name) => edits.kept.has(name), editsSettled: async () => edits.settled,
  whyNotKept: async (...of) => { edits.asked.push(of); return typeof edits.why === "function" ? edits.why(...of) : edits.why; },
}));

import fixture from "../../../../shared/fixtures/edit-document.json";
import { findNode } from "../../../../shared/editDocument.mjs";
import { createRecipe } from "../../../../shared/editRecipe.mjs";
import { effectHost } from "../../../testing/effectHost";
import { overwriting } from "../../../utils/replacedFiles";
import { takeSource } from "../doc/photoSources";
import { useEditorOpening } from "./useEditorOpening";

const FINGERPRINT = { size: 8123456, mtimeMs: 1766361600000, quick: "b".repeat(40) };
const doc = structuredClone(fixture.framed);
doc.sources.s1.fingerprint = FINGERPRINT;
findNode(doc, "k1").node.source = { kind: "asset", sha1: "a".repeat(40), ext: "png" };
const RECIPE = createRecipe({
  doc, file: { format: "jpeg", quality: 95, width: 3000, height: 4500, fingerprint: FINGERPRINT, slice: null }, render: { route: "canvas", app: "0.5.32" },
});
const SOURCE = { assetId: "s", assetType: "image", path: "/photos/s.jpg", state: "present", version: "v", changed: false };
const OUTPUT = { path: "/photos/post.jpg", version: "v", changed: false };
const ANSWER = { assetId: "post", recipe: RECIPE, doc: RECIPE.doc, readOnly: null, output: OUTPUT, source: SOURCE, missing: [], lut: null };

const POST = { asset_id: "post", asset_type: "image", image_path: "/photos/post.jpg" };
const S = { asset_id: "s", asset_type: "image", image_path: "/photos/s.jpg" };
const PLAIN = { asset_id: "plain", asset_type: "image", image_path: "/photos/plain.jpg" };

let host;
let told;
const open = (item, more = {}) => host.result.open({
  find: () => item, onOpen: () => told.push("open"), onMissing: () => told.push("missing"), onChanged: () => told.push("changed"), onSay: (says) => told.push(...says.map(({ key }) => key)), ...more,
});
const asked = () => [api.getEditRecipe.mock.calls.length, api.getAssetDetailById.mock.calls.length];
beforeEach(() => {
  api.has.mockReset().mockReturnValue(true);
  api.getEditRecipe.mockReset().mockResolvedValue(ANSWER);
  api.getAssetDetailById.mockReset().mockResolvedValue(S);
  told = [];
  Object.assign(edits, { kept: new Set(), why: null, asked: [], settled: null });
  host = effectHost(useEditorOpening);
});

it("tells whether it opens another edit than the one that is open, which goes on", async () => {
  const isAnother = async (item, from) => {
    let told;
    await open(item, { from, onOpen: (is) => { told = is; } });
    return told;
  };
  expect(await isAnother(POST)).toBe(true);
  expect(await isAnother({ ...POST })).toBe(false);
  expect(await isAnother(POST, "file")).toBe(true); // the file itself
  expect(await isAnother(PLAIN, "file")).toBe(true);
  host.result.setItem(null);
  expect(await isAnother(PLAIN, "file")).toBe(true);
});

it("goes on with the edit there is of a file, where nothing says how it is to be opened", async () => {
  const again = async () => {
    let told;
    return [await open({ ...POST }, { onOpen: (is) => { told = is; } }), told];
  };
  await open(POST, { from: "file" });
  expect(await again()).toEqual([{ opened: true, editing: "file", reason: null, via: null }, false]);
  expect(host.result.editing).toMatchObject({ source: undefined, recipe: undefined });
  // Nor is it given up for the file where its original was written over meanwhile.
  await open(POST, { from: "original" });
  api.getEditRecipe.mockResolvedValue({ ...ANSWER, source: { ...SOURCE, changed: true } });
  expect(await again()).toEqual([{ opened: true, editing: "original", reason: null, via: null }, false]);
  expect(host.result.editing).toMatchObject({ source: S, recipe: ANSWER });
});

describe("a photo with no recipe", () => {
  const AS_FILE = { opened: true, editing: "file", reason: null, via: null };

  // In the click's own turn, and without a command of the sidecar's.
  it.each([
    ["the Inspector shows the detail of", PLAIN, { shownDetail: { ...PLAIN, edit_source: null } }],
    ["is a detail itself", { ...PLAIN, edit_source: null }, {}],
    ["is no photo of the library", { image_path: "/photos/plain.jpg" }, {}],
  ])("that %s opens at once, with nothing asked", async (_, item, more) => {
    const opening = open(item, more);
    expect(host.result.editing).toEqual({ item, source: undefined, recipe: undefined });
    expect(await opening).toEqual(AS_FILE);
    expect([asked(), told]).toEqual([[0, 0], ["open"]]);
  });

  it("is asked about where nothing says so: the detail there is may be another's", async () => {
    api.getEditRecipe.mockResolvedValue(null);
    expect(await open(PLAIN, { shownDetail: { ...POST, edit_source: null } })).toEqual(AS_FILE);
    expect(host.result.editing).toMatchObject({ item: PLAIN, source: undefined, recipe: undefined });
    expect([asked(), told]).toEqual([[1, 0], ["open"]]);
  });

  // It may be any photo: nothing is said of an edit that it is not known to have.
  it("is what a photo is taken for where nothing says so and no answer comes", async () => {
    api.getEditRecipe.mockRejectedValueOnce(new Error("busy"));
    expect(await open(PLAIN)).toEqual(AS_FILE);
    expect(host.result.editing).toMatchObject({ item: PLAIN, source: undefined, recipe: undefined });
    expect(told).toEqual(["open"]);
  });

  it("is what every photo is where the library has no recipes: the web", async () => {
    api.has.mockImplementation((name) => name !== "getEditRecipe");
    expect(await open(POST)).toEqual(AS_FILE);
    expect(asked()).toEqual([0, 0]);
  });
});

describe("a file with a recipe", () => {
  it("opens as its original with what it was saved with, known before it opens", async () => {
    const opening = open(POST, { shownDetail: { ...POST, edit_source: { recipe: true } } });
    expect(host.result.editing).toBe(null);
    expect(await opening).toEqual({ opened: true, editing: "original", reason: null, via: null });
    expect(host.result.editing).toEqual({ item: POST, source: S, recipe: ANSWER });
    expect([api.getEditRecipe.mock.calls, api.getAssetDetailById.mock.calls, told]).toEqual([[["post"]], [["s"]], ["open"]]);
  });

  it("is looked up once it is not being overwritten any more", async () => {
    let written;
    overwriting(POST.image_path, new Promise((resolve) => { written = resolve; }));
    const opening = open(POST);
    await new Promise((resolve) => { setTimeout(resolve, 5); });
    expect(asked()).toEqual([0, 0]);
    written();
    expect(await opening).toEqual({ opened: true, editing: "original", reason: null, via: null });
    expect(asked()).toEqual([1, 1]);
  });

  it("opens as the file it is where that is asked for, with nothing asked", async () => {
    expect(await open(POST, { from: "file" })).toEqual({ opened: true, editing: "file", reason: null, via: null });
    expect([asked(), told]).toEqual([[0, 0], ["open"]]);
  });

  it("says why it opens as the file, to its caller and to the user", async () => {
    const as = (reason, via = null) => ({ opened: true, editing: "file", reason, via });
    api.getEditRecipe.mockResolvedValueOnce({ ...ANSWER, source: { ...SOURCE, state: "missing", version: null, changed: null } });
    expect(await open(POST, { from: "original" })).toEqual(as("missing"));
    api.getEditRecipe.mockRejectedValueOnce(new Error("busy"));
    expect(await open(POST, { shownDetail: { ...POST, edit_source: { recipe: true } } })).toEqual(as("unreadable"));
    api.getAssetDetailById.mockRejectedValueOnce(new Error("busy"));
    expect(await open(POST)).toEqual(as("unreadable"));
    api.getAssetDetailById.mockResolvedValueOnce(null); // taken out of the library since
    expect(await open(POST)).toEqual(as("notInLibrary"));
    expect(host.result.editing).toEqual({ item: POST, source: undefined, recipe: undefined });
    expect(told.filter((word) => word !== "open")).toEqual(["missing", "unreadable", "unreadable", "notInLibrary"].map((word) => `overlay.openedFile.${word}`));
  });

  // An edit on a repaint does without its original, and not without the repaint.
  it("says which of the photo's pictures that is about", async () => {
    const onRepaint = takeSource(RECIPE.doc, {
      sid: "s2", source: { assetId: "r", path: "/photos/r.jpg", s1Aspect: 1.5 }, via: "repaint", at: "2026-12-23T00:00:00.000Z", job: "j",
    });
    const answered = (state) => ({
      ...ANSWER, doc: onRepaint, recipe: { ...RECIPE, doc: onRepaint }, source: { ...SOURCE, state: "missing", version: null, changed: null },
      sources: { s1: { ...SOURCE, state: "missing" }, s2: { ...SOURCE, assetId: "r", path: "/photos/r.jpg", state } },
    });
    api.getEditRecipe.mockResolvedValueOnce(answered("missing"));
    expect(await open(POST, { from: "original" })).toEqual({ opened: true, editing: "file", reason: "missing", via: "repaint" });
    api.getEditRecipe.mockResolvedValueOnce(answered("present"));
    api.getAssetDetailById.mockResolvedValueOnce({ ...S, exists_on_disk: false });
    expect(await open(POST, { from: "original" })).toEqual({ opened: true, editing: "original", reason: null, via: null });
  });

  it("changed by itself since opens as the file, which only its caller is told, or as its original where that is asked for", async () => {
    api.getEditRecipe.mockResolvedValue({ ...ANSWER, output: { ...OUTPUT, changed: true } });
    expect(await open(POST)).toEqual({ opened: true, editing: "file", reason: "outputChanged", via: null });
    expect(told).toEqual(["open"]);
    expect(await open(POST, { from: "original" })).toEqual({ opened: true, editing: "original", reason: null, via: null });
    expect(told).toEqual(["open", "open"]); // what there is to say then is the editor's
  });
});

describe("what does not open", () => {
  const not = (reason) => ({ opened: false, editing: null, reason, via: null });

  it("is no photo, or one whose file is gone", async () => {
    expect(await open(undefined)).toEqual(not("notFound"));
    expect(await open(Promise.resolve(null))).toEqual(not("notFound"));
    for (const asset_type of ["video", "audio"]) expect(await open({ ...POST, asset_type })).toEqual(not("notAPhoto"));
    expect(told).toEqual([]);
    expect(await open({ ...POST, exists_on_disk: false })).toEqual(not("fileMissing"));
    expect(asked()).toEqual([0, 0]);
    api.getEditRecipe.mockResolvedValueOnce({ ...ANSWER, output: { ...OUTPUT, version: null, changed: null } });
    expect(await open(POST)).toEqual(not("fileMissing"));
    expect([host.result.editing, told]).toEqual([null, ["missing", "missing"]]);
  });

  // Another photo was picked, the lightbox closed or Settings opened by then (App.jsx).
  it("is one that was still being looked up when the user went elsewhere", async () => {
    for (const at of ["find", "recipe", "source"]) {
      let isHere = true;
      const leave = (answer) => async () => {
        isHere = false;
        return answer;
      };
      if (at === "recipe") api.getEditRecipe.mockImplementationOnce(leave(ANSWER));
      if (at === "source") api.getAssetDetailById.mockImplementationOnce(leave(S));
      const find = at === "find" ? leave(POST) : () => POST;
      expect(await open(POST, { find, isWanted: () => isHere })).toEqual(not("superseded"));
    }
    expect([host.result.editing, told]).toEqual([null, []]);
    expect(await open(POST, { isWanted: () => true })).toMatchObject({ opened: true, editing: "original" });
  });

  it("is one that was still being looked up when it was dropped, which leaves what is open", async () => {
    await open(POST, { from: "file" });
    api.getEditRecipe.mockImplementationOnce(async () => {
      host.result.drop();
      return ANSWER;
    });
    expect(await open(POST)).toEqual(not("superseded"));
    expect(host.result.editing).toMatchObject({ item: POST, source: undefined });
  });

  it("is one that was still being looked up when another was opened, or the editor closed", async () => {
    let answer;
    const slowly = () => api.getEditRecipe.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    slowly();
    const first = open(POST);
    await open(PLAIN, { shownDetail: { ...PLAIN, edit_source: null } });
    answer(ANSWER);
    expect(await first).toEqual(not("superseded"));
    expect(host.result.editing.item).toBe(PLAIN);
    slowly();
    const second = open(POST);
    host.result.setItem(null);
    answer(ANSWER);
    expect(await second).toEqual(not("superseded"));
    expect(host.result.editing).toBe(null);
    let row;
    const third = open(new Promise((resolve) => { row = resolve; }));
    host.result.setItem(PLAIN);
    row(POST);
    expect(await third).toEqual(not("superseded"));
    expect([host.result.editing, asked()[0]]).toEqual([{ item: PLAIN }, 2]);
  });
});

describe("a photo whose edit is kept since the editor was opened", () => {
  const LATER = { ...ANSWER, source: { ...SOURCE, version: "written over since" } };

  it("goes on as it was opened, with nothing asked of the library", async () => {
    await open(POST, { from: "original" });
    const was = host.result.editing;
    await open(PLAIN, { from: "file" });
    edits.kept.add("post|s");
    api.getEditRecipe.mockClear();
    api.getEditRecipe.mockResolvedValue(LATER);
    expect(await open({ ...POST })).toEqual({ opened: true, editing: "original", reason: null, via: null });
    expect(host.result.editing).toBe(was);
    expect(asked()[0]).toBe(0);
  });

  it("is the way that is asked for, the last one where nothing says so", async () => {
    await open(POST, { from: "original" });
    await open(POST, { from: "file" });
    await open(PLAIN, { from: "file" });
    edits.kept.add("post|s").add("post");
    expect(await open(POST)).toMatchObject({ editing: "file" });
    expect(await open(POST, { from: "original" })).toMatchObject({ editing: "original" });
    expect(host.result.editing.recipe).toBe(ANSWER);
    await open(PLAIN, { from: "file" });
    expect(await open(POST)).toMatchObject({ editing: "original" });
  });

  it("is opened anew where it is not kept, and after the editor was closed", async () => {
    await open(POST);
    await open(PLAIN, { from: "file" });
    api.getEditRecipe.mockResolvedValue(LATER);
    await open(POST);
    expect(host.result.editing.recipe).toBe(LATER);
    edits.kept.add("post|s");
    host.result.setItem(null);
    api.getEditRecipe.mockResolvedValue(ANSWER);
    await open(POST);
    expect(host.result.editing.recipe).toBe(ANSWER);
  });

  it("has its file where that is by now, and does not open where that is gone", async () => {
    await open(POST, { from: "original" });
    await open(PLAIN, { from: "file" });
    edits.kept.add("post|s");
    const moved = { ...POST, image_path: "/elsewhere/post.jpg" };
    expect(await open({ ...moved, exists_on_disk: false })).toMatchObject({ opened: false, reason: "fileMissing" });
    expect(host.result.editing.item).toBe(PLAIN);
    await open(moved);
    expect(host.result.editing).toEqual({ item: moved, source: S, recipe: ANSWER });
  });

  it("is led to by its name", async () => {
    await open(POST, { from: "original" });
    const was = host.result.editing;
    await open(PLAIN, { from: "file" });
    await host.result.show(["post|s"]);
    expect(host.result.editing).toBe(was);
    await host.result.show(["nothing of that name"]);
    expect(host.result.editing).toBe(was);
  });

  it("is led to past one that can't go on, of which nothing is said then", async () => {
    await open(POST, { from: "original" });
    await open(S, { from: "file" });
    edits.kept.add("post|s").add("s");
    await open(PLAIN, { from: "file" });
    edits.why = (name) => (name === "post|s" ? "changed" : null);
    const say = vi.fn();
    await host.result.show(["post|s", "s"], { onMissing: say, onChanged: say });
    expect([host.result.editing.item, say.mock.calls]).toEqual([S, []]);
  });

  it("is looked at once the one that is open can be left, as its photo can be another by then", async () => {
    await open(POST, { from: "original" });
    await open(PLAIN, { from: "file" });
    edits.kept.add("post|s");
    let settle;
    edits.settled = new Promise((resolve) => { settle = resolve; });
    const opening = open(POST);
    await new Promise((resolve) => { setTimeout(resolve); });
    edits.why = "changed";
    settle();
    expect(await opening).toMatchObject({ opened: false, reason: "changedSince" });
    expect(host.result.editing.item).toBe(PLAIN);
  });

  it("waits for what was begun while its file was looked at", async () => {
    await open(POST, { from: "original" });
    await open(PLAIN, { from: "file" });
    edits.kept.add("post|s");
    let settle;
    edits.why = () => {
      edits.settled = new Promise((resolve) => { settle = resolve; });
      return null;
    };
    const opening = open(POST);
    await new Promise((resolve) => { setTimeout(resolve); });
    expect(host.result.editing.item).toBe(PLAIN);
    settle();
    expect(await opening).toMatchObject({ opened: true });
  });

  it.each([["missing", "fileMissing"], ["changed", "changedSince"]])("does not go on where its photo is %s by now, which is said, and stays kept", async (why, reason) => {
    await open(POST, { from: "original" });
    await open(PLAIN, { from: "file" });
    edits.kept.add("post|s");
    Object.assign(edits, { why, asked: [] });
    told = [];
    expect(await open(POST)).toEqual({ opened: false, editing: null, reason, via: null });
    const say = vi.fn();
    await host.result.show(["post|s"], { onMissing: () => say("missing"), onChanged: () => say("changed") });
    expect([told, say.mock.calls, host.result.editing.item]).toEqual([[why], [[why]], PLAIN]);
    expect(edits.asked).toEqual([["post|s", "/photos/s.jpg"], ["post|s", "/photos/s.jpg"]]); // the file it is drawn from
    edits.why = null; // put back
    await host.result.show(["post|s"]);
    expect(host.result.editing.recipe).toBe(ANSWER);
  });
});

it("opens another photo once the one that is open can be left, unless it is closed first", async () => {
  await open(PLAIN, { from: "file" });
  let settle;
  const slowly = () => { edits.settled = new Promise((resolve) => { settle = resolve; }); };
  slowly();
  const opening = open(S, { from: "file" });
  await Promise.resolve();
  expect(host.result.editing.item).toBe(PLAIN);
  settle();
  expect(await opening).toMatchObject({ opened: true });
  expect(host.result.editing.item).toBe(S);
  slowly();
  const late = open(PLAIN, { from: "file" });
  host.result.setItem(null);
  settle();
  expect(await late).toMatchObject({ opened: false, reason: "superseded" });
  expect(host.result.editing).toBe(null);
});

