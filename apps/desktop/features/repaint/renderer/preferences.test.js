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
});
