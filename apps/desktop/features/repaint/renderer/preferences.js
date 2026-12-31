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

function publish(prefs, configured = snapshot?.configured || {}) {
  if (!listeners.size) return;
  snapshot = { prefs: { ...prefs, providers: prefs.providers || [] }, configured };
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
      if (!snapshot) publish(prefs);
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

async function update(change) {
  const prefs = await api.updateAiPreferences(change);
  const configured = { ...snapshot?.configured };
  if (change.kind === "remove") delete configured[change.id];
  if (change.provider) delete configured[change.provider.id];
  publish(prefs, configured);
}

export async function saveProvider(provider, token, mode, activate = false) {
  checking.delete(provider.id);
  modelRequests.delete(provider.id);
  if (token) await api.setAiProviderToken(provider.id, token);
  await update({ kind: mode === "new" ? "add" : "edit", provider, activate });
}

export async function removeProvider(id) {
  checking.delete(id);
  modelRequests.delete(id);
  await api.deleteAiProviderToken(id);
  await update({ kind: "remove", id });
}

export const activateProvider = (id) => update({ kind: "activate", id });
export const selectModel = (id, model) => update({ kind: "select", id, model });

export function modelsFor(prefs, provider) {
  const cached = prefs?.modelsCache?.[provider.id];
  const models = dedupeModels(cached?.length ? cached : getProviderType(provider.type)?.defaultModels);
  // The one in use is among them, also where the provider hasn't listed it (yet).
  const selected = prefs?.selectedModels?.[provider.id];
  const isAmong = typeof selected !== "string" || !selected || models.some(({ id }) => id === selected);
  return isAmong ? models : [...models, { id: selected, name: selected }];
}

export async function refreshModels({ id, type }) {
  const selectedAtStart = snapshot?.prefs.selectedModels?.[id];
  const request = api.listAiModels(id, type);
  modelRequests.set(id, request);
  try {
    const models = await request;
    // A newer refresh, a key change or a deletion supersedes this request.
    if (modelRequests.get(id) === request && Array.isArray(models) && models.length) {
      await update({ kind: "models", id, models, selectedAtStart });
    }
  } finally {
    if (modelRequests.get(id) === request) modelRequests.delete(id);
  }
}

// Only the editor needs to check which keys are configured and fetch
// model lists automatically. Never hold credentials in the shared snapshot.
async function checkProvider(provider) {
  const { id } = provider;
  const check = api.getAiProviderToken(id).catch(() => null);
  checking.set(id, check);
  try {
    const hasKey = Boolean((await check)?.token);
    if (checking.get(id) !== check || !snapshot?.prefs.providers.some((p) => p.id === id)) return;
    publish(snapshot.prefs, { ...snapshot.configured, [id]: hasKey });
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
