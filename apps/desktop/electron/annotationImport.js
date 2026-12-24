// A shared connection isn't permission to send any library. Both this
// installation and the open library must remember the same decision.
// Settings transfers omit the app-level receipts and a copied library at
// another path has no matching receipt. Neither file needs a credential.
const { createHash, randomUUID } = require("node:crypto");
const path = require("node:path");
const { activeAnnotationProvider } = require("../shared/annotationProviders.mjs");

function digest(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function destination(settings) {
  const active = activeAnnotationProvider(settings.aiAnnotation);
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
    const settings = readAppSettings() || {};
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
      await updateAppSettings((settings) => {
        requireLibrary();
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
  return { policy, check, grant: () => state().grant };
}

module.exports = { createAnnotationImport };
