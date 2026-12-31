// useState that remembers (utils/prefs.js): it starts from the stored value,
// if its check accepts it, and every set writes the new value back. Nothing
// is written until the user changes something, so the default stays the
// app's to change.
//
// A choice kept once per library has the library in its key: when the key
// changes, the value is the new key's from that render on. A set that comes
// late, from before the change (a timer, an answer awaited), still goes to the
// library it was made in.

import { useCallback, useRef, useState } from "react";
import { clearPref, readPref, writePref } from "../utils/prefs";

export function usePref(key, fallback, check) {
  const [value, setValue] = useState(() => readPref(key, fallback, check));
  // The latest value for a functional set; only `set`/`reset` change it.
  const latest = useRef({ key, value });
  const [heldKey, setHeldKey] = useState(key);
  if (heldKey !== key) {
    latest.current = { key, value: readPref(key, fallback, check) };
    setHeldKey(key);
    setValue(latest.current.value);
  }
  const hold = useCallback((next) => {
    if (latest.current.key !== key) return;
    latest.current = { key, value: next };
    setValue(next);
  }, [key]);
  const set = useCallback((next) => {
    const before = () => (latest.current.key === key ? latest.current.value : readPref(key, fallback, check));
    const resolved = typeof next === "function" ? next(before()) : next;
    hold(resolved);
    writePref(key, resolved);
    // The default and the check go with the key; both may be written inline.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const reset = useCallback(() => {
    hold(fallback);
    clearPref(key);
  }, [key, fallback, hold]);
  return [value, set, reset];
}
