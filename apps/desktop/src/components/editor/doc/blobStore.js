// The pixels a session's documents use, kept beside them: a document only has a
// key of each (docs/edit-document.md, 3.2), so a step of the history is small
// however many handwritings and logos it has.

// Counted over the session, not for each store: what is cached by a document's
// nodes must never take one store's pixels for another's. A hash is for the
// recipe that is saved: at 26 ms a megabyte it would be felt at every step while
// a colour is being picked.
let made = 0;

/**
 * @returns {{ put, get, prune, size }}
 *   put(dataUrl) → its key, the same for the same pixels for as long as they are
 *     kept
 *   get(key) → the data: URL, or undefined
 *   prune(keys)  keeps these of them (a Set: blobKeysOf of everything that can
 *     still be gone back to) and lets go of the rest
 */
export function createBlobStore() {
  const keyOf = new Map(); // data: URL → key
  const kept = new Map(); // and back
  return {
    put(dataUrl) {
      let key = keyOf.get(dataUrl);
      if (key === undefined) {
        made += 1;
        key = `b${made}`;
        keyOf.set(dataUrl, key);
        kept.set(key, dataUrl);
      }
      return key;
    },
    get: (key) => kept.get(key),
    prune(keys) {
      for (const [key, dataUrl] of kept) {
        if (keys.has(key)) continue;
        kept.delete(key);
        keyOf.delete(dataUrl);
      }
    },
    size: () => kept.size,
  };
}

/**
 * A store that still has the pixels of `nodes` once `blobs` has let go of them: what a save
 * takes, which may be written long after the edit it is of was undone (a split export asks
 * where to first).
 */
export function holdBlobs(blobs, nodes) {
  const held = new Map([...blobKeysOf(nodes)].map((key) => [key, blobs.get(key)]));
  return { put: blobs.put, get: (key) => held.get(key) ?? blobs.get(key) };
}

const known = new WeakMap(); // array of nodes → its keys

/**
 * The keys a list of nodes uses, wherever there is a source: a node's own, what it
 * is drawn from for now, its other versions, its children's. Worked out once for a
 * list, as a document never writes in one; the Set is kept too, so copy it before
 * adding to it.
 */
export function blobKeysOf(nodes) {
  let keys = known.get(nodes);
  if (!keys) {
    keys = new Set();
    collect(nodes, keys);
    known.set(nodes, keys);
  }
  return keys;
}

function collect(value, keys) {
  if (value === null || typeof value !== "object") return;
  if (value.kind === "blob") keys.add(value.sha1);
  else for (const member of Object.values(value)) collect(member, keys);
}
