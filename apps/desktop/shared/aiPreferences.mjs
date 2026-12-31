// Apply one intent to the current settings, inside the desktop settings
// store's write queue (or synchronously in the browser). The two views can
// stay open together. Neither gets to write its copy of the provider list.
// `model`: the one typed in, if any. Credentials belong only in the token store.
function metadata({ id, type, name, model }) {
  return { id, type, name, ...(model && { model }) };
}

// Typing a model in picks it. Taking it out picks the provider's first, unless another was picked since.
export function pickTyped({ selectedModels = {}, modelsCache = {} }, { id, model }, old) {
  if (model === old?.model) return selectedModels;
  const { [id]: picked, ...others } = selectedModels;
  if (model) return { ...others, [id]: model };
  if (picked !== old.model) return selectedModels;
  const first = modelsCache[id]?.[0];
  return first ? { ...others, [id]: first.id } : others;
}

function migrate(prefs, legacy) {
  // An empty list is deliberate: the last provider was removed. The old
  // credential may still be on disk, but it must not bring the provider back.
  if (Array.isArray(prefs.providers) || !legacy.length) return prefs;
  const providers = legacy.map(metadata);
  const ids = new Map(providers.map(({ id, type }) => [type, id]));
  const remap = (values) => Object.fromEntries(
    Object.entries(values || {}).map(([key, value]) => [ids.get(key) || key, value]),
  );
  return {
    ...prefs,
    providers,
    activeProvider: ids.get(prefs.activeProvider) || providers[0].id,
    selectedModels: remap(prefs.selectedModels),
    modelsCache: remap(prefs.modelsCache),
  };
}

export function applyAiPreference(prefs = {}, change) {
  const { providers = [], selectedModels = {}, modelsCache = {} } = prefs;
  const { kind, id } = change;
  if (kind === "migrate") return migrate(prefs, change.providers);
  if (kind === "add" || kind === "edit") {
    const provider = metadata(change.provider);
    const old = providers.find((p) => p.id === provider.id);
    if (Boolean(old) !== (kind === "edit")) return prefs;
    return {
      ...prefs,
      providers: old
        ? providers.map((p) => p.id === provider.id ? provider : p)
        : [...providers, provider],
      activeProvider: change.activate || !prefs.activeProvider ? provider.id : prefs.activeProvider,
      selectedModels: pickTyped(prefs, provider, old),
    };
  }

  // A click or a model list can arrive after the provider was deleted.
  if (!providers.some((p) => p.id === id)) return prefs;
  switch (kind) {
    case "remove": {
      const remaining = providers.filter((p) => p.id !== id);
      const { [id]: removedModel, ...selected } = selectedModels;
      const { [id]: removedCache, ...cache } = modelsCache;
      return {
        ...prefs,
        providers: remaining,
        activeProvider: prefs.activeProvider === id ? remaining[0]?.id || null : prefs.activeProvider,
        selectedModels: selected,
        modelsCache: cache,
      };
    }
    case "activate":
      return { ...prefs, activeProvider: id };
    case "select":
      return { ...prefs, selectedModels: { ...selectedModels, [id]: change.model } };
    case "models": {
      const { models, selectedAtStart } = change;
      if (!models?.length) return prefs;
      const selected = selectedModels[id];
      const typed = providers.find((p) => p.id === id).model;
      const isOffered = (model) => Boolean(model) && (model === typed || models.some((m) => m.id === model));
      const stillAvailable = isOffered(selected);
      // A late response doesn't get to undo a more recent choice, even if
      // that choice is missing from the old response.
      if (!stillAvailable && selected !== selectedAtStart) return prefs;
      // A preview goes as the model itself comes, and that is nearer to it than the list's first.
      const released = typeof selected === "string" && selected.replace(/-preview$/, "");
      return {
        ...prefs,
        modelsCache: { ...modelsCache, [id]: models },
        selectedModels: stillAvailable ? selectedModels : { ...selectedModels, [id]: isOffered(released) ? released : models[0].id },
      };
    }
    default:
      throw new Error("Unknown AI preference change.");
  }
}
