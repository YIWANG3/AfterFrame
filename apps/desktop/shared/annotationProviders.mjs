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
  anthropic: "claude-sonnet-5-6",
  openai: "gpt-6-luna",
  // The account's own list decides (its visual model is preferred).
  chatgpt: "",
  google: "gemini-3.5-flash-lite",
  ollama: "llava:latest",
  openai_compatible: "",
};

// Models their provider shuts down, and the one it names instead. gpt-4o and the
// others of OpenAI's go on January 14, 2027, Claude Opus 4.5 on January 22. Claude
// Sonnet 4.5 went on November 30, 2026.
const RETIRED = [
  {
    type: "openai",
    models: [
      "gpt-4o", "gpt-4o-2024-08-06", "gpt-4o-2024-11-20", "gpt-4o-mini", "gpt-4o-mini-2024-07-18",
      "gpt-4.1", "gpt-4.1-2025-04-14", "gpt-4.1-mini", "gpt-4.1-mini-2025-04-14",
    ],
    now: "gpt-6-luna",
  },
  { type: "anthropic", models: ["claude-sonnet-4-5", "claude-sonnet-4-5-20250929"], now: "claude-sonnet-5-6" },
  { type: "anthropic", models: ["claude-opus-4-5", "claude-opus-4-5-20251101"], now: "claude-opus-5-6" },
];

// What a provider is asked for: its model, or the one in a retired one's place.
// A service at an address of its own decides itself what it has.
export function currentModel({ type, baseUrl, model }) {
  if (type === "openai" && baseUrl) return model;
  return RETIRED.find((retired) => retired.type === type && retired.models.includes(model))?.now ?? model;
}

function withCurrentModel(provider) {
  const model = currentModel(provider);
  return model === provider.model ? provider : { ...provider, model };
}

// What settings from before the provider list meant where they name no model.
const LEGACY_MODEL = { ...DEFAULT_MODEL, anthropic: "claude-sonnet-4-5", openai: "gpt-4o", google: "gemini-2.5-flash" };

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
  const settings = storedAnnotationSettings(stored);
  return { ...settings, providers: settings.providers.map(withCurrentModel) };
}

// The same with the models as they were saved, retired ones too.
export function storedAnnotationSettings(stored) {
  const next = { ...defaultSettings(), ...(stored || {}) };
  // Of two with one id, in a file changed by hand, only the first is ever used.
  next.providers = (Array.isArray(stored?.providers) ? stored.providers : [])
    .filter((provider, index, all) => all.findIndex(({ id }) => id === provider.id) === index);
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
        model: stored.model || LEGACY_MODEL[stored.provider] || "",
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
// A retired model is still in what this returns: the bridges replace it.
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
