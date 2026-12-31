import { expect, it, vi } from "vitest";
import { modelsFor, refreshModels, removeProvider, saveProvider, useModelListings } from "./preferences";

const api = vi.hoisted(() => ({}));
vi.mock("../../../src/api", () => ({ default: api }));
const store = vi.hoisted(() => ({})); // what the hooks read
vi.mock("react", () => ({
  useEffect: () => {},
  useSyncExternalStore: (subscribe, snapshot) => { Object.assign(store, { subscribe, snapshot }); },
}));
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

it("has done asking for the models however that ends", async () => {
  const full = async () => { throw new Error("the disk is full"); };
  Object.assign(api, {
    getAiPreferences: async () => ({ providers: [provider] }),
    updateAiPreferences: vi.fn(full), setAiProviderToken: full, deleteAiProviderToken: full,
  });
  useModelListings();
  const leave = store.subscribe(() => {});
  await vi.waitFor(() => expect(store.snapshot()).toBeTruthy());
  const listing = () => store.snapshot().listing.p;

  // The list came, and couldn't be saved.
  api.listAiModels = async () => [{ id: "listed", name: "Listed" }];
  await refreshModels(provider).catch(() => {});
  expect(listing()).toEqual({ reason: "notSaved" });

  // A new key, or the provider's removal, couldn't be saved while it was asked. The answer to the old key is dropped.
  for (const change of [() => saveProvider(provider, "new", "edit"), () => removeProvider(provider.id)]) {
    let answer;
    api.listAiModels = () => new Promise((resolve) => { answer = resolve; });
    api.updateAiPreferences.mockClear();
    const asked = refreshModels(provider);
    expect(listing()).toEqual({ busy: true });
    const changed = change();
    answer([{ id: "of the old key", name: "Old" }]);
    await expect(changed).rejects.toThrow("full");
    await asked;
    expect(listing()).toBe(null);
    expect(api.updateAiPreferences).not.toHaveBeenCalled();
  }
  leave();
});
