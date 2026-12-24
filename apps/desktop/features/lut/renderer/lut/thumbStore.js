// The thumbnails of the LUT list, outside React: one that is done renders the cells it is in,
// not the list around them, nor the editor. One set at a time, of the photo as it is
// (lutThumbKey): asked for again under the same key, it is there as it was left.

/**
 * @returns {object} by a LUT's id, its thumbnail is a JPEG's data URL; null where it can't be
 *   made; undefined where there is none yet
 *   key, size: of the set there is, and how many it has
 *   get(id), has(id), set(id, picture), drop(id)
 *   begin(key): the set of this key from now on: what there is of another goes, and what could
 *     not be made is there to be tried again
 *   subscribe(id, listener) → unsubscribe: told when that LUT's changes
 */
export function createThumbStore() {
  const pictures = new Map();
  const listeners = new Map(); // id → Set
  let of = null;
  const tell = (id) => listeners.get(id)?.forEach((listener) => listener());

  const store = {
    get key() { return of; },
    get size() { return pictures.size; },
    get: (id) => pictures.get(id),
    has: (id) => pictures.has(id),
    set(id, picture) {
      pictures.set(id, picture);
      tell(id);
    },
    drop(id) {
      if (pictures.delete(id)) tell(id);
    },
    begin(key) {
      const isSame = key === of;
      of = key;
      for (const [id, picture] of [...pictures]) if (!isSame || picture === null) store.drop(id);
    },
    subscribe(id, listener) {
      if (!listeners.has(id)) listeners.set(id, new Set());
      listeners.get(id).add(listener);
      return () => {
        const left = listeners.get(id);
        left?.delete(listener);
        if (!left?.size) listeners.delete(id);
      };
    },
  };
  return store;
}
