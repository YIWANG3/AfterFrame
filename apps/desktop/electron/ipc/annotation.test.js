const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { register } = require("./annotation");
const { createSettingsStore } = require("../settingsStore");
const { createTokenStore } = require("../tokens");
const { annotationRecipient } = require("../../shared/annotationRecipient.mjs");

async function fixture(t, { tasks = {}, launchSidecarJob } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "af-annotation-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "settings.json");
  const store = createSettingsStore({ getAppSettingsPath: () => file, logger: {} });
  await store.updateAppSettings(() => ({
    aiAnnotation: { provider: "anthropic", maxTags: 7 },
    aiProviders: { "annotation:anthropic": { token: "legacy", extra: true }, repaint: { untouched: true } },
    theme: "light",
  }));
  const safeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (value) => Buffer.from("v10" + value),
    decryptString(bytes) {
      if (!bytes.toString().startsWith("v10")) throw new Error("Plaintext");
      return bytes.toString().slice(3);
    },
  };
  const handlers = new Map();
  const probes = [];
  const probe = ({ apiKey }) => { probes.push(apiKey); return { ok: true }; };
  const tokens = createTokenStore({ safeStorage, ...store });
  const service = register({
    ...store, tokens, getUserDataPath: () => dir, tasks, launchSidecarJob,
    readCatalogSettings: () => ({ annotationImportApproval: "allowed" }),
    catalog: { state: () => ({ currentCatalogPath: dir, catalogHasDb: () => true }) },
    ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
    commands: {
      annotationTestConnection: probe, annotationListModels: probe,
      annotateAsset: ({ apiKey, model }) => (model === "blind" ? { problem: "annotation_images: HTTP 400" } : { usedReplacement: apiKey === "replacement" }),
    },
  });
  const invoke = (name, ...args) => handlers.get("workspace:" + name)(null, ...args);
  return { file, invoke, probes, service, safeStorage, tokens, read: store.readAppSettings, save: (change) => invoke("update-annotation-provider", change) };
}

test("a legacy provider works before the first edit and after a preferences-only save", async (t) => {
  const { service, invoke, read } = await fixture(t);
  assert.equal(await service.hasProvider(), true);
  await invoke("save-annotation-settings", { maxWorkers: 4 });
  assert.equal(read().aiAnnotation.providers, undefined);
  assert.equal(await service.hasProvider(), true);
});

// Settings can be closed and opened again while its last change is being written.
test("reading the settings waits for the saves already queued, and a failed one doesn't fail it", async (t) => {
  const { invoke, file } = await fixture(t);
  const saves = [invoke("save-annotation-settings", { maxWorkers: 5 }), invoke("save-annotation-settings", { maxTags: 9 })];
  const read = await invoke("get-annotation-settings");
  assert.deepEqual([read.maxWorkers, read.maxTags], [5, 9]);
  await Promise.all(saves);

  const rename = fs.promises.rename;
  t.mock.method(fs.promises, "rename", async (from, to) => {
    if (to === file) throw new Error("Simulated disk failure");
    return rename(from, to);
  });
  const failed = assert.rejects(invoke("save-annotation-settings", { maxWorkers: 2 }), /disk failure/);
  assert.equal((await invoke("get-annotation-settings")).maxWorkers, 5);
  await failed;
});

test("a manual batch needs the reviewed library, selection and resolved recipient before starting", async (t) => {
  let busy = true;
  const created = [];
  const launches = [];
  const { invoke, file, save, read, tokens } = await fixture(t, {
    tasks: {
      latestJobStatus: async () => ({ active: busy }),
      createJob: async (_kind, payload) => { created.push(payload); return { job_id: "job" }; },
      formatJobStatus: (job) => job.job_id,
    },
    launchSidecarJob: (args) => launches.push(args),
  });
  await save({ kind: "add", provider: { id: "cloud", type: "openai", model: "vision" }, apiKey: "mock" });
  const provider = annotationRecipient(read().aiAnnotation);
  assert.equal(provider.baseUrl, null);
  const approval = { provider, catalogPath: path.dirname(file), scope: "reviewed-photos" };
  const start = (overrides = {}) => invoke("annotation-start", { approval: { ...approval, ...overrides } });
  await assert.rejects(start(), /Annotation in progress/);
  busy = false;
  await assert.rejects(start({ scope: null }), /Missing annotation approval/);
  await assert.rejects(start({ catalogPath: "another-library" }), /Annotation recipient changed/);
  await tokens.setStoredProviderConfig("annotation:cloud", {
    token: JSON.stringify({ token: "mock", base_url: "https://different.invalid/v1" }),
  });
  await assert.rejects(start(), /Annotation recipient changed/);
  assert.equal(created.length, 0);
  assert.equal(launches.length, 0);

  await tokens.setStoredProviderConfig("annotation:cloud", { token: "mock" });
  assert.equal(await start(), "job");
  assert.equal(created.length, 1);
  assert.equal(created[0].approved_scope, approval.scope);
  assert.equal(launches.length, 1);
});

