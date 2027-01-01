// An import writes several files, one after the other, while the app can be used.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { writeJsonAtomic } = require("../settingsStore");
const { buildBundle } = require("../settingsTransfer");
const { activeAnnotationProvider } = require("../../shared/annotationProviders.mjs");
const { register } = require("./settingsTransfer");

const template = (id) => ({ id, kind: "layers", name: id, layers: [] });

async function withImport(t, sections, settings = {}, local = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-transfer-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "from.afsettings");
  const { bundle } = await buildBundle({ settings, frameTemplates: [template("user:imported")], sections, includeSecrets: false, decryptToken: () => null });
  fs.writeFileSync(file, JSON.stringify(bundle));
  const handlers = {};
  const during = { settings: async () => {} };
  register({
    app: { getVersion: () => "0" }, ipcMain: { handle: (name, run) => { handlers[name] = run; } },
    dialog: { showOpenDialog: async () => ({ filePaths: [file] }) }, getMainWindow: () => null,
    getAppSettingsPath: () => path.join(directory, "settings.json"), readAppSettings: () => ({}),
    updateAppSettings: async (change) => { const next = change(local); during.saved = next; await during.settings(); return next; },
    tokens: { decryptToken: () => null, setStoredProviderConfig: async () => {}, isEncryptionAvailable: () => true },
    locale: { applyLocale: async () => {} },
  });
  const { importId } = await handlers["settings:import-inspect"]();
  return { templatesPath: path.join(directory, "frame-templates.json"), during, apply: () => handlers["settings:import-apply"](null, { importId, sections }) };
}

test("a template saved while the settings are imported is kept", async (t) => {
  const { templatesPath, during, apply } = await withImport(t, ["watermark"]);
  await writeJsonAtomic(templatesPath, { version: 1, templates: [template("user:a")] });
  during.settings = () => writeJsonAtomic(templatesPath, { version: 1, templates: [template("user:b"), template("user:a")] });
  const { error } = await apply();
  assert.equal(error, undefined);
  const { templates } = JSON.parse(fs.readFileSync(templatesPath, "utf-8"));
  assert.deepEqual(templates.map(({ id }) => id).sort(), ["user:a", "user:b", "user:imported"]);
});

test("the templates are read only where they are imported", async (t) => {
  const { readFileSync } = fs;
  const given = await withImport(t, ["general"], { previews: { generateHd: true } });
  const read = [];
  t.mock.method(fs, "readFileSync", (file, ...rest) => { read.push(path.basename(String(file))); return readFileSync(file, ...rest); });
  const { error } = await given.apply();
  assert.equal(error, undefined);
  assert.ok(!read.includes("frame-templates.json"));
});

test("an imported model, retired or not, is no permission to annotate imports with the one in its place", async (t) => {
  const { createHash } = require("node:crypto");
  const service = (model) => createHash("sha256").update(JSON.stringify(["mine", "openai", model, null, null])).digest("hex");
  const settings = (model, receipts) => ({
    aiAnnotation: { providers: [{ id: "mine", type: "openai", model }], activeProviderId: "mine" },
    annotationImportApprovals: receipts,
  });
  for (const [local, allowed, after] of [
    ["gpt-6-sol", "gpt-4o", "gpt-4o"], // paused as another was picked: still is
    ["gpt-6-sol", "gpt-6-luna", null], // so is one for the model in its place
    ["gpt-6-luna", "gpt-6-luna", "gpt-6-luna"], // what the import makes of it is what was allowed
    ["gpt-4.1", "gpt-4.1", "gpt-6-luna"], // not replaced yet by this start
  ]) {
    const { during, apply } = await withImport(t, ["annotation"], settings("gpt-4o"), settings(local, { library: { id: "a", service: service(allowed) } }));
    const { error } = await apply();
    assert.equal(error, undefined);
    assert.equal(during.saved.aiAnnotation.providers[0].model, "gpt-6-luna");
    assert.deepEqual(during.saved.annotationImportApprovals, { library: { id: "a", service: after && service(after) } }, local);
  }
});

test("settings from before the provider list bring in no permission either", async (t) => {
  const { createHash } = require("node:crypto");
  const service = (model) => createHash("sha256").update(JSON.stringify(["openai", "openai", model, null, null])).digest("hex");
  const receipts = { library: { id: "a", service: service("gpt-4o") } };
  for (const [imported, local, model, after] of [
    ["gpt-4o", "gpt-6-sol", "gpt-6-luna", "gpt-4o"],
    ["gpt-6-sol", "gpt-4o", "gpt-6-sol", "gpt-6-luna"], // what it was allowed for before the import
  ]) {
    const { during, apply } = await withImport(t, ["annotation"], { aiAnnotation: { provider: "openai", model: imported } },
      { aiAnnotation: { provider: "openai", model: local }, annotationImportApprovals: receipts });
    const { error } = await apply();
    assert.equal(error, undefined);
    assert.equal(activeAnnotationProvider(during.saved.aiAnnotation).model, model);
    assert.deepEqual(during.saved.annotationImportApprovals, { library: { id: "a", service: service(after) } });
  }
});

test("a service the import starts to use again has no permission from before", async (t) => {
  const { createHash } = require("node:crypto");
  const service = createHash("sha256").update(JSON.stringify(["mine", "openai", "gpt-6-luna", null, null])).digest("hex");
  const settings = (model, receipts) => ({
    aiAnnotation: { providers: [{ id: "mine", type: "openai", model }], activeProviderId: null }, annotationImportApprovals: receipts,
  });
  const { during, apply } = await withImport(t, ["annotation"], settings("gpt-4o"), settings("gpt-6-luna", { library: { id: "a", service } }));
  const { error } = await apply();
  assert.equal(error, undefined);
  assert.equal(activeAnnotationProvider(during.saved.aiAnnotation).model, "gpt-6-luna");
  assert.deepEqual(during.saved.annotationImportApprovals, { library: { id: "a", service: null } });
});

test("a service that isn't in use comes in without permission for the model in its retired one's place", async (t) => {
  const { createHash } = require("node:crypto");
  const service = (model) => createHash("sha256").update(JSON.stringify(["mine", "openai", model, null, null])).digest("hex");
  const settings = (model, receipts) => ({
    aiAnnotation: { providers: [{ id: "mine", type: "openai", model }, { id: "other", type: "ollama", model: "llava" }], activeProviderId: "other" },
    annotationImportApprovals: receipts,
  });
  const receipts = { library: { id: "a", service: service("gpt-6-luna") } };
  for (const [local, after, second] of [["gpt-6-sol", null], ["gpt-6-luna", service("gpt-6-luna")], ["gpt-6-sol", null, "gpt-6-luna"]]) {
    const here = settings(local, receipts);
    // Of two with one id, only the first is ever used.
    if (second) here.aiAnnotation.providers.push({ id: "mine", type: "openai", model: second });
    const { during, apply } = await withImport(t, ["annotation"], settings("gpt-4o"), here);
    const { error } = await apply();
    assert.equal(error, undefined);
    assert.equal(during.saved.aiAnnotation.activeProviderId, "other");
    assert.deepEqual(during.saved.annotationImportApprovals, { library: { id: "a", service: after } }, local);
  }
});
