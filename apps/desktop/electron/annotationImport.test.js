const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { createAnnotationImport } = require("./annotationImport");

function setup(resolve) {
  const provider = { id: "studio", type: "openai_compatible", model: "test", baseUrl: "http://localhost:8181/v1" };
  const state = {
    path: "/library-a.afcatalog",
    app: { aiAnnotation: { providers: [provider], autoOnImport: true } },
    library: {},
  };
  const policy = createAnnotationImport({
    getCatalogState: () => ({ currentCatalogPath: state.path }),
    readAppSettings: () => state.app,
    updateAppSettings: async (apply) => { state.app = apply(state.app); },
    readCatalogSettings: () => state.library,
    updateCatalogSettings: async (apply) => { state.library = { ...state.library, ...apply(state.library) }; },
    resolveActiveProvider: async () => resolve ? resolve(provider) : state.active || ({
      active: provider,
      sidecarProvider: ["anthropic", "chatgpt"].includes(provider.type) ? provider.type : "openai_compatible",
      baseUrl: provider.baseUrl,
    }),
  });
  const change = async (enable) => {
    const catalogPath = state.path;
    const { recipient } = await policy.policy({ catalogPath });
    return policy.policy({ catalogPath, recipient, enable });
  };
  return { state, policy, change, provider };
}

test("a missing selection uses the same available service as dispatch, but deactivation blocks imports", async () => {
  const { state, policy, change, provider } = setup();
  const prefs = state.app.aiAnnotation;
  prefs.providers.unshift({ id: "removed-key", type: "openai", keyRemoved: true });
  prefs.activeProviderId = "removed";
  assert.equal((await change(true)).enabled, true);
  const grant = policy.grant();
  assert.ok(grant);
  prefs.activeProviderId = null;
  assert.equal(policy.grant(), null);
  prefs.activeProviderId = "removed-key";
  assert.equal(policy.grant(), null);
  prefs.activeProviderId = provider.id;
  assert.equal(policy.grant(), grant);
});

test("consent needs matching local and library receipts plus the reviewed service", async () => {
  const { state, policy, change, provider } = setup();
  assert.equal(policy.grant(), null);
  assert.equal((await change()).legacy, true);
  assert.equal((await change(true)).enabled, true);
  const catalogPath = state.path;
  const annotationGrant = policy.grant();
  const task = { catalogPath, annotationGrant, auto: true, scope: "import", importJobIds: ["job"] };
  policy.check(task);
  state.path = "/library-b.afcatalog";
  assert.equal(policy.grant(), null);
  assert.throws(() => policy.check(task));
  await assert.rejects(policy.policy({ catalogPath, enable: true }), /Catalog changed/);
  state.path = catalogPath;
  const saved = state.library;
  state.library = {};
  assert.equal(policy.grant(), null);
  state.library = saved;
  assert.equal(policy.grant(), annotationGrant);
  const reviewed = await change();
  provider.baseUrl = "http://localhost:8282/v1";
  assert.equal(policy.grant(), null);
  assert.throws(() => policy.check(task));
  await assert.rejects(policy.policy({ catalogPath, recipient: reviewed.recipient, enable: true }), /Review/);
  assert.equal((await change()).paused, true);
  await change(false);
  provider.baseUrl = "http://localhost:8181/v1";
  assert.equal(policy.grant(), null);
  await change(true);
  assert.notEqual(policy.grant(), annotationGrant);
  assert.throws(() => policy.check(task));
  assert.equal(state.app.aiAnnotation.autoOnImport, true);
});

test("an address changed and restored during lookup cannot redirect an approved import", async () => {
  const { state, policy, change, provider } = setup();
  await change(true);
  const task = { catalogPath: state.path, annotationGrant: policy.grant(), auto: true, scope: "import", importJobIds: ["job"] };
  const approved = { active: provider, sidecarProvider: "openai_compatible", baseUrl: provider.baseUrl };
  policy.check(task, approved);
  const baseUrl = "https://other.invalid/v1";
  for (const stale of [
    { ...approved, active: { ...provider, baseUrl }, baseUrl },
    { ...approved, baseUrl },
    { ...approved, sidecarProvider: "anthropic" },
  ]) {
    assert.throws(() => policy.check(task, stale), /permission changed/);
  }
});

