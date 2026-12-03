// What is worked out from a photo's pixels (the depth field, its cache lookup),
// by a key that says all it was worked out from (docs/edit-document.md 5.1,
// 5.2). Whoever shows it asks for the key of what is on screen now, so a slow
// result for another photo lands under that photo's key and is never shown on
// this one (review F24). In memory only.
//
//   get(key)        { status: "missing" | "pending" | "ready" | "error", value,
//                   error }, the same object until it changes. While a ready key
//                   is worked out again (force), and if that fails, `value` is
//                   still the one there was.
//   ensure(key, compute, { force })
//                   the value as a promise, from compute() when there is none
//                   (force: worked out again). Asked for twice at once, it is
//                   worked out once. A key that failed is tried again. The
//                   promise gives the value even when the entry has gone
//                   meanwhile and nothing was stored: show what get() has.
//   put(key, value, since)
//                   stores a value made elsewhere, in place of any being worked
//                   out. False, and nothing stored, when the store was cleared
//                   after `since`, a `generation` the caller took before it
//                   started.
//   subscribe(fn)   called after every change; returns how to stop.
//   evict(matches)  removes the entries matches(key, entry) is true for. One
//                   still being worked out is not stored when it is done.
//   clear()         everything, and what is still being worked out is dropped.
//                   The store goes on working.
//
// Past maxEntries or maxBytes the entries not asked for the longest go. One
// being worked out does not, nor the one just stored, even if it alone is over.

const MISSING = Object.freeze({ status: "missing", value: undefined, error: null });

/** bytesOf(value): what a value counts for against maxBytes. Not asked of null
 *  or undefined; one that gives no number (a lookup's answer, where the sizes
 *  are of fields) counts for nothing. */
export function createDerivedStore({ maxEntries = Infinity, maxBytes = Infinity, bytesOf = () => 0 } = {}) {
  const slots = new Map(); // key → { entry, bytes, promise }, least recently used first
  const listeners = new Set();
  let bytes = 0;
  let generation = 0;

  function notify() {
    for (const listener of [...listeners]) listener();
  }

  function touch(key, slot) {
    slots.delete(key);
    slots.set(key, slot);
  }

  function drop(key) {
    bytes -= slots.get(key).bytes;
    slots.delete(key);
  }

  // A new slot each time: a computation knows by it whether it is still wanted.
  function set(key, entry, promise = null) {
    // First, so that nothing is lost if it throws.
    const size = entry.value == null ? 0 : bytesOf(entry.value);
    const slot = {
      entry: Object.freeze({ value: undefined, error: null, ...entry }),
      bytes: Number.isFinite(size) ? size : 0,
      promise,
    };
    if (slots.has(key)) drop(key);
    slots.set(key, slot);
    bytes += slot.bytes;
    return slot;
  }

  function trim(justStored) {
    for (const [key, slot] of slots) {
      if (slots.size <= maxEntries && bytes <= maxBytes) return;
      if (key !== justStored && !slot.promise) drop(key);
    }
  }

  function settle(key, pending, entry) {
    if (slots.get(key) !== pending) return; // cleared, evicted or put meanwhile
    set(key, entry);
    trim(key);
    notify();
  }

  function get(key) {
    const slot = slots.get(key);
    if (!slot) return MISSING;
    touch(key, slot);
    return slot.entry;
  }

  function ensure(key, compute, { force = false } = {}) {
    const slot = slots.get(key);
    if (slot) touch(key, slot);
    if (slot?.promise) return slot.promise;
    if (slot?.entry.status === "ready" && !force) return Promise.resolve(slot.entry.value);

    const before = slot?.entry.value;
    // compute() runs now, but nothing of it is seen before the slot is there.
    const promise = new Promise((resolve) => { resolve(compute()); }).then((value) => {
      settle(key, pending, { status: "ready", value });
      return value;
    }).catch((error) => {
      settle(key, pending, { status: "error", value: before, error });
      throw error;
    });
    const pending = set(key, { status: "pending", value: before }, promise);
    notify();
    return promise;
  }

  return {
    get,
    ensure,
    put(key, value, since = generation) {
      if (since !== generation) return false;
      set(key, { status: "ready", value });
      trim(key);
      notify();
      return true;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    evict(matches) {
      const gone = [...slots].filter(([key, slot]) => matches(key, slot.entry));
      for (const [key] of gone) drop(key);
      if (gone.length) notify();
    },
    clear() {
      generation += 1;
      if (!slots.size) return;
      slots.clear();
      bytes = 0;
      notify();
    },
    get generation() { return generation; },
    get bytes() { return bytes; },
  };
}
