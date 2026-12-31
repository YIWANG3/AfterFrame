// Remembered choices: what a tool was last set to — the collage's gap, a
// new text's font, the split's panel ratio — so the next time it opens it
// starts there instead of at the built-in default. Global to this Mac, like
// the theme and the pane widths (docs/settings-scope.md), and kept in
// localStorage: no IPC, and the web build behaves the same.
//
// Every read goes through a check. A value written by an older version, one
// whose range has since changed, a font that was uninstalled: whatever the
// check does not accept falls back to the default, so a stale preference can
// never break a tool. A check returns the value to use (possibly clamped) or
// undefined to reject it.

const PREFIX = "afterframe.pref.";

// Values of an older version that would not fit under their pref key yet
// (adoptLegacyPref, storage full): pref key → { legacyKey, raw }.
const unmoved = new Map();

export function readPref(key, fallback, check = (value) => value) {
  let raw = null;
  try { raw = localStorage.getItem(PREFIX + key) ?? unmoved.get(key)?.raw; } catch { /* storage blocked */ }
  if (raw == null) return fallback;
  try {
    const value = check(JSON.parse(raw));
    return value === undefined ? fallback : value;
  } catch {
    return fallback;
  }
}

export function writePref(key, value) {
  try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch { /* private mode: not remembered */ }
}

// Back to the built-in default: forget the value rather than store the
// default, so a later version can still change that default.
export function clearPref(key) {
  try {
    localStorage.removeItem(PREFIX + key);
    if (unmoved.has(key)) localStorage.removeItem(unmoved.get(key).legacyKey);
  } catch { /* nothing stored */ }
  unmoved.delete(key);
}

// A value an older version kept under a bare localStorage key (the theme,
// a pane width) moves under its pref key once, so it is not forgotten by the
// move. `parse` turns the stored string into the pref's value, and the usual
// check applies on the next read. The bare key is removed once the value is
// kept, or there is nothing in it to keep; while storage is too full for the
// move, it stays for the next start and the pref reads its value all the same.
export function adoptLegacyPref(legacyKey, key, parse = (raw) => raw) {
  try {
    const old = localStorage.getItem(legacyKey);
    if (old == null) return;
    if (localStorage.getItem(PREFIX + key) == null) {
      // Of two bare keys for one pref, the first with a value has it.
      if (unmoved.has(key) && unmoved.get(key).legacyKey !== legacyKey) return;
      let value;
      try { value = parse(old); } catch { /* not a value this key ever held */ }
      if (value !== undefined) {
        const raw = JSON.stringify(value);
        unmoved.set(key, { legacyKey, raw });
        localStorage.setItem(PREFIX + key, raw);
      }
    }
    unmoved.delete(key);
    localStorage.removeItem(legacyKey);
  } catch { /* storage blocked or full */ }
}

// The same for a choice kept once per library (or per section): every bare key
// that begins with `legacyPrefix` moves under `prefix` and the rest of its name.
export function adoptLegacyPrefs(legacyPrefix, prefix, parse) {
  let keys = [];
  try { keys = Object.keys(localStorage); } catch { /* storage blocked */ }
  for (const key of keys) {
    if (key.startsWith(legacyPrefix)) adoptLegacyPref(key, prefix + key.slice(legacyPrefix.length), parse);
  }
}

// ── checks ──

export const oneOf = (values) => (value) => (values.includes(value) ? value : undefined);

export const numberIn = (min, max) => (value) => (
  typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : undefined
);

export const intIn = (min, max) => (value) => (
  Number.isInteger(value) ? Math.min(max, Math.max(min, value)) : undefined
);

export const bool = (value) => (typeof value === "boolean" ? value : undefined);

export const hexColor = (value) => (
  typeof value === "string" && /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value) ? value : undefined
);

export const text = (maxLength) => (value) => (typeof value === "string" ? value.slice(0, maxLength) : undefined);

// A list of names or ids: what is not a string is dropped.
export const strings = (value) => (Array.isArray(value) ? value.filter((entry) => typeof entry === "string") : undefined);

// An object whose fields each have their own check. A field that fails is
// dropped, so the caller's default fills it; the others are kept.
export const fields = (checks) => (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out = {};
  for (const [key, check] of Object.entries(checks)) {
    if (!Object.hasOwn(value, key)) continue;
    const checked = check(value[key]);
    if (checked !== undefined) out[key] = checked;
  }
  return out;
};

// A map with string keys (an image count, a provider id) and checked values.
export const recordOf = (check, maxEntries = 64) => (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out = {};
  for (const [key, entry] of Object.entries(value).slice(0, maxEntries)) {
    const checked = check(entry);
    if (checked !== undefined) out[key] = checked;
  }
  return out;
};