test("a failed or mismatched provider lookup cannot write either import permission", async () => {
  for (const resolve of [
    () => { throw new Error("No key"); },
    (active) => ({ active, sidecarProvider: "openai_compatible", baseUrl: "https://other.invalid/v1" }),
  ]) {
    const { state, policy, change } = setup(resolve);
    await assert.rejects(change(true), /No key|Service changed/);
    assert.equal(state.library.annotationImportApproval, undefined);
    assert.equal(state.app.annotationImportApprovals, undefined);
    assert.equal(policy.grant(), null);
  }
});

test("account, service address or local installation changing invalidates the grant", async () => {
  const { state, policy, change, provider } = setup();
  provider.type = "chatgpt";
  state.app.chatgptAccount = { subject: "test-account" };
  await change(true);
  const task = { catalogPath: state.path, annotationGrant: policy.grant(), auto: true, scope: "import", importJobIds: ["job"] };
  assert.throws(() => policy.check(task, { active: provider, sidecarProvider: "openai_compatible", baseUrl: "http://localhost:8282" }));
  state.app.chatgptAccount = { subject: "another" };
  assert.throws(() => policy.check(task));
  state.app.chatgptAccount = { subject: "test-account" };
  delete state.app.annotationImportApprovals;
  assert.equal(policy.grant(), null);
});

test("saving a decision preserves unrelated catalog options and export leaves receipts on this device", async () => {
  const { state, policy, change, provider } = setup();
  const { collectExport, SECTIONS } = require("./settingsTransfer");
  state.library = { semanticAuto: { enabled: true }, watchedDirs: ["fixture"] };
  provider.type = "openai";
  delete provider.baseUrl;
  await change(true);
  const grant = policy.grant();
  assert.ok(grant);
  provider.baseUrl = "";
  assert.equal(policy.grant(), grant);
  const { sections } = collectExport({ settings: state.app, sections: SECTIONS, includeSecrets: false });
  assert.equal(JSON.stringify(sections).includes(grant), false);
  await change(false);
  assert.deepEqual(state.library.semanticAuto, { enabled: true });
  assert.deepEqual(state.library.watchedDirs, ["fixture"]);
});

test("a disabled provider can't reactivate the first saved service", async () => {
  const { state, policy, change, provider } = setup();
  await change(true);
  const task = { catalogPath: state.path, annotationGrant: policy.grant(), auto: true, scope: "import", importJobIds: ["job"] };
  assert.throws(() => policy.check(task, { active: { ...provider, id: "different" } }));
  state.app.aiAnnotation.activeProviderId = null;
  assert.equal(policy.grant(), null);
  state.app.aiAnnotation.activeProviderId = provider.id;
  provider.keyRemoved = true;
  assert.equal(policy.grant(), null);
});

// What 0.6.3 kept of a permission: the library and the service it was given for, as digests.
const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const savedService = ({ id, type, model, baseUrl }) => digest([id, type, model, baseUrl || null, null]);

// An update's first start, with the open library's imports allowed to go to the provider in use.
function updated(providers, { aiAnnotation, others = {} } = {}) {
  const { state } = setup();
  const id = "allowed";
  const writes = [];
  state.library = { annotationImportApproval: id };
  state.app = {
    aiAnnotation: aiAnnotation || { providers, activeProviderId: providers[0].id, maxTags: 7 },
    annotationImportApprovals: { [digest(state.path)]: { id, service: savedService(providers[0]) }, ...others },
    theme: "light",
  };
  const policy = createAnnotationImport({
    getCatalogState: () => ({ currentCatalogPath: state.path }),
    readAppSettings: () => state.app,
    updateAppSettings: async (apply) => {
      const next = apply(state.app);
      if (state.full) throw new Error("No space left");
      writes.push(next);
      state.app = next;
    },
    readCatalogSettings: () => state.library,
  });
  return { state, policy, writes, models: () => state.app.aiAnnotation.providers.map(({ model }) => model) };
}

