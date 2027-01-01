import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import useShownDetail from "./useShownDetail";

const read = (id) => ({ asset_id: id, image_path: `/${id}.jpg`, location: {} });
const row = (id, more) => ({ asset_id: id, image_path: `/${id}.jpg`, preview_path: `/${id}-512.jpg`, app_rating: 0, ...more });

let root;
let shown;
function Host({ detail, id, row, isBesidePicture = false }) {
  shown = useShownDetail(detail, { assetId: id, row, isBesidePicture });
  return null;
}
const show = (props) => act(() => root.render(<Host {...props} />));
const pass = (ms) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  const events = { addEventListener() {}, removeEventListener() {} };
  const document = { ...events, nodeType: 9 };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...events, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot({ ...events, nodeType: 1, nodeName: "DIV", tagName: "DIV", ownerDocument: document });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("beside the big picture, has the photo's row at once, and its details as they come", () => {
  const [a, b] = [read("a"), read("b")];
  show({ detail: a, id: "a", row: row("a"), isBesidePicture: true });
  expect(shown).toBe(a);
  show({ detail: a, id: "b", row: row("b"), isBesidePicture: true });
  expect(shown).toMatchObject({ asset_id: "b", partial: true, image_preview_path: "/b-512.jpg" });
  // Rated before its details are there.
  show({ detail: a, id: "b", row: row("b", { app_rating: 3 }), isBesidePicture: true });
  expect(shown.app_rating).toBe(3);
  show({ detail: b, id: "b", row: row("b"), isBesidePicture: true });
  expect(shown).toBe(b);
});

it("stays at the big picture's photo while the one picked next isn't among the rows, whichever details come", () => {
  const a = read("a");
  show({ detail: a, id: "a", row: row("a"), isBesidePicture: true });
  show({ detail: read("b"), id: "a", row: row("a", { app_rating: undefined }), isBesidePicture: true });
  expect(shown).toBe(a);
  show({ detail: read("b"), id: "a", row: row("a", { app_rating: 4 }), isBesidePicture: true });
  expect(shown).toEqual({ ...a, app_rating: 4 });
  // Found elsewhere meanwhile.
  show({ detail: read("b"), id: "a", row: row("a", { image_path: "/found/a.jpg" }), isBesidePicture: true });
  expect(shown).toMatchObject({ image_path: "/found/a.jpg", partial: true });
});

it("changes once in the grid's pane where the details come soon, and doesn't wait for them for long", async () => {
  const [a, b] = [read("a"), read("b")];
  show({ detail: a, id: "a", row: row("a") });
  show({ detail: a, id: "b", row: row("b") });
  await pass(100);
  expect(shown).toBe(a);
  show({ detail: b, id: "b", row: row("b") });
  expect(shown).toBe(b);

  show({ detail: b, id: "c", row: row("c") });
  await pass(100);
  show({ detail: b, id: "d", row: row("d") });
  expect(shown).toBe(b);
  await pass(50);
  expect(shown).toMatchObject({ asset_id: "d", partial: true });
  show({ detail: b, id: "e", row: row("e") });
  expect(shown).toMatchObject({ asset_id: "e", partial: true });
  // Not among the rows: nothing is known of it but which it is.
  show({ detail: b, id: "f" });
  expect(shown.asset_id).toBe("f");
  expect(shown.image_path).toBe(undefined);
});

it("is nothing once no photo is selected", () => {
  show({ detail: read("a"), id: "a", row: row("a") });
  show({ detail: read("a"), id: null });
  expect(shown).toBe(null);
});
