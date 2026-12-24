// Keep both the recipient displayed at confirmation and the one checked at
// dispatch tied to the same public settings. Never put a token in a review.
export function annotationRecipient(settings) {
  const providers = settings?.providers || [];
  const p = providers.find((item) => item.id === settings.activeProviderId) || providers[0];
  // An explicitly deactivated connection (including a removed required
  // key) is never permission to pick a different saved service.
  if (!p || settings.activeProviderId === null || p.keyRemoved) return null;
  return {
    id: p.id, name: p.name || "", type: p.type, model: p.model,
    baseUrl: p.baseUrl || null,
  };
}

export function recipientLabel(provider) {
  let service;
  if (provider.type === "chatgpt") service = provider.account ? "ChatGPT · " + provider.account : "ChatGPT";
  else if (provider.type === "anthropic") service = "Anthropic";
  else {
    // The compatible sidecar has exactly one fallback (OpenAI). A missing
    // endpoint on a Google or local profile must not silently route there.
    if (!provider.baseUrl && provider.type !== "openai") throw new Error("Missing service address");
    const url = new globalThis.URL(provider.baseUrl || "https://api.openai.com/v1");
    if (!["http:", "https:"].includes(url.protocol)) throw new Error("Invalid service");
    // The host identifies a custom destination even with a misleading name.
    // Never show URL credentials, paths or query parameters.
    service = url.host;
  }
  return provider.name && provider.name !== service ? service + " · " + provider.name : service;
}