for (const [type, now, models] of [
  ["openai", "gpt-6-luna", ["gpt-4o", "gpt-4o-2024-11-20", "gpt-4o-mini", "gpt-4.1", "gpt-4.1-mini", "gpt-4.1-mini-2025-04-14"]],
  ["anthropic", "claude-sonnet-5-6", ["claude-sonnet-4-5", "claude-sonnet-4-5-20250929"]],
  ["anthropic", "claude-opus-5-6", ["claude-opus-4-5", "claude-opus-4-5-20251101"]],
]) {
  test(`imports go on being annotated once ${models[0]} is replaced, in every library that allowed it`, async () => {
    for (const model of models) {
      const provider = { id: "mine", type, name: "Mine", baseUrl: "", model };
      const closed = digest("/closed.afcatalog");
      const { state, policy, writes, models: saved } = updated([provider], { others: { [closed]: { id: "too", service: savedService(provider) } } });
      await policy.replaceRetiredModels();
      assert.deepEqual(saved(), [now], model);
      assert.equal(policy.grant(), "allowed", model);
      policy.check({ catalogPath: state.path, annotationGrant: "allowed", auto: true, scope: "import", importJobIds: ["before the update"] },
        { active: { ...provider, model: now }, sidecarProvider: type === "anthropic" ? type : "openai_compatible", baseUrl: null });
      state.path = "/closed.afcatalog";
      state.library = { annotationImportApproval: "too" };
      assert.equal(policy.grant(), "too", model);
      assert.equal(state.app.aiAnnotation.maxTags, 7);
      assert.equal(state.app.theme, "light");
      await policy.replaceRetiredModels();
      assert.equal(writes.length, 1, "the next start has nothing to do");
    }
  });
}

test("replacing a model allows nothing that wasn't allowed", async () => {
  const mine = { id: "mine", type: "openai", model: "gpt-4o" };
  const other = { id: "other", type: "anthropic", model: "claude-opus-4-5" };
  const others = {
    off: { id: null },
    "for the one not in use": { id: "b", service: savedService(other) },
    "for the model it had before": { id: "c", service: savedService({ ...mine, model: "gpt-4.1" }) },
    "for the address it had before": { id: "d", service: savedService({ ...mine, baseUrl: "https://own.invalid/v1" }) },
  };
  const { state, policy, models } = updated([mine, other], { others });
  const [library] = Object.keys(state.app.annotationImportApprovals);
  await policy.replaceRetiredModels();
  assert.deepEqual(models(), ["gpt-6-luna", "claude-opus-5-6"]);
  const { [library]: kept, ...rest } = state.app.annotationImportApprovals;
  assert.equal(kept.service, savedService({ ...mine, model: "gpt-6-luna" }));
  assert.deepEqual(rest, others);

  // A model the user picks is theirs to allow.
  state.app.aiAnnotation.providers[0] = { ...mine, model: "gpt-6-sol" };
  assert.equal(policy.grant(), null);

  // Given for the new model, and paused as the old one was picked: still paused.
  const paused = updated([mine]);
  paused.state.app.annotationImportApprovals[library].service = savedService({ ...mine, model: "gpt-6-luna" });
  const isPaused = async () => {
    const policy = await paused.policy.policy({ catalogPath: paused.state.path });
    assert.deepEqual([policy.enabled, policy.paused], [false, true]);
  };
  await isPaused();
  await paused.policy.replaceRetiredModels();
  assert.deepEqual(paused.models(), ["gpt-6-luna"]);
  await isPaused();

  // None in use: none to go on with.
  const unused = updated([mine]);
  unused.state.app.aiAnnotation.activeProviderId = null;
  const before = unused.state.app.annotationImportApprovals;
  await unused.policy.replaceRetiredModels();
  assert.deepEqual(unused.models(), ["gpt-6-luna"]);
  assert.deepEqual(unused.state.app.annotationImportApprovals, before);
  // Not written over an approval that is off in the library itself.
  const revoked = updated([mine]);
  revoked.state.library = { annotationImportApproval: null };
  await revoked.policy.replaceRetiredModels();
  assert.equal(revoked.policy.grant(), null);
});

