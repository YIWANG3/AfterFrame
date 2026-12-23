// What has to be loaded for an artboard to be laid out and drawn (layout.needsResources):
// which of it is there, which is on its way, which could not be had. None of it is in a
// document: when something comes, the layout is another and the edit is the same.
//
// What failed is as settled as what is there: it is not asked for again, and the artboard
// is drawn without it, as today.

import { stableHash } from "../../../../shared/editDocument.mjs";

/** What an artboard needs loaded, by kind (layout.needsResources). */
export const RESOURCE_KINDS = ["logos", "fonts", "stickers", "mockups"];

/** How long a save waits. */
const LIMIT = 10_000;

const keyOf = (kind, item) => `${kind}/${typeof item === "string" ? item : item.key ?? stableHash(item)}`;

/**
 * @param {object} options
 *   load: { [kind]: (item) => Promise }, the kinds of needsResources (logos, fonts,
 *     stickers, mockups) and any other that is waited for
 *   onSettled(): something has come, or failed
 */
export function createFrameResources({ load, onSettled = () => {} }) {
  const all = new Map(); // key → { kind, item, value, isSettled, settling: Promise }

  function want(kind, item) {
    const key = keyOf(kind, item);
    if (!all.has(key)) all.set(key, begin(kind, item));
    return all.get(key);
  }

  function begin(kind, item) {
    // What it is, for who says what has not come.
    const resource = { kind, item, value: null, isSettled: false, settling: null };
    const settle = (value) => {
      resource.value = value ?? null;
      resource.isSettled = true;
      onSettled();
    };
    resource.settling = Promise.resolve().then(() => load[kind](item)).then(settle, () => settle(null));
    return resource;
  }

  // What was asked for and was not there, of the layout that is being made.
  let missed = null;

  /** The thing itself, for a layout. Null when there is none, and while it is on its way. */
  function get(kind, item) {
    const resource = want(kind, item);
    if (!resource.isSettled) missed?.add(resource);
    return resource.value;
  }

  /** What `make` makes, and what it asked `get` for and had to do without. */
  function during(make) {
    const outer = missed;
    const missing = new Set();
    missed = missing;
    try {
      return { made: make(), missing };
    } finally {
      missed = outer;
    }
  }

  /** What is not settled of `needs` ({ [kind]: items }) and of what a layout did without
   *  (`during`). What nobody has asked for yet is asked for. */
  function pending(needs, missing = []) {
    const wanted = Object.entries(needs).flatMap(([kind, items]) => items.map((item) => want(kind, item)));
    return [...new Set([...wanted, ...missing])].filter(({ isSettled }) => !isSettled);
  }

  /**
   * Waits for what is pending.
   * @param {() => object[]} left  what is (`pending`), asked again whenever something has
   *   come: with a logo there, the layout can come to need it in another colour
   * @param {object} options
   *   limit: how long, in ms
   *   isWanted: whether it is still worth waiting
   * @returns {Promise<boolean>} true once nothing is left; false when it took too long,
   *   or is not wanted any more
   */
  async function ready(left, { limit = LIMIT, isWanted = () => true } = {}) {
    let timer;
    const late = new Promise((resolve) => { timer = setTimeout(() => resolve("late"), limit); });
    try {
      for (;;) {
        if (!isWanted()) return false;
        const waiting = left();
        if (!waiting.length) return true;
        if (await Promise.race([...waiting.map(({ settling }) => settling), late]) === "late") return false;
      }
    } finally {
      clearTimeout(timer);
    }
  }

  /** Lets go of all there is of a kind. What is asked for again is had again. */
  function forget(kind) {
    for (const [key, resource] of all) if (resource.kind === kind) all.delete(key);
  }

  return { get, during, pending, ready, forget };
}
