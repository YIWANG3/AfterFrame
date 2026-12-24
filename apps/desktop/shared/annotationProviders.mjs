// The editor and both bridges use the same defaults and legacy ids. Apply
// edits to the latest stored list, inside the desktop settings write queue.
export const PROVIDER_TYPE_LABEL = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  chatgpt: "ChatGPT",
  google: "Google",
  ollama: "Ollama",
  openai_compatible: "Custom",
};

export const DEFAULT_MODEL = {
  anthropic: "claude-sonnet-4-5",
  openai: "gpt-4o",
  // The account's own list decides (its visual model is preferred).
  chatgpt: "",
  google: "gemini-2.5-flash",
  ollama: "llava:latest",
  openai_compatible: "",
};

export const DEFAULT_HOST_URL = {
  // Gemini's OpenAI-compatible endpoint (CORS-enabled) — the google type is
  // sent through the openai_compatible adapter and needs this base URL.
  google: "https://generativelanguage.googleapis.com/v1beta/openai",
  ollama: "http://localhost:11434/v1",
  openai_compatible: "",
};

export function requiresAnnotationKey(type) {
  return ["anthropic", "openai", "google"].includes(type);
}

// Electron preserves the message, but not custom Error fields, across IPC.
export const ANNOTATION_KEY_REQUIRED = "annotation_key_required";

// Explicitly removing a required key turns the provider off. Never
// silently route the next photo to another service. null is an explicit
// deactivation. Older lists without the field use their first provider.
export function activeAnnotationProvider(settings) {
  const { providers, activeProviderId } = annotationSettings(settings);
  if (activeProviderId === null) return null;
  const active = providers.find((p) => p.id === activeProviderId);
  return active?.keyRemoved ? null : active;
}

function defaultSettings() {
  return {
    providers: [],
    activeProviderId: null,
    languages: ["en", "zh"],
    autoOnImport: false,
    maxTags: 10,
    maxCaptionChars: 200,
    videoFrameInterval: 0,
    maxWorkers: 3,
    customInstructions: "",
  };
}

export function annotationSettings(stored) {
  const next = { ...defaultSettings(), ...(stored || {}) };
  next.providers = Array.isArray(stored?.providers) ? stored.providers : [];
  next.languages = Array.isArray(stored?.languages) && stored.languages.length ? stored.languages : ["en", "zh"];

  // One-time migration from the old single-provider shape. The stored API
  // key was namespaced by provider TYPE, so we keep the id == type to
  // preserve the key without forcing a re-paste.
  if (next.providers.length === 0 && stored?.provider) {
    const id = stored.provider;
    next.providers = [
      {
        id,
        name: PROVIDER_TYPE_LABEL[stored.provider] || stored.provider,
        type: stored.provider,
        baseUrl: stored.hostUrl || DEFAULT_HOST_URL[stored.provider] || "",
        model: stored.model || DEFAULT_MODEL[stored.provider] || "",
      },
    ];
  }

  // A legacy list may omit the selection, or refer to a removed entry.
  // An explicit null is different: the user deactivated the provider.
  if (stored?.activeProviderId !== null && !next.providers.some((p) => p.id === next.activeProviderId)) {
    next.activeProviderId = next.providers.find((p) => !p.keyRemoved)?.id || null;
  }

  return next;
}

// Never mix the draft key into annotation settings. null keeps the stored
// credential, an empty string explicitly removes it, a value replaces it.
export function applyAnnotationProvider(stored, change, hasKey) {
  const settings = annotationSettings(stored);
  const { providers } = settings;
  if (change.kind === "activate") {
    const provider = providers.find((p) => p.id === change.id);
    if (!provider || provider.keyRemoved) throw new Error("Annotation provider unavailable.");
    if (requiresAnnotationKey(provider.type) && !hasKey(provider.id)) throw new Error(ANNOTATION_KEY_REQUIRED);
    settings.activeProviderId = provider.id;
    return { settings, id: provider.id, apiKey: null };
  }
  if (change.kind === "remove") {
    const { id } = change;
    if (!providers.some((p) => p.id === id)) throw new Error("Unknown annotation provider.");
    settings.providers = providers.filter((p) => p.id !== id);
    if (settings.activeProviderId === id) settings.activeProviderId = settings.providers.find((p) => !p.keyRemoved)?.id || null;
    // Do not rehydrate the removed single provider on the next open.
    delete settings.provider;
    return { settings, id, apiKey: "" };
  }

  const { id, name, type, baseUrl, model } = change.provider;
  const existing = providers.find((p) => p.id === id);
  const expectedKind = existing ? "edit" : "add";
  if (!id || !type || change.kind !== expectedKind) {
    throw new Error("Invalid annotation provider change.");
  }
  const apiKey = change.apiKey ?? null;
  if (apiKey !== null && (typeof apiKey !== "string" || (type === "chatgpt" && apiKey) || (!existing && !apiKey))) {
    throw new Error("Invalid annotation key change.");
  }
  // Recheck the current entry at commit time. A draft can outlive a key
  // removal or an endpoint change in another window.
  if (apiKey === null && requiresAnnotationKey(type) && (!existing || !hasKey(id))) {
    throw new Error("Missing annotation key.");
  }
  if (apiKey === null && existing && (existing.type !== type || (existing.baseUrl || "") !== (baseUrl || "")) && hasKey(id)) {
    throw new Error("Cannot reuse a key at a different endpoint.");
  }
  const provider = { ...existing, id, name, type, baseUrl, model };
  if (apiKey === "" && requiresAnnotationKey(type)) {
    provider.keyRemoved = true;
    if (settings.activeProviderId === id) settings.activeProviderId = null;
  } else {
    delete provider.keyRemoved;
    settings.activeProviderId = id;
  }
  settings.providers = existing
    ? providers.map((p) => p.id === id ? provider : p)
    : [...providers, provider];
  return { settings, id, apiKey };
}
