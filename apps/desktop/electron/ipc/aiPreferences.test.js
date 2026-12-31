const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { register } = require("./ai");
const { createSettingsStore } = require("../settingsStore");
const { applyAiPreference } = require("../../shared/aiPreferences.mjs");

const a = { id: "a", type: "openai", name: "First" };
const b = { id: "b", type: "openai", name: "Second" };
const models = [{ id: "one" }, { id: "two" }];

test("the settings queue applies overlapping provider changes to its latest copy", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "af-ai-prefs-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createSettingsStore({ getAppSettingsPath: () => path.join(dir, "settings.json") });
  await store.updateAppSettings(() => ({ theme: "dark", aiPreferences: { unrelated: true } }));
  const handlers = new Map();
  register({
    ...store, ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
    catalog: {}, tasks: {}, tokens: {},
  });
  const change = (operation) => handlers.get("workspace:update-ai-preferences")(null, operation);
  const [, , , persisted] = await Promise.all([
    change({ kind: "add", provider: { ...a, token: "never in preferences" } }),
    change({ kind: "add", provider: b }),
    change({ kind: "select", id: a.id, model: "two" }),
    change({ kind: "models", id: b.id, models }),
  ]);
  assert.deepEqual(persisted, {
    unrelated: true,
    providers: [a, b],
    activeProvider: a.id,
    selectedModels: { a: "two", b: "one" },
    modelsCache: { b: models },
  });
  assert.deepEqual(store.readAppSettings(), { theme: "dark", aiPreferences: persisted });
});

test("a late list respects a new choice, but a fresh list can replace an obsolete one", () => {
  const prefs = { providers: [a, b], selectedModels: { a: "two", b: "custom" } };
  const old = { kind: "models", id: a.id, models: [models[0]], selectedAtStart: "one" };
  assert.equal(applyAiPreference(prefs, old), prefs);
  const fresh = applyAiPreference(prefs, { ...old, selectedAtStart: "two" });
  assert.deepEqual(fresh.selectedModels, { a: "one", b: "custom" });
  assert.equal(applyAiPreference(fresh, { ...old, models: [] }), fresh);
});

test("deleting the active provider removes just its state, even with pending edits and model requests", () => {
  const prefs = {
    providers: [a, b], activeProvider: a.id,
    selectedModels: { a: "two", b: "custom" }, modelsCache: { a: models, b: [] },
  };
  const next = applyAiPreference(prefs, { kind: "remove", id: a.id });
  assert.deepEqual(next, {
    providers: [b], activeProvider: b.id, selectedModels: { b: "custom" }, modelsCache: { b: [] },
  });
  for (const change of [
    { kind: "models", id: a.id, models },
    { kind: "select", id: a.id, model: "one" },
    { kind: "activate", id: a.id },
    { kind: "edit", provider: a },
  ]) assert.equal(applyAiPreference(next, change), next);
});

test("one migration maps legacy choices by type and never revives a removed provider", () => {
  const legacy = {
    activeProvider: "openai", selectedModels: { openai: "two", other: "x" },
    modelsCache: { openai: models },
  };
  const migrate = { kind: "migrate", providers: [a] };
  const prefs = applyAiPreference(legacy, migrate);
  assert.deepEqual(prefs, {
    providers: [a], activeProvider: "a", selectedModels: { a: "two", other: "x" }, modelsCache: { a: models },
  });
  const removed = applyAiPreference(prefs, { kind: "remove", id: a.id });
  assert.equal(removed.activeProvider, null);
  assert.equal(applyAiPreference(removed, migrate), removed);
  const existing = applyAiPreference({}, { kind: "add", provider: b });
  assert.equal(applyAiPreference(existing, migrate), existing);
});

test("a preview that is no longer listed is changed for the model it became, and not for the first", () => {
  const listed = [{ id: "gemini-2.5-flash-image", name: "Nano Banana" }, { id: "gemini-3-pro-image", name: "Nano Banana Pro" }];
  const prefs = { providers: [a], selectedModels: { a: "gemini-3-pro-image-preview" } };
  const list = (models, selectedAtStart = "gemini-3-pro-image-preview") =>
    applyAiPreference(prefs, { kind: "models", id: "a", models, selectedAtStart });
  assert.deepEqual(list(listed), { ...prefs, selectedModels: { a: "gemini-3-pro-image" }, modelsCache: { a: listed } });
  assert.equal(list(listed.slice(0, 1)).selectedModels.a, "gemini-2.5-flash-image");
  assert.equal(list(listed, "gemini-2.5-flash-image"), prefs); // picked while the list was on its way
  const odd = { ...prefs, selectedModels: { a: 5 } }; // older versions took anything out of a settings file
  assert.equal(applyAiPreference(odd, { kind: "models", id: "a", models: listed, selectedAtStart: 5 }).selectedModels.a, "gemini-2.5-flash-image");
  const unpicked = applyAiPreference({ providers: [a] }, { kind: "models", id: "a", models: [...listed, { id: "undefined" }] });
  assert.equal(unpicked.selectedModels.a, "gemini-2.5-flash-image");
  const both = [...listed, { id: "gemini-3-pro-image-preview", name: "Preview" }];
  assert.deepEqual(list(both).selectedModels, prefs.selectedModels);
});

test("a provider that could not be asked for its models has none for an answer", async () => {
  const handlers = new Map();
  let answer = models;
  register({
    ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
    commands: { listAiModels: async () => answer },
    catalog: {}, tasks: {}, tokens: { providerCredentials: async () => ({ apiKey: "k" }) },
  });
  const list = () => handlers.get("workspace:list-ai-models")(null, "a", "openai");
  assert.deepEqual(await list(), models);
  answer = { error: { reason: "key", status: 401 } };
  assert.deepEqual(await list(), []);
});
