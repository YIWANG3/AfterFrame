const test = require("node:test");
const assert = require("node:assert/strict");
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
    resolveActiveProvider: async () => resolve ? resolve(provider) : ({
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
