// A shared connection isn't permission to send any library. Both this
// installation and the open library must remember the same decision.
// Settings transfers omit the app-level receipts and a copied library at
// another path has no matching receipt. Neither file needs a credential.
const { createHash, randomUUID } = require("node:crypto");
const path = require("node:path");
const { activeAnnotationProvider, annotationSettings, storedAnnotationSettings } = require("../shared/annotationProviders.mjs");

function digest(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function destination(settings, active = activeAnnotationProvider(settings.aiAnnotation)) {
  if (!active) return null;
  const { id, type, model, baseUrl } = active;
  let name;
  let account = null;
  if (type === "chatgpt") {
    account = settings.chatgptAccount?.subject;
    if (!account) return null;
    name = ["ChatGPT", settings.chatgptAccount.email].filter(Boolean).join(" · ");
  } else if (type === "anthropic") {
    name = "Anthropic";
  } else {
    try {
      if (!baseUrl && type !== "openai") return null;
      const url = new URL(baseUrl || "https://api.openai.com/v1");
      if (!["http:", "https:"].includes(url.protocol)) return null;
      name = url.host;
    } catch {
      return null;
    }
  }
  return { name, id, type, model, baseUrl: baseUrl || null, key: digest([id, type, model, baseUrl || null, account]) };
}

// Settings that still name a retired model get the one in its place. It is the
// same service with the same key, so a library whose imports may go there keeps
// that permission. One that is off, paused or for another service stays so, also
// where it was given for the new model and the old one picked since.
// Where the user or a settings file brings in a retired name, `before` is the
// settings until then: nothing was sent to that one, so no permission comes from it.
// Two providers with one id are only in a file changed by hand. Which of them was
// allowed can't be told, so then every library's permission is paused.
function withoutRetiredModels(settings, before) {
  const { aiAnnotation } = settings;
  const saved = storedAnnotationSettings(aiAnnotation).providers;
  const { providers } = annotationSettings(aiAnnotation);
  if (providers.every(({ model }, index) => model === saved[index].model)) return settings;
  const activeId = activeAnnotationProvider(aiAnnotation)?.id;
  const replaced = providers.map((provider, index) => ({
    inUse: provider.id === activeId, named: destination(settings, saved[index])?.key, now: destination(settings, provider)?.key,
  })).filter(({ named, now }) => named !== now);
  const isTwice = ({ id }, index, all) => all.findIndex((other) => other.id === id) < index;
  const unclear = [settings, before].some((one) => storedAnnotationSettings(one?.aiAnnotation).providers.some(isTwice));
  // Nothing new: the one in use was before, and one that isn't was there.
  const usedBefore = before && destination(before)?.key;
  const thereBefore = before ? annotationSettings(before.aiAnnotation).providers.map((provider) => destination(before, provider)?.key) : [];
  const isNew = ({ inUse, now }) => inUse ? now !== usedBefore : !thereBefore.includes(now);
  const receipts = Object.entries(settings.annotationImportApprovals || {}).map(([library, receipt]) => {
    const service = receipt?.service;
    if (!service) return [library, receipt];
    if (unclear || replaced.some((one) => one.now === service && isNew(one))) return [library, { ...receipt, service: null }];
    const allowed = !before && replaced.find(({ inUse, named }) => inUse && named === service);
    return [library, allowed ? { ...receipt, service: allowed.now } : receipt];
  });
  return {
    ...settings,
    // The shape from before the provider list stays as it is: an import merges by it.
    aiAnnotation: aiAnnotation.providers?.length ? { ...aiAnnotation, providers } : { ...aiAnnotation, model: providers[0].model },
    annotationImportApprovals: Object.fromEntries(receipts),
  };
}

function matchesService(receiver, service) {
  if (!receiver || !service) return false;
  const { active, sidecarProvider, baseUrl } = receiver;
  // Both the selected profile and its resolved credentials must still point
  // to the reviewed service, even if settings changed twice during lookup.
  const adapter = ["anthropic", "chatgpt"].includes(service.type) ? service.type : "openai_compatible";
  return sidecarProvider === adapter && active.id === service.id && active.type === service.type &&
    active.model === service.model && (active.baseUrl || null) === service.baseUrl &&
    (adapter !== "openai_compatible" || (baseUrl || null) === service.baseUrl);
}

function createAnnotationImport({ getCatalogState, readCatalogSettings, updateCatalogSettings,
  readAppSettings, updateAppSettings, resolveActiveProvider }) {
  const current = () => getCatalogState().currentCatalogPath;
  function state() {
    const catalog = current();
    if (!catalog) return { grant: null };
    const settings = withoutRetiredModels(readAppSettings() || {}); // the start's own write may not be there yet
    const service = destination(settings);
    const key = digest(catalog);
    const receipt = settings.annotationImportApprovals?.[key];
    const grant = service && receipt?.service === service.key && receipt.id &&
      readCatalogSettings(catalog)?.annotationImportApproval === receipt.id ? receipt.id : null;
    return { catalog, key, service, grant, paused: !!receipt?.id && !grant, legacy: !receipt && settings.aiAnnotation?.autoOnImport === true };
  }

  function check(options, receiver) {
    if (!options?.auto) return;
    const { catalog, grant, service } = state();
    if (!grant || catalog !== options.catalogPath || grant !== options.annotationGrant ||
        options.scope !== "import" || !options.importJobIds?.length ||
        (receiver && !matchesService(receiver, service))) {
      throw new Error("Automatic annotation permission changed");
    }
  }

  async function policy({ catalogPath, enable, recipient } = {}) {
    const requireLibrary = () => {
      if (!catalogPath || catalogPath !== current()) throw new Error("Catalog changed");
    };
    requireLibrary();
    const { key, service } = state();
    if (typeof enable === "boolean") {
      if (enable) {
        if (!service || recipient !== service.key) throw new Error("Review the current service");
        const receiver = await resolveActiveProvider();
        requireLibrary();
        if (state().service?.key !== recipient || !matchesService(receiver, service)) throw new Error("Service changed");
      }
      const id = enable ? randomUUID() : null;
      // Write the library first. A partial save can never authorize sending.
      await updateCatalogSettings((current) => {
        requireLibrary();
        return { ...current, annotationImportApproval: id };
      }, catalogPath);
      await updateAppSettings((saved) => {
        requireLibrary();
        const settings = withoutRetiredModels(saved);
        if (enable && destination(settings)?.key !== recipient) throw new Error("Service changed");
        const receipt = enable ? { id, service: recipient } : { id: null };
        return { ...settings, annotationImportApprovals: { ...settings.annotationImportApprovals, [key]: receipt } };
      });
      requireLibrary();
    }
    const result = state();
    return {
      library: path.basename(catalogPath, ".afcatalog"), enabled: !!result.grant,
      legacy: result.legacy, paused: result.paused, name: result.service?.name, recipient: result.service?.key,
    };
  }
  // At startup. One write has both the models and the permissions: whatever
  // interrupts it, the next start finds the settings as they were, or done.
  async function replaceRetiredModels() {
    const settings = readAppSettings() || {};
    if (withoutRetiredModels(settings) === settings) return;
    await updateAppSettings((current) => {
      const next = withoutRetiredModels(current);
      // Empty where the file can't be read for a moment: not to be written over it.
      if (next === current) throw new Error("No retired model to replace any more.");
      return next;
    });
  }

  return { policy, check, grant: () => state().grant, replaceRetiredModels };
}

module.exports = { createAnnotationImport, withoutRetiredModels };
