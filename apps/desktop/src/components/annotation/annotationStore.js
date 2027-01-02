// Shared, module-level caches + subscription for annotation state. Both the
// provider config flag (used to enable/disable the "Annotate with AI" button)
// and the per-asset annotation payload live here so:
//   1. flipping a provider on/off in Settings propagates everywhere instantly
//   2. switching between assets that we've already loaded is synchronous —
//      no IPC roundtrip, no Loading placeholder flicker

import api from "../../api";
import { activeAnnotationProvider } from "../../../shared/annotationProviders.mjs";
import { parseStamp } from "../../utils/dates";

const subscribers = new Set();
let cachedHasProvider = null; // null = unknown, boolean = known
let providerInflight = null;

const annotationCache = new Map(); // assetId -> annotation | null
const annotationInflight = new Map(); // assetId -> Promise

// The runs: which photos are waited for, and why the last run of a photo came to
// nothing (the error's text; utils/chatgptError.js words it). Here and not in the
// Inspector, which shows another photo as soon as the user looks at one.
const running = new Set();
const failures = new Map(); // assetId -> { text, at }

// Bump on any state change. useSyncExternalStore consumers read this as their
// snapshot, then pull live values via the getters — avoids the cost (and
// referential-equality landmines) of constructing snapshot objects per call.
let version = 0;
function notify() {
  version++;
  subscribers.forEach((fn) => fn());
}

export function subscribe(fn) {
  subscribers.add(fn);
  return () => subscribers.delete(fn);
}

export function getVersion() {
  return version;
}

export function getHasProvider() {
  return cachedHasProvider;
}

// Set the flag directly (no IPC). Used when Settings already knows the answer
// and hands it to us via the change event — avoids racing the settings write.
function setHasProvider(next) {
  const val = !!next;
  if (val !== cachedHasProvider) {
    cachedHasProvider = val;
    notify();
  }
}

export async function refreshProviders() {
  if (providerInflight) return providerInflight;
  providerInflight = (async () => {
    try {
      const s = (await api.getAnnotationSettings()) || {};
      const next = !!activeAnnotationProvider(s);
      if (next !== cachedHasProvider) {
        cachedHasProvider = next;
        notify();
      } else {
        cachedHasProvider = next;
      }
    } catch {
      if (cachedHasProvider !== false) {
        cachedHasProvider = false;
        notify();
      }
    } finally {
      providerInflight = null;
    }
  })();
  return providerInflight;
}

export function getCachedAnnotation(assetId) {
  if (!assetId) return undefined;
  return annotationCache.get(assetId);
}

export function setCachedAnnotation(assetId, value) {
  if (!assetId) return;
  annotationCache.set(assetId, value || null);
  notify();
}

export const isRunning = (assetId) => running.has(assetId);

// None once the photo was annotated after it, by a batch for one: which photos
// that annotated isn't known here, but the annotation says when.
export function getFailure(assetId) {
  const failure = failures.get(assetId);
  if (!failure) return null;
  return parseStamp(annotationCache.get(assetId)?.updated_at, { zoneless: "utc" }) > failure.at ? null : failure.text;
}

export function runStarted(assetId) {
  running.add(assetId);
  failures.delete(assetId);
  notify();
}

export function runEnded(assetId, failure = null) {
  running.delete(assetId);
  if (failure !== null) failures.set(assetId, { text: failure, at: Date.now() });
  notify();
}

// A batch is over: `errors` ([{ asset_id, error }]) are its failures.
export function batchEnded(errors) {
  for (const { asset_id: assetId, error } of errors || []) failures.set(assetId, { text: error, at: Date.now() });
  notify();
}

// Another library.
export function forgetRuns() {
  running.clear();
  failures.clear();
  notify();
}

// Bulk-hydrate from browse results (rows carry an inline `annotation` field).
// Marks every listed asset as KNOWN — annotated or known-empty — so the
// Inspector renders synchronously on selection, like the EXIF sections.
export function seedAnnotations(items) {
  if (!Array.isArray(items) || !items.length) return;
  let changed = false;
  for (const item of items) {
    if (!item?.asset_id || item.annotation === undefined) continue;
    const next = item.annotation || null;
    const prev = annotationCache.get(item.asset_id);
    // Only mark changed on real differences — otherwise every browse page
    // re-renders all subscribers for identical data.
    if (prev === undefined || JSON.stringify(prev) !== JSON.stringify(next)) {
      changed = true;
    }
    annotationCache.set(item.asset_id, next);
  }
  if (changed) notify();
}

// Drop all cached per-asset annotations (e.g. after a batch job) so the next
// view re-fetches fresh results from the catalog.
export function invalidateAnnotations() {
  if (annotationCache.size === 0) return;
  annotationCache.clear();
  notify();
}

export async function fetchAnnotation(assetId) {
  if (!assetId) return null;
  if (annotationInflight.has(assetId)) return annotationInflight.get(assetId);
  const p = (async () => {
    try {
      const result = (await api.getAnnotation(assetId)) || null;
      annotationCache.set(assetId, result);
      notify();
      return result;
    } finally {
      annotationInflight.delete(assetId);
    }
  })();
  annotationInflight.set(assetId, p);
  return p;
}

if (typeof window !== "undefined") {
  window.addEventListener("annotation-settings:changed", (e) => {
    const hp = e?.detail?.hasProvider;
    if (typeof hp === "boolean") setHasProvider(hp);
    else void refreshProviders();
  });
  // Also re-probe when the window regains focus — covers cases where settings
  // were changed in another route/overlay without firing the custom event
  // (defensive; the event dispatch is the primary path).
  window.addEventListener("focus", () => {
    void refreshProviders();
  });
}
