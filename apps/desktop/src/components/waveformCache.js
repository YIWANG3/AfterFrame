// Small, disposable profile cache. Keep only measurements, never filenames,
// tags or audio. Re-importing an asset replaces its old revision in place.
const STORE = "measurements";
let database;

function result(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function open() {
  if (!database) {
    const request = indexedDB.open("afterframe-audio", 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE);
      store.createIndex("saved", "saved");
    };
    database = result(request);
  }
  return database;
}

export async function readWaveform(id, revision) {
  try {
    const db = await open();
    const entry = await result(db.transaction(STORE).objectStore(STORE).get(id));
    if (entry?.revision === revision) return entry.measurements;
  } catch {
    // The in-memory cache still works with storage disabled.
  }
  return null;
}

export async function saveWaveform(id, revision, measurements) {
  try {
    const db = await open();
    const store = db.transaction(STORE, "readwrite").objectStore(STORE);
    store.put({ revision, measurements, saved: Date.now() }, id);
    // Each entry contains two 160-element Float32Arrays. Trim in batches.
    if (await result(store.count()) > 4096) {
      for (const key of await result(store.index("saved").getAllKeys(null, 256))) store.delete(key);
    }
  } catch {
    // A full cache must not prevent auditioning or drawing the waveform.
  }
}