test("a service with an address of its own, and every other kind, keeps the model it has", async () => {
  for (const provider of [
    { id: "a", type: "openai", model: "gpt-4o", baseUrl: "https://own.invalid/v1" },
    { id: "b", type: "openai_compatible", model: "gpt-4o", baseUrl: "https://own.invalid/v1" },
    { id: "c", type: "google", model: "gemini-2.5-flash", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai" },
    { id: "d", type: "ollama", model: "gpt-4o", baseUrl: "http://localhost:11434/v1" },
    { id: "e", type: "chatgpt", model: "gpt-4o" },
    { id: "f", type: "anthropic", model: "claude-haiku-4-5" },
    { id: "g", type: "openai", model: "gpt-5.2-chat-latest" },
  ]) {
    const { state, policy, writes } = updated([provider]);
    await policy.replaceRetiredModels();
    assert.equal(writes.length, 0, provider.id);
    assert.deepEqual(state.app.aiAnnotation.providers, [provider]);
  }
});

test("a start that can't write goes on as if it had, and the next one writes both", async () => {
  const { state, policy, models } = updated([{ id: "mine", type: "anthropic", model: "claude-sonnet-4-5" }]);
  const before = structuredClone(state.app);
  state.full = true;
  await assert.rejects(policy.replaceRetiredModels(), /No space/);
  assert.deepEqual(state.app, before);
  assert.equal(policy.grant(), "allowed");
  state.full = false;
  await policy.replaceRetiredModels();
  assert.deepEqual(models(), ["claude-sonnet-5-6"]);
  assert.equal(policy.grant(), "allowed");
});

test("settings that can't be read a second time aren't written over", async () => {
  const { state } = setup();
  const aiAnnotation = { providers: [{ id: "mine", type: "openai", model: "gpt-4o" }] };
  const writes = [];
  const policy = createAnnotationImport({
    getCatalogState: () => ({ currentCatalogPath: state.path }),
    readAppSettings: () => ({ aiAnnotation }),
    updateAppSettings: async (apply) => { writes.push(apply({})); },
  });
  await assert.rejects(policy.replaceRetiredModels());
  assert.equal(writes.length, 0);
});

test("allowing imports before the models are written holds after it", async () => {
  const provider = { id: "mine", type: "anthropic", model: "claude-sonnet-4-5" };
  const { state, policy, change } = setup();
  Object.assign(state.app, { aiAnnotation: { providers: [provider] } });
  state.active = { active: { ...provider, model: "claude-sonnet-5-6" }, sidecarProvider: "anthropic" };
  assert.equal((await change(true)).enabled, true);
  const grant = policy.grant();
  assert.ok(grant);
  assert.deepEqual(state.app.aiAnnotation.providers, [{ ...provider, model: "claude-sonnet-5-6" }]);
  await policy.replaceRetiredModels();
  assert.equal(policy.grant(), grant);
});

test("with two providers of one id every permission is paused", async () => {
  const mine = (model, rest) => ({ id: "mine", type: "openai", model, ...rest });
  const other = { id: "other", type: "openai", model: "gpt-4o" };
  for (const [providers, allowed, activeProviderId] of [
    [[mine("gpt-4.1"), mine("gpt-4o")], mine("gpt-4.1"), "mine"],
    [[mine("gpt-4.1"), mine("gpt-4o")], mine("gpt-4o"), "mine"],
    [[mine("gpt-6-sol"), mine("gpt-4o")], mine("gpt-6-luna"), "mine"],
    // Without a choice in the file, the first that has its key.
    [[mine("gpt-6-sol", { keyRemoved: true }), mine("gpt-6-sol"), other], other, undefined],
  ]) {
    const { state, policy } = updated(providers);
    state.app.aiAnnotation = { providers, activeProviderId };
    state.app.annotationImportApprovals = { [digest(state.path)]: { id: "allowed", service: savedService(allowed) } };
    await policy.replaceRetiredModels();
    assert.equal(policy.grant(), null, allowed.model);
    assert.equal(state.app.annotationImportApprovals[digest(state.path)].service, null);
  }
});

test("settings from before the provider list go on too, also where they name no model", async () => {
  for (const [legacy, now] of [[{ provider: "openai" }, "gpt-6-luna"], [{ provider: "anthropic", model: "claude-opus-4-5" }, "claude-opus-5-6"]]) {
    const meant = { id: legacy.provider, type: legacy.provider, model: legacy.model || "gpt-4o" };
    const { state, policy } = updated([meant], { aiAnnotation: legacy });
    await policy.replaceRetiredModels();
    assert.deepEqual(state.app.aiAnnotation, { ...legacy, model: now });
    assert.equal(policy.grant(), "allowed");
  }
  const ollama = { provider: "ollama", model: "llava:latest" };
  const { state, policy, writes } = updated([{ id: "ollama" }], { aiAnnotation: ollama });
  await policy.replaceRetiredModels();
  assert.equal(writes.length, 0);
  assert.equal(state.app.aiAnnotation, ollama);
});
