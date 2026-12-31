import { expect, it, vi } from "vitest";
import { modelsFor } from "./preferences";

vi.mock("../../../src/api", () => ({ default: {} }));
vi.mock("./providers", () => ({ getProviderType: () => ({ defaultModels: [{ id: "first", name: "First" }] }) }));

const provider = { id: "p", type: "openai" };

// A select whose value is none of its options shows the first of them, and the repaint is sent
// with the value. Settings that were imported have the model that was picked, and no list yet.
it("has the model in use among the ones offered", () => {
  const picked = { id: "picked", name: "picked" };
  const first = { id: "first", name: "First" };
  const listed = { id: "listed", name: "Listed" };
  expect(modelsFor({}, provider)).toEqual([first]);
  expect(modelsFor({ selectedModels: { p: "first" } }, provider)).toEqual([first]);
  expect(modelsFor({ selectedModels: { p: "picked" } }, provider)).toEqual([first, picked]);
  expect(modelsFor({ selectedModels: { p: "picked" }, modelsCache: { p: [listed] } }, provider)).toEqual([listed, picked]);
  // Lists of older versions have two of one name, and the preview is the one left out.
  const twins = [{ id: "listed-preview", name: "Listed" }, listed];
  expect(modelsFor({ selectedModels: { p: "listed-preview" }, modelsCache: { p: twins } }, provider))
    .toEqual([listed, { id: "listed-preview", name: "listed-preview" }]);
  // One that was typed in is offered with another picked, too, and once.
  const typed = { ...provider, model: "typed" };
  const own = { id: "typed", name: "typed" };
  expect(modelsFor({ selectedModels: { p: "picked" }, modelsCache: { p: [listed] } }, typed)).toEqual([listed, own, picked]);
  expect(modelsFor({ selectedModels: { p: "typed" } }, typed)).toEqual([first, own]);
  // Older versions took anything out of a settings file.
  expect(modelsFor({ selectedModels: { p: { id: "x" } } }, provider)).toEqual([first]);
});
