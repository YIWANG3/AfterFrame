// What a document is laid out with besides itself (doc/layout.js's `env`), as one value
// that is another object, with a higher `version`, whenever any of it would answer
// otherwise. Nothing of it is in a document: a change of it is no edit and no step.
//
// Pure: no React. state/useLayoutEnv.js keeps one for the editor.

import { createMeasure } from "../doc/measure";

/**
 * @param {object} options
 *   dom: (text, { fontPx, weight, italic, family, tracking }) → px, a width as the DOM
 *     has it (textState.measureTextWidthDOM)
 * @returns {object}
 *   env: the env there is now, frozen
 *   envWith(parts): the env of these parts, all that is given besides `measure` and
 *     `version`; the one there is when none of them is another than before (samePart).
 *     It may be asked for while rendering: nobody is told of it
 *   touch(): what it gives would answer otherwise (a picture came, pixels were read)
 *   fontsLoaded(): fonts have, and every width is measured again
 *   measured: how many widths were asked of the DOM so far
 *   subscribe(listener) → unsubscribe: called with the env after each touch
 */
export function createLayoutEnv({ dom }) {
  let parts = {};
  let version = 0;
  let measured = 0;
  const listeners = new Set();

  // The measure is told of fonts by fontsLoaded() alone, so that it is made once and
  // nothing has to be let go of.
  const fontsWatchers = new Set();
  const fonts = {
    addEventListener: (_type, watcher) => fontsWatchers.add(watcher),
    removeEventListener: (_type, watcher) => fontsWatchers.delete(watcher),
  };
  const counted = (text, font) => {
    measured += 1;
    return dom(text, font);
  };
  const { measure } = createMeasure(counted, { fonts, onFonts: touch });

  let env = made();
  function made() {
    return Object.freeze({ ...parts, measure, version });
  }

  function touch() {
    version += 1;
    env = made();
    for (const listener of [...listeners]) listener(env);
  }

  return {
    get env() { return env; },
    envWith(next) {
      const keys = new Set([...Object.keys(parts), ...Object.keys(next)]);
      if ([...keys].every((key) => samePart(parts[key], next[key]))) return env;
      parts = { ...next };
      version += 1;
      env = made();
      return env;
    },
    touch,
    fontsLoaded() {
      for (const watcher of [...fontsWatchers]) watcher();
    },
    get measured() { return measured; },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const isPlain = (value) => value !== null && typeof value === "object" && (Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype);

/** Whether two parts answer the same: of the same value where they are plain data, the
 *  same object where they are anything else (a function, a Map, a picture). */
export function samePart(a, b) {
  if (Object.is(a, b)) return true;
  if (!isPlain(a) || !isPlain(b) || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && samePart(a[key], b[key]));
}