test("replacing a key at a new endpoint drops any address packed in the old token", async (t) => {
  const { invoke, read, save, tokens } = await fixture(t);
  const ns = "annotation:local";
  const old = { id: "local", type: "openai_compatible", baseUrl: "https://old.invalid/v1", model: "vision" };
  await invoke("save-annotation-settings", { providers: [old], activeProviderId: old.id });
  await tokens.setStoredProviderConfig(ns, {
    token: JSON.stringify({ token: "mock-old", base_url: old.baseUrl }), base_url: old.baseUrl,
  });
  const provider = { ...old, baseUrl: "https://new.invalid/v1" };
  await assert.rejects(save({ kind: "edit", provider }), /different endpoint/);
  await save({ kind: "edit", provider, apiKey: "replacement" });
  const current = read().aiAnnotation.providers[0];
  const resolved = await tokens.providerCredentials(ns, current.type, { fallbackBaseUrl: current.baseUrl });
  assert.equal(resolved.baseUrl, provider.baseUrl);
  assert.equal(resolved.apiKey === "replacement", true);
});

test("draft probes can reuse, replace or omit a legacy key without migrating it", async (t) => {
  const { invoke, probes, save, read } = await fixture(t);
  const original = read();
  assert.equal(await invoke("has-annotation-key", "anthropic"), true);
  for (const method of ["test-annotation-connection", "list-annotation-models"]) {
    for (const apiKey of [null, "draft", ""]) await invoke(method, { provider: "anthropic", apiKey });
  }
  assert.deepEqual(probes, ["legacy", "draft", "", "legacy", "draft", ""]);
  assert.deepEqual(read(), original);
  const renamed = { id: "anthropic", type: "anthropic", name: "Renamed", model: "vision" };
  await save({ kind: "edit", provider: renamed });
  assert.deepEqual(read().aiProviders, original.aiProviders);
  assert.equal(read().aiAnnotation.maxTags, 7);
  await save({ kind: "remove", id: renamed.id });
  assert.deepEqual(read().aiProviders, { repaint: { untouched: true } });
  assert.deepEqual(read().aiAnnotation.providers, []);
  assert.equal(read().aiAnnotation.provider, undefined);
});

test("failure after encryption preserves the original file and the same draft can be retried", async (t) => {
  const { file, read, save, service, invoke } = await fixture(t);
  const original = fs.readFileSync(file, "utf8");
  const provider = { id: "anthropic", type: "anthropic", name: "Updated", model: "vision" };
  const edit = { kind: "edit", provider, apiKey: "replacement" };
  const rename = fs.promises.rename;
  t.mock.method(fs.promises, "rename", async (from, to) => {
    if (to === file) throw new Error("Simulated disk failure");
    return rename(from, to);
  });
  for (const apiKey of ["", edit.apiKey]) {
    await assert.rejects(save({ ...edit, apiKey }), /disk failure/);
    assert.equal(fs.readFileSync(file, "utf8") === original, true);
  }
  t.mock.restoreAll();
  const saved = await save(edit);
  assert.equal(saved.providers.length, 1);
  assert.equal(JSON.stringify(read()).includes(edit.apiKey), false);
  assert.equal(read().theme, "light");
  assert.equal(await service.hasProvider(), true);
  const result = await invoke("annotate-asset", { assetId: "sample", imagePath: "sample.jpg", provider: "anthropic", model: "vision" });
  assert.equal(result.usedReplacement, true);
  await assert.rejects(invoke("annotate-asset", { assetId: "sample", imagePath: "sample.jpg", provider: "anthropic", model: "blind" }), /annotation_images/);
  assert.equal(read().aiProviders["annotation:anthropic"].extra, true);
});

test("a keychain failure stops both probes without exposing the underlying error", async (t) => {
  const { safeStorage, invoke, probes } = await fixture(t);
  safeStorage.isEncryptionAvailable = () => { throw new Error("private diagnostic"); };
  for (const method of ["test-annotation-connection", "list-annotation-models"]) {
    const result = await invoke(method, { provider: "anthropic" });
    assert.equal(result.ok, false);
    assert.equal(result.error, "Could not read the saved annotation key.");
  }
  assert.deepEqual(probes, []);
});

test("an unavailable keychain cannot turn ciphertext into a probe credential", async (t) => {
  const { safeStorage, invoke, probes, read } = await fixture(t);
  await invoke("set-annotation-key", "anthropic", "mock-key");
  const original = read();
  safeStorage.isEncryptionAvailable = () => false;
  for (const method of ["test-annotation-connection", "list-annotation-models"]) {
    const result = await invoke(method, { provider: "anthropic" });
    assert.equal(result.ok, false);
  }
  assert.equal(probes.length, 0);
  assert.deepEqual(read(), original);
});

