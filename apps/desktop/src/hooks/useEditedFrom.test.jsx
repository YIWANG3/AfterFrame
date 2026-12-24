// The state of "Edited from …": of the photo shown, never of the one before, and asked of the
// disk only of a photo that stays.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import fixture from "../../shared/fixtures/edit-document.json";
import { findNode } from "../../shared/editDocument.mjs";
import { createRecipe } from "../../shared/editRecipe.mjs";
import api from "../api";
import useEditedFrom from "./useEditedFrom";

vi.mock("../api", () => ({ default: { capabilities: {}, getEditRecipe: vi.fn() } }));

const FINGERPRINT = { size: 1, mtimeMs: 1, quick: "b".repeat(40) };
// The example has a LUT, and a sticker, which is stored in the library.
const doc = structuredClone(fixture.framed);
findNode(doc, "k1").node.source = { kind: "asset", sha1: "a".repeat(40), ext: "png" };
doc.sources.s1.fingerprint = FINGERPRINT;
const recipe = createRecipe({ doc, file: { format: "jpeg", quality: 92, width: 4, height: 6, fingerprint: FINGERPRINT } });
const answer = ({ source = {}, output = {} } = {}) => ({
  recipe, readOnly: null, missing: [], lut: null,
  output: { version: "v1", changed: false, ...output }, source: { assetId: "s", state: "present", changed: false, ...source },
});
const photo = (id, more) => ({ asset_id: id, exists_on_disk: true, edit_source: { asset_id: "s", name: "s.jpg", slice: null }, ...more });
const UNASKED = { word: null, via: null, primary: "original", canEditOriginal: true, relinks: null };

let root;
let shown; // what the hook answered, one for each time it was drawn
function Host({ detail }) {
  shown.push(useEditedFrom(detail));
  return null;
}
const show = (detail) => act(() => root.render(<Host detail={detail} />));
const pass = (ms) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  const events = { addEventListener() {}, removeEventListener() {} };
  const document = { ...events, nodeType: 9 };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...events, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot({ ...events, nodeType: 1, nodeName: "DIV", tagName: "DIV", ownerDocument: document });
  shown = [];
  api.capabilities = {};
  api.getEditRecipe.mockReset().mockResolvedValue(answer());
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("is nothing for a photo without a recipe, and asks nothing of it", async () => {
  show(null);
  show(photo("a", { edit_source: null }));
  await pass(1000);
  expect(new Set(shown)).toEqual(new Set([null]));
  expect(api.getEditRecipe).not.toHaveBeenCalled();
});

it("is there at once, and has its word when the disk has answered", async () => {
  api.getEditRecipe.mockResolvedValue(answer({ source: { changed: true } }));
  show(photo("a"));
  expect(shown).toEqual([{ assetId: "a", ...UNASKED }]);
  await pass(149);
  expect(api.getEditRecipe).not.toHaveBeenCalled();
  await pass(1);
  expect(api.getEditRecipe.mock.calls).toEqual([["a"]]);
  expect(shown.at(-1)).toEqual({ assetId: "a", ...UNASKED, word: "sourceChanged", primary: "file" });
});

it("has no word of the photo before, whichever answer comes last, and asks of none that was passed by", async () => {
  const answers = {};
  api.getEditRecipe.mockImplementation((id) => new Promise((resolve) => { answers[id] = resolve; }));
  show(photo("a"));
  await pass(150);
  show(photo("b"));
  await pass(100);
  show(photo("c"));
  await pass(150);
  expect(Object.keys(answers)).toEqual(["a", "c"]);
  await act(async () => answers.c(answer({ output: { changed: true } })));
  await act(async () => answers.a(answer({ source: { state: "missing" } })));
  expect(shown.at(-1)).toEqual({ assetId: "c", ...UNASKED, word: "changed", primary: "file" });
  show(photo("d"));
  expect(shown.at(-1)).toEqual({ assetId: "d", ...UNASKED });
  expect(shown.map((row) => [row.assetId, row.word]).filter(([, word]) => word)).toEqual([["c", "changed"]]);
});

it("asks again when the details were read again, keeps its word until then, and not for a rating", async () => {
  api.getEditRecipe.mockResolvedValue(answer({ source: { state: "missing" } }));
  const detail = photo("a");
  show(detail);
  await pass(150);
  const missing = { assetId: "a", word: "missing", via: null, primary: "relink", canEditOriginal: false, relinks: "s" };
  expect(shown.at(-1)).toEqual(missing);
  show({ ...detail, app_rating: 3 });
  await pass(1000);
  expect(api.getEditRecipe).toHaveBeenCalledTimes(1);

  api.getEditRecipe.mockResolvedValue(answer());
  show(photo("a"));
  await pass(149);
  expect(shown.at(-1)).toEqual(missing);
  await pass(1);
  expect(shown.at(-1)).toEqual({ assetId: "a", ...UNASKED });
});

it("has no buttons for a file that is not there, until it is", async () => {
  const detail = photo("a", { exists_on_disk: false });
  show(detail);
  await pass(1000);
  expect(new Set(shown.map((row) => row.primary))).toEqual(new Set([null]));
  expect(api.getEditRecipe).not.toHaveBeenCalled();
  show({ ...detail, exists_on_disk: true });
  await pass(150);
  expect(api.getEditRecipe).toHaveBeenCalledTimes(1);
  expect(shown.at(-1)).toEqual({ assetId: "a", ...UNASKED });
});

it("says so where the recipe can't be read, here or by this computer", async () => {
  const unreadable = { assetId: "a", ...UNASKED, word: "unreadable", canEditOriginal: false };
  api.getEditRecipe.mockRejectedValue(new Error("busy"));
  show(photo("a"));
  await pass(150);
  expect(shown.at(-1)).toEqual(unreadable);

  api.capabilities = { lut: false };
  api.getEditRecipe.mockResolvedValue(answer());
  show(photo("a"));
  await pass(150);
  expect(shown.at(-1)).toEqual(unreadable);
});

it("goes where the recipe went meanwhile", async () => {
  api.getEditRecipe.mockResolvedValue(null);
  show(photo("a"));
  await pass(150);
  expect(shown.at(-1)).toBeNull();
});
