// Settings and the editor can be open at the same time. Both render the
// last answer from the bridge. A write describes one change and gets back
// the preferences that actually made it to disk.
import { useEffect, useSyncExternalStore } from "react";
import api from "../../../src/api";
import { dedupeModels } from "../../../src/utils/aiModels";
import { getProviderType } from "./providers";

let snapshot = null;
let loading;
const listeners = new Set();
const modelRequests = new Map();
const checking = new Map();

// `configured`: whether a provider has its key, by its id. `listing`: how its last listing goes, or
// why it failed, by its id too: { busy }, or { reason, status, address } (ModelListNote.jsx).
function publish({ prefs = snapshot.prefs, configured, listing }) {
  if (!listeners.size) return;
  snapshot = {
    prefs: { ...prefs, providers: prefs.providers || [] },
    configured: { ...snapshot?.configured, ...configured },
    listing: { ...snapshot?.listing, ...listing },
  };
  for (const listener of listeners) listener();
}

// Older builds keyed tokens, activeProvider and model choices by type.
async function load() {
  const prefs = await api.getAiPreferences();
  if (Array.isArray(prefs.providers)) return prefs;
  const providers = [];
  for (const type of ["nanobanana", "openai", "openai_compatible", "jimeng"]) {
    const stored = await api.getAiProviderToken(type).catch(() => null);
    if (!stored?.token) continue;
    const id = `p_migrated_${type}`;
    await api.setAiProviderToken(id, stored.token);
    providers.push({ id, type, name: getProviderType(type).label });
  }
  return providers.length ? api.updateAiPreferences({ kind: "migrate", providers }) : prefs;
}

function subscribe(listener) {
  listeners.add(listener);
  if (!snapshot && !loading) {
    loading = load().then((prefs) => {
      if (!snapshot) publish({ prefs });
    }).finally(() => { loading = null; });
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) snapshot = null;
  };
}

const getSnapshot = () => snapshot;

export function useRepaintPreferences() {
  return useSyncExternalStore(subscribe, getSnapshot)?.prefs;
}

export function useModelListings() {
  return useSyncExternalStore(subscribe, getSnapshot)?.listing;
}

async function update(change, configured) {
  publish({ prefs: await api.updateAiPreferences(change), configured });
}

/** What it answers to a request under way is of no use any more. */
function stopListing(id) {
  if (modelRequests.delete(id) && snapshot) publish({ listing: { [id]: null } });
}

/** With a key, the provider is asked for its models. */
export async function saveProvider(provider, token, mode, activate = false) {
  const { id } = provider;
  if (token) {
    stopListing(id);
    await api.setAiProviderToken(id, token);
    checking.delete(id);
  }
  await update({ kind: mode === "new" ? "add" : "edit", provider, activate }, token ? { [id]: true } : undefined);
  if (token) void refreshModels(provider);
}

export async function removeProvider(id) {
  checking.delete(id);
  stopListing(id);
  await api.deleteAiProviderToken(id);
  await update({ kind: "remove", id });
}

export const activateProvider = (id) => update({ kind: "activate", id });
export const selectModel = (id, model) => update({ kind: "select", id, model });

export function modelsFor(prefs, provider) {
  const cached = prefs?.modelsCache?.[provider.id];
  const models = dedupeModels(cached?.length ? cached : getProviderType(provider.type)?.defaultModels);
  // The one typed in and the one in use are among them, also where the provider hasn't listed them (yet).
  for (const id of [provider.model, prefs?.selectedModels?.[provider.id]]) {
    if (typeof id === "string" && id && !models.some((model) => model.id === id)) models.push({ id, name: id });
  }
  return models;
}

/** Where it fails, or there are none, the models stay as they are. */
export async function refreshModels({ id, type }) {
  if (!snapshot) return;
  const selectedAtStart = snapshot.prefs.selectedModels?.[id];
  const request = api.listAiModels(id, type).catch(() => ({ error: {} }));
  modelRequests.set(id, request);
  publish({ listing: { [id]: { busy: true } } });
  const answer = await request;
  // A newer refresh, a key change or a deletion supersedes this request.
  if (modelRequests.get(id) !== request) return;
  let failure = null;
  if (answer.length) await update({ kind: "models", id, models: answer, selectedAtStart }).catch(() => { failure = { reason: "notSaved" }; });
  else failure = answer.error || { reason: "none" };
  if (modelRequests.get(id) !== request) return;
  modelRequests.delete(id);
  if (snapshot) publish({ listing: { [id]: failure } });
}

// Only the editor needs to check which keys are configured. It asks those
// providers for their models. Never hold credentials in the shared snapshot.
async function checkProvider(provider) {
  const { id } = provider;
  const check = api.getAiProviderToken(id).catch(() => null);
  checking.set(id, check);
  try {
    const hasKey = Boolean((await check)?.token);
    if (checking.get(id) !== check || !snapshot?.prefs.providers.some((p) => p.id === id)) return;
    publish({ configured: { [id]: hasKey } });
    if (hasKey && !modelRequests.has(id)) void refreshModels(provider);
  } finally {
    if (checking.get(id) === check) checking.delete(id);
  }
}

export function useRepaintPanelProviders() {
  const state = useSyncExternalStore(subscribe, getSnapshot);
  useEffect(() => {
    if (!state) return;
    for (const provider of state.prefs.providers) {
      if (!Object.hasOwn(state.configured, provider.id) && !checking.has(provider.id)) {
        void checkProvider(provider);
      }
    }
  }, [state]);
  return state;
}