test("queued saves retain other providers, keep secrets separate and activate the saved entry", async (t) => {
  const { save, read, invoke, service } = await fixture(t);
  const local = { id: "a", type: "openai_compatible", baseUrl: "http://localhost:11434/v1", model: "vision" };
  const cloud = { id: "b", type: "anthropic", name: "New", model: "vision", token: "ignored" };
  const [, , result] = await Promise.all([
    save({ kind: "add", provider: local }),
    invoke("save-annotation-settings", { maxWorkers: 4 }),
    save({ kind: "add", provider: cloud, apiKey: "draft" }),
  ]);
  assert.deepEqual(result.providers.map((p) => p.id), ["anthropic", "a", "b"]);
  assert.equal(result.maxWorkers, 4);
  assert.equal(result.activeProviderId, "b");
  assert.equal(/ignored|draft/.test(JSON.stringify(result)), false);
  assert.deepEqual(Object.keys(read().aiProviders), ["annotation:anthropic", "repaint", "annotation:b"]);
  // Clearing the active cloud key must not fall back to the first provider.
  await save({ kind: "edit", provider: cloud, apiKey: "" });
  assert.equal(read().aiAnnotation.activeProviderId, null);
  assert.equal(await service.hasProvider(), false);
  await save({ kind: "edit", provider: local });
  assert.equal(read().aiAnnotation.activeProviderId, "a");
  await save({ kind: "edit", provider: result.providers[0], apiKey: "" });
  assert.equal(read().aiAnnotation.activeProviderId, "a");
  assert.equal(await service.hasProvider(), true);
  await assert.rejects(save({ kind: "add", provider: cloud }), /Invalid/);
  assert.equal(read().aiAnnotation.providers.length, 3);
  await assert.rejects(save({ kind: "activate", id: cloud.id }), /unavailable/);
  await save({ kind: "remove", id: cloud.id });
  await assert.rejects(save({ kind: "activate", id: cloud.id }), /unavailable/);
  assert.equal(read().aiAnnotation.activeProviderId, local.id);
});

// A start that couldn't write leaves the old model in the file.
test("editing a provider whose model is retired carries over its permission, and no paused one", async (t) => {
  const { createHash } = require("node:crypto");
  const { invoke, file, save, read } = await fixture(t);
  const catalogPath = path.dirname(file);
  const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
  const store = createSettingsStore({ getAppSettingsPath: () => file, logger: {} });
  const provider = { id: "anthropic", type: "anthropic", name: "Claude", model: "claude-sonnet-4-5" };
  for (const [approved, enabled] of [["claude-sonnet-4-5", true], ["claude-sonnet-5-6", false], ["claude-opus-4-5", false]]) {
    await store.updateAppSettings((settings) => ({
      ...settings,
      aiAnnotation: { providers: [provider], activeProviderId: provider.id },
      annotationImportApprovals: { [digest(catalogPath)]: { id: "allowed", service: digest([provider.id, provider.type, approved, null, null]) } },
    }));
    await save({ kind: "edit", provider: { ...provider, name: "Renamed" } });
    assert.equal(read().aiAnnotation.providers[0].model, "claude-sonnet-5-6");
    const policy = await invoke("annotation-import-policy", { catalogPath });
    assert.deepEqual([policy.enabled, policy.paused], [enabled, !enabled], approved);
  }
});

test("a retired model typed in is saved as the one in its place, which a paused permission doesn't cover", async (t) => {
  const { createHash } = require("node:crypto");
  const { invoke, file, save, read } = await fixture(t);
  const catalogPath = path.dirname(file);
  const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
  const store = createSettingsStore({ getAppSettingsPath: () => file, logger: {} });
  const provider = { id: "anthropic", type: "anthropic", name: "Claude" };
  for (const [inUse, approved, enabled] of [
    ["claude-haiku-4-5", "claude-sonnet-5-6", false],
    ["claude-haiku-4-5", "claude-sonnet-4-5", false],
    ["claude-sonnet-5-6", "claude-sonnet-5-6", true],
  ]) {
    await store.updateAppSettings((settings) => ({
      ...settings,
      aiAnnotation: { providers: [{ ...provider, model: inUse }], activeProviderId: provider.id },
      annotationImportApprovals: { [digest(catalogPath)]: { id: "allowed", service: digest([provider.id, provider.type, approved, null, null]) } },
    }));
    await save({ kind: "edit", provider: { ...provider, model: "claude-sonnet-4-5" } });
    assert.equal(read().aiAnnotation.providers[0].model, "claude-sonnet-5-6");
    const policy = await invoke("annotation-import-policy", { catalogPath });
    assert.deepEqual([policy.enabled, policy.paused], [enabled, !enabled], inUse + ", " + approved);
  }
});
